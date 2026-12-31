import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, RotateCw, ScatterChart, Table2, X } from "lucide-react";
import { useAppRefresh } from "../../lib/appRefresh";
import { scrollAppTo } from "../../lib/appNav";
import { usePhone } from "../../lib/useMediaQuery";
import { classificationOf } from "../../data/tickerClassification";
import { buildScores, getRawFeatures } from "../../utils/engine";
import { getAllBenchmarks, getBenchmark, loadScoreBenchmarks } from "../../utils/scoreBenchmarks";
import { useScoreBenchmarks } from "../../utils/useScoreBenchmarks";
import { scoreBadgeClass } from "../../utils/scoreScale";
import {
  EMPTY, GROUPS, LISTS, METRIC, METRICS, PRESETS, SORT_LOW_FIRST, VIEWS, activeIds, buildRow, matches, median, readFilters, sameFilters, without,
  type Filters, type GroupId, type Metric, type ScreenDip, type ScreenRow,
} from "../../utils/screener";
import { CompanyLogo } from "../HoldingsTable";
import { SortSelect } from "../mobile/Lists";
import { noteFigures, noteLong, noteShort } from "../dip/growthText";
import { niceName } from "../dip/sectors";
import FilterDrop from "./FilterDrop";
import ScreenMatrix from "./ScreenMatrix";
import { X_METRICS, Y_WINS, type XMetric, type YWin } from "../dip/mapMetrics";
import { chipText, filterName, pick, show, valueName } from "./screenText";

// Stock Screener: filtra las empresas de la app por cualquiera de sus cifras. No calcula nada nuevo: junta la referencia
// del score, el Dip Finder y las previsiones (utils/screener.ts). Reglas en AGENTS.md §19; estilos sc-* en dcf.css.

const KEY = "investiando_screener", PAGE = 50;
/** Segunda clase de una empresa que ya está (GOOG, BRK-A…) y fondos: no son otra empresa. */
const SKIP = new Set(["GOOG", "BRK-A", "LEN-B", "LLYVA", "ZG", "GLD", "IBIT"]);
const POPULAR = ["type", "profile", "sector", "cap", "revTtm", "rev3", "eps3", "op", "roic", "pe", "debt", "score"];
type Tab = "popular" | GroupId | "all";
type SortId = string; // una cifra, "name", "type"
interface Saved { f: Filters; view: string; sort: { id: SortId; dir: 1 | -1 }; tab: Tab; show: "table" | "matrix"; x: XMetric; y: YWin }

const listsOf = (g: GroupId): string[] => (g === "company" ? ["type", "profile", "sector", "subsector"] : g === "scores" ? ["signals"] : []);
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
    show: s?.show === "matrix" ? "matrix" : "table",
    x: X_METRICS.some((m) => m.id === s?.x) ? s.x : "epsTtm", y: Y_WINS.some((w) => w.id === s?.y) ? s.y : "y1",
  };
}

interface Data { dips: ScreenDip[]; next: Record<string, [number | null, number | null]> }
const ask = async (url: string) => {
  const r = await fetch(url), j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error("load");
  return j;
};

