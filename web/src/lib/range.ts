import type { Point } from "./api";

export type Range = "12m" | "2y" | "all";

export const RANGES: [Range, string][] = [["12m", "12 months"], ["2y", "2 years"], ["all", "All time"]];

/** Explicit start date for a range, so every query shares the same window. */
export function rangeStart(range: Range): string {
  if (range === "all") return "2015-01-01";
  const d = new Date();
  d.setFullYear(d.getFullYear() - (range === "2y" ? 2 : 1));
  return d.toISOString().slice(0, 10);
}

/** For long windows, drop the empty buckets before the first activity. */
export function trimLeadingEmpty(series: Point[], range: Range): Point[] {
  if (range === "12m") return series;
  const first = series.findIndex((p) => p.runs > 0 || p.emissions_g > 0);
  return first <= 0 ? series : series.slice(first);
}
