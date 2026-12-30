// Finanzas → Análisis: lo que dicen las cuentas sin leerlas. Titular, qué crece más deprisa que las ventas, en qué se va
// cada 100 $ y las señales de su tipo de empresa. Sin IA: cálculo en utils/statementAnalysis.ts, textos en analysisText.ts.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, Check, ChevronDown, Eye, Info } from "lucide-react";
import { classificationOf } from "../../data/tickerClassification";
import { getStock } from "../../utils/financialsCache";
import { analyzeStatements, type Lens, type Line, type Signal, type StatementAnalysis as Analysis, type Tone } from "../../utils/statementAnalysis";
import Popover from "../desktop/Popover";
import { big, pc } from "../dcf/dcfText";
import Chart from "./Chart";
import { cents, headlineText, lensName, lineText, monthOf, outpaces, periodText, raceText, salesWord, seriesName, sg, signalName, signalText, signalValue, signalWhat, templateText, toneName, whyText } from "./analysisText";

export const Tip = ({ name, text, es, width = 290 }: { name: string; text: string; es: boolean; width?: number }) => (
  <Popover label={`${name}: ${es ? "qué es" : "what it is"}`} trigger={<><b>{name}</b><Info size={15} aria-hidden="true" /></>} triggerClass="dv-info" width={width}>
    {() => <p>{text}</p>}
  </Popover>
);

/** Crecimiento que no se puede dar en %: cambio de signo. */
export const turn = (now: number, before: number, es: boolean) =>
  now >= 0 && before < 0 ? (es ? "Deja las pérdidas" : "Out of losses") : now < 0 && before >= 0 ? (es ? "Pasa a pérdidas" : "Into losses") : now < 0 ? (now > before ? (es ? "Pierde menos" : "Smaller loss") : es ? "Pierde más" : "Bigger loss") : "—";

function Hero({ a, es, children }: { a: Analysis; es: boolean; children: ReactNode }) {
  const tpl = templateText(a.template, es), fin = a.template === "bank" || a.template === "insurer" || a.template === "manager" || a.template === "reit";
  const delta = (g: number | null, now: number, before: number) => (g === null ? turn(now, before, es) : sg(g));
  const good = (g: number | null, now: number, before: number) => ((g ?? now - before) >= 0 ? "up" : "down");
  const tiles = [
    { name: seriesName("revenue", es, a.template), value: big(a.revenue.now), delta: sg(a.revenue.growth), tone: a.revenue.growth >= 0 ? "up" : "down", chart: a.revenue.chart },
    ...(a.margin ? [{ name: a.margin.id === "op" ? (es ? "Margen operativo" : "Operating margin") : es ? "Margen antes de impuestos" : "Pre-tax margin", value: pc(a.margin.now), delta: `${a.margin.now >= a.margin.before ? "+" : "−"}${Math.abs(a.margin.now - a.margin.before).toFixed(1)} ${es ? "pts" : "pts"}`, tone: a.margin.now >= a.margin.before ? "up" : "down", chart: a.margin.chart }] : []),
    { name: es ? "Beneficio neto" : "Net profit", value: big(a.net.now), delta: delta(a.net.growth, a.net.now, a.net.before), tone: good(a.net.growth, a.net.now, a.net.before), chart: a.net.chart },
    ...(a.fcf ? [{ name: es ? "Caja libre" : "Free cash flow", value: big(a.fcf.now), delta: a.fcf.before === null ? "" : delta(a.fcf.growth, a.fcf.now, a.fcf.before), tone: a.fcf.before === null ? "" : good(a.fcf.growth, a.fcf.now, a.fcf.before), chart: a.fcf.chart }] : []),
  ];
  return (
    <section className="dv-hero fa-hero" data-fin={fin || undefined}>
      <div className="fa-kind">
        <div><Tip name={tpl.name} text={tpl.text} es={es} width={310} /><p className="dv-k">{periodText(a, es)}</p></div>
        {children}
      </div>
      <p className="fa-head">{headlineText(a, es)}.</p>
      <p className="fa-why">{whyText(a, es)}</p>
      <dl className="fa-tiles">
        {tiles.map((x) => (
          <div key={x.name}>
            <dt>{x.name}</dt>
            <dd>{x.value} <small data-tone={x.tone}>{x.delta}</small></dd>
            <Chart data={x.chart} es={es} template={a.template} height={44} bare />
          </div>
        ))}
      </dl>
    </section>
  );
}

