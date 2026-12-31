import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Plus, RotateCw, ScatterChart, Search, Table2, X } from "lucide-react";
import { useAppRefresh } from "../../lib/appRefresh";
import { scrollAppTo } from "../../lib/appNav";
import { useAppShell, usePhone } from "../../lib/useMediaQuery";
import { HeadAction } from "../../lib/headSlot";
import { DIP_EVENT, SCREENER_KEY as KEY } from "../../lib/dipFilter";
import { fetchEtf } from "../../utils/etf";
import { classificationOf } from "../../data/tickerClassification";
import { buildScores, getRawFeatures } from "../../utils/engine";
import { getAllBenchmarks, getBenchmark, loadScoreBenchmarks } from "../../utils/scoreBenchmarks";
import { useScoreBenchmarks } from "../../utils/useScoreBenchmarks";
import { scoreBadgeClass } from "../../utils/scoreScale";
import {
  EMPTY, GROUPS, LISTS, METRIC, METRICS, PRESETS, SORT_LOW_FIRST, VIEWS, activeIds, buildRow, inRange, matches, median, onlyDips, readFilters, sameFilters, withDip, without,
  type Filters, type GroupId, type Metric, type ScreenRow,
} from "../../utils/screener";
import { CompanyLogo } from "../HoldingsTable";
import { SortSelect } from "../mobile/Lists";
import { noteFigures, noteLong, noteShort } from "../dip/growthText";
import { niceName } from "../dip/sectors";
import FilterDrop from "./FilterDrop";
import DipButton from "./DipButton";
import DipTable, { type FullDip } from "./DipTable";
import Th from "./Th";
import ScreenMatrix from "./ScreenMatrix";
import { X_METRICS, Y_WINS, type XMetric, type YWin } from "../dip/mapMetrics";
import { COMPANY_GROUPS, MAG7, chipText, filterName, pick, show, valueName } from "./screenText";

// Stock Screener: filtra las empresas de la app por cualquiera de sus cifras. No calcula nada nuevo: junta la referencia
// del score, los dips y las previsiones (utils/screener.ts). Con el botón Dip, solo las que están en dip y su tabla
// (DipTable.tsx). Reglas en AGENTS.md §19 y §14; estilos sc-* en dcf.css.

const PAGE = 50, LOW_TRAP: [null, number] = [null, 1];
/** Segunda clase de una empresa que ya está (GOOG, BRK-A…) y fondos: no son otra empresa. */
const SKIP = new Set(["GOOG", "BRK-A", "LEN-B", "LLYVA", "ZG", "GLD", "IBIT"]);
const POPULAR = ["type", "profile", "sector", "cap", "revTtm", "rev3", "eps3", "op", "roic", "pe", "debt", "score"];
type Tab = "popular" | GroupId | "all";
type SortId = string; // una cifra, "name", "type"
interface Saved { f: Filters; view: string; sort: { id: SortId; dir: 1 | -1 }; tab: Tab; look: "table" | "matrix"; x: XMetric; y: YWin }

const listsOf = (g: GroupId): string[] => (g === "company" ? ["type", "profile", "sector", "subsector", "group"] : g === "scores" ? ["signals"] : []);
const idsOf = (g: GroupId) => [...listsOf(g), ...METRICS.filter((x) => x.group === g).map((x) => x.id)];
const groupOf = (id: string): GroupId => METRIC.get(id)?.group ?? (id === "signals" ? "scores" : "company");

