import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from "react";

export type ThemeMode = "system" | "light" | "dark";
type Resolved = "light" | "dark";

/** Chart colors. SVG attributes can't reliably read CSS variables, so charts take hex from here. */
export interface ChartPalette {
  /** Categorical slots, fixed order (validated reference palette). */
  categorical: string[];
  primary: string;
  grid: string;
  axis: string;
  text: string;
  surface: string;
  cursor: string;
}

const PALETTES: Record<Resolved, ChartPalette> = {
  light: {
    categorical: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
    primary: "#257de0", grid: "#eceeea", axis: "#6b6f68", text: "#191b18", surface: "#ffffff", cursor: "rgba(20,30,20,0.05)",
  },
  dark: {
    categorical: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
    primary: "#338ced", grid: "#2a2d29", axis: "#9a9e97", text: "#eef0ec", surface: "#181a17", cursor: "rgba(255,255,255,0.06)",
  },
};

interface ThemeValue {
  mode: ThemeMode;
  setMode: (m: ThemeMode) => void;
  resolved: Resolved;
  palette: ChartPalette;
}

const ThemeContext = createContext<ThemeValue | null>(null);
const STORAGE_KEY = "ecodev-theme";

function readStoredMode(): ThemeMode {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readStoredMode);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const resolved: Resolved = mode === "system" ? (systemDark ? "dark" : "light") : mode;

  useEffect(() => {
    document.documentElement.dataset.theme = resolved;
  }, [resolved]);

  const value = useMemo<ThemeValue>(() => ({
    mode,
    resolved,
    palette: PALETTES[resolved],
    setMode: (m) => {
      setModeState(m);
      try { localStorage.setItem(STORAGE_KEY, m); } catch { /* private mode */ }
    },
  }), [mode, resolved]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside <ThemeProvider>");
  return ctx;
}

export const usePalette = () => useTheme().palette;
