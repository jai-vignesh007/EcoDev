import { DateTime } from "luxon";

export type Bucket = "day" | "week" | "month";

export interface TimeWindow {
  from: DateTime; // inclusive
  to: DateTime;   // exclusive
  tz: string;
  bucket: Bucket;
}

export interface SeriesPoint {
  date: string;
  runs: number;
  completed: number;
  minutes: number;
  emissions_g: number;
}

export type Totals = Omit<SeriesPoint, "date">;

/** A completed run with emissions, positioned in the requested timezone. */
export interface CompletedRun {
  completedAt: DateTime;
  emissionsG: number;
  minutes: number;
  branch?: string;
  event?: string;
  workflowName?: string;
}

export function parseBucket(value?: string | null): Bucket {
  const v = value?.toLowerCase();
  return v === "week" || v === "month" ? v : "day";
}

/** Window from ?from=&to=&tz=&bucket= — defaults to the last 365 days. */
export function parseWindow(qs: Record<string, string | undefined>, defaultTz: string): TimeWindow {
  const tz = qs.tz || defaultTz;
  const today = DateTime.now().setZone(tz).startOf("day");
  const day = (iso: string) => DateTime.fromISO(iso, { zone: tz }).startOf("day");
  return {
    tz,
    bucket: parseBucket(qs.bucket),
    from: qs.from ? day(qs.from) : today.minus({ days: 365 }),
    to: qs.to ? day(qs.to) : today.plus({ days: 1 }),
  };
}

export const inWindow = (t: DateTime, w: TimeWindow) => t >= w.from && t < w.to;

const label = (t: DateTime, bucket: Bucket) => {
  const start = t.startOf(bucket);
  if (bucket === "day") return start.toFormat("yyyy-LL-dd");
  if (bucket === "week") return `${start.weekYear}-W${String(start.weekNumber).padStart(2, "0")}`;
  return start.toFormat("yyyy-LL");
};

const parseUtc = (iso: unknown, tz: string) =>
  iso ? DateTime.fromISO(String(iso), { zone: "utc" }).setZone(tz) : null;

/** Stored emissions in grams (integer mg is the source of truth when present). */
const emissionsOf = (item: Record<string, any>): number | null =>
  typeof item.emissions_mg === "number" ? item.emissions_mg / 1000
    : typeof item.emissions_g === "number" ? item.emissions_g
      : null;

export function toCompletedRuns(items: Record<string, any>[], tz: string): CompletedRun[] {
  const runs: CompletedRun[] = [];
  for (const item of items) {
    if (item.status !== "completed") continue;
    const completedAt = parseUtc(item.completedAt, tz);
    const emissionsG = emissionsOf(item);
    if (!completedAt?.isValid || emissionsG === null) continue;
    runs.push({
      completedAt,
      emissionsG,
      minutes: typeof item.minutes === "number" ? item.minutes : 0,
      branch: item.branch,
      event: item.event,
      workflowName: item.workflowName,
    });
  }
  return runs;
}

/**
 * Zero-filled series over the window, bucketed by completion time.
 * `allRuns`, if given, counts every run started in the window (not just ones with emissions).
 */
export function buildSeries(
  completed: CompletedRun[],
  w: TimeWindow,
  allRuns?: Record<string, any>[]
): { series: SeriesPoint[]; totals: Totals } {
  const points = new Map<string, SeriesPoint>();
  const step = { day: { days: 1 }, week: { weeks: 1 }, month: { months: 1 } }[w.bucket];
  // `t < w.to` (not `< w.to.startOf(bucket)`) so the current, still-open bucket is included.
  for (let t = w.from.startOf(w.bucket); t < w.to; t = t.plus(step)) {
    const date = label(t, w.bucket);
    points.set(date, { date, runs: 0, completed: 0, minutes: 0, emissions_g: 0 });
  }

  for (const run of completed) {
    if (!inWindow(run.completedAt, w)) continue;
    const p = points.get(label(run.completedAt, w.bucket));
    if (!p) continue;
    p.completed += 1;
    p.minutes += run.minutes;
    p.emissions_g += run.emissionsG;
    if (!allRuns) p.runs += 1;
  }

  for (const item of allRuns ?? []) {
    const started = parseUtc(item.timestamp, w.tz);
    const completedAt = parseUtc(item.completedAt, w.tz);
    if (!started || !completedAt || !inWindow(started, w)) continue;
    const p = points.get(label(completedAt, w.bucket));
    if (p) p.runs += 1;
  }

  const series = [...points.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((p) => ({ ...p, minutes: +p.minutes.toFixed(2), emissions_g: +p.emissions_g.toFixed(3) }));

  const totals = series.reduce<Totals>(
    (acc, p) => ({
      runs: acc.runs + p.runs,
      completed: acc.completed + p.completed,
      minutes: +(acc.minutes + p.minutes).toFixed(2),
      emissions_g: +(acc.emissions_g + p.emissions_g).toFixed(3),
    }),
    { runs: 0, completed: 0, minutes: 0, emissions_g: 0 }
  );

  return { series, totals };
}

export const describeWindow = (w: TimeWindow) => ({
  from: w.from.toFormat("yyyy-LL-dd"),
  to: w.to.toFormat("yyyy-LL-dd"),
  tz: w.tz,
  bucket: w.bucket,
});
