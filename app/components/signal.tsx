import Link from "next/link";

// "Signal Room" building blocks, shared by every page. Styles: app/signal.css.
// No hooks, so they work in server and client components.

export function Card({ children, tone = "white", className = "", as: Tag = "section", ...rest }: {
  children: React.ReactNode; tone?: "white" | "dark" | "muted"; className?: string; as?: "section" | "div" | "article";
} & React.HTMLAttributes<HTMLElement>) {
  return <Tag className={`sr-card sr-card-${tone} ${className}`.trim()} {...rest}>{children}</Tag>;
}

export function Badge({ children, tone = "accent" }: { children: React.ReactNode; tone?: "accent" | "ink" | "muted" }) {
  return <span className={`sr-badge sr-badge-${tone}`}>{children}</span>;
}

// One stat: mono label, big number, one-line definition.
export function StatBlock({ label, value, definition, extra }: { label: string; value: React.ReactNode; definition: string; extra?: React.ReactNode }) {
  return (
    <div className="sr-stat">
      <span className="sr-mono-label">{label}</span>
      <span className="sr-stat-value">{value}{extra}</span>
      <p className="sr-stat-def">{definition}</p>
    </div>
  );
}

// 20-segment meter: filled segments = score ÷ 5, with Low / Fair / Good / Strong underneath.
export function SegmentMeter({ value, label }: { value: number; label: string }) {
  const filled = Math.round(Math.max(0, Math.min(100, value)) / 5);
  return (
    <div className="sr-meter-wrap">
      <div className="sr-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={label}>
        {Array.from({ length: 20 }, (_, i) => <span key={i} className={i < filled ? "is-on" : ""} style={{ animationDelay: `${i * 25}ms` }} />)}
      </div>
      <div className="sr-meter-scale" aria-hidden="true"><span>Low</span><span>Fair</span><span>Good</span><span>Strong</span></div>
    </div>
  );
}

// One 44px bar split by each part's share, 3px gaps, rounded ends.
export function StackedBar({ parts, label }: { parts: { key: string; value: number; color: string; name: string }[]; label: string }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <div className="sr-stacked" role="img" aria-label={label}>
      {total === 0 ? <span className="sr-stacked-empty" /> : parts.filter((p) => p.value > 0).map((p) => (
        <span key={p.key} style={{ flexGrow: p.value, background: p.color }} title={`${p.name}: ${Math.round((p.value / total) * 100)}%`} />
      ))}
    </div>
  );
}

// Pill toggle on the muted panel colour; the active item is a dark pill. Links or buttons.
export function PillToggle({ items, label }: {
  label: string;
  items: ({ key: string; label: React.ReactNode; active: boolean } & ({ href: string; onClick?: never } | { href?: undefined; onClick: () => void }))[];
}) {
  return (
    <div className="sr-toggle" role="group" aria-label={label}>
      {items.map((it) => it.href !== undefined
        ? <Link key={it.key} href={it.href} scroll={false} aria-current={it.active ? "true" : undefined}>{it.label}</Link>
        : <button key={it.key} type="button" aria-pressed={it.active} onClick={it.onClick}>{it.label}</button>)}
    </div>
  );
}

// A recommendation: mono index and tag, title, description, and an underlined action link.
export function ActionCard({ index, tag, title, body, action }: { index: number; tag: string; title: string; body: string; action: React.ReactNode }) {
  return (
    <article className="sr-action">
      <div className="sr-action-meta"><span>{String(index).padStart(2, "0")}</span><span className="sr-action-tag">{tag}</span></div>
      <h3>{title}</h3>
      <p>{body}</p>
      {action}
    </article>
  );
}