function readSaved(): Saved {
  let s: any = null;
  try { s = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { /* sin almacenamiento */ }
  const sort = s?.sort, okSort = sort && (METRIC.has(sort.id) || sort.id === "name" || sort.id === "type") && (sort.dir === 1 || sort.dir === -1);
  return {
    f: readFilters(s?.f), view: VIEWS.some((v) => v.id === s?.view) ? s.view : "summary",
    sort: okSort ? sort : { id: "cap", dir: -1 },
    tab: s?.tab === "all" || GROUPS.some((g) => g.id === s?.tab) ? s.tab : "popular",
    look: s?.look === "table" ? "table" : "matrix",
    x: X_METRICS.some((m) => m.id === s?.x) ? s.x : "epsTtm", y: Y_WINS.some((w) => w.id === s?.y) ? s.y : "y1",
  };
}

interface Data { dips: FullDip[]; next: Record<string, [number | null, number | null]>; asOf: string | null }
const ETFS = COMPANY_GROUPS.map((g) => g.id).filter((id) => id !== "MAG7");
/** Ticker de una posición de un ETF como lo usa la app (BRK.B → BRK-B, GOOG → GOOGL). */
const etfKey = (t: string) => { const k = t.toUpperCase().trim().replace(/[./]/g, "-"); return k === "GOOG" ? "GOOGL" : k; };
/** Lo escrito en el buscador: un trozo de nombre o de símbolo, o varios símbolos separados por comas. */
const norm = (t: string) => t.trim().toUpperCase().replace(/\./g, "-");
const isTicker = (t: string) => /^[A-Z0-9-]{1,10}$/.test(t);
function finder(q: string): (r: ScreenRow) => boolean {
  const text = q.trim().toLowerCase();
  if (!text) return () => true;
  if (text.includes(",")) { const want = new Set(text.split(",").map(norm).filter(Boolean)); return (r) => want.has(r.t); }
  return (r) => r.t.includes(norm(q)) || r.name.toLowerCase().includes(text);
}
const ask = async (url: string) => {
  const r = await fetch(url), j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error("load");
  return j;
};

export default function StockScreener({ language, theme, onOpenTicker }: { language: "EN" | "ES"; theme: "dark" | "light"; onOpenTicker: (t: string, sub?: "valuation") => void }) {
  const es = language === "ES", light = theme === "light", phone = usePhone(), shell = useAppShell();
  const version = useScoreBenchmarks();
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(readSaved);
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [groups, setGroups] = useState<Record<string, string[]>>({ MAG7 });
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState<{ t: string; state: "wait" | "pending" | "missing" | "failed" } | null>(null);
  const results = useRef<HTMLElement>(null);
  const { f, view, sort, tab, look: mode, x: xAxis, y: yAxis } = saved, matrix = mode === "matrix";
  const put = (x: Partial<Saved>) => setSaved((s) => {
    const next = { ...s, ...x };
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* no se recuerda */ }
    return next;
  });
  const dip = onlyDips(f);
  const setF = (next: Filters) => {
    // Al dejar de ver solo dips, el orden por Dip Score deja de tener sentido
    put({ f: next, ...(dip && !onlyDips(next) && sort.id === "dip" && { sort: { id: "cap", dir: -1 as const } }) });
    setLimit(PAGE);
  };
  useEffect(() => {
    const again = () => { setSaved(readSaved()); setQ(""); };
    window.addEventListener(DIP_EVENT, again);
    return () => window.removeEventListener(DIP_EVENT, again);
  }, []);

  const load = async (): Promise<boolean> => {
    setFailed(false);
    try {
      // Sin las previsiones o las empresas de fuera del universo se puede filtrar igual
      const [main, rest, next] = await Promise.all([ask("/api/dipfinder"), ask("/api/dipfinder?rest=1").catch(() => null), ask("/api/estimates").catch(() => null), loadScoreBenchmarks()]);
      setData({ dips: [...(main.rows ?? []), ...(rest?.rows ?? [])], next: next ?? {}, asOf: main.asOf ?? null });
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  };
  useEffect(() => { load(); }, []);
  useAppRefresh(load);
  // Posiciones de los ETF para el filtro «Grupo o ETF»: las guardadas en una consulta y, las que falten, del fondo entero
  useEffect(() => {
    let alive = true;
    const keep = (id: string, l: string[]) => { if (alive && l.length) setGroups((g) => ({ ...g, [id]: l.map(etfKey) })); };
    ask(`/api/dipfinder/etfs?t=${ETFS.join(",")}`).catch(() => ({})).then((have: Record<string, string[]>) => {
      for (const id of ETFS) {
        if (have[id]?.length) keep(id, have[id]);
        else if (alive) fetchEtf(id).then((d) => {
          const all = (d?.nport?.holdings ?? []).filter((h) => h.ticker && (h.pct ?? 0) > 0).sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0)).slice(0, 60);
          keep(id, all.length ? all.map((h) => h.ticker!) : (d?.yahoo?.top ?? []).map((h: any) => String(h.symbol || "")).filter(Boolean));
        }).catch(() => { /* sin ese grupo */ });
      }
    });
    return () => { alive = false; };
  }, []);

  /** Una empresa que aún no está en la app: se calcula con sus cuentas de la SEC y se queda para las próximas veces. */
  const add = async (t: string) => {
    setAdding({ t, state: "wait" });
    try {
      const j = await ask(`/api/dipfinder?only=${encodeURIComponent(t)}`), row = (j.rows ?? []).find((r: FullDip) => r.t === t);
      if (row) { setData((d) => d && { ...d, dips: [...d.dips.filter((x) => x.t !== t), row] }); setAdding(null); }
      else setAdding({ t, state: j.pending?.length ? "pending" : "missing" });
    } catch { setAdding({ t, state: "failed" }); }
  };

  const rows = useMemo<ScreenRow[]>(() => {
    if (!data) return [];
    const dips = new Map<string, FullDip>(data.dips.map((d) => [d.t, d]));
    const tickers = [...new Set<string>([...getAllBenchmarks().map((b) => b.symbol), ...dips.keys()])].filter((t) => !SKIP.has(t));
    const scored = new Map(buildScores(tickers.filter((t) => getBenchmark(t)).map((t) => getRawFeatures(t, t, ""))).map((r) => [r.symbol, r]));
    const inGroup = (Object.entries(groups) as [string, string[]][]).map(([id, l]) => [id, new Set(l)] as const);
    return tickers.map((t) => {
      const d = dips.get(t) ?? null, b = getBenchmark(t), c = classificationOf(t);
      return buildRow(t, b?.quote?.name || niceName(d?.name ?? null) || t, { sector: c?.sector ?? d?.sector ?? null, subsector: c?.subsector ?? null }, { score: scored.get(t) ?? null, bench: b, dip: d, next: data.next[t] ?? null }, inGroup.filter(([, l]) => l.has(t)).map(([id]) => id));
    });
  }, [data, version, groups]);
  const dipOf = useMemo(() => new Map((data?.dips ?? []).map((d) => [d.t, d])), [data]);
  const typical = useMemo(() => new Map(METRICS.map((x) => [x.id, median(rows.map((r) => r.v[x.id]).filter((v): v is number => v !== null))])), [rows]);
  const presets = useMemo(() => PRESETS.map((p) => { const g = withDip(p.f, dip); return { ...p, f: g, n: rows.filter((r) => matches(r, g)).length }; }), [rows, dip]);

  // Al arrastrar un tramo la tabla puede ir un paso por detrás; la casilla y el número, no
  const later = useDeferredValue(f);
  const active = activeIds(f), find = useMemo(() => finder(q), [q]);
  const found = useMemo(() => rows.filter((r) => matches(r, f) && find(r)).length, [rows, f, find]);
  const inDip = useMemo(() => { const g = withDip(f, true); return rows.filter((r) => matches(r, g) && find(r)).length; }, [rows, f, find]);
  const list = useMemo(() => {
    const by = (r: ScreenRow) => (sort.id === "name" ? r.name : sort.id === "type" ? r.type : r.v[sort.id]);
    return rows.filter((r) => matches(r, later) && find(r)).sort((a, b) => {
      const x = by(a) ?? null, y = by(b) ?? null;
      if (x === null || y === null) return x === y ? (b.v.cap ?? 0) - (a.v.cap ?? 0) : x === null ? 1 : -1; // sin dato, al final
      const c = typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
      return c * sort.dir || (b.v.cap ?? 0) - (a.v.cap ?? 0);
    });
  }, [rows, later, sort, find]);
  const forced = Object.keys(later.range);
  const cols = [...new Set([...forced, ...VIEWS.find((v) => v.id === view)!.cols])].map((id) => METRIC.get(id)!);
  const extra = (["profile", "sector", "subsector"] as const).filter((id) => later.list[id]?.length);
  const sortBy = (id: SortId) => put({ sort: sort.id === id ? { id, dir: sort.dir === 1 ? -1 : 1 } : { id, dir: id === "name" || id === "type" || SORT_LOW_FIRST.has(id) ? 1 : -1 } });

  if (!data) return failed
    ? <div className="sc"><div className="sc-card sc-empty"><p><b>{es ? "No se han podido cargar las empresas." : "The companies couldn't be loaded."}</b></p><button type="button" className="sc-ghost" onClick={load}><RotateCw size={15} />{es ? "Reintentar" : "Try again"}</button></div></div>
    : <div className="sc sc-wait" aria-busy="true" aria-label={es ? "Cargando" : "Loading"}><i /><i /><i /></div>;

  const see = () => {
    setOpen(null);
    // Cuando la hoja ya ha quitado su entrada del historial
    setTimeout(() => { const y = results.current?.getBoundingClientRect().top; if (y !== undefined) scrollAppTo(window.scrollY + y - 72, true); }, 80);
  };
  const toggleDip = () => {
    if (dip) return setF(withDip(f, false));
    put({ f: withDip(f, true), sort: { id: "dip", dir: -1 } });
    // Con los resultados fuera de la vista parecería que no ha pasado nada
    const y = results.current?.getBoundingClientRect().top;
    if (y !== undefined && y > window.innerHeight * 0.55) see();
  };
  const lowTrap = dip && !f.range.traps ? rows.filter((r) => matches(r, f) && find(r) && inRange(r.v.traps, LOW_TRAP)).length : 0;
  const typed = norm(q), known = isTicker(typed) && rows.some((r) => r.t === typed), canAdd = !found && isTicker(typed) && !known;
  const shownIds = tab === "popular" ? POPULAR : tab === "all" ? [] : idsOf(tab);
  const drop = (id: string) => <FilterDrop key={id} id={id} rows={rows} filters={f} onChange={setF} open={open === id} onOpen={setOpen} typical={typical.get(id)} found={found} onSee={see} es={es} light={light} phone={phone} />;
  const activeIn = (g: GroupId) => active.filter((id) => groupOf(id) === g).length;
  const tabs: { id: Tab; name: string; n: number }[] = [
    { id: "popular", name: es ? "Más usados" : "Popular", n: 0 },
    ...GROUPS.map((g) => ({ id: g.id as Tab, name: pick(g.name, es), n: activeIn(g.id) })),
    { id: "all", name: es ? "Todos" : "All", n: 0 },
  ];
  // Qué filtro deja fuera a más empresas: es el que conviene quitar cuando no sale ninguna
  const relax = found ? [] : active.map((id) => ({ id, n: rows.filter((r) => matches(r, f, id)).length })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 3);

  return (
    <div className="sc">
      <HeadAction><DipButton on={dip} n={inDip} onToggle={toggleDip} es={es} compact={shell} /></HeadAction>
      <nav className="sc-ideas" aria-label={es ? "Búsquedas de partida" : "Starting points"}>
        {presets.map((p) => {
          const on = sameFilters(p.f, f);
          return (
            <button key={p.id} type="button" aria-pressed={on} onClick={() => setF(on ? withDip(EMPTY, dip) : p.f)}>
              <b>{pick(p.name, es)}</b><small>{pick(p.sub, es)}</small><em>{p.n}</em>
            </button>
          );
        })}
      </nav>

      <section className="sc-card sc-filters" aria-label={es ? "Filtros" : "Filters"}>
        <div className="sc-tabs" role="group" aria-label={es ? "Grupos de filtros" : "Filter groups"}>
          {tabs.map((t) => (
            <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={(e) => { put({ tab: t.id }); setOpen(null); if (phone) e.currentTarget.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" }); }}>
              {t.name}{t.n > 0 && <em>{t.n}</em>}
            </button>
          ))}
        </div>
        {tab === "all"
          ? GROUPS.map((g) => <div key={g.id} className="sc-group"><h3>{pick(g.name, es)}</h3><div className="sc-grid">{idsOf(g.id).map(drop)}</div></div>)
          : <div className="sc-grid">{shownIds.map(drop)}</div>}
      </section>

      <section className="sc-results" ref={results} aria-label={es ? "Resultados" : "Results"}>
        <header className="sc-head">
          <h2 aria-live="polite"><b>{found}</b> {active.length || q.trim() ? (es ? `de ${rows.length} empresas` : `of ${rows.length} companies`) : es ? "empresas" : "companies"}</h2>
          <div className="sc-view">
            <label className="sc-search sc-find"><Search size={15} aria-hidden /><input type="text" value={q} onChange={(e) => { setQ(e.target.value); setAdding(null); }} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="search" placeholder={es ? "Nombre o NVDA, AMD…" : "Name or NVDA, AMD…"} aria-label={es ? "Buscar entre los resultados" : "Search the results"} />{q && <button type="button" onClick={() => { setQ(""); setAdding(null); }} aria-label={es ? "Borrar" : "Clear"}><X size={14} strokeWidth={2.4} /></button>}</label>
            {!matrix && !dip && <SortSelect value={view} onChange={(v) => put({ view: v })} label={es ? "Columnas" : "Columns"} options={VIEWS.map((v) => ({ id: v.id, label: `${es ? "Ver" : "Show"}: ${pick(v.name, es)}` }))} />}
            {phone && !matrix && !dip && <SortSelect value={sort.id} onChange={(id) => sortBy(id)} label={es ? "Ordenar" : "Sort"} options={[...new Set(["cap", ...cols.map((c) => c.id), sort.id])].filter((id) => METRIC.has(id)).map((id) => ({ id, label: pick(METRIC.get(id)!.short, es) }))} />}
            <div className="dv-seg sc-mode" role="group" aria-label={es ? "Cómo ver los resultados" : "How to see the results"}>
              <button type="button" aria-pressed={!matrix} onClick={() => put({ look: "table" })}><Table2 size={15} />{es ? "Tabla" : "Table"}</button>
              <button type="button" aria-pressed={matrix} onClick={() => put({ look: "matrix" })}><ScatterChart size={15} />{es ? "Matriz" : "Matrix"}</button>
            </div>
          </div>
        </header>
        {active.length > 0 && (
          <div className="sc-chips">
            {active.map((id) => <button key={id} type="button" onClick={() => setF(without(f, id))} aria-label={`${es ? "Quitar" : "Remove"} ${chipText(id, f, es)}`}>{chipText(id, f, es)}<X size={13} strokeWidth={2.4} /></button>)}
            {lowTrap > 0 && <button type="button" className="sc-add" onClick={() => setF({ ...f, range: { ...f.range, traps: LOW_TRAP } })}><Plus size={13} strokeWidth={2.4} />{es ? "Poco riesgo de trampa" : "Low trap risk"} <em>{lowTrap}</em></button>}
            <button type="button" className="sc-clear" onClick={() => setF(EMPTY)}>{es ? "Quitar todos" : "Clear all"}</button>
          </div>
        )}
        {!found && q.trim() ? (
          <div className="sc-card sc-empty" aria-live="polite">
            <p><b>{adding && adding.state !== "wait"
              ? adding.state === "pending" ? (es ? `Estamos cargando las cuentas de ${adding.t} de la SEC. Prueba otra vez en unos minutos.` : `We are loading ${adding.t}'s accounts from the SEC. Try again in a few minutes.`)
                : adding.state === "missing" ? (es ? `No hay cuentas trimestrales de ${adding.t} en la SEC, o tiene poca historia.` : `There are no quarterly accounts for ${adding.t} at the SEC, or too little history.`)
                : es ? `No se ha podido cargar ${adding.t}.` : `${adding.t} couldn't be loaded.`
              : known ? (es ? `${typed} no cumple los filtros.` : `${typed} doesn't meet the filters.`)
              : canAdd ? (es ? `${typed} no está entre las empresas cargadas.` : `${typed} isn't among the loaded companies.`)
              : active.length ? (es ? "Ninguna empresa con ese nombre cumple los filtros." : "No company by that name meets the filters.") : es ? "Ninguna empresa con ese nombre." : "No company by that name."}</b></p>
            <div>
              {canAdd && adding?.state !== "missing" && <button type="button" className="sc-ghost" disabled={adding?.state === "wait"} onClick={() => add(typed)}>{adding?.state === "wait" ? (es ? "Calculando…" : "Working it out…") : adding ? (es ? "Probar otra vez" : "Try again") : <><Plus size={15} />{es ? `Añadir ${typed}` : `Add ${typed}`}</>}</button>}
              {active.length > 0 && !canAdd && <button type="button" className="sc-ghost" onClick={() => setF(EMPTY)}>{es ? "Quitar los filtros" : "Clear the filters"}</button>}
            </div>
          </div>
        ) : !list.length ? (
          <div className="sc-card sc-empty">
            <p><b>{es ? "Ninguna empresa cumple todo a la vez." : "No company meets all of this at once."}</b></p>
            {relax.length > 0 && <p>{es ? "Prueba a quitar uno:" : "Try removing one:"}</p>}
            <div>{relax.map((x) => <button key={x.id} type="button" className="sc-ghost" onClick={() => setF(without(f, x.id))}>{chipText(x.id, f, es)} <em>{es ? `saldrían ${x.n}` : `${x.n} would show`}</em></button>)}</div>
          </div>
        ) : matrix || dip ? (
          <>
          {matrix && <ScreenMatrix list={list} dipOf={dipOf} x={xAxis} y={yAxis} onX={(x) => put({ x })} onY={(y) => put({ y })} sort={sort} onSort={(id) => put({ sort: { id, dir: SORT_LOW_FIRST.has(id) ? 1 : -1 } })} language={language} theme={theme} phone={phone} onOpenTicker={onOpenTicker} />}
          {dip && <DipTable list={list} dipOf={dipOf} sort={sort} onSort={sortBy} asOf={data.asOf} es={es} light={light} phone={phone} onOpenTicker={onOpenTicker} />}
          </>
        ) : phone ? (
          <ul className="sc-card sc-rows">
            {list.slice(0, limit).map((r) => (
              <li key={r.t}>
                <button type="button" onClick={() => onOpenTicker(r.t)}>
                  <span className="sc-who"><CompanyLogo ticker={r.t} name={r.name} size="sm" /><span><b>{r.t}</b><small>{r.name}</small></span>{r.type && <em>{valueName("type", r.type, es)}</em>}</span>
                  <dl>{phoneCols(cols, sort.id).map((x) => <div key={x.id}><dt>{pick(x.short, es)}</dt><dd><Cell x={x} r={r} es={es} /></dd></div>)}</dl>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="sc-card sc-scroll">
            <table>
              <thead>
                <tr>
                  <Th id="name" sort={sort} onSort={sortBy}>{es ? "Empresa" : "Company"}</Th>
                  <Th id="type" sort={sort} onSort={sortBy}>{es ? "Tipo" : "Type"}</Th>
                  {extra.map((id) => <th key={id} scope="col">{filterName(id, es)}</th>)}
                  {cols.map((x) => <Th key={x.id} id={x.id} sort={sort} onSort={sortBy} title={`${pick(x.name, es)}. ${pick(x.what, es)}`} on={forced.includes(x.id)} num>{pick(x.short, es)}</Th>)}
                </tr>
              </thead>
              <tbody>
                {list.slice(0, limit).map((r) => (
                  <tr key={r.t} onClick={() => onOpenTicker(r.t)}>
                    <th scope="row"><button type="button" className="sc-who" onClick={(e) => { e.stopPropagation(); onOpenTicker(r.t); }}><CompanyLogo ticker={r.t} name={r.name} size="sm" /><span><b>{r.t}</b><small>{r.name}</small></span></button></th>
                    <td>{r.type ? valueName("type", r.type, es) : "—"}</td>
                    {extra.map((id) => <td key={id}>{r[id] ? valueName(id, r[id]!, es) : "—"}</td>)}
                    {cols.map((x) => <td key={x.id} className="sc-num" data-on={forced.includes(x.id) || undefined}><Cell x={x} r={r} es={es} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!matrix && !dip && list.length > limit && <button type="button" className="sc-ghost sc-more" onClick={() => setLimit((n) => n + PAGE)}>{es ? `Ver ${Math.min(PAGE, list.length - limit)} más` : `Show ${Math.min(PAGE, list.length - limit)} more`}</button>}
        {!dip && <p className="sc-foot">{es
          ? `${rows.length} empresas: las 300 mayores del S&P 500 y otras consultadas en la app, con sus cuentas de la SEC. Si a una le falta el dato de un filtro, no sale. «Pierde menos», «Base muy baja»…: ahí un porcentaje engañaría.`
          : `${rows.length} companies: the 300 largest in the S&P 500 plus others looked up in the app, with their SEC accounts. A company missing a filter's figure won't show. “Smaller loss”, “Very low base”…: a percentage there would mislead.`}</p>}
      </section>
    </div>
  );
}

/** En el teléfono caben cuatro cifras: las de los filtros y la del orden primero. */
function phoneCols(cols: Metric[], sort: string): Metric[] {
  const s = METRIC.get(sort), four = cols.slice(0, 4);
  return !s || four.includes(s) ? four : [...four.slice(0, 3), s];
}

// Una bajada aquí no es mala ni buena: precio bajo sus múltiplos o sus máximos
const PLAIN = new Set(["disc", "high"]);
function Cell({ x, r, es }: { x: Metric; r: ScreenRow; es: boolean }) {
  const v = r.v[x.id], note = r.notes[x.id];
  if (note && note.k !== "jump") return <span className="sc-note" title={`${noteLong(note, es, x.id.startsWith("fcf"))}: ${noteFigures(note)}`}>{noteShort(note, es)}</span>;
  if (v === null) return <span className="sc-none">—</span>;
  if (x.unit === "score") return <span className={`sc-pill ${scoreBadgeClass(v)}`}>{Math.round(v)}</span>;
  const s = Math.abs(v) < 0.05 ? 0 : Math.sign(v) * (x.id === "dilution" ? -1 : 1);
  return <span data-tone={x.signed && !PLAIN.has(x.id) && s ? (s > 0 ? "up" : "down") : undefined} title={note ? `${noteLong(note, es)}: ${noteFigures(note)}` : undefined}>{show(x, v)}{note ? "*" : ""}</span>;
}
