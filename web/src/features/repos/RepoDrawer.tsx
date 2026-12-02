import { useEffect, useMemo } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, Bucket, OwnerGrowth, RepoLanguages } from "../../lib/api";
import * as fmt from "../../lib/format";
import { Range, trimLeadingEmpty } from "../../lib/range";
import { useAsync } from "../../hooks/useAsync";
import { ChartPalette, usePalette } from "../../hooks/useTheme";
import { Empty, Skeleton, Swatch } from "../../components/ui";
import { EmissionsPanel } from "../emissions/EmissionsPanel";
import { weekIndex } from "../growth/GrowthPanel";

export function RepoDrawer({ repo, bucket, range, from, growth, onClose }: {
  repo: string | null; bucket: Bucket; range: Range; from: string; growth: OwnerGrowth | null; onClose: () => void;
}) {
  const emissions = useAsync(repo ? () => api.repoEmissions(repo, bucket, from) : null, [repo, bucket, from]);
  const languages = useAsync(repo ? () => api.repoLanguages(repo) : null, [repo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const open = !!repo;
  const t = emissions.data?.totals;

  return (
    <>
      <div className={`scrim ${open ? "show" : ""}`} onClick={onClose} aria-hidden />
      <aside className={`drawer ${open ? "open" : ""}`} aria-hidden={!open} aria-label="Repository details">
        {repo && (
          <>
            <header className="drawer-head">
              <div>
                <span className="eyebrow">{repo.split("/")[0]}</span>
                <h2>{fmt.repoName(repo)}</h2>
              </div>
              <div className="drawer-actions">
                <a className="btn-ghost" href={`https://github.com/${repo}`} target="_blank" rel="noreferrer">Open on GitHub ↗</a>
                <button type="button" className="icon-btn" onClick={onClose} aria-label="Close details">×</button>
              </div>
            </header>

            <div className="mini-stats">
              <MiniStat label="Emissions" value={t ? fmt.grams(t.emissions_g) : null} />
              <MiniStat label="Runs" value={t ? fmt.number(t.runs, 0) : null} />
              <MiniStat label="CI minutes" value={t ? fmt.number(t.minutes) : null} />
              <MiniStat label="Lines now" value={growth ? fmt.compact(growth.repos.find((r) => r.repo === repo)?.current ?? 0) : null} />
            </div>

            <h3>Emissions</h3>
            <EmissionsPanel compact height={190} loading={emissions.loading} error={emissions.error}
              series={emissions.data ? trimLeadingEmpty(emissions.data.series, range) : []} />

            <h3>Growth</h3>
            <RepoGrowthLine growth={growth} repo={repo} from={from} />

            <h3>Languages</h3>
            <LanguageMix data={languages.data} loading={languages.loading} error={languages.error} />
          </>
        )}
      </aside>
    </>
  );
}

const MiniStat = ({ label, value }: { label: string; value: string | null }) => (
  <div className="mini-stat">
    <span className="eyebrow">{label}</span>
    {value === null ? <Skeleton height={22} width="60%" /> : <strong>{value}</strong>}
  </div>
);

function RepoGrowthLine({ growth, repo, from }: { growth: OwnerGrowth | null; repo: string; from: string }) {
  const p = usePalette();
  if (!growth) return <Skeleton height={170} />;
  const r = growth.repos.find((x) => x.repo === repo);
  if (!r) {
    return <Empty height={80}>{growth.pending.includes(repo) ? "GitHub is still computing history — try again shortly." : "No commit history available."}</Empty>;
  }
  const start = weekIndex(growth.weeks, from);
  const rows = growth.weeks.slice(start).map((week, k) => ({ week, lines: r.lines[start + k] }));
  return (
    <>
      <ResponsiveContainer width="100%" height={170}>
        <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={p.grid} />
          <XAxis dataKey="week" tick={{ fill: p.axis, fontSize: 11 }} tickLine={false} axisLine={{ stroke: p.grid }}
            minTickGap={40} tickFormatter={(w: string) => w.slice(0, 7)} />
          <YAxis tick={{ fill: p.axis, fontSize: 11 }} tickLine={false} axisLine={false} width={44} tickFormatter={fmt.compact} />
          <Tooltip cursor={{ stroke: p.axis, strokeDasharray: "3 3" }} contentStyle={tooltipStyle(p)}
            formatter={(v: number) => [`${fmt.number(v, 0)} lines`, "Size"]} labelFormatter={(l) => `Week of ${l}`} />
          <Line type="monotone" dataKey="lines" stroke={p.primary} strokeWidth={2} dot={false}
            activeDot={{ r: 4, stroke: p.surface, strokeWidth: 2 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      <p className="hint">+{fmt.number(r.added, 0)} added · −{fmt.number(r.deleted, 0)} deleted, all time</p>
    </>
  );
}

const tooltipStyle = (p: ChartPalette) => ({
  background: p.surface, border: `1px solid ${p.grid}`, borderRadius: 10, color: p.text, fontSize: 12,
});

/** 100% stacked bar of the repo's languages: top 5 in categorical slots, the rest folded into "Other". */
function LanguageMix({ data, loading, error }: { data: RepoLanguages | null; loading: boolean; error: string | null }) {
  const p = usePalette();
  const parts = useMemo(() => {
    if (!data) return [];
    const top = data.languages.slice(0, 5).map((l, i) => ({ ...l, color: p.categorical[i] }));
    const rest = data.languages.slice(5);
    if (rest.length) {
      top.push({ name: "Other", bytes: rest.reduce((s, l) => s + l.bytes, 0),
        percentage: +rest.reduce((s, l) => s + l.percentage, 0).toFixed(2), color: p.axis });
    }
    return top;
  }, [data, p]);

  if (loading) return <Skeleton height={60} />;
  if (error || !data) return <Empty height={60}>{error ?? "No language data."}</Empty>;
  if (!parts.length) return <Empty height={60}>No code detected.</Empty>;

  return (
    <div className="lang-mix">
      <div className="stack-bar" role="img" aria-label={parts.map((l) => `${l.name} ${l.percentage}%`).join(", ")}>
        {parts.map((l) => (
          <span key={l.name} style={{ width: `${l.percentage}%`, background: l.color }} title={`${l.name} ${l.percentage}%`} />
        ))}
      </div>
      <ul className="lang-list">
        {parts.map((l) => (
          <li key={l.name}>
            <span><Swatch color={l.color} />{l.name}</span>
            <span className="num">{l.percentage}%</span>
            <span className="num muted">{fmt.bytes(l.bytes)}</span>
          </li>
        ))}
      </ul>
      <p className="hint">Snapshot from {new Date(data.lastUpdated).toLocaleDateString()}</p>
    </div>
  );
}
