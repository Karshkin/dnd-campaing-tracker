import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { AlertCircle, Inbox, LoaderCircle, MoreHorizontal, Search } from "lucide-react";

type Slot = { children?: ReactNode };
type ClassSlot = Slot & { className?: string };
type Tone = "neutral" | "positive" | "warning" | "negative" | "info";

export function EntityGrid({ as: Tag = "ul", className = "", children }: ClassSlot & { as?: "ul" | "ol" | "div" }) {
  return <Tag className={`entity-grid ${className}`}>{children}</Tag>;
}

export function EntityCard({ as: Tag = "li", className = "", children, ...props }: ComponentPropsWithoutRef<"li"> & { as?: "li" | "article" }) {
  return <Tag className={`entity-card ${className}`} {...props}>{children}</Tag>;
}

export function SectionHeading({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return <header className="section-heading">
    <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
    {actions && <div className="section-actions">{actions}</div>}
  </header>;
}

export function SearchBar({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="entity-search">
    <span>{label}</span>
    <span><Search size={16} aria-hidden="true" /><input type="search" value={value}
      onChange={(event) => onChange(event.target.value)} /></span>
  </label>;
}

export function FilterBar({ children }: Slot) {
  return <div className="filter-bar">{children}</div>;
}

export function StatCard({ label, value, tone }: { label: ReactNode; value: ReactNode; tone?: Tone }) {
  return <div className="stat-card" data-tone={tone}><dt>{label}</dt><dd>{value}</dd></div>;
}

export function StatusBadge({ children, tone = "neutral" }: Slot & { tone?: Tone }) {
  return <span className="status-badge" data-tone={tone}>{children}</span>;
}

export function EmptyState({ children, role }: Slot & { role?: "alert" | "status" }) {
  const Icon = role === "alert" ? AlertCircle : role === "status" ? LoaderCircle : Inbox;
  return <div className="view-state" role={role}><Icon size={21} aria-hidden="true" /><div>{children}</div></div>;
}

export function ActionMenu({ label, children }: Slot & { label: string }) {
  return <details className="record-menu">
    <summary><MoreHorizontal size={17} aria-hidden="true" /> {label}</summary>
    <div className="record-menu-actions">{children}</div>
  </details>;
}

export function RecordBrowser({ children, className = "" }: ClassSlot) {
  return <div className={`record-browser ${className}`}>{children}</div>;
}

export function DataTable({ label, children, ...props }: ComponentPropsWithoutRef<"table"> & { label: string }) {
  return <div className="data-table" role="region" tabIndex={0} aria-label={label}>
    <table {...props}>{children}</table>
  </div>;
}

export function matchesSearch(query: string, ...fields: unknown[]) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/);
  const text = fields.filter(Boolean).join(" ").toLocaleLowerCase();
  return words.every((word) => text.includes(word));
}
