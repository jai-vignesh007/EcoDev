export const grams = (g: number) =>
  g >= 1000 ? `${(g / 1000).toFixed(2)} kg` : `${g.toFixed(g < 10 ? 2 : 1)} g`;

export const number = (n: number, digits = 1) => n.toLocaleString(undefined, { maximumFractionDigits: digits });

export const compact = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M`
    : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`
      : Number.isInteger(n) ? String(n)
        : String(+n.toFixed(n < 1 ? 2 : 1)); // keep small fractions (e.g. 0.05 g axis ticks) readable

export const bytes = (b: number) =>
  b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b >= 1e3 ? `${(b / 1e3).toFixed(1)} KB` : `${b} B`;

export const repoName = (full: string) => full.split("/")[1] ?? full;

export const plural = (n: number, word: string) => `${number(n, 0)} ${word}${n === 1 ? "" : "s"}`;