export default function StockScreener({ language, theme, onOpenTicker }: { language: "EN" | "ES"; theme: "dark" | "light"; onOpenTicker: (t: string) => void }) {
  const es = language === "ES", light = theme === "light", phone = usePhone();
  const version = useScoreBenchmarks();
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(readSaved);
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const results = useRef<HTMLElement>(null);
  const { f, view, sort, tab, show: mode, x: xAxis, y: yAxis } = saved, matrix = mode === "matrix";
  const put = (x: Partial<Saved>) => setSaved((s) => {
    const next = { ...s, ...x };
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* no se recuerda */ }
    return next;
  });
  const setF = (next: Filters) => { put({ f: next }); setLimit(PAGE); };

  const load = async (): Promise<boolean> => {
    setFailed(false);
    try {
      // Sin las previsiones o las empresas de fuera del universo se puede filtrar igual
      const [main, rest, next] = await Promise.all([ask("/api/dipfinder"), ask("/api/dipfinder?rest=1").catch(() => null), ask("/api/estimates").catch(() => null), loadScoreBenchmarks()]);
      setData({ dips: [...(main.rows ?? []), ...(rest?.rows ?? [])], next: next ?? {} });
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  };
  useEffect(() => { load(); }, []);
  useAppRefresh(load);

  const rows = useMemo<ScreenRow[]>(() => {
    if (!data) return [];
    const dips = new Map<string, ScreenDip>(data.dips.map((d) => [d.t, d]));
    const tickers = [...new Set<string>([...getAllBenchmarks().map((b) => b.symbol), ...dips.keys()])].filter((t) => !SKIP.has(t));
    const scored = new Map(buildScores(tickers.filter((t) => getBenchmark(t)).map((t) => getRawFeatures(t, t, ""))).map((r) => [r.symbol, r]));
    return tickers.map((t) => {
      const d = dips.get(t) ?? null, b = getBenchmark(t), c = classificationOf(t);
      return buildRow(t, b?.quote?.name || niceName(d?.name ?? null) || t, { sector: c?.sector ?? d?.sector ?? null, subsector: c?.subsector ?? null }, { score: scored.get(t) ?? null, bench: b, dip: d, next: data.next[t] ?? null });
    });
  }, [data, version]);
  const dipOf = useMemo(() => new Map((data?.dips ?? []).map((d) => [d.t, d])), [data]);
  const typical = useMemo(() => new Map(METRICS.map((x) => [x.id, median(rows.map((r) => r.v[x.id]).filter((v): v is number => v !== null))])), [rows]);
  const presets = useMemo(() => PRESETS.map((p) => ({ ...p, n: rows.filter((r) => matches(r, p.f)).length })), [rows]);

  // Al arrastrar un tramo la tabla puede ir un paso por detrás; la casilla y el número, no
  const later = useDeferredValue(f);
  const active = activeIds(f), found = useMemo(() => rows.filter((r) => matches(r, f)).length, [rows, f]);
  const list = useMemo(() => {
    const by = (r: ScreenRow) => (sort.id === "name" ? r.name : sort.id === "type" ? r.type : r.v[sort.id]);
    return rows.filter((r) => matches(r, later)).sort((a, b) => {
      const x = by(a) ?? null, y = by(b) ?? null;
      if (x === null || y === null) return x === y ? (b.v.cap ?? 0) - (a.v.cap ?? 0) : x === null ? 1 : -1; // sin dato, al final
      const c = typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
      return c * sort.dir || (b.v.cap ?? 0) - (a.v.cap ?? 0);
    });
  }, [rows, later, sort]);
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
      <nav className="sc-ideas" aria-label={es ? "Búsquedas de partida" : "Starting points"}>
        {presets.map((p) => {
          const on = sameFilters(p.f, f);
          return (
            <button key={p.id} type="button" aria-pressed={on} onClick={() => setF(on ? EMPTY : p.f)}>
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
          <h2 aria-live="polite"><b>{found}</b> {active.length ? (es ? `de ${rows.length} empresas ${found === 1 ? "cumple" : "cumplen"}` : `of ${rows.length} companies match`) : es ? "empresas" : "companies"}</h2>
          <div className="sc-view">
            {!matrix && <SortSelect value={view} onChange={(v) => put({ view: v })} label={es ? "Columnas" : "Columns"} options={VIEWS.map((v) => ({ id: v.id, label: `${es ? "Ver" : "Show"}: ${pick(v.name, es)}` }))} />}
            {phone && !matrix && <SortSelect value={sort.id} onChange={(id) => sortBy(id)} label={es ? "Ordenar" : "Sort"} options={[...new Set(["cap", ...cols.map((c) => c.id), sort.id])].filter((id) => METRIC.has(id)).map((id) => ({ id, label: pick(METRIC.get(id)!.short, es) }))} />}
            <div className="dv-seg sc-mode" role="group" aria-label={es ? "Cómo ver los resultados" : "How to see the results"}>
              <button type="button" aria-pressed={!matrix} onClick={() => put({ show: "table" })}><Table2 size={15} />{es ? "Tabla" : "Table"}</button>
              <button type="button" aria-pressed={matrix} onClick={() => put({ show: "matrix" })}><ScatterChart size={15} />{es ? "Matriz" : "Matrix"}</button>
            </div>
          </div>
        </header>
        {active.length > 0 && (
          <div className="sc-chips">
            {active.map((id) => <button key={id} type="button" onClick={() => setF(without(f, id))} aria-label={`${es ? "Quitar" : "Remove"} ${chipText(id, f, es)}`}>{chipText(id, f, es)}<X size={13} strokeWidth={2.4} /></button>)}
            <button type="button" className="sc-clear" onClick={() => setF(EMPTY)}>{es ? "Quitar todos" : "Clear all"}</button>
          </div>
        )}
        {!list.length ? (
          <div className="sc-card sc-empty">
            <p><b>{es ? "Ninguna empresa cumple todo a la vez." : "No company meets all of this at once."}</b></p>
            {relax.length > 0 && <p>{es ? "Prueba a quitar uno:" : "Try removing one:"}</p>}
            <div>{relax.map((x) => <button key={x.id} type="button" className="sc-ghost" onClick={() => setF(without(f, x.id))}>{chipText(x.id, f, es)} <em>{es ? `saldrían ${x.n}` : `${x.n} would show`}</em></button>)}</div>
          </div>
        ) : matrix ? (
          <ScreenMatrix list={list} dipOf={dipOf} x={xAxis} y={yAxis} onX={(x) => put({ x })} onY={(y) => put({ y })} sort={sort} onSort={(id) => put({ sort: { id, dir: SORT_LOW_FIRST.has(id) ? 1 : -1 } })} language={language} theme={theme} phone={phone} onOpenTicker={onOpenTicker} />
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
        {!matrix && list.length > limit && <button type="button" className="sc-ghost sc-more" onClick={() => setLimit((n) => n + PAGE)}>{es ? `Ver ${Math.min(PAGE, list.length - limit)} más` : `Show ${Math.min(PAGE, list.length - limit)} more`}</button>}
        <p className="sc-foot">{es
          ? `${rows.length} empresas: las 300 mayores del S&P 500 y otras consultadas en la app, con sus cuentas de la SEC. Si a una le falta el dato de un filtro, no sale. «Pierde menos», «Base muy baja»…: ahí un porcentaje engañaría.`
          : `${rows.length} companies: the 300 largest in the S&P 500 plus others looked up in the app, with their SEC accounts. A company missing a filter's figure won't show. “Smaller loss”, “Very low base”…: a percentage there would mislead.`}</p>
      </section>
    </div>
  );
}

/** En el teléfono caben cuatro cifras: las de los filtros y la del orden primero. */
function phoneCols(cols: Metric[], sort: string): Metric[] {
  const s = METRIC.get(sort), four = cols.slice(0, 4);
  return !s || four.includes(s) ? four : [...four.slice(0, 3), s];
}

function Th({ id, sort, onSort, children, title, num, on }: { id: string; sort: { id: string; dir: 1 | -1 }; onSort: (id: string) => void; children: React.ReactNode; title?: string; num?: boolean; on?: boolean; key?: React.Key }) {
  const me = sort.id === id;
  return (
    <th scope="col" className={num ? "sc-num" : undefined} data-on={on || undefined} aria-sort={me ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" title={title} data-me={me || undefined} onClick={() => onSort(id)}>{children}{me && (sort.dir === 1 ? <ArrowUp size={12} strokeWidth={2.6} /> : <ArrowDown size={12} strokeWidth={2.6} />)}</button>
    </th>
  );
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
