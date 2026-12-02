import { github, sleep } from "../shared/clients";
import { env } from "../shared/config";
import { scanOwnerItems } from "../shared/dynamo";
import { listUserRepos, Repo } from "../shared/github";
import { detectCopies } from "./copies";
import { latestPerRepo } from "./languages";

/** GitHub code_frequency row: [week start (unix s), additions, deletions (<= 0)]. */
type WeekStats = [number, number, number];
type FetchResult = WeekStats[] | "pending" | "unavailable";

const TIME_BUDGET_MS = 22_000; // API Gateway gives up at 29s
const RETRY_DELAY_MS = 2_000;
const CONCURRENCY = 8;

/**
 * GitHub computes repo statistics lazily and answers 202 until they're ready,
 * so keep asking until the deadline.
 */
async function codeFrequency(repo: Repo, deadline: number): Promise<FetchResult> {
  for (;;) {
    try {
      const res = await github().request("GET /repos/{owner}/{repo}/stats/code_frequency", {
        owner: repo.owner.login,
        repo: repo.name,
      });
      if (res.status === 200 && Array.isArray(res.data)) return res.data as WeekStats[];
      if ((res.status as number) === 204) return []; // empty repository
    } catch (err: any) {
      // 422: too many commits for GitHub to compute stats; 403/404: no access
      console.warn(`code_frequency unavailable for ${repo.full_name} (HTTP ${err?.status})`);
      return "unavailable";
    }
    if (Date.now() + RETRY_DELAY_MS + 500 > deadline) return "pending";
    await sleep(RETRY_DELAY_MS);
  }
}

/** Run `fn` over `items` with at most `limit` in flight. */
async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: limit }, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) await fn(item);
  }));
}

/** Weekly cumulative net lines (additions − deletions) for every repo, on one shared axis. */
export async function ownerGrowth(owner: string) {
  const deadline = Date.now() + TIME_BUDGET_MS;
  const [allRepos, snapshotItems] = await Promise.all([
    listUserRepos(owner),
    scanOwnerItems(env.languageTable(), owner),
  ]);
  const copies = detectCopies(latestPerRepo(snapshotItems), allRepos);
  const repos = allRepos.filter((r) => !copies.has(r.full_name));

  const histories: { repo: string; weeks: WeekStats[] }[] = [];
  const pending: string[] = [];
  const unavailable: string[] = [];

  await mapPool(repos, CONCURRENCY, async (repo) => {
    const result = await codeFrequency(repo, deadline);
    if (result === "pending") pending.push(repo.full_name);
    else if (result === "unavailable") unavailable.push(repo.full_name);
    else if (result.length) histories.push({ repo: repo.full_name, weeks: result });
  });

  const axis = [...new Set(histories.flatMap((h) => h.weeks.map(([week]) => week)))].sort((a, b) => a - b);

  const series = histories
    .map(({ repo, weeks }) => {
      const byWeek = new Map(weeks.map((w) => [w[0], w]));
      let lines = 0, added = 0, deleted = 0;
      const cumulative = axis.map((week) => {
        const w = byWeek.get(week);
        if (w) {
          lines += w[1] + w[2];
          added += w[1];
          deleted -= w[2];
        }
        return Math.max(lines, 0);
      });
      return { repo, lines: cumulative, added, deleted, current: cumulative[cumulative.length - 1] ?? 0 };
    })
    .sort((a, b) => b.current - a.current);

  return {
    owner,
    weeks: axis.map((t) => new Date(t * 1000).toISOString().slice(0, 10)),
    repos: series,
    pending,
    unavailable,
    excludedCopies: [...copies].map(([repo, copyOf]) => ({ repo, copyOf })),
    notes: ["Lines = cumulative additions minus deletions per week, from GitHub code_frequency stats."],
  };
}
