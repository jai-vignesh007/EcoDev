import { ReactNode } from "react";

export function Card({ title, subtitle, actions, children, className = "" }: {
  title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p className="muted small">{subtitle}</p>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange, size = "md" }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; size?: "sm" | "md";
}) {
  return (
    <div className={`seg seg-${size}`} role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value}
          className={v === value ? "on" : ""} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export const Skeleton = ({ height, width = "100%" }: { height: number; width?: number | string }) => (
  <div className="skeleton" style={{ height, width }} aria-hidden />
);

export const Empty = ({ height, children }: { height: number; children: ReactNode }) => (
  <div className="empty" style={{ minHeight: height }}>{children}</div>
);

export const ErrorNote = ({ what, error }: { what: string; error: string }) => (
  <div className="error-note" role="alert">Couldn't load {what}: {error}</div>
);

/** Container for custom Recharts tooltips. */
export const TooltipCard = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
  <div className="tip">
    <div className="tip-title">{title}</div>
    {children}
  </div>
);

export const Swatch = ({ color }: { color: string }) => <span className="swatch" style={{ background: color }} />;
