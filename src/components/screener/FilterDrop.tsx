import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { METRIC, countList, histogram, inRange, matches, without, type Filters, type ListId, type Metric, type Range, type ScreenRow } from "../../utils/screener";
import Sheet from "../mobile/Sheet";
import { SECTOR_BY_KEY } from "../dip/sectors";
import { PROFILES } from "../dip/profileText";
import { SIGNALS } from "../../utils/screener";
import { COMPANY_GROUPS, LIST_INFO, TYPES, cap, filterName, filterValue, isList, optionOf, pick, rangeText, show, valueName, valueWhat } from "./screenText";

// Un filtro del Stock Screener: la casilla y su desplegable (en el teléfono, hoja inferior). Cada opción dice cuántas
// empresas quedarían con los demás filtros puestos. Estilos sc-* en dcf.css.

export interface DropProps {
  id: string;
  rows: ScreenRow[];
  filters: Filters;
  onChange: (f: Filters) => void;
  open: boolean;
  onOpen: (id: string | null) => void;
  /** Mediana entre todas las empresas, para la casilla sin filtro. */
  typical?: number | null;
  /** Empresas que cumplen todos los filtros. */
  found: number;
  /** Lleva a los resultados (botón de la hoja en el teléfono). */
  onSee: () => void;
  es: boolean;
  light: boolean;
  phone: boolean;
  key?: React.Key;
}

export default function FilterDrop(p: DropProps) {
  const { id, filters, es, open, onOpen, phone } = p;
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const x = METRIC.get(id), name = filterName(id, es);
  const on = isList(id) ? !!filters.list[id]?.length : !!filters.range[id];
  const [place, setPlace] = useState<{ side: "bottom" | "top"; align: "start" | "end"; max: number }>({ side: "bottom", align: "start", max: 520 });
  const clear = () => p.onChange(without(filters, id));

  useEffect(() => {
    if (!open || phone) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) onOpen(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { onOpen(null); button.current?.focus(); } };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [open, phone]);

  const toggle = () => {
    const b = button.current?.getBoundingClientRect();
    if (b && !open) {
      const below = innerHeight - b.bottom - 20, above = b.top - 80, up = below < 380 && above > below;
      setPlace({ side: up ? "top" : "bottom", align: b.left + 360 > innerWidth - 24 ? "end" : "start", max: Math.max(300, Math.min(560, up ? above : below)) });
    }
    onOpen(open ? null : id);
  };
  const body = open && (x ? <MetricPanel {...p} x={x} close={() => onOpen(null)} /> : <ListPanel {...p} list={id as ListId} />);
  return (
    <div className="sc-cell" data-on={on || undefined} ref={root}>
      <button ref={button} type="button" className="sc-tile" aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
        <span className="sc-tile-name">{name}</span>
        <span className="sc-tile-val">
          {on ? cap(filterValue(id, filters, es)) : es ? "Cualquiera" : "Any"}
          {!on && x && typeof p.typical === "number" && <small title={es ? "Mediana de todas las empresas" : "Median of all companies"}>{es ? "mediana" : "median"} {show(x, p.typical)}</small>}
        </span>
        {!on && <ChevronDown size={15} strokeWidth={2.2} aria-hidden />}
      </button>
      {on && <button type="button" className="sc-x" onClick={clear} aria-label={es ? `Quitar ${name}` : `Remove ${name}`}><X size={14} strokeWidth={2.4} /></button>}
      {open && (phone
        ? (
          <Sheet onClose={() => onOpen(null)} title={name} label={name}>
            <div className="sc sc-in-sheet">
              {body}
              <div className="sc-sheet-foot">
                {on && <button type="button" className="sc-ghost" onClick={clear}>{es ? "Quitar" : "Clear"}</button>}
                <button type="button" className="sc-cta" onClick={p.onSee}>{p.found === 0 ? (es ? "Ninguna empresa" : "No companies") : es ? `Ver ${p.found} ${p.found === 1 ? "empresa" : "empresas"}` : `See ${p.found} ${p.found === 1 ? "company" : "companies"}`}</button>
              </div>
            </div>
          </Sheet>
        )
        : <div className="sc-pop" role="dialog" aria-label={name} data-side={place.side} data-align={place.align} style={{ maxHeight: place.max }}><h4>{name}</h4>{body}</div>)}
    </div>
  );
}

// ---------------------------------------------------------------- cifras