interface RaceRow { key: string; name: string; now: number; before: number | null; growth: number | null; kind: "sales" | "cost" | "profit"; fast?: boolean; chart: Analysis["revenue"]["chart"] }

function Race({ a, es }: { a: Analysis; es: boolean }) {
  const g = a.revenue.growth;
  const shown = a.lines.filter((l) => !["finance", "tax", "partners"].includes(l.id));
  const rows = useMemo(() => {
    const of = (l: Line): RaceRow => ({ key: l.id, name: lineText(l.id, es).name, now: l.now, before: l.before, growth: l.growth, kind: l.role, fast: outpaces(l, g), chart: l.chart });
    const costs = shown.filter((l) => l.role === "cost").sort((x, y) => (y.growth ?? -1e9) - (x.growth ?? -1e9)).map(of);
    // El beneficio neto y la caja ya van arriba, con su crecimiento
    const profit = shown.filter((l) => l.role === "profit").slice(0, 1).map(of);
    const sales: RaceRow = { key: "revenue", name: seriesName("revenue", es, a.template), now: a.revenue.now, before: a.revenue.before, growth: g, kind: "sales", chart: a.revenue.chart };
    return { sales, costs, profit };
  }, [a, es]);
  // Abierta de entrada la línea que más pesa: la que más crece por encima de las ventas o, si no hay, la que explica el margen
  const first = [...shown].filter((l) => outpaces(l, g)).sort((x, y) => y.share - y.shareBefore - (x.share - x.shareBefore))[0]?.id ?? a.driver?.id ?? rows.costs[0]?.key ?? null;
  const [open, setOpen] = useState<string | null>(first);
  useEffect(() => setOpen(first), [a]);
  const values = [rows.sales, ...rows.costs, ...rows.profit].map((r) => r.growth).filter((v): v is number => v !== null);
  const capAt = Math.max(Math.abs(g) * 2.4, 24), hi = Math.min(capAt, Math.max(1, ...values)), lo = Math.max(-capAt, Math.min(0, ...values)), span = hi - lo;
  const at = (v: number) => ((Math.min(hi, Math.max(lo, v)) - lo) / span) * 100;
  const sw = salesWord(a.template, es);
  const row = (r: RaceRow) => {
    const on = open === r.key, v = r.growth;
    return (
      <li key={r.key} data-open={on || undefined}>
        <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : r.key)}>
          <span className="fa-row-name"><b>{r.name}</b><small>{big(r.before)} → {big(r.now)}</small></span>
          <span className="dv-track" aria-hidden="true">
            {v !== null && <i data-tone={r.kind === "sales" ? "price" : r.fast ? "sub" : r.kind === "cost" ? "past" : "total"} data-cut={v > hi ? "end" : v < lo ? "start" : undefined} style={{ left: `${Math.min(at(0), at(v))}%`, width: `${Math.max(0.6, Math.abs(at(v) - at(0)))}%` }} />}
            <u style={{ left: `${at(g)}%` }} />
          </span>
          <strong data-tone={r.fast ? "sub" : undefined}>{v === null ? (r.before !== null ? turn(r.now, r.before, es) : "—") : sg(v)}</strong>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        {on && <Chart data={r.chart} es={es} template={a.template} height={132} alert={r.fast} />}
        {on && r.chart.unit === "index" && <p className="dv-note">{es ? `Las dos valen 100 en ${monthOf(r.chart.base ?? a.from, es)}: la que acaba más alta es la que más ha crecido desde entonces.` : `Both are 100 in ${monthOf(r.chart.base ?? a.from, es)}: whichever ends higher has grown more since then.`}</p>}
      </li>
    );
  };
  return (
    <section className="dv-card fa-race">
      <header><h3>{es ? "Qué crece más deprisa" : "What's growing fastest"}</h3><p>{raceText(a, shown, es)}</p></header>
      <ul className="fa-rows">{row(rows.sales)}</ul>
      {rows.costs.length > 0 && <><h4>{es ? "Lo que gasta" : "What it spends"}</h4><ul className="fa-rows">{rows.costs.map(row)}</ul></>}
      {rows.profit.length > 0 && <><h4>{es ? "Lo que le queda" : "What it keeps"}</h4><ul className="fa-rows">{rows.profit.map(row)}</ul></>}
      <ul className="dv-legend">
        <li><u />{es ? `Crecimiento de ${sw === "ingresos" ? "los ingresos" : "las ventas"}` : `Growth in ${sw}`}</li>
        <li><i style={{ background: "var(--m-down)" }} />{es ? `Gasto que crece más que ${sw === "ingresos" ? "los ingresos" : "las ventas"}` : `Cost growing faster than ${sw}`}</li>
      </ul>
    </section>
  );
}

