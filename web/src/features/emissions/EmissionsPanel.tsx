import { useMemo, useState } from "react";
import { Bar, BarChart, Brush, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Point } from "../../lib/api";
import * as fmt from "../../lib/format";
import { usePalette } from "../../hooks/useTheme";
import { Card, Empty, ErrorNote, Segmented, Skeleton, Swatch, TooltipCard } from "../../components/ui";

type Metric = "emissions_g" | "minutes" | "runs";

const METRICS: [Metric, string][] = [["emissions_g", "Emissions"], ["minutes", "CI minutes"], ["runs", "Runs"]];
const AXIS_FORMAT: Record<Metric, (v: number) => string> = {
  emissions_g: (v) => `${fmt.compact(v)} g`,
  minutes: (v) => `${fmt.compact(v)}m`,
  runs: (v) => fmt.compact(v),
};

export function EmissionsPanel({ series, loading, error, window, height = 300, compact = false }: {
  series: Point[];
  loading: boolean;
  error?: string | null;
  window?: string;
  height?: number;
  compact?: boolean;
}) {
  const p = usePalette();
  const [metric, setMetric] = useState<Metric>("emissions_g");

  const peak = useMemo(
    () => series.reduce<Point | null>((best, pt) => (!best || pt[metric] > best[metric] ? pt : best), null),
    [series, metric]
  );
  const hasData = series.some((pt) => pt.runs > 0);

  const chart = loading ? <Skeleton height={height} /> : error ? <ErrorNote what="emissions" error={error} /> : !hasData ? (
    <Empty height={height}>No workflow runs in this range</Empty>
  ) : (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap={2}>
        <CartesianGrid vertical={false} stroke={p.grid} />
        <XAxis dataKey="date" tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={{ stroke: p.grid }} minTickGap={24} />
        <YAxis tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={false} width={52} tickFormatter={AXIS_FORMAT[metric]} />
        <Tooltip cursor={{ fill: p.cursor }} content={<PointTip metric={metric} color={p.primary} />} />
        <Bar dataKey={metric} fill={p.primary} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
        {!compact && series.length > 20 && (
          <Brush key={series.length} dataKey="date" height={26} stroke={p.primary} fill={p.surface}
            travellerWidth={8} tickFormatter={() => ""} />
        )}
      </BarChart>
    </ResponsiveContainer>
  );

  if (compact) return chart;

  return (
    <Card
      title="Emissions over time"
      subtitle={
        hasData && peak
          ? `Peak ${peak.date}: ${metric === "emissions_g" ? fmt.grams(peak.emissions_g) : fmt.number(peak[metric])} ${metric === "minutes" ? "min" : metric === "runs" ? "runs" : ""} · ${window ?? ""}`
          : window
      }
      actions={<Segmented label="Metric" value={metric} options={METRICS} onChange={setMetric} size="sm" />}
    >
      {chart}
      {hasData && series.length > 20 && <p className="hint">Drag the handles below the chart to zoom.</p>}
    </Card>
  );
}

function PointTip({ active, payload, metric, color }: {
  active?: boolean; payload?: { payload: Point }[]; metric: Metric; color: string;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const rows: [Metric, string][] = [
    ["emissions_g", `${fmt.grams(d.emissions_g)} CO₂e`],
    ["minutes", `${fmt.number(d.minutes)} CI min`],
    ["runs", fmt.plural(d.runs, "run")],
  ];
  return (
    <TooltipCard title={d.date}>
      {rows.map(([m, text]) => (
        <div key={m} className={m === metric ? "tip-row strong" : "tip-row muted"}>
          <span>{m === metric && <Swatch color={color} />}{text}</span>
        </div>
      ))}
    </TooltipCard>
  );
}
