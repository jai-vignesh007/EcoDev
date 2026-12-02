import { useEffect, useState } from "react";
import { api, Bucket, OwnerGrowth, Totals } from "../lib/api";
import { useAsync } from "./useAsync";

/** Owner-level emissions timeline. */
export const useOwnerEmissions = (owner: string, bucket: Bucket, from: string) =>
  useAsync(() => api.ownerEmissions(owner, bucket, from), [owner, bucket, from]);

/** Language mix across the owner's repos. */
export const useOwnerLanguages = (owner: string) =>
  useAsync(() => api.ownerLanguages(owner), [owner]);

/**
 * Per-repo growth history. GitHub computes stats lazily, so ask again a few
 * times while some repos are still pending.
 */
export function useOwnerGrowth(owner: string) {
  const [data, setData] = useState<OwnerGrowth | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    const load = async (attempt: number) => {
      try {
        const d = await api.ownerGrowth(owner, attempt > 0);
        if (cancelled) return;
        setData(d);
        if (d.pending.length && attempt < 3) setTimeout(() => !cancelled && load(attempt + 1), 4000);
      } catch (e: any) {
        if (!cancelled) setError(String(e?.message ?? e));
      }
    };
    load(0);
    return () => { cancelled = true; };
  }, [owner]);

  return { data, error, loading: !data && !error };
}

/** Emission totals for each repo, fetched a few at a time. */
export function useRepoTotals(repos: string[] | undefined, from: string) {
  const [totals, setTotals] = useState<Record<string, Totals>>({});
  const key = repos?.join(",") ?? "";

  useEffect(() => {
    if (!repos?.length) return;
    let cancelled = false;
    setTotals({});
    const queue = [...repos];
    const worker = async () => {
      for (let repo = queue.shift(); repo && !cancelled; repo = queue.shift()) {
        try {
          const r = await api.repoEmissions(repo, "month", from);
          if (!cancelled) setTotals((t) => ({ ...t, [repo!]: r.totals }));
        } catch { /* one failing repo shouldn't block the rest */ }
      }
    };
    Promise.all(Array.from({ length: 6 }, worker));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, from]);

  return totals;
}
