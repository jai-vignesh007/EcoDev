import type { Repo } from "../shared/github";
import type { Snapshot } from "./languages";

/**
 * Repos that are copies of another repo (pushed duplicates, not GitHub forks):
 * identical, non-empty language byte counts. The earliest-created repo of each
 * group is the original; the rest map to it. Copies are left out of code stats
 * so the same code isn't counted twice — their CI emissions are still real.
 */
export function detectCopies(snapshots: Snapshot[], repos: Repo[]): Map<string, string> {
  const created = new Map(repos.map((r) => [r.full_name, r.created_at ?? ""]));
  const groups = new Map<string, string[]>();

  for (const s of snapshots) {
    const entries = Object.entries(s.languages).map(([k, v]) => [k, Number(v)] as const);
    if (!entries.some(([, bytes]) => bytes > 0)) continue; // empty repos aren't copies of each other
    const fingerprint = JSON.stringify(entries.sort(([a], [b]) => a.localeCompare(b)));
    groups.set(fingerprint, [...(groups.get(fingerprint) ?? []), s.repoFullName]);
  }

  const copies = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const [original, ...rest] = group.sort((a, b) =>
      (created.get(a) || "9999").localeCompare(created.get(b) || "9999") || a.localeCompare(b)
    );
    for (const copy of rest) copies.set(copy, original);
  }
  return copies;
}
