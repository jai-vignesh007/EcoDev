import { useMemo, useState } from "react";
import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { LanguageStat, OwnerLanguages } from "../../lib/api";
import * as fmt from "../../lib/format";
import { usePalette } from "../../hooks/useTheme";
import { Card, ErrorNote, Segmented, Skeleton, TooltipCard } from "../../components/ui";

type Measure = "repos" | "share";
type Row = LanguageStat & { value: number; isOther?: boolean };

const TOP_N = 12;
const EXCLUDED_FROM_SHARE = new Set(["Jupyter Notebook"]);

export function LanguagePanel({ data, error, selected, onSelect }: {
  data: OwnerLanguages | null;
  error: string | null;
  selected: string | null;
  onSelect: (language: string | null) => void;
}) {
  const p = usePalette();
  const [measure, setMeasure] = useState<Measure>("repos");
  const canFilter = !!data?.languages[0]?.repos;

  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    // Share of code: drop notebook formats (their bytes are mostly embedded outputs)
    // and re-normalise the rest to 100%.
    const counted = measure === "share" ? data.languages.filter((l) => !EXCLUDED_FROM_SHARE.has(l.name)) : data.languages;
    const countedBytes = counted.reduce((s, l) => s + l.bytes, 0);
    const pool = measure === "share"
      ? counted.map((l) => ({ ...l, percentage: countedBytes ? +((l.bytes / countedBytes) * 100).toFixed(2) : 0 }))
      : counted;
    const sorted = [...pool].sort((a, b) =>
      measure === "repos" ? b.repoCount - a.repoCount || b.bytes - a.bytes : b.bytes - a.bytes
    );
    const top: Row[] = sorted.slice(0, TOP_N).map((l) => ({ ...l, value: measure === "repos" ? l.repoCount : l.percentage }));
    const rest = sorted.slice(TOP_N);
    if (measure === "share" && rest.length) {
      const pct = +rest.reduce((s, l) => s + l.percentage, 0).toFixed(2);
      top.push({ name: `Other (${rest.length})`, bytes: rest.reduce((s, l) => s + l.bytes, 0),
        percentage: pct, repoCount: 0, value: pct, isOther: true });
    }
    return top;
  }, [data, measure]);

  const excluded = data?.languages.filter((l) => EXCLUDED_FROM_SHARE.has(l.name)) ?? [];

  return (
    <Card
      title="Language diaspora"
      subtitle={data ? `${data.languages.length} languages across ${data.repoCount} repos · ${fmt.bytes(data.totalBytes)}` : " "}
      actions={<Segmented label="Measure" value={measure} onChange={setMeasure} size="sm"
        options={[["repos", "Repos using it"], ["share", "Share of code"]]} />}
    >
      {error ? <ErrorNote what="languages" error={error} /> : !data ? <Skeleton height={340} /> : (
        <ResponsiveContainer width="100%" height={rows.length * 28 + 8}>
          <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 72, bottom: 0, left: 0 }} barCategoryGap={4}
            onClick={(e: any) => {
              const row: Row | undefined = e?.activePayload?.[0]?.payload;
              if (canFilter && row && !row.isOther) onSelect(row.name === selected ? null : row.name);
            }}>
            <XAxis type="number" hide domain={[0, "dataMax"]} />
            <YAxis type="category" dataKey="name" width={128} tickLine={false} axisLine={false}
              tick={{ fill: p.text, fontSize: 12 }} />
            <Tooltip cursor={{ fill: p.cursor }} content={<LanguageTip canFilter={canFilter} />} />
            <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={18} isAnimationActive={false}
              style={{ cursor: canFilter ? "pointer" : "default" }}>
              {rows.map((r) => (
                <Cell key={r.name} fill={r.isOther ? p.axis : p.primary}
                  fillOpacity={selected && r.name !== selected ? 0.3 : 1} />
              ))}
              <LabelList dataKey="value" position="right" style={{ fill: p.axis, fontSize: 12 }}
                formatter={(v: number) => (measure === "repos" ? fmt.plural(v, "repo") : `${v}%`)} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      )}
      {data && (
        <p className="hint">
          {canFilter ? "Click a language to filter the repository table. " : ""}
          {!!data.excludedCopies?.length &&
            `Copies excluded: ${data.excludedCopies.map((c) => `${fmt.repoName(c.repo)} (of ${fmt.repoName(c.copyOf)})`).join(", ")}. `}
          {measure === "share" && excluded.length > 0 &&
            `Excludes ${excluded.map((l) => `${l.name} (${fmt.bytes(l.bytes)})`).join(", ")} — notebooks embed their outputs, which would swamp real source code.`}
        </p>
      )}
    </Card>
  );
}

function LanguageTip({ active, payload, canFilter }: { active?: boolean; payload?: { payload: Row }[]; canFilter: boolean }) {
  if (!active || !payload?.length) return null;
  const l = payload[0].payload;
  return (
    <TooltipCard title={l.name}>
      <div className="tip-row"><span>{l.percentage}% of code</span><span className="num">{fmt.bytes(l.bytes)}</span></div>
      {!l.isOther && <div className="tip-row muted"><span>Used in {fmt.plural(l.repoCount, "repo")}</span></div>}
      {canFilter && !l.isOther && <div className="tip-row muted small"><span>Click to filter repos</span></div>}
    </TooltipCard>
  );
}
