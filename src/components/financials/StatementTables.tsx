// Finanzas → Estados financieros: resultados, balance y flujo de caja en una sola tabla, como "Los 3 estados" del valor
// intrínseco. Los periodos van del más antiguo al más reciente. Partidas y cálculo en statementRows.ts.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, FileSpreadsheet } from "lucide-react";
import { keptSales } from "../../utils/forecast";
import { isNum, pc, usd } from "../dcf/dcfText";
import { monthOf, sg } from "./analysisText";
import { approx, growth, perYear, readable, salesGrowth, statementColumns, statementSections, weight, type Column, type Row, type Section } from "./statementRows";

type By = "annual" | "quarterly";
type Lens = "amount" | "growth" | "weight";
const SHOWN: Record<By, number> = { annual: 7, quarterly: 8 }, STEP: Record<By, number> = { annual: 1, quarterly: 4 };

/** Con dos decimales en miles de millones: entre trimestres, "$3.7B" y "$3.7B" no enseñan nada. */
function amount(v: number | null, unit = "$"): string {
  if (!isNum(v)) return "—";
  const a = Math.abs(v), s = v < 0 ? "−" : "";
  if (a >= 1e12) return `${s}${unit}${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${s}${unit}${(a / 1e9).toFixed(a >= 1e11 ? 1 : 2)}B`;
  if (a >= 1e6) return `${s}${unit}${(a / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M`;
  return `${s}${unit}${Math.round(a).toLocaleString("en-US")}`;
}
const jump = (g: number | null) => (g === null ? "—" : g > 999 ? ">+999%" : sg(g));

/** Barras diminutas con la evolución de la partida; la última, en el color de acento. */
function Trend({ vs }: { vs: (number | null)[] }) {
  const W = 76, H = 22, xs = vs.map((v) => v ?? 0), hi = Math.max(0, ...xs), lo = Math.min(0, ...xs), span = hi - lo;
  if (!span) return null;
  const w = W / vs.length, y = (v: number) => ((hi - v) / span) * H;
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {vs.map((v, i) => v !== null && <rect key={i} data-last={i === vs.length - 1 ? "" : undefined} x={i * w + 1} width={w - 2} y={Math.min(y(Math.max(0, v)), H - 1.5)} height={Math.max(1.5, (Math.abs(v) / span) * H)} rx={1.2} />)}
    </svg>
  );
}