function MetricPanel({ x, id, rows, filters, onChange, es, close }: DropProps & { x: Metric; close: () => void }) {
  const cur = filters.range[id];
  const others = useMemo(() => rows.filter((r) => matches(r, filters, id)), [rows, filters, id]);
  const set = (r: Range | null) => {
    const range = { ...filters.range };
    if (r && (r[0] !== null || r[1] !== null)) range[id] = r;
    else delete range[id];
    onChange({ ...filters, range });
  };
  const chosen = optionOf(x, cur), known = rows.filter((r) => r.v[id] !== null).length;
  return (
    <>
      <p className="sc-what">{pick(x.what, es)}</p>
      <Reparto x={x} rows={rows} value={cur} onChange={set} es={es} />
      <div className="sc-opts" role="group" aria-label={filterName(id, es)}>
        {x.opts.map((o) => {
          const n = others.filter((r) => inRange(r.v[id], o.r)).length, on = chosen === o;
          return (
            <button key={o.r.join()} type="button" aria-pressed={on} data-none={!n || undefined} onClick={() => { set(on ? null : o.r); close(); }}>
              <span>{o.name ? pick(o.name, es) : cap(rangeText(x, o.r, es))}{o.name && x.unit !== "score" && !same0(o.r) && <small>{rangeText(x, o.r, es)}</small>}</span>
              <em>{n}</em>
            </button>
          );
        })}
      </div>
      <Custom x={x} value={cur} onChange={set} es={es} />
      <p className="sc-known">{es ? `Con este dato: ${known} de ${rows.length} empresas.` : `With this figure: ${known} of ${rows.length} companies.`}{known < rows.length * 0.9 ? (es ? " Las demás no saldrán si filtras por él." : " The rest won't show if you filter by it.") : ""}</p>
    </>
  );
}
/** "Pierde dinero" ya dice que es de 0 hacia abajo. */
const same0 = (r: Range) => (r[0] === null && r[1] === 0) || (r[1] === null && (r[0] === 0 || r[0] === 0.01));

const nice = (v: number) => { const p = 10 ** Math.floor(Math.log10(v)), m = v / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; };

/** Cómo se reparten las empresas en esa cifra. Se arrastra encima para elegir el tramo. */
function Reparto({ x, rows, value, onChange, es }: { x: Metric; rows: ScreenRow[]; value?: Range; onChange: (r: Range | null) => void; es: boolean }) {
  const h = useMemo(() => histogram(rows, x), [rows, x]);
  const box = useRef<HTMLDivElement>(null), drag = useRef<{ from: number; at: number; moved: boolean } | null>(null);
  const n = h.bins.length, top = Math.max(1, ...h.bins);
  const a = value?.[0] == null ? 0 : Math.min(1 - 1 / n, h.at(value[0])), b = value?.[1] == null ? 1 : Math.max(1 / n, h.at(value[1]));
  const lo = h.log ? Math.log10(h.lo) : h.lo, hi = h.log ? Math.log10(h.hi) : h.hi;
  const snap = (p: number) => {
    const v = lo + p * (hi - lo);
    if (h.log) return nice(10 ** v);
    const step = nice((hi - lo) / 60);
    return Number((Math.round(v / step) * step).toFixed(2));
  };
  const pos = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  const down = (e: React.PointerEvent) => {
    const p = pos(e), da = Math.abs(p - a), db = Math.abs(p - b);
    // Cerca de un borde se mueve ese borde; en otro punto empieza un tramo nuevo
    const from = value && Math.min(da, db) < 0.06 ? (da < db ? b : a) : p;
    drag.current = { from, at: p, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = pos(e);
    if (!d.moved && Math.abs(p - d.at) < 0.02) return;
    d.moved = true;
    const l = Math.min(d.from, p), r = Math.max(d.from, p);
    onChange([l <= 0.02 ? null : snap(l), r >= 0.98 ? null : snap(r)]);
  };
  const end = () => { drag.current = null; };
  const med = h.median === null ? null : h.at(h.median);
  return (
    <div className="sc-hist">
      <div className="sc-hist-plot" ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} role="img" aria-label={es ? `Reparto entre ${h.n} empresas; mediana ${show(x, h.median)}` : `Spread across ${h.n} companies; median ${show(x, h.median)}`}>
        {h.bins.map((c, i) => { const m = (i + 0.5) / n; return <i key={i} data-in={(m >= a && m <= b) || undefined} style={{ height: c ? `${Math.max(5, (c / top) * 100)}%` : 0 }} />; })}
        {med !== null && <span className="sc-med" style={{ left: `${med * 100}%` }} />}
        {value && value[0] !== null && <span className="sc-edge" style={{ left: `${a * 100}%` }} />}
        {value && value[1] !== null && <span className="sc-edge" style={{ left: `${b * 100}%` }} />}
      </div>
      <div className="sc-hist-x">
        <span>{show(x, h.lo)}</span>
        <b>{es ? "mediana" : "median"} {show(x, h.median)}</b>
        <span>{show(x, h.hi)}</span>
      </div>
    </div>
  );
}

