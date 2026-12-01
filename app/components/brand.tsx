import Link from "next/link";

// DigitalRYZE building blocks (matching digitalryze.com), shared by every page.
// Styles live in app/brand.css. No hooks: usable in server and client components.

const Arrow = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 17 17 7" /><path d="M8 7h9v9" />
  </svg>
);

type PillProps = {
  children: React.ReactNode;
  variant?: "primary" | "secondary" | "ghost";
  arrow?: boolean;
  size?: "md" | "sm";
  className?: string;
} & ({ href: string; onClick?: never; type?: never; disabled?: never } | { href?: undefined; onClick?: () => void; type?: "button" | "submit"; disabled?: boolean });

// Pill button: primary = blue gradient + white circle with a blue ↗; secondary = white + black
// circle with a white ↗; ghost = outline for dark backgrounds.
export function PillButton(props: PillProps) {
  const { children, variant = "primary", arrow = variant !== "ghost", size = "md", className = "" } = props;
  const cls = `rz-pill rz-pill-${variant} rz-pill-${size}${arrow ? " has-arrow" : ""} ${className}`.trim();
  const inner = <>{<span className="rz-pill-label">{children}</span>}{arrow && <span className="rz-pill-arrow"><Arrow /></span>}</>;
  if (props.href !== undefined) return <Link href={props.href} className={cls}>{inner}</Link>;
  return <button type={props.type ?? "button"} className={cls} onClick={props.onClick} disabled={props.disabled}>{inner}</button>;
}

// Small pill label above a section title ("The Problems We Solve" on the site).
export function EyebrowBadge({ children, dark = false }: { children: React.ReactNode; dark?: boolean }) {
  return <span className={`rz-eyebrow${dark ? " rz-eyebrow-dark" : ""}`}>{children}</span>;
}

// Status pill with a coloured dot ("★★★★★ Rated 5.0 Worldwide" style).
export function StatusPill({ children, dot = "var(--rz-orange)" }: { children: React.ReactNode; dot?: string }) {
  return <span className="rz-status"><span className="rz-status-dot" style={{ background: dot }} aria-hidden="true" />{children}</span>;
}

// Dark card with the site's soft indigo / purple / orange glow.
export function DarkGlowCard({ children, className = "", as: Tag = "section", ...rest }: { children: React.ReactNode; className?: string; as?: "section" | "div" | "article" } & React.HTMLAttributes<HTMLElement>) {
  return <Tag className={`rz-dark-card ${className}`.trim()} {...rest}>{children}</Tag>;
}

// Pastel feature card with a white inner card holding the number.
export function PastelStatCard({ tone, title, definition, label = "This snapshot", value, extra }: {
  tone: "periwinkle" | "mustard" | "sage"; title: string; definition: string; label?: string; value: React.ReactNode; extra?: React.ReactNode;
}) {
  return (
    <article className={`rz-pastel rz-pastel-${tone}`}>
      <h3>{title}</h3>
      {definition && <p>{definition}</p>}
      <div className="rz-pastel-inner">
        {label && <span className="rz-pastel-label">{label}</span>}
        <span className="rz-pastel-value">{value}</span>
        {extra}
      </div>
    </article>
  );
}

// 20-segment meter for a 0-100 score; segments fill in on load.
export function SegmentMeter({ value, segments = 20, label }: { value: number; segments?: number; label: string }) {
  const filled = Math.round((Math.max(0, Math.min(100, value)) / 100) * segments);
  return (
    <div className="rz-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={label}>
      {Array.from({ length: segments }, (_, i) => (
        <span key={i} className={i < filled ? "is-on" : ""} style={{ animationDelay: `${i * 30}ms` }} />
      ))}
    </div>
  );
}

// One row of a distribution: tinted icon tile, name, share and count, and an 8px bar.
export function ProgressRow({ name, icon, color, share, count, available = true }: {
  name: string; icon: React.ReactNode; color: string; share: number; count: number | string; available?: boolean;
}) {
  return (
    <li className="rz-progress" style={{ ["--rz-row" as string]: color }}>
      <span className="rz-progress-icon" aria-hidden="true">{icon}</span>
      <span className="rz-progress-name">{name}</span>
      <span className="rz-progress-share">{available ? `${(share * 100).toFixed(1).replace(/\.0$/, "")}%` : "n/a"}</span>
      <span className="rz-progress-count">{available ? count : "–"}</span>
      <span className="rz-progress-bar" aria-hidden="true"><span style={{ width: `${available ? Math.max(share * 100, share ? 2 : 0) : 0}%` }} /></span>
    </li>
  );
}

// Dark pill track with links; the active one is a lighter dark pill.
export function SegmentedTabs({ items, label }: { items: { href: string; label: React.ReactNode; active: boolean }[]; label: string }) {
  return (
    <nav className="rz-tabs" aria-label={label}>
      {items.map((t, i) => <Link key={i} href={t.href} scroll={false} aria-current={t.active ? "true" : undefined}>{t.label}</Link>)}
    </nav>
  );
}

// Green tick in a white circle (the site's success check).
export const Tick = () => (
  <span className="rz-tick" aria-hidden="true">
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
  </span>
);
