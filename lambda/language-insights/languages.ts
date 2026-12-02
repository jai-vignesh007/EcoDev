import { env } from "../shared/config";
import { scanOwnerItems } from "../shared/dynamo";
import { listUserRepos } from "../shared/github";
import { detectCopies } from "./copies";

export interface Snapshot {
  repoFullName: string;
  timestamp: string;
  languages: Record<string, number>;
  totalBytes: number;
}

/** Newest snapshot per repository. */
export function latestPerRepo(items: Record<string, any>[]): Snapshot[] {
  const latest = new Map<string, Snapshot>();
  for (const it of items) {
    const prev = latest.get(it.repoFullName);
    if (!prev || String(it.timestamp) > prev.timestamp) {
      latest.set(it.repoFullName, {
        repoFullName: it.repoFullName,
        timestamp: String(it.timestamp),
        languages: it.languages ?? {},
        totalBytes: Number(it.totalBytes ?? 0),
      });
    }
  }
  return [...latest.values()];
}

/** Language "diaspora": how much of each language, and in how many repos. */
export async function ownerLanguages(owner: string) {
  const [items, repoList] = await Promise.all([scanOwnerItems(env.languageTable(), owner), listUserRepos(owner)]);
  const all = latestPerRepo(items);
  const copies = detectCopies(all, repoList);
  const snapshots = all.filter((s) => !copies.has(s.repoFullName));

  const byLanguage = new Map<string, { bytes: number; repos: string[] }>();
  const repos = snapshots.map((s) => {
    const ranked = Object.entries(s.languages)
      .map(([name, bytes]) => ({ name, bytes: Number(bytes) }))
      .sort((a, b) => b.bytes - a.bytes);
    for (const { name, bytes } of ranked) {
      const entry = byLanguage.get(name) ?? { bytes: 0, repos: [] };
      entry.bytes += bytes;
      entry.repos.push(s.repoFullName);
      byLanguage.set(name, entry);
    }
    return {
      repo: s.repoFullName,
      totalBytes: s.totalBytes,
      primaryLanguage: ranked[0]?.name ?? null,
      snapshotAt: s.timestamp,
    };
  });

  const totalBytes = [...byLanguage.values()].reduce((sum, l) => sum + l.bytes, 0);
  const languages = [...byLanguage.entries()]
    .map(([name, l]) => ({
      name,
      bytes: l.bytes,
      percentage: totalBytes ? +((l.bytes / totalBytes) * 100).toFixed(2) : 0,
      repoCount: l.repos.length,
      repos: l.repos.sort(),
    }))
    .sort((a, b) => b.bytes - a.bytes);

  return {
    owner,
    totalBytes,
    repoCount: repos.length,
    languages,
    repos: repos.sort((a, b) => b.totalBytes - a.totalBytes),
    excludedCopies: [...copies].map(([repo, copyOf]) => ({ repo, copyOf })),
  };
}
