import { Area, AreaChart, ResponsiveContainer } from "recharts";
import { Point, Totals } from "../../lib/api";
import { carbonEquivalents } from "../../lib/carbon";
import * as fmt from "../../lib/format";
import { useCountUp } from "../../hooks/useCountUp";
import { usePalette } from "../../hooks/useTheme";
import { Skeleton } from "../../components/ui";

interface Props {
  totals: Totals | null;
  series: Point[];
  repoCount: number | null;
  activeRepoCount: number | null;
}

export function HeroStats({ totals, series, repoCount, activeRepoCount }: Props) {
  const grams = useCountUp(totals?.emissions_g ?? 0);
  const eq = carbonEquivalents(totals?.emissions_g ?? 0);

  return (
    <section className="hero">
      <div className="hero-main card">
        <span className="eyebrow">Total CI emissions</span>
        {totals ? (
          <>
            <div className="hero-value">
              {fmt.grams(grams).split(" ")[0]}
              <span className="hero-unit">{fmt.grams(grams).split(" ")[1]} CO₂e</span>
            </div>
            <div className="equivalents">
              <span><b>≈ {fmt.number(eq.carMiles, 2)}</b> miles driven by car</span>
              <span><b>≈ {fmt.number(eq.ledHours, 0)}</b> hours of an LED bulb</span>
            </div>
          </>
        ) : <Skeleton height={86} width="70%" />}
      </div>

      <StatCard label="Workflow runs" value={totals?.runs} series={series} dataKey="runs"
        sub={totals ? `${fmt.number(totals.completed, 0)} completed` : ""} />
      <StatCard label="CI minutes" value={totals?.minutes} series={series} dataKey="minutes" sub="runner time" />
      <StatCard label="Repositories" value={repoCount ?? undefined}
        sub={activeRepoCount === null ? "public" : `${activeRepoCount} with CI activity`} />
    </section>
  );
}

function StatCard({ label, value, sub, series, dataKey }: {
  label: string; value?: number; sub: string; series?: Point[]; dataKey?: keyof Point;
}) {
  const p = usePalette();
  const animated = useCountUp(value ?? 0);
  return (
    <div className="stat card">
      <span className="eyebrow">{label}</span>
      {value === undefined ? <Skeleton height={34} width="50%" /> : <div className="stat-value">{fmt.number(animated, 1)}</div>}
      <span className="muted small">{sub}</span>
      {series && dataKey && series.length > 1 && (
        <div className="sparkline" aria-hidden>
          <ResponsiveContainer width="100%" height={36}>
            <AreaChart data={series} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id={`spark-${dataKey}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={p.primary} stopOpacity={0.35} />
                  <stop offset="100%" stopColor={p.primary} stopOpacity={0} />
                </linearGradient>
              </defs>
              <Area type="monotone" dataKey={dataKey} stroke={p.primary} strokeWidth={1.5}
                fill={`url(#spark-${dataKey})`} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