function Hundred({ a, es }: { a: Analysis; es: boolean }) {
  const sw = salesWord(a.template, es);
  let left = 100;
  const bars = a.lines.map((l) => { if (l.role === "profit") { left = l.share; return { l, from: 0, to: l.share }; } const from = left; left -= l.share; return { l, from, to: left }; });
  const lo = Math.min(0, ...bars.map((b) => Math.min(b.from, b.to))), hi = Math.max(100, ...bars.map((b) => Math.max(b.from, b.to))), at = (v: number) => ((v - lo) / (hi - lo)) * 100;
  const verb = a.template === "bank" || a.template === "insurer" || a.template === "manager" || a.template === "reit" ? (es ? "ingresa" : "it takes in") : es ? "vende" : "it sells";
  return (
    <section className="dv-card fa-hundred">
      <header>
        <h3>{es ? `De cada $100 que ${verb}` : `Out of every $100 ${verb}`}</h3>
        <p>{es ? "Lo que se lleva cada gasto hasta llegar al beneficio. En pequeño, cuánto suma o resta frente al periodo anterior." : "What each cost takes on the way down to profit. In small, how much it adds or takes away against the earlier period."}</p>
      </header>
      <ol className="dv-steps fa-steps">
        <li><div className="dv-step-text"><b>{es ? sw.charAt(0).toUpperCase() + sw.slice(1) : sw.charAt(0).toUpperCase() + sw.slice(1)}</b></div><div className="dv-track" aria-hidden="true"><i data-tone="price" style={{ left: `${at(0)}%`, width: `${at(100) - at(0)}%` }} /></div><strong>$100</strong></li>
        {bars.map(({ l, from, to }) => {
          const d = (l.share - l.shareBefore) * (l.role === "profit" ? 1 : -1), tx = lineText(l.id, es), flat = Math.abs(d) < 0.05;
          return (
            <li key={l.id} className={l.role === "profit" ? "dv-step-total" : undefined}>
              <div className="dv-step-text"><Tip name={tx.name} text={tx.text} es={es} /></div>
              <div className="dv-track" aria-hidden="true"><i data-tone={l.role === "profit" ? (l.share < 0 ? "sub" : "total") : l.share < 0 ? "gain" : "past"} style={{ left: `${at(Math.min(from, to))}%`, width: `${Math.max(0.6, at(Math.max(from, to)) - at(Math.min(from, to)))}%` }} /></div>
              <strong>{l.role === "cost" ? `${l.share < 0 ? "+" : ""}${cents(-l.share)}` : cents(l.share)}
                <small data-tone={flat ? undefined : d > 0 ? "up" : "down"}>{flat ? (es ? "igual" : "same") : `${d > 0 ? "+" : "−"}$${Math.abs(d).toFixed(1)}`}</small>
              </strong>
            </li>
          );
        })}
      </ol>
      {a.lines.some((l) => l.id === "other") && <p className="dv-note">{es ? "Otros gastos: lo que la empresa no desglosa." : "Other costs: what the company doesn't break down."}</p>}
    </section>
  );
}

export const TONE_ICON: Record<Tone, typeof Check> = { good: Check, watch: Eye, bad: AlertTriangle, info: Info };
function SignalItem({ s, a, es }: { key?: string; s: Signal; a: Analysis; es: boolean }) {
  const Icon = TONE_ICON[s.tone];
  return (
    <li className="fa-sig" data-tone={s.tone}>
      <span className="fa-tone"><Icon size={13} aria-hidden="true" />{toneName(s.tone, es)}</span>
      <Tip name={signalName(s.id, es)} text={signalWhat(s.id, es)} es={es} />
      <strong>{signalValue(s, es)}{s.before !== undefined && <small>{es ? "antes" : "was"} {signalValue(s, es, s.before)}</small>}</strong>
      <p>{signalText(s, a, es)}</p>
      {s.chart && <Chart data={s.chart} es={es} template={a.template} signed={s.id !== "provisions"} />}
    </li>
  );
}

