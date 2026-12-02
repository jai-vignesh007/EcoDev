import { useEffect, useMemo, useState } from "react";
import { Brush, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { OwnerGrowth, RepoGrowth } from "../../lib/api";
import * as fmt from "../../lib/format";
import { usePalette } from "../../hooks/useTheme";
import { Card, Empty, ErrorNote, Segmented, Skeleton, Swatch, TooltipCard } from "../../components/ui";

type Scale = "linear" | "log";

/** Index of the first week on/after `from` (ISO date). */
export function weekIndex(weeks: string[], from: string) {
  const i = weeks.findIndex((w) => w >= from);
  return i < 0 ? weeks.length : i;
}

export function GrowthPanel({ data, error, from, onSelectRepo }: {
  data: OwnerGrowth | null; error: string | null; from: string; onSelectRepo: (repo: string) => void;
}) {
  const p = usePalette();
  const [scale, setScale] = useState<Scale>("linear");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hovered, setHovered] = useState<string | null>(null);

  // The largest repos, each pinned to a palette slot so colors survive toggling.
  const repos = useMemo(
    () => (data?.repos ?? []).filter((r) => r.current > 0).slice(0, p.categorical.length),
    [data, p.categorical.length]
  );
  useEffect(() => setHidden(new Set()), [data?.owner]);
  const colorOf = (repo: string) => p.categorical[repos.findIndex((r) => r.repo === repo)];

  const rows = useMemo(() => {
    if (!data) return [];
    const start = weekIndex(data.weeks, from);
    return data.weeks.slice(start).map((week, k) => {
      const row: Record<string, string | number | null> = { week };
      for (const r of repos) {
        const v = r.lines[start + k];
        row[r.repo] = scale === "log" && v <= 0 ? null : v; // log scale can't show 0
      }
      return row;
    });
  }, [data, repos, from, scale]);

  const toggle = (repo: string) => setHidden((h) => {
    const next = new Set(h);
    next.has(repo) ? next.delete(repo) : next.add(repo);
    return next;
  });
  const solo = (repo: string) => setHidden(new Set(repos.map((r) => r.repo).filter((r) => r !== repo)));

  return (
    <Card
      title="How each repo grew"
      subtitle="Cumulative lines of code (additions − deletions), week by week"
      actions={<Segmented label="Scale" value={scale} onChange={setScale} size="sm"
        options={[["linear", "Linear"], ["log", "Log"]]} />}
    >
      {error ? <ErrorNote what="growth" error={error} /> : !data ? (
        <>
          <Skeleton height={28} width="60%" />
          <div style={{ height: 12 }} />
          <Skeleton height={320} />
          <p className="hint">Asking GitHub for commit history… this can take ~20s the first time.</p>
        </>
      ) : (
        <>
          <div className="legend" role="group" aria-label="Repositories">
            {repos.map((r) => (
              <LegendChip key={r.repo} repo={r} color={colorOf(r.repo)} off={hidden.has(r.repo)}
                onToggle={() => toggle(r.repo)} onSolo={() => solo(r.repo)}
                onHover={(on) => setHovered(on ? r.repo : null)} />
            ))}
            {hidden.size > 0 && <button type="button" className="link-btn" onClick={() => setHidden(new Set())}>Show all</button>}
          </div>

          {rows.length < 2 ? <Empty height={320}>No commits in this range</Empty> : (
            <ResponsiveContainer width="100%" height={340}>
              <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}
                onClick={(e: any) => {
                  const top = e?.activePayload?.slice().sort((a: any, b: any) => b.value - a.value)[0];
                  if (top) onSelectRepo(top.dataKey);
                }}>
                <CartesianGrid vertical={false} stroke={p.grid} />
                <XAxis dataKey="week" tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={{ stroke: p.grid }}
                  minTickGap={40} tickFormatter={(w: string) => w.slice(0, 7)} />
                <YAxis scale={scale} domain={scale === "log" ? [1, "auto"] : [0, "auto"]} allowDataOverflow
                  tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={false} width={48} tickFormatter={fmt.compact} />
                <Tooltip content={<GrowthTip colorOf={colorOf} />} cursor={{ stroke: p.axis, strokeDasharray: "3 3" }} />
                {repos.filter((r) => !hidden.has(r.repo)).map((r) => (
                  <Line key={r.repo} type="monotone" dataKey={r.repo} stroke={colorOf(r.repo)}
                    strokeWidth={hovered === r.repo ? 3 : 2}
                    strokeOpacity={hovered && hovered !== r.repo ? 0.25 : 1}
                    dot={false} activeDot={{ r: 4, stroke: p.surface, strokeWidth: 2 }}
                    connectNulls={false} isAnimationActive={false} />
                ))}
                {rows.length > 30 && (
                  <Brush key={`${rows.length}-${scale}`} dataKey="week" height={26} stroke={p.primary} fill={p.surface}
                    travellerWidth={8} tickFormatter={() => ""} />
                )}
              </LineChart>
            </ResponsiveContainer>
          )}

          <p className="hint">
            Click a chip to hide a repo, double-click to show only it, or click the chart to open the largest repo at that week.
            {data.pending.length > 0 && ` ${data.pending.length} repo(s) still being computed by GitHub.`}
            {data.unavailable.length > 0 && ` No history for ${data.unavailable.map(fmt.repoName).join(", ")}.`}
            {!!data.excludedCopies?.length &&
              ` Copies excluded: ${data.excludedCopies.map((c) => `${fmt.repoName(c.repo)} (of ${fmt.repoName(c.copyOf)})`).join(", ")}.`}
          </p>
        </>
      )}
    </Card>
  );
}

function LegendChip({ repo, color, off, onToggle, onSolo, onHover }: {
  repo: RepoGrowth; color: string; off: boolean;
  onToggle: () => void; onSolo: () => void; onHover: (on: boolean) => void;
}) {
  return (
    <button type="button" aria-pressed={!off} className={off ? "chip off" : "chip"}
      onClick={onToggle} onDoubleClick={onSolo}
      onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
      <span className="dot" style={{ background: off ? "transparent" : color, borderColor: color }} />
      {fmt.repoName(repo.repo)}
      <span className="muted">{fmt.compact(repo.current)}</span>
    </button>
  );
}

function GrowthTip({ active, payload, label, colorOf }: {
  active?: boolean; label?: string; colorOf: (repo: string) => string;
  payload?: { dataKey: string; value: number | null }[];
}) {
  if (!active || !payload?.length) return null;
  const items = payload.filter((i) => i.value != null).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  return (
    <TooltipCard title={`Week of ${label}`}>
      {items.map((i) => (
        <div key={i.dataKey} className="tip-row">
          <span><Swatch color={colorOf(i.dataKey)} />{fmt.repoName(i.dataKey)}</span>
          <span className="num">{fmt.number(i.value ?? 0, 0)} lines</span>
        </div>
      ))}
    </TooltipCard>
  );
}
