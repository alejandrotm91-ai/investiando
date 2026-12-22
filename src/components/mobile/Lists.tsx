import React, { useRef, useState } from "react";
import { ChevronDown, Layers, Trash2 } from "lucide-react";

// Piezas de lista para el teléfono (< 768 px): fila de un valor, fichas deslizables, orden y deslizar para
// borrar. Estilos en src/mobile.css (prefijo mr-, mc-).

export type Lang = "EN" | "ES";
export type Tone = "up" | "down" | "flat";
export const toneOf = (v: number | null | undefined): Tone => (typeof v !== "number" || Math.abs(v) < 0.005 ? "flat" : v > 0 ? "up" : "down");

/** Importe corto: 116.429,07 → $116,429; desde un millón, $1.24M; miles de millones, $301.3B (o "mil M"). */
export function money(v: number, opts: { cents?: boolean; sign?: boolean } = {}): string {
  const a = Math.abs(v);
  const s = v < 0 ? "-" : opts.sign && v > 0 ? "+" : "";
  if (a >= 1e12) return `${s}$${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(a >= 1e11 ? 1 : 2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)}M`;
  const d = opts.cents ?? a < 10000 ? 2 : 0;
  return `${s}$${a.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}
export const pct = (v: number | null | undefined, d = 2) => (typeof v === "number" && Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(d)}%` : "—");

export function StockRow({
  logo, title, badge, sub, value, valueSub, pill, tone = "flat", onClick, label,
}: {
  logo?: React.ReactNode;
  title: React.ReactNode;
  badge?: React.ReactNode;
  sub?: React.ReactNode;
  value?: React.ReactNode;
  valueSub?: React.ReactNode;
  pill?: React.ReactNode;
  tone?: Tone;
  onClick?: () => void;
  label?: string;
  key?: string | number;
}) {
  const body = (
    <>
      {logo && <span className="mr-logo">{logo}</span>}
      <span className="mr-main">
        <span className="mr-title"><b>{title}</b>{badge}</span>
        {sub && <span className="mr-sub">{sub}</span>}
      </span>
      {(value !== undefined || pill !== undefined) && (
        <span className="mr-end">
          {value !== undefined && <span className="mr-value">{value}</span>}
          {pill !== undefined && <span className="mr-pill" data-tone={tone}>{pill}</span>}
          {valueSub && <span className="mr-sub">{valueSub}</span>}
        </span>
      )}
    </>
  );
  return onClick ? <button type="button" className="mr-row" onClick={onClick} aria-label={label}>{body}</button> : <span className="mr-row">{body}</span>;
}

/** Fichas de una sola elección que se deslizan en horizontal. */
export function Chips<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { id: T; label: React.ReactNode }[]; label: string }) {
  return (
    <nav className="mc-chips" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={(e) => {
            onChange(o.id);
            e.currentTarget.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
          }}
        >
          {o.label}
        </button>
      ))}
    </nav>
  );
}

/** Orden con el selector del propio teléfono. */
export function SortSelect<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { id: T; label: string }[]; label: string }) {
  return (
    <label className="mc-sort">
      <span>{options.find((o) => o.id === value)?.label}</span>
      <ChevronDown size={14} strokeWidth={2.4} />
      <select value={value} onChange={(e) => onChange(e.target.value as T)} aria-label={label}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function GroupToggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" className="mc-group" aria-pressed={on} onClick={() => onChange(!on)}>
      <Layers size={14} strokeWidth={2.2} />
      {label}
    </button>
  );
}

/** Fila que se desliza hacia la izquierda para descubrir "Quitar". */
export function SwipeRow({ children, onRemove, label }: { children: React.ReactNode; onRemove: () => void; label: string; key?: string | number }) {
  const W = 88;
  const el = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const g = useRef<{ x: number; y: number; axis: "x" | "y" | null; dx: number; t: number } | null>(null);
  const swiped = useRef(false);
  const place = (x: number, smooth: boolean) => {
    if (!el.current) return;
    el.current.style.transition = smooth ? "" : "none";
    el.current.style.transform = x ? `translateX(${x}px)` : "";
  };
  return (
    <div className="mr-swipe">
      <button type="button" className="mr-remove" onClick={onRemove} tabIndex={open ? 0 : -1} aria-hidden={!open}>
        <Trash2 size={18} />
        {label}
      </button>
      <div
        ref={el}
        className="mr-slide"
        onPointerDown={(e) => {
          g.current = { x: e.clientX, y: e.clientY, axis: null, dx: 0, t: e.timeStamp };
          swiped.current = false;
        }}
        onPointerMove={(e) => {
          const d = g.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (!d.axis) {
            if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
            d.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
            if (d.axis === "x") {
              swiped.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
            }
          }
          if (d.axis !== "x") return;
          d.dx = dx;
          const raw = (open ? -W : 0) + dx;
          // Pasado el tope, resistencia
          place(raw > 0 ? Math.sqrt(raw) : raw < -W ? -W - Math.sqrt(-raw - W) * 2 : raw, false);
        }}
        onPointerUp={(e) => {
          const d = g.current;
          g.current = null;
          if (!d || d.axis !== "x") return;
          const speed = d.dx / Math.max(1, e.timeStamp - d.t);
          const next = speed < -0.3 ? true : speed > 0.3 ? false : (open ? -W : 0) + d.dx < -W / 2;
          setOpen(next);
          place(next ? -W : 0, true);
        }}
        onPointerCancel={() => {
          g.current = null;
          place(open ? -W : 0, true);
        }}
        onClickCapture={(e) => {
          // Un deslizamiento no abre la fila; con "Quitar" a la vista, tocar la recoge
          if (swiped.current || open) {
            e.stopPropagation();
            e.preventDefault();
            if (!swiped.current) {
              setOpen(false);
              place(0, true);
            }
            swiped.current = false;
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}

/** Anillo con el score de 0 a 100. */
export function ScoreRing({ score, size = 38 }: { score: number | null | undefined; size?: number }) {
  const s = typeof score === "number" ? Math.max(0, Math.min(100, score)) : null;
  const r = size / 2 - 2.5;
  const c = 2 * Math.PI * r;
  const tone = s === null ? "flat" : s >= 65 ? "up" : s >= 45 ? "mid" : "down";
  return (
    <span className="mr-ring" data-tone={tone} style={{ width: size, height: size }}>
      <svg width={size} height={size} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} />
        {s !== null && <circle cx={size / 2} cy={size / 2} r={r} strokeDasharray={`${(s / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
      </svg>
      <b>{s === null ? "—" : Math.round(s)}</b>
    </span>
  );
}