export default function StatementTables({ ticker, financials, es }: { ticker: string; financials: any; es: boolean }) {
  const [by, setBy] = useState<By>("annual"), [lens, setLens] = useState<Lens>("amount"), [every, setEvery] = useState(false);
  const [back, setBack] = useState(0), [copied, setCopied] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => setBack(0), [ticker, by]);
  const annual = financials?.annualAll?.length ? financials.annualAll : financials?.annual ?? [], quarterly = financials?.quarterlyAll?.length ? financials.quarterlyAll : financials?.quarterly ?? [];
  const all = useMemo(() => statementColumns(annual, quarterly, by), [annual, quarterly, by]);
  const { sections, hidden } = useMemo(() => statementSections(all.map((c) => c.p), every), [all, every]);
  const more = useMemo(() => (every ? statementSections(all.map((c) => c.p), false).hidden : hidden), [all, every, hidden]);
  const max = Math.max(0, all.length - SHOWN[by]), off = Math.min(back, max), cols = all.slice(Math.max(0, all.length - SHOWN[by] - off), all.length - off);
  // En pantallas estrechas la tabla se desliza: se abre por el periodo más reciente
  useLayoutEffect(() => { const e = box.current; if (e) e.scrollLeft = e.scrollWidth; }, [ticker, by, off, lens]);

  const seg = <T extends string>(label: string, now: T, set: (v: T) => void, xs: [T, string][]) => (
    <div className="dv-seg" role="group" aria-label={label}>{xs.map(([v, t]) => <button key={v} type="button" aria-pressed={now === v} onClick={() => set(v)}>{t}</button>)}</div>
  );
  const period = seg<By>(es ? "Periodo" : "Period", by, setBy, [["annual", es ? "Anual" : "Annual"], ["quarterly", es ? "Trimestral" : "Quarterly"]]);
  if (!cols.length) return <section className="dv dv-st fs" id="company-statements"><header><p>{es ? "No hay estados financieros de esta empresa." : "There are no financial statements for this company."}</p><div className="dv-st-actions">{period}</div></header></section>;

  const label = (c: Column, s?: Section) => (c.p.ttm && s?.id !== "balance" ? (es ? "12 meses" : "Last 12 mo.") : monthOf(String(c.p.date), es));
  const under = (c: Column, s: Section) => (c.p.ttm && s.id === "balance" ? null : c.p.ttm ? (es ? `a ${monthOf(String(c.p.date), es)}` : `to ${monthOf(String(c.p.date), es)}`) : by === "quarterly" && c.p.fiscalQuarter ? `${es ? "T" : "Q"}${c.p.fiscalQuarter} ${c.p.fiscalYear ?? ""}` : null);
  const value = (r: Row, s: Section, c: Column) => (r.id === "growth" ? salesGrowth(c) : lens === "growth" ? growth(r, c) : lens === "weight" ? weight(r, s, c.p) : r.get(c.p));
  const show = (r: Row, s: Section, c: Column) => {
    const v = value(r, s, c);
    if (r.id === "growth" || lens === "growth") return jump(v);
    if (lens === "weight" || r.as === "pct") return pc(v);
    return v === null ? "—" : `${approx(r, c.p) ? "≈ " : ""}${r.as === "share" ? usd(v) : r.as === "count" ? amount(v, "") : amount(v)}`;
  };
  const tone = (r: Row, v: number | null) => (v === null || !v ? undefined : lens === "growth" ? (r.good ? (v > 0 ? "up" : "down") : undefined) : v < 0 && (r.good || r.look === "sub" && r.as === "pct") ? "down" : undefined);
  // Al ver crecimientos o pesos sobran los ratios, que ya son eso mismo
  // y una partida sin nada en los periodos que se ven no ocupa una fila
  const rowsOf = (s: Section) => s.rows.filter((r) => (r.id === "growth" || cols.some((c) => r.get(c.p))) && (lens === "amount" || (r.as !== "pct" && (lens === "growth" ? readable(r) : !r.as))));
  const guessed = lens !== "growth" && cols.some((c) => sections.some((s) => rowsOf(s).some((r) => approx(r, c.p)))), apart = lens !== "weight" && cols.some((c) => c.apart);

  const slimmer = cols.some((c) => c.p.ttm) && keptSales(annual, quarterly) !== undefined;

  const copy = async () => {
    const raw = (r: Row, s: Section, c: Column) => { const v = value(r, s, c); return v === null ? "" : String(lens !== "amount" || r.as === "pct" ? Math.round(v * 100) / 10000 : r.as === "share" ? v : Math.round(v)); };
    const lines = [[`${ticker} (USD)`, ...cols.map((c) => label(c))], ...sections.flatMap((s) => [[s.name[es ? 1 : 0], ...cols.map(() => "")], ...rowsOf(s).map((r) => [r.name[es ? 1 : 0], ...cols.map((c) => raw(r, s, c))])])];
    try { await navigator.clipboard.writeText(lines.map((l) => l.join("\t")).join("\n")); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* sin permiso para copiar */ }
  };

  const say = {
    amount: es ? "Lo que la empresa ha publicado. Lo que resta va con signo menos, así cada bloque suma de arriba abajo." : "What the company has reported. What it subtracts carries a minus sign, so each block adds up from top to bottom.",
    growth: es ? "Cuánto ha cambiado cada partida frente a un año antes." : "How much each line has changed from a year earlier.",
    weight: es ? "Cada partida como parte de las ventas. En el balance, como parte del activo." : "Each line as a share of revenue. In the balance sheet, as a share of total assets.",
  }[lens];

  return (
    <section className="dv dv-st fs" id="company-statements">
      <header>
        <p>{say}</p>
        <div className="dv-st-actions">
          {seg<Lens>(es ? "Qué se ve" : "What is shown", lens, setLens, [["amount", es ? "Importe" : "Amount"], ["growth", es ? "Crecimiento" : "Growth"], ["weight", es ? "Peso" : "Share"]])}
          {period}
        </div>
      </header>
      <div className="dv-card dv-st-card">
        <div className="dv-scroll" ref={box}>
          <table>
            <colgroup><col className="fs-name" />{cols.map((_, i) => <col key={i} />)}<col className="fs-trend" /></colgroup>
            <thead className="sr-only"><tr><th scope="col">USD</th>{cols.map((c, i) => <th key={i} scope="col">{label(c)}</th>)}<th scope="col">{es ? "Tendencia" : "Trend"}</th></tr></thead>
            <tbody>
              {sections.map((s) => (
                <Fragment key={s.id}>
                  <tr className="dv-st-sec">
                    <th scope="rowgroup"><b>{s.name[es ? 1 : 0]}</b><small>{s.say[es ? 1 : 0]}</small></th>
                    {cols.map((c, i) => <td key={i} data-ttm={c.p.ttm ? "" : undefined} aria-hidden="true">{label(c, s)}{under(c, s) && <small>{under(c, s)}</small>}</td>)}
                    <td className="fs-trend" data-alone={by === "annual" && lens === "amount" ? undefined : ""} aria-hidden="true">{es ? "Tendencia" : "Trend"}{by === "annual" && lens === "amount" && <small>{es ? "al año" : "a year"}</small>}</td>
                  </tr>
                  {rowsOf(s).map((r) => {
                    const vs = cols.map((c) => value(r, s, c)), rate = by === "annual" && lens === "amount" ? perYear(r, cols) : null;
                    return (
                      <tr key={r.id} data-strong={r.look === "strong" ? "" : undefined} data-sub={r.look === "sub" ? "" : undefined}>
                        <th scope="row">{r.name[es ? 1 : 0]}</th>
                        {cols.map((c, i) => <td key={i} data-ttm={c.p.ttm ? "" : undefined} data-tone={tone(r, vs[i])}>{show(r, s, c)}</td>)}
                        <td className="fs-trend">{r.look !== "sub" && <span><Trend vs={lens === "amount" && !r.good ? vs.map((v) => (v !== null && vs.every((x) => x === null || x <= 0) ? -v : v)) : vs} /><b>{rate !== null ? jump(rate) : ""}</b></span>}</td>
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <footer>
        {max > 0 && (
          <div className="fs-pager">
            <button type="button" onClick={() => setBack(Math.min(max, off + STEP[by]))} disabled={off >= max} aria-label={es ? "Periodos anteriores" : "Earlier periods"}><ChevronLeft size={17} /></button>
            <span>{monthOf(String(cols[0].p.date), es)} – {monthOf(String(cols.at(-1)!.p.date), es)}</span>
            <button type="button" onClick={() => setBack(Math.max(0, off - STEP[by]))} disabled={!off} aria-label={es ? "Periodos más recientes" : "More recent periods"}><ChevronRight size={17} /></button>
          </div>
        )}
        {more > 0 && <button type="button" className="dk-btn" aria-pressed={every} onClick={() => setEvery(!every)}>{every ? (es ? "Solo las principales" : "Main lines only") : es ? `Todas las partidas (+${more})` : `All lines (+${more})`}</button>}
        <button type="button" className="dk-btn" onClick={copy}>{copied ? <Check size={15} /> : <FileSpreadsheet size={15} />}{copied ? (es ? "Copiado" : "Copied") : es ? "Copiar a Excel" : "Copy to Excel"}</button>
      </footer>
      {guessed && <p className="dv-note">{es ? "≈ La empresa se ha separado de parte de su negocio y aún no ha vuelto a publicar ese periodo sin ella. La cifra está llevada al negocio de hoy con lo que ya ha rehecho." : "≈ The company has separated from part of its business and hasn't republished that period without it yet. The figure is taken to today's business using what it has restated so far."}</p>}
      {slimmer && <p className="dv-note">{es ? "Los 12 meses ya no cuentan el negocio del que se ha separado; los años cerrados, sí. Por eso parecen bajar las ventas." : "The last 12 months no longer count the business it separated from; the full years still do. That is why revenue seems to fall."}</p>}
      {apart && <p className="dv-note">{es ? "Sin crecimiento donde el año anterior aún cuenta el negocio del que se separó: no serían cifras comparables." : "No growth is shown where the year before still counts the business it separated from: the figures wouldn't be comparable."}</p>}
    </section>
  );
}