function Signals({ a, es }: { a: Analysis; es: boolean }) {
  const list = (["bad", "watch", "good", "info"] as const).flatMap((t) => a.signals.filter((s) => s.tone === t));
  if (!list.length) return null;
  const n = (...t: Tone[]) => a.signals.filter((s) => t.includes(s.tone)).length, watch = n("bad", "watch"), good = n("good");
  return (
    <section className="dv-card fa-signals">
      <header>
        <h3>{es ? "Qué mirar en esta empresa" : "What to look at in this company"}</h3>
        <p>
          {[watch > 0 && (es ? `${watch} ${watch === 1 ? "señal" : "señales"} a vigilar` : `${watch} to watch`), good > 0 && (es ? `${good} que ${good === 1 ? "va" : "van"} bien` : `${good} going well`)].filter(Boolean).join(es ? " y " : " and ") || (es ? "Nada que destacar en ningún sentido" : "Nothing stands out either way")}.
          {a.calm.length > 0 && ` ${es ? "Sin cambios que destacar: " : "No notable change: "}${a.calm.map((id) => { const x = signalName(id, es); return x.charAt(0).toLowerCase() + x.slice(1); }).join(", ")}.`}
        </p>
      </header>
      <ul>{list.map((s) => <SignalItem key={s.id} s={s} a={a} es={es} />)}</ul>
    </section>
  );
}

export default function StatementAnalysis({ ticker, financials, language, onStatements }: { ticker: string; financials: any; language: "EN" | "ES"; onStatements: () => void }) {
  const es = language === "ES", known = !!classificationOf(ticker);
  const [lens, setLens] = useState<Lens>("ttm");
  // El tipo de empresa sale de la clasificación propia; si no está en ella, del perfil de Yahoo
  const [quote, setQuote] = useState<{ t: string; q: any } | null>(null);
  useEffect(() => {
    if (known) return;
    let live = true;
    getStock(ticker).then((q: any) => live && setQuote({ t: ticker, q: q ?? null })).catch(() => live && setQuote({ t: ticker, q: null }));
    return () => { live = false; };
  }, [ticker, known]);
  const waiting = !known && quote?.t !== ticker;
  const a = useMemo(() => (waiting || !financials ? null : analyzeStatements(ticker, financials, quote?.t === ticker ? quote.q : undefined, lens)), [ticker, financials, quote, lens, waiting]);
  if (waiting) return <div className="dv dv-skel" aria-busy="true"><i /><i /></div>;
  if (!a) return (
    <div className="dv fa">
      <section className="dv-hero dv-blocked">
        <h3>{es ? `Aún no hay dos periodos comparables de ${ticker}` : `No two comparable periods for ${ticker} yet`}</h3>
        <p className="dv-say">{es ? "El análisis compara las cuentas con las de un año antes. Pasa con las que acaban de salir a bolsa o de separarse de otra, y con los fondos, que no tienen cuentas propias." : "The analysis sets the accounts against those of a year earlier. This happens with recent listings and spin-offs, and with funds, which have no accounts of their own."}</p>
        <button type="button" className="dv-port-more" style={{ marginTop: 14 }} onClick={onStatements}>{es ? "Ver los estados financieros" : "See the statements"}</button>
      </section>
    </div>
  );
  return (
    <div className="dv fa" id="statement-analysis">
      <Hero a={a} es={es}>{a.lenses.length > 1 && (
        <div className="dv-seg fa-lens" role="group" aria-label={es ? "Periodo que se compara" : "Period compared"}>
          {a.lenses.map((l) => <button key={l} type="button" aria-pressed={a.lens === l} onClick={() => setLens(l)}>{lensName(l, a, es)}</button>)}
        </div>
      )}</Hero>
      <div className="fa-two"><Race a={a} es={es} />{a.lines.length > 1 && <Hundred a={a} es={es} />}</div>
      <Signals a={a} es={es} />
    </div>
  );
}
