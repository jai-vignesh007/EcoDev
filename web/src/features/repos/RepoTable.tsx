import { useMemo, useState } from "react";
import * as fmt from "../../lib/format";

export interface RepoRow {
  repo: string;
  primaryLanguage: string | null;
  languages: string[];
  copyOf: string | null; // excluded from code stats as a duplicate
  lines: number | null;
  emissions: number | null; // null = still loading; 0 with runs=0 = no CI
  runs: number | null;
  minutes: number | null;
}

type SortKey = "repo" | "lines" | "emissions" | "runs" | "minutes";

const COLUMNS: { key: SortKey; label: string; numeric?: boolean }[] = [
  { key: "repo", label: "Repository" },
  { key: "lines", label: "Lines", numeric: true },
  { key: "emissions", label: "Emissions", numeric: true },
  { key: "runs", label: "Runs", numeric: true },
  { key: "minutes", label: "CI min", numeric: true },
];

export function RepoTable({ rows, selected, onSelect, language, onClearLanguage }: {
  rows: RepoRow[];
  selected: string | null;
  onSelect: (repo: string) => void;
  language: string | null;
  onClearLanguage: () => void;
}) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "emissions", desc: true });

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = rows.filter((r) =>
      (!q || r.repo.toLowerCase().includes(q)) && (!language || r.languages.includes(language))
    );
    const dir = sort.desc ? -1 : 1;
    return filtered.sort((a, b) => {
      if (sort.key === "repo") return dir * a.repo.localeCompare(b.repo);
      const av = a[sort.key] ?? -1, bv = b[sort.key] ?? -1;
      return dir * (av - bv) || a.repo.localeCompare(b.repo);
    });
  }, [rows, search, language, sort]);

  const maxEmissions = Math.max(0, ...rows.map((r) => r.emissions ?? 0));

  const header = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== "repo" }));

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Repositories</h2>
          <p className="muted small">{visible.length} of {rows.length} shown · click a row for details</p>
        </div>
        <div className="card-actions">
          {language && (
            <button type="button" className="filter-pill" onClick={onClearLanguage} aria-label={`Remove ${language} filter`}>
              {language} <span aria-hidden>×</span>
            </button>
          )}
          <input className="search" type="search" placeholder="Search repos…" value={search}
            onChange={(e) => setSearch(e.target.value)} aria-label="Search repositories" />
        </div>
      </header>

      <div className="table-wrap">
        <table className="repo-table">
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th key={c.key} className={c.numeric ? "num" : ""}
                  aria-sort={sort.key === c.key ? (sort.desc ? "descending" : "ascending") : "none"}>
                  <button type="button" onClick={() => header(c.key)}>
                    {c.label}
                    <span className="sort-arrow" aria-hidden>{sort.key === c.key ? (sort.desc ? "↓" : "↑") : ""}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.repo} className={r.repo === selected ? "active" : ""} onClick={() => onSelect(r.repo)}
                tabIndex={0} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onSelect(r.repo)}>
                <td>
                  <div className="repo-cell">
                    <span className="repo-title">{fmt.repoName(r.repo)}</span>
                    {r.primaryLanguage && <span className="lang-tag">{r.primaryLanguage}</span>}
                    {r.copyOf && (
                      <span className="lang-tag copy-tag" title="Same code as another repo — left out of language and growth stats">
                        copy of {fmt.repoName(r.copyOf)}
                      </span>
                    )}
                  </div>
                </td>
                <td className="num">{r.lines === null ? "—" : fmt.compact(r.lines)}</td>
                <td className="num">
                  {r.emissions === null ? <span className="muted">…</span> : r.runs === 0 ? <span className="muted">no CI</span> : (
                    <div className="bar-cell">
                      <span className="bar-track" aria-hidden>
                        <span className="inline-bar" style={{ width: `${maxEmissions ? Math.max(4, (r.emissions / maxEmissions) * 100) : 0}%` }} />
                      </span>
                      <span>{fmt.grams(r.emissions)}</span>
                    </div>
                  )}
                </td>
                <td className="num">{r.runs === null ? "…" : r.runs ? fmt.number(r.runs, 0) : "—"}</td>
                <td className="num">{r.minutes === null ? "…" : r.minutes ? fmt.number(r.minutes) : "—"}</td>
              </tr>
            ))}
            {!visible.length && (
              <tr><td colSpan={COLUMNS.length} className="muted center">No repositories match.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
