/** Typed client for the CloudGuardian API, with an in-memory cache per URL. */

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ??
  "https://i544wkaatf.execute-api.us-east-1.amazonaws.com/prod/";

export type Bucket = "day" | "week" | "month";

export interface Point {
  date: string;
  runs: number;
  completed: number;
  minutes: number;
  emissions_g: number;
}
export type Totals = Omit<Point, "date">;

export interface Timeseries {
  window: { from: string; to: string; tz: string; bucket: Bucket };
  totals: Totals;
  series: Point[];
}
export interface OwnerTimeseries extends Timeseries {
  owner: string;
  repositories: string[];
  /** Totals per repo for the same window (repos without runs are absent). */
  repoTotals?: Record<string, Totals>;
}

export interface RepoLanguages {
  repository: string;
  totalBytes: number;
  languages: { name: string; bytes: number; percentage: number }[];
  lastUpdated: string;
}

export interface LanguageStat {
  name: string;
  bytes: number;
  percentage: number;
  repoCount: number;
  repos?: string[];
}
/** A repo left out of code stats because it duplicates another repo's code. */
export interface CopiedRepo {
  repo: string;
  copyOf: string;
}

export interface OwnerLanguages {
  owner: string;
  totalBytes: number;
  repoCount: number;
  languages: LanguageStat[];
  repos: { repo: string; totalBytes: number; primaryLanguage: string | null; snapshotAt: string }[];
  excludedCopies?: CopiedRepo[];
}

export interface RepoGrowth {
  repo: string;
  lines: number[]; // cumulative net lines, aligned to OwnerGrowth.weeks
  added: number;
  deleted: number;
  current: number;
}
export interface OwnerGrowth {
  owner: string;
  weeks: string[];
  repos: RepoGrowth[];
  pending: string[];
  unavailable: string[];
  excludedCopies?: CopiedRepo[];
}

const cache = new Map<string, Promise<unknown>>();

async function request<T>(path: string): Promise<T> {
  const res = await fetch(BASE + path);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body as T;
}

function get<T>(path: string, { fresh = false } = {}): Promise<T> {
  if (fresh || !cache.has(path)) {
    const p = request<T>(path);
    p.catch(() => cache.delete(path)); // don't cache failures
    cache.set(path, p);
  }
  return cache.get(path) as Promise<T>;
}

const query = (bucket: Bucket, from: string) => new URLSearchParams({ bucket, from }).toString();
const user = (owner: string) => `user/${encodeURIComponent(owner)}`;

export const api = {
  ownerEmissions: (owner: string, bucket: Bucket, from: string) =>
    get<OwnerTimeseries>(`${user(owner)}/emissions?${query(bucket, from)}`),
  repoEmissions: (repo: string, bucket: Bucket, from: string) =>
    get<Timeseries>(`repo/${repo}/emissions?${query(bucket, from)}`),
  repoLanguages: (repo: string) => get<RepoLanguages>(`repo/${repo}/languages`),
  ownerLanguages: (owner: string) => get<OwnerLanguages>(`${user(owner)}/languages`),
  ownerGrowth: (owner: string, fresh = false) => get<OwnerGrowth>(`${user(owner)}/growth`, { fresh }),
};