const SCALE = (x: Metric) => (x.unit === "usd" ? 1e9 : 1);
/** Tramo a medida. Admite coma o punto decimal. */
function Custom({ x, value, onChange, es }: { x: Metric; value?: Range; onChange: (r: Range | null) => void; es: boolean }) {
  const k = SCALE(x), text = (v: number | null | undefined) => (v == null ? "" : String(Number((v / k).toFixed(2))));
  const [t, setT] = useState<[string, string]>([text(value?.[0]), text(value?.[1])]);
  const focus = useRef(false);
  useEffect(() => { if (!focus.current) setT([text(value?.[0]), text(value?.[1])]); }, [value?.[0], value?.[1]]);
  const read = (s: string) => { const v = parseFloat(s.replace(/[−–]/g, "-").replace(",", ".")); return Number.isFinite(v) ? v * k : null; };
  const type = (i: 0 | 1, s: string) => { const next: [string, string] = i ? [t[0], s] : [s, t[1]]; setT(next); onChange([read(next[0]), read(next[1])]); };
  const leave = () => {
    focus.current = false;
    const a = read(t[0]), b = read(t[1]);
    if (a !== null && b !== null && a > b) { onChange([b, a]); setT([t[1], t[0]]); }
  };
  const unit = x.unit === "usd" ? "$B" : x.unit === "pct" ? "%" : x.unit === "x" ? (es ? "veces" : "times") : x.unit === "pp" ? (es ? "puntos" : "points") : "";
  return (
    <div className="sc-custom">
      {([0, 1] as const).map((i) => (
        <label key={i}>
          <span>{i ? (es ? "Máximo" : "Maximum") : es ? "Mínimo" : "Minimum"}</span>
          <span className="sc-field"><input type="text" inputMode="text" autoComplete="off" value={t[i]} placeholder="—" onFocus={() => { focus.current = true; }} onBlur={leave} onChange={(e) => type(i, e.target.value)} />{unit && <em>{unit}</em>}</span>
        </label>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- listas

function ListPanel({ list, rows, filters, onChange, es, light }: DropProps & { list: ListId }) {
  const [q, setQ] = useState("");
  const sel = filters.list[list] ?? [];
  const others = useMemo(() => rows.filter((r) => matches(r, filters, list)), [rows, filters, list]);
  const ids = useMemo(() => {
    if (list === "type") return TYPES.map((t) => t.id);
    if (list === "profile") return PROFILES.map((t) => t.id as string);
    if (list === "group") return COMPANY_GROUPS.map((g) => g.id);
    if (list === "signals") return [...SIGNALS] as string[];
    if (list === "sector") return [...SECTOR_BY_KEY.keys()];
    const inSector = filters.list.sector;
    return [...new Set(rows.filter((r) => !inSector?.length || inSector.includes(r.sector!)).map((r) => r.subsector).filter((s): s is string => !!s))];
  }, [list, rows, filters.list.sector]);
  const counts = new Map(ids.map((v) => [v, countList(others, list, v)]));
  // Los subsectores, del que más empresas deja al que menos; al marcar uno no se mueven
  const start = useRef(counts);
  const text = q.trim().toLowerCase();
  const shown = list !== "subsector" ? ids : ids.filter((v) => !text || valueName(list, v, es).toLowerCase().includes(text)).sort((a, b) => (start.current.get(b) ?? 0) - (start.current.get(a) ?? 0) || valueName(list, a, es).localeCompare(valueName(list, b, es)));
  const toggle = (v: string) => {
    const next = sel.includes(v) ? sel.filter((s) => s !== v) : [...sel, v], l = { ...filters.list };
    if (next.length) l[list] = next;
    else delete l[list];
    if (list === "sector" && next.length && l.subsector) {
      const ok = new Set(rows.filter((r) => next.includes(r.sector!)).map((r) => r.subsector));
      l.subsector = l.subsector.filter((s) => ok.has(s));
      if (!l.subsector.length) delete l.subsector;
    }
    onChange({ ...filters, list: l });
  };
  return (
    <>
      <p className="sc-what">{pick(LIST_INFO[list].what, es)}</p>
      {list === "subsector" && <label className="sc-search"><Search size={15} /><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder={es ? "Buscar subsector" : "Find an industry"} aria-label={es ? "Buscar subsector" : "Find an industry"} /></label>}
      <div className="sc-list" role="group" aria-label={pick(LIST_INFO[list].name, es)}>
        {shown.map((v) => {
          const n = counts.get(v) ?? 0, on = sel.includes(v), what = valueWhat(list, v, es), s = list === "sector" ? SECTOR_BY_KEY.get(v) : undefined;
          return (
            <button key={v} type="button" role="checkbox" aria-checked={on} data-none={(!n && !on) || undefined} onClick={() => toggle(v)}>
              <span className="sc-box">{on && <Check size={13} strokeWidth={3} />}</span>
              {s && <s.icon size={16} style={{ color: light ? s.light : s.dark }} aria-hidden />}
              <span className="sc-list-name">{valueName(list, v, es)}{what && <small>{what}</small>}</span>
              <em>{n}</em>
            </button>
          );
        })}
        {!shown.length && <p className="sc-known">{es ? "Ningún subsector con ese nombre." : "No industry by that name."}</p>}
      </div>
    </>
  );
}
