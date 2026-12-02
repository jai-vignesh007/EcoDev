import { FormEvent, useEffect, useState } from "react";
import { ThemeMode, useTheme } from "../hooks/useTheme";

const THEME_OPTIONS: [ThemeMode, string, string][] = [
  ["light", "☀︎", "Light theme"],
  ["system", "◐", "Match system theme"],
  ["dark", "☾", "Dark theme"],
];

export function Header({ owner, onOwnerChange }: { owner: string; onOwnerChange: (o: string) => void }) {
  const { mode, setMode } = useTheme();
  const [draft, setDraft] = useState(owner);
  useEffect(() => setDraft(owner), [owner]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = draft.trim();
    if (next && next !== owner) onOwnerChange(next);
  };

  return (
    <header className="topbar">
      <div className="brand">
        <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden>
          <path d="M16 3c7 5 10 10 10 15a10 10 0 0 1-20 0C6 13 9 8 16 3Z" fill="currentColor" opacity=".18" />
          <path d="M16 7c4.5 3.6 6.5 7.3 6.5 11a6.5 6.5 0 0 1-13 0c0-3.7 2-7.4 6.5-11Z" fill="currentColor" />
          <path d="M16 12v14" stroke="var(--surface)" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        <div>
          <h1>EcoDev</h1>
          <p>The carbon footprint of your CI</p>
        </div>
      </div>

      <form className="owner-search" onSubmit={submit} role="search">
        <img src={`https://github.com/${encodeURIComponent(owner)}.png?size=64`} alt="" className="avatar" />
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label="GitHub username"
          placeholder="GitHub username"
          spellCheck={false}
        />
        <button type="submit" className="btn-primary">View</button>
      </form>

      <div className="theme-toggle" role="radiogroup" aria-label="Theme">
        {THEME_OPTIONS.map(([m, icon, label]) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} aria-label={label} title={label}
            className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
            {icon}
          </button>
        ))}
      </div>
    </header>
  );
}
