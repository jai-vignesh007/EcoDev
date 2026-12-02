import { useCallback, useState } from "react";

/** A string state mirrored into the page's query string (?key=value), so views are shareable. */
export function useUrlState<T extends string>(key: string, fallback: T, allowed?: readonly T[]) {
  const read = (): T => {
    const v = new URLSearchParams(window.location.search).get(key) as T | null;
    return v && (!allowed || allowed.includes(v)) ? v : fallback;
  };
  const [value, setValue] = useState<T>(read);

  const update = useCallback((next: T) => {
    setValue(next);
    const params = new URLSearchParams(window.location.search);
    next === fallback ? params.delete(key) : params.set(key, next);
    const qs = params.toString();
    window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
  }, [key, fallback]);

  return [value, update] as const;
}
