import { useCallback, useMemo, useState } from "react";
import { Bucket, Totals } from "./lib/api";
import { MODEL_NOTE } from "./lib/carbon";
import { RANGES, Range, rangeStart, trimLeadingEmpty } from "./lib/range";
import { useOwnerEmissions, useOwnerGrowth, useOwnerLanguages, useRepoTotals } from "./hooks/useOwnerData";
import { useUrlState } from "./hooks/useUrlState";
import { Header } from "./components/Header";
import { ErrorNote, Segmented } from "./components/ui";
import { HeroStats } from "./features/overview/HeroStats";
import { EmissionsPanel } from "./features/emissions/EmissionsPanel";
import { GrowthPanel } from "./features/growth/GrowthPanel";
import { LanguagePanel } from "./features/languages/LanguagePanel";
import { RepoRow, RepoTable } from "./features/repos/RepoTable";
import { RepoDrawer } from "./features/repos/RepoDrawer";

const DEFAULT_OWNER = (import.meta.env.VITE_DEFAULT_OWNER as string | undefined) ?? "jai-vignesh007";
const BUCKETS = [["day", "Day"], ["week", "Week"], ["month", "Month"]] as const;

export default function App() {
  const [owner, setOwner] = useUrlState("user", DEFAULT_OWNER);
  const [range, setRange] = useUrlState<Range>("range", "all", ["12m", "2y", "all"]);
  const [bucket, setBucket] = useUrlState<Bucket>("by", "month", ["day", "week", "month"]);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [language, setLanguage] = useState<string | null>(null);
  const from = rangeStart(range);

  const emissions = useOwnerEmissions(owner, bucket, from);
  const languages = useOwnerLanguages(owner);
  const growth = useOwnerGrowth(owner);
  // Newer APIs return per-repo totals with the owner timeline; older ones need a request per repo.
  const fetchedTotals = useRepoTotals(emissions.data && !emissions.data.repoTotals ? emissions.data.repositories : undefined, from);
  const repoTotals = useMemo<Record<string, Totals>>(() => {
    const embedded = emissions.data?.repoTotals;
    if (!embedded) return fetchedTotals;
    const empty: Totals = { runs: 0, completed: 0, minutes: 0, emissions_g: 0 };
    return Object.fromEntries((emissions.data?.repositories ?? []).map((r) => [r, embedded[r] ?? empty]));
  }, [emissions.data, fetchedTotals]);

  const changeOwner = (next: string) => {
    setSelectedRepo(null);
    setLanguage(null);
    setOwner(next);
  };
  const closeDrawer = useCallback(() => setSelectedRepo(null), []);

  const rows = useMemo<RepoRow[]>(() => {
    const repos = emissions.data?.repositories ?? [];
    const meta = new Map(languages.data?.repos.map((r) => [r.repo, r]));
    const langsByRepo = new Map<string, string[]>();
    for (const l of languages.data?.languages ?? []) {
      for (const repo of l.repos ?? []) langsByRepo.set(repo, [...(langsByRepo.get(repo) ?? []), l.name]);
    }
    const lines = new Map(growth.data?.repos.map((r) => [r.repo, r.current]));
    const copyOf = new Map(
      [...(languages.data?.excludedCopies ?? []), ...(growth.data?.excludedCopies ?? [])].map((c) => [c.repo, c.copyOf])
    );
    return repos.map((repo) => {
      const t = repoTotals[repo];
      return {
        repo,
        primaryLanguage: meta.get(repo)?.primaryLanguage ?? null,
        languages: langsByRepo.get(repo) ?? [],
        copyOf: copyOf.get(repo) ?? null,
        lines: growth.data && !copyOf.has(repo) ? lines.get(repo) ?? 0 : null,
        emissions: t ? t.emissions_g : null,
        runs: t ? t.runs : null,
        minutes: t ? t.minutes : null,
      };
    });
  }, [emissions.data, languages.data, growth.data, repoTotals]);

  const series = emissions.data ? trimLeadingEmpty(emissions.data.series, range) : [];
  const loadedTotals = Object.values(repoTotals);
  const window = emissions.data && series.length
    ? `${series[0].date} → ${series[series.length - 1].date}`
    : undefined;

  return (
    <div className="shell">
      <Header owner={owner} onOwnerChange={changeOwner} />

      <div className="toolbar">
        <div className="toolbar-group">
          <span className="toolbar-label">Range</span>
          <Segmented label="Range" value={range} options={RANGES} onChange={setRange} />
        </div>
        <div className="toolbar-group">
          <span className="toolbar-label">Group by</span>
          <Segmented label="Group by" value={bucket} options={BUCKETS} onChange={setBucket} />
        </div>
      </div>

      <main className="content">
        {emissions.error && <ErrorNote what={`data for ${owner}`} error={emissions.error} />}

        <HeroStats
          totals={emissions.data?.totals ?? null}
          series={series}
          repoCount={emissions.data?.repositories.length ?? null}
          activeRepoCount={loadedTotals.length ? loadedTotals.filter((t) => t.runs > 0).length : null}
        />

        <EmissionsPanel series={series} loading={emissions.loading && !emissions.data} window={window} />

        <div className="grid-2">
          <GrowthPanel data={growth.data} error={growth.error} from={from} onSelectRepo={setSelectedRepo} />
          <LanguagePanel data={languages.data} error={languages.error} selected={language} onSelect={setLanguage} />
        </div>

        <RepoTable rows={rows} selected={selectedRepo} onSelect={setSelectedRepo}
          language={language} onClearLanguage={() => setLanguage(null)} />

        <footer className="footer">{MODEL_NOTE}</footer>
      </main>

      <RepoDrawer repo={selectedRepo} bucket={bucket} range={range} from={from}
        growth={growth.data} onClose={closeDrawer} />
    </div>
  );
}
