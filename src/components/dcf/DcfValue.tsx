// Valor intrínseco: la media de varios métodos (utils/intrinsicValue.ts) y de dónde sale.
// Orden de lectura: valor frente a precio → cada método y la media → dos botones, DCF (el de partida) y Motores, que
// cambian todo lo de debajo. El DCF por dentro: cascada en dólares por acción, caja año a año, qué descuenta el precio y avisos. En bancos y demás financieras el DCF es el dinero que
// pueden repartir (`model.equity`): cambian los textos, no la estructura. Los supuestos del DCF van al lado (debajo en el teléfono) y cambian todo al moverlos.
import { useId, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { AlertTriangle, Check, ChevronDown, Copy, RotateCcw } from "lucide-react";
import { growthPath, impliedGrowth, impliedReturn, runDcf, scenarioDrivers, type DcfModel, type DcfScenarioId, type ModelDrivers } from "../../utils/threeStatementModel";
import { intrinsicValue, type EngineCustom, type IntrinsicValue } from "../../utils/intrinsicValue";
import { big, blockText, flagText, isNum, memoText, pc, scenarioName, usd } from "./dcfText";
import { fxNote } from "../../utils/i18nLabels";
import type { FxInfo } from "../../data/localCurrency";
import AnalystGrowth from "./AnalystGrowth";
import { keptSales } from "../../utils/forecast";
import Methods, { change } from "./Methods";
import { skipWhy } from "./methodText";
import EnginesOfReturn, { EnginesDetails } from "../bogle/EnginesOfReturn";

interface Props {
  key?: string;
  ticker: string;
  fin: any;
  points: any[];
  quote: any;
  scenario: DcfScenarioId;
  custom: ModelDrivers | null;
  iv: IntrinsicValue;
  /** Cambia cuando llegan los comparables */
  peersVersion: number;
  onScenario: (s: DcfScenarioId) => void;
  onCustom: (d: ModelDrivers) => void;
  engines: EngineCustom | null;
  onEngines: (c: EngineCustom | null) => void;
  source: string;
  es: boolean;
}

const HARD = new Set(["financial", "reit", "foreign", "no_data", "no_shares"]);

export default function DcfValue({ ticker, fin, points, quote, scenario, custom, iv, peersVersion, onScenario, onCustom, engines, onEngines, source, es }: Props) {
  const price = Number(quote?.price) || 0;
  const model = iv.dcf;
  const run = (s: DcfScenarioId, d?: ModelDrivers) => runDcf(fin?.annual, fin?.quarterly, quote, s, d);
  const range = useMemo(() => {
    const at = (s: DcfScenarioId) => intrinsicValue(fin, quote, points, s, undefined, engines).value;
    return { bear: at("bear"), base: at("base"), bull: at("bull") };
  }, [fin, quote, points, peersVersion, engines]);

  const now = model.block ? null : model.valuation!.fairValuePerShare; // el DCF; la media es iv.value
  const editable = !(model.block && HARD.has(model.block)) && !!model.calibration;
  const drivers = editable ? scenarioDrivers(model.calibration!, scenario, custom ?? undefined) : null;

  const [tab, setTab] = useState<"dcf" | "engines">("dcf");
  const noEngines = iv.engines ? null : iv.methods.find((m) => m.id === "engines");
  const any = now !== null || !!drivers || !!iv.engines;

  return (
    <div className="dv-page">
      <div className="dv-top">
        {iv.value === null ? <Blocked iv={iv} ticker={ticker} es={es} /> : <Hero ticker={ticker} price={price} iv={iv} fx={fin?.fx} now={iv.value} range={range} scenario={scenario} onScenario={onScenario} es={es} />}
        <Methods iv={iv} price={price} isBank={!!model.equity} es={es} />
      </div>
      {any && (
        <>
          <div className="dv-seg dv-tabs" role="group" aria-label={es ? "Qué método ver por dentro" : "Which method to look inside"}>
            <button type="button" aria-pressed={tab === "dcf"} onClick={() => setTab("dcf")}>DCF</button>
            <button type="button" aria-pressed={tab === "engines"} onClick={() => setTab("engines")}>{es ? "Motores" : "Engines"}</button>
          </div>
          {tab === "dcf" ? (
            <div className="dv-grid" id="dcf-inside" data-solo={drivers ? undefined : ""}>
              <div className="dv-main">
                {now === null ? <NoDcf code={model.block!} ticker={ticker} es={es} /> : (
                  <>
                    <Bridge model={model} price={price} es={es} />
                    <CashYears model={model} es={es} />
                    {price > 0 && <Implied model={model} price={price} es={es} />}
                    <AnalystGrowth ticker={ticker} model={model} kept={keptSales(fin?.annual, fin?.quarterly)} es={es} />
                  </>
                )}
              </div>
              {drivers && <aside><div className="dv-side">
                <Assumptions model={model} average={iv.value} drivers={drivers} scenario={scenario} now={now} price={price} run={run} onCustom={onCustom} onReset={() => onScenario("base")} es={es} />
                {now !== null && model.valuation!.flags.length > 0 && (
                  <section className="dv-card dv-flags">
                    <h3>{es ? "Antes de fiarte del DCF" : "Before you trust the DCF"}</h3>
                    <ul>
                      {model.valuation!.flags.map((f) => (
                        <li key={f.code} data-level={f.level}><AlertTriangle size={15} aria-hidden="true" /><span>{flagText(f, es)}</span></li>
                      ))}
                    </ul>
                  </section>
                )}
              </div></aside>}
            </div>
          ) : iv.engines ? (
            <EnginesOfReturn view={iv.engines} average={iv.value} onScenario={(s) => { if (s !== scenario && !(scenario === "custom" && s === "base")) onScenario(s); }} onCustom={onEngines} es={es} />
          ) : (
            <section className="dv-card dv-blocked"><h3>{es ? "Aquí los motores de retorno no sirven" : "The engines of return don't work here"}</h3>{noEngines && <p className="dv-say">{skipWhy(noEngines, es)}</p>}</section>
          )}
          <Details iv={iv} tab={tab} ticker={ticker} scenario={scenario} source={source} price={price} es={es} />
        </>
      )}
    </div>
  );
}

function NoDcf({ code, ticker, es }: { code: NonNullable<DcfModel["block"]>; ticker: string; es: boolean }) {
  const { title, text } = blockText(code, ticker, es);
  return <section className="dv-card dv-blocked"><h3>{title}</h3><p className="dv-say">{text}</p></section>;
}

function Blocked({ iv, ticker, es }: { iv: IntrinsicValue; ticker: string; es: boolean }) {
  // Con un solo método no hay media: se dice, y su cifra queda en la lista de métodos
  const { title, text } = iv.used
    ? { title: es ? `No hay métodos suficientes para valorar ${ticker}` : `Not enough methods to value ${ticker}`, text: es ? "Solo sirve uno, y una sola cifra no es una media. Debajo verás cuál es y por qué no cuentan los demás." : "Only one works, and a single figure isn't an average. Below you can see which one, and why the others don't count." }
    : blockText(iv.dcf.block ?? "no_data", ticker, es);
  return (
    <section className="dv-hero dv-blocked">
      <h3>{title}</h3>
      <p className="dv-say">{text}</p>
    </section>
  );
}

/** Cuánto se aleja el valor del precio, medido sobre el precio como en la lista de métodos y en Posiciones. */
const gapText = (price: number, now: number) => (price / now >= 3 ? `${(price / now).toFixed(1)}×` : `${Math.abs((now / price - 1) * 100).toFixed(0)}%`);

// ---------------------------------------------------------------- 1. valor frente a precio

/** El precio como una raya sobre una barra, con su cifra encima. */
const PriceMark = ({ price, at, es }: { price: number; at: number; es: boolean }) => (
  <span className="dv-scale-price" data-edge={at > 82 ? "end" : at < 18 ? "start" : undefined} style={{ left: `${at}%` }}><em>{es ? "Precio" : "Price"} {usd(price)}</em></span>
);

/** Valor frente a precio con sus tres escenarios. Lo usan las acciones y los fondos (FundValue.tsx); `children` es la nota. */
export function ValueHero({ label, ticker, price, now, range, scenario, onScenario, children, es }: {
  label: string; ticker: string; price: number; now: number; range: Record<"bear" | "base" | "bull", number | null>; scenario: DcfScenarioId; onScenario: (s: DcfScenarioId) => void; children: ReactNode; es: boolean;
}) {
  const over = price > 0 ? (price / now - 1) * 100 : NaN;
  const near = Math.abs(over) < 10;
  const tone = near ? "flat" : over > 0 ? "down" : "up";
  const lo = range.bear ?? Math.min(now, range.base ?? now), hi = range.bull ?? Math.max(now, range.base ?? now);
  const pts = [lo, hi, now, ...(price > 0 ? [price] : [])];
  const min = Math.min(...pts), max = Math.max(...pts), pad = (max - min) * 0.07 || 1;
  const x = (v: number) => ((v - min + pad) / (max - min + 2 * pad)) * 100;
  const inside = price >= lo && price <= hi;
  const gap = gapText(price, now);

  return (
    <section className="dv-hero">
      <p className="dv-k">{label}</p>
      <p className="dv-big" data-testid="intrinsic-value">{usd(now)}</p>
      {price > 0 && (
        <p className="dv-say" data-tone={tone}>
          {near
            ? es ? <>{ticker} cuesta {usd(price)}, <b>cerca de su valor</b>.</> : <>{ticker} costs {usd(price)}, <b>close to its value</b>.</>
            : price / now >= 3
              ? es ? <>{ticker} cuesta {usd(price)}, <b>{gap} su valor</b>.</> : <>{ticker} costs {usd(price)}, <b>{gap} its value</b>.</>
              : es ? <>{ticker} cuesta {usd(price)} y su valor está <b>un {gap} por {price > now ? "debajo" : "encima"}</b>.</> : <>{ticker} costs {usd(price)} and its value is <b>{gap} {price > now ? "below that" : "above that"}</b>.</>}
        </p>
      )}
      <div className="dv-scale" aria-hidden="true">
        <i className="dv-scale-band" style={{ left: `${x(lo)}%`, width: `${Math.max(1, x(hi) - x(lo))}%` }} />
        <i className="dv-scale-dot" style={{ left: `${x(now)}%` }} />
        {price > 0 && <PriceMark price={price} at={x(price)} es={es} />}
      </div>
      <div className="dv-scen" role="group" aria-label={es ? "Escenario" : "Scenario"}>
        {(["bear", "base", "bull"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={scenario === s} onClick={() => onScenario(s)}>
            <span>{scenarioName(s, es)}</span>
            <b>{range[s] === null ? "—" : usd(range[s])}</b>
            {price > 0 && range[s] !== null && <small data-tone={range[s]! >= price ? "up" : "down"}>{change(range[s]!, price)}</small>}
          </button>
        ))}
        {scenario === "custom" && <button type="button" aria-pressed="true" disabled><span>{scenarioName("custom", es)}</span><b>{usd(now)}</b>{price > 0 && <small data-tone={now >= price ? "up" : "down"}>{change(now, price)}</small>}</button>}
      </div>
      <p className="dv-note">
        {price > 0 && (inside
          ? es ? "El precio cae entre el escenario bajista y el alcista: no es una diferencia clara. " : "The price sits between the bear and bull cases: the gap isn't clear-cut. "
          : price > hi
            ? es ? "El precio supera incluso el escenario alcista. " : "The price is above even the bull case. "
            : es ? "El precio queda por debajo incluso del escenario bajista. " : "The price is below even the bear case. ")}
        {children}
      </p>
    </section>
  );
}

function Hero({ iv, fx, ticker, es, ...rest }: { ticker: string; price: number; iv: IntrinsicValue; fx?: FxInfo; now: number; range: Record<"bear" | "base" | "bull", number | null>; scenario: DcfScenarioId; onScenario: (s: DcfScenarioId) => void; es: boolean }) {
  const split = iv.low! > 0 ? iv.high! / iv.low! : Infinity; // cuánto discrepan los métodos
  return (
    <ValueHero {...rest} ticker={ticker} es={es} label={es ? `Valor intrínseco por acción · media de ${iv.used} métodos${iv.engines?.custom ? " con tus supuestos" : ""}` : `Intrinsic value per share · average of ${iv.used} methods${iv.engines?.custom ? " with your assumptions" : ""}`}>
      {split > 2.5
        ? es ? `Los métodos no se ponen de acuerdo: van de ${usd(iv.low)} a ${usd(iv.high)}. Toma la media como una orientación.` : `The methods disagree: they range from ${usd(iv.low)} to ${usd(iv.high)}. Take the average as a rough guide.`
        : es ? `Los métodos van de ${usd(iv.low)} a ${usd(iv.high)}.` : `The methods range from ${usd(iv.low)} to ${usd(iv.high)}.`}
      {fx && <span className="dv-fx" data-testid="fx-note">{fxNote(fx, ticker, es, true)}</span>}
    </ValueHero>
  );
}

// ---------------------------------------------------------------- 2. cascada por acción

function Bridge({ model, price, es }: { model: DcfModel; price: number; es: boolean }) {
  const v = model.valuation!, a = model.assumptions!, n = v.shares;
  const sum = (from: number, to: number) => v.years.slice(from, to).reduce((s, y) => s + y.pv, 0) / n;
  const path = growthPath(a), first = path[0] * 100, fifth = path[4] * 100, fast = !model.equity && !!a.growthShape;
  const p1 = sum(0, 5), p2 = sum(5, 10), p3 = v.pvTerminalValue / n;
  const y5 = v.years[4], gT = v.terminalGrowthUsed, eq = model.equity;
  const steps: { k: string; note: string; v: number; tone: "add" | "sub" }[] = [
    {
      k: es ? "Caja de los años 1 a 5" : "Cash from years 1 to 5", v: p1, tone: p1 >= 0 ? "add" : "sub",
      note: eq
        ? es ? `Gana ${big(eq.earnings)} al año${eq.light ? " y apenas necesita capital" : ` con ${big(eq.capital)} de capital propio`}; crecería un ${pc(a.revenueGrowthRate)} anual. En el año 5 ganaría ${big(y5.nopat)}, retendría ${big(y5.reinvestment)} para crecer y podría repartir ${big(y5.fcf)}.` : `It earns ${big(eq.earnings)} a year${eq.light ? " and needs very little capital" : ` on ${big(eq.capital)} of its own capital`}; it would grow ${pc(a.revenueGrowthRate)} a year. In year 5 it would earn ${big(y5.nopat)}, retain ${big(y5.reinvestment)} to grow and could pay out ${big(y5.fcf)}.`
        : es ? `Vende ${big(model.anchor!.revenue)} al año y crecería ${fast ? `un ${pc(first, 0)} el primer año y un ${pc(fifth, 0)} el quinto (${pc(a.revenueGrowthRate)} anual de media)` : `un ${pc(a.revenueGrowthRate)} anual`}. En el año 5 dejaría ${big(y5.fcf)} de caja.` : `It sells ${big(model.anchor!.revenue)} a year and would grow ${fast ? `${pc(first, 0)} in the first year and ${pc(fifth, 0)} in the fifth (${pc(a.revenueGrowthRate)} a year on average)` : `${pc(a.revenueGrowthRate)} a year`}. In year 5 it would leave ${big(y5.fcf)} in cash.`,
    },
    {
      k: es ? "Caja de los años 6 a 10" : "Cash from years 6 to 10", v: p2, tone: p2 >= 0 ? "add" : "sub",
      note: es ? `El crecimiento pasa poco a poco del ${pc(eq ? a.revenueGrowthRate : fifth)} al ${pc(gT)}.` : `Growth moves gradually from ${pc(eq ? a.revenueGrowthRate : fifth)} to ${pc(gT)}.`,
    },
    {
      k: es ? "Caja desde el año 11" : "Cash from year 11 on", v: p3, tone: "add",
      note: es ? `La empresa sigue, creciendo un ${pc(gT)} al año. Es el ${pc(v.pctTerminalValue, 0)} del valor${eq ? "" : " del negocio"}.` : `The company carries on, growing ${pc(gT)} a year. It is ${pc(v.pctTerminalValue, 0)} of the ${eq ? "" : "business "}value.`,
    },
    ...(eq ? [] : [{
      k: v.netDebt > 0 ? (es ? "Menos su deuda" : "Minus its debt") : es ? "Más su caja" : "Plus its cash", v: -v.netDebt / n, tone: (v.netDebt > 0 ? "sub" : "add") as "sub" | "add",
      note: es ? `Debe ${big(v.totalDebt)} y tiene ${big(v.totalCash)} en caja.` : `It owes ${big(v.totalDebt)} and holds ${big(v.totalCash)} in cash.`,
    }]),
  ];
  if (v.minorityInterest / n > 0.005 * v.fairValuePerShare)
    steps.push({ k: es ? "Menos la parte de otros socios" : "Minus other owners' share", v: -v.minorityInterest / n, tone: "sub", note: es ? "Accionistas minoritarios de sus filiales." : "Minority shareholders in its subsidiaries." });

  let acc = 0;
  const bars = steps.map((s) => { const from = acc; acc += s.v; return { ...s, lo: Math.min(from, acc), hi: Math.max(from, acc) }; });
  const min = Math.min(0, ...bars.map((b) => b.lo)), max = Math.max(...bars.map((b) => b.hi), price, v.fairValuePerShare);
  const x = (t: number) => ((t - min) / (max - min)) * 100;
  const bar = (lo: number, hi: number, tone: string) => (
    <div className="dv-track" aria-hidden="true"><i data-tone={tone} style={{ left: `${x(lo)}%`, width: `${Math.max(0.6, x(hi) - x(lo))}%` }} /></div>
  );

  return (
    <section className="dv-card">
      <header>
        <h3>{es ? "La caja futura, paso a paso" : "Future cash, step by step"}</h3>
        <p>{eq
          ? es ? "Una acción de una entidad financiera vale el dinero que podrá repartir a sus dueños, traído a hoy: lo que gana menos lo que debe guardar como capital para crecer. No se resta deuda, porque el dinero de sus clientes es su materia prima y su coste ya está en el beneficio." : "A share in a financial company is worth the money it will be able to pay its owners, in today's terms: what it earns minus the capital it must keep to grow. No debt is subtracted, because its customers' money is its raw material and the cost is already in the profit."
          : es ? "Una acción vale la caja que la empresa generará para sus dueños, traída a dinero de hoy. Todo en dólares por acción." : "A share is worth the cash the company will generate for its owners, in today's money. Everything in dollars per share."}</p>
      </header>
      <ol className="dv-steps">
        {bars.map((b) => (
          <li key={b.k}>
            <div className="dv-step-text"><b>{b.k}</b><small>{b.note}</small></div>
            {bar(b.lo, b.hi, b.tone)}
            <strong data-tone={b.v < 0 ? "sub" : undefined}>{b.v < 0 ? "−" : "+"}{usd(Math.abs(b.v))}</strong>
          </li>
        ))}
        <li className="dv-step-total" data-price={price > 0 ? "" : undefined}>
          <div className="dv-step-text"><b>{es ? "Valor según el DCF" : "Value from the DCF"}</b></div>
          <div className="dv-track">
            <i data-tone="total" style={{ left: `${x(0)}%`, width: `${Math.max(0.6, x(v.fairValuePerShare) - x(0))}%` }} />
            {price > 0 && <PriceMark price={price} at={x(price)} es={es} />}
          </div>
          <strong>{usd(v.fairValuePerShare)}</strong>
        </li>
      </ol>
    </section>
  );
}

// ---------------------------------------------------------------- 3. caja año a año

function CashYears({ model, es }: { model: DcfModel; es: boolean }) {
  const v = model.valuation!, r = model.assumptions!.discountRateWacc;
  const [pick, setPick] = useState(10);
  const y0 = Number(String(model.anchor!.date ?? "").slice(0, 4)) || new Date().getFullYear();
  const eq = model.equity;
  // En una financiera, lo comparable con lo que podrá repartir es lo que ya repartió: dividendos y recompras
  const cashOf = (h: DcfModel["history"][number]) => (eq ? h.equityRepurchaseDividends : h.fcff ?? h.freeCashFlow);
  const past = [...model.history.slice(-4), ...(model.ttm && model.ttm.date !== model.history.at(-1)?.date ? [model.ttm] : [])].map((h) => ({ label: h === model.ttm ? (es ? "hoy" : "now") : String(h.date ?? "").slice(2, 4), v: cashOf(h) })).filter((h) => isNum(h.v));
  const max = Math.max(...v.years.map((y) => y.fcf), ...past.map((p) => p.v), 0), min = Math.min(...v.years.map((y) => y.fcf), ...past.map((p) => p.v), 0);
  const H = (t: number) => (Math.abs(t) / (max - min || 1)) * 100;
  const zero = (max / (max - min || 1)) * 100;
  const pos = (t: number): CSSProperties => (t >= 0 ? { bottom: `${100 - zero}%`, height: `${H(t)}%` } : { top: `${zero}%`, height: `${H(t)}%` });
  const s = v.years[pick - 1];

  return (
    <section className="dv-card">
      <header>
        <h3>{eq ? (es ? "Lo que podrá repartir" : "What it will be able to pay out") : es ? "La caja que esperamos" : "The cash we expect"}</h3>
        <p>
          {es ? <>En {y0 + pick} {eq ? "podría repartir" : "generaría"} <b>{big(s.fcf)}</b>. Como hay que esperar y puede salir mal, hoy equivale a <b>{big(s.pv)}</b>: se descuenta un {pc(r)} por cada año.</>
            : <>In {y0 + pick} it {eq ? "could pay out" : "would generate"} <b>{big(s.fcf)}</b>. Because you have to wait and it may not happen, that is worth <b>{big(s.pv)}</b> today: {pc(r)} is taken off for each year.</>}
        </p>
      </header>
      <div className="dv-bars">
        {past.map((p, i) => (
          <div key={`p${i}`} className="dv-col" data-past="">
            <div className="dv-col-plot"><i style={pos(p.v)} data-kind="past" title={`${p.label}: ${big(p.v)}`} /></div>
            <span>{p.label}</span>
          </div>
        ))}
        {v.years.map((y) => (
          <button key={y.year} type="button" className="dv-col" aria-pressed={pick === y.year} aria-label={`${y0 + y.year}: ${big(y.fcf)}, ${es ? "hoy" : "today"} ${big(y.pv)}`} onClick={() => setPick(y.year)} onPointerEnter={(e) => e.pointerType === "mouse" && setPick(y.year)}>
            <div className="dv-col-plot">
              <i style={pos(y.fcf)} data-kind="future" />
              <i style={pos(y.pv)} data-kind="today" />
            </div>
            <span>{String(y0 + y.year).slice(2)}</span>
          </button>
        ))}
      </div>
      <ul className="dv-legend">
        {past.length > 0 && <li><i data-kind="past" />{eq ? (es ? "Ya repartido (dividendos y recompras)" : "Already paid out (dividends and buybacks)") : es ? "Ya generada" : "Already generated"}</li>}
        <li><i data-kind="future" />{eq ? (es ? "Previsto" : "Expected") : es ? "Prevista" : "Expected"}</li>
        <li><i data-kind="today" />{es ? "Lo que vale hoy" : "Worth today"}</li>
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- 4. qué descuenta el precio

function Implied({ model, price, es }: { model: DcfModel; price: number; es: boolean }) {
  const g = useMemo(() => impliedGrowth(model, price), [model, price]);
  const ret = useMemo(() => impliedReturn(model, price), [model, price]);
  if (model.equity && !model.equity.light) return <ImpliedReturn model={model} price={price} need={ret} es={es} />;
  const c = model.calibration!, a = model.assumptions!.revenueGrowthRate, past = c.revenueCagr;
  const ref = past ?? a;
  const dear = price > model.valuation!.fairValuePerShare;
  const rows = [
    ...(g !== null ? [{ k: es ? "Lo que pide el precio" : "What the price needs", v: g, tone: "price" }] : []),
    { k: es ? "Lo que suponemos" : "What we assume", v: a, tone: "total" },
    ...(past !== null ? [{ k: es ? `Lo que creció (${c.cagrYears} años)` : `What it grew (${c.cagrYears} years)`, v: past, tone: "past" }] : []),
  ];
  const max = Math.max(5, ...rows.map((r) => Math.abs(r.v)));
  const say = g === null
    ? dear
      ? es ? "Ni creciendo un 60% al año durante cinco años se justificaría el precio con estos márgenes." : "Even growing 60% a year for five years wouldn't justify the price at these margins."
      : es ? "El precio se justificaría incluso si las ventas cayeran un 20% al año." : "The price would be justified even if sales fell 20% a year."
    : es
      ? `Para valer ${usd(price)}, ${model.equity ? "sus beneficios tendrían" : "sus ventas tendrían"} que ${g >= 0 ? "crecer" : "caer"} un ${pc(Math.abs(g))} al año durante cinco años. ${g > ref + 3 ? "Es más de lo que ha conseguido." : g < ref - 3 ? "Es menos de lo que ha conseguido." : "Es parecido a lo que ha conseguido."}`
      : `To be worth ${usd(price)}, ${model.equity ? "profits" : "sales"} would have to ${g >= 0 ? "grow" : "fall"} ${pc(Math.abs(g))} a year for five years. ${g > ref + 3 ? "That is more than it has managed." : g < ref - 3 ? "That is less than it has managed." : "That is close to what it has managed."}`;
  return (
    <section className="dv-card">
      <header><h3>{es ? "Qué tiene que pasar para que valga su precio" : "What has to happen for it to be worth its price"}</h3><p>{say}</p></header>
      <ul className="dv-imp">
        {rows.map((r) => (
          <li key={r.k}><span>{r.k}</span><div className="dv-track" aria-hidden="true"><i data-tone={r.v < 0 ? "sub" : r.tone} style={{ left: 0, width: `${Math.max(0.8, (Math.abs(r.v) / max) * 100)}%` }} /></div><strong>{pc(r.v)}</strong></li>
        ))}
      </ul>
    </section>
  );
}

/** Bancos y aseguradoras: lo que decide su valor es cuánto ganan con su capital, no cuánto venden. */
function ImpliedReturn({ model, price, need, es }: { model: DcfModel; price: number; need: number | null; es: boolean }) {
  const c = model.calibration!, a = model.assumptions!.operatingMarginTarget, ref = c.opMarginHist ?? c.opMargin;
  const rows = [
    ...(need !== null ? [{ k: es ? "Lo que pide el precio" : "What the price needs", v: need, tone: "price" }] : []),
    { k: es ? "Lo que suponemos" : "What we assume", v: a, tone: "total" },
    { k: c.opMarginHist !== null ? (es ? "Lo que gana normalmente" : "What it usually earns") : es ? "Lo que gana hoy" : "What it earns today", v: ref, tone: "past" },
  ];
  const max = Math.max(5, ...rows.map((r) => r.v));
  const say = need === null
    ? es ? "Ninguna rentabilidad razonable explica el precio con estos supuestos." : "No reasonable return explains the price with these assumptions."
    : es
      ? `Para valer ${usd(price)}, tendría que ganar un ${pc(need)} al año sobre su capital. ${need > ref + 2 ? "Es más de lo que gana normalmente." : need < ref - 2 ? "Es menos de lo que gana normalmente." : "Es parecido a lo que gana normalmente."}`
      : `To be worth ${usd(price)}, it would have to earn ${pc(need)} a year on its capital. ${need > ref + 2 ? "That is more than it usually earns." : need < ref - 2 ? "That is less than it usually earns." : "That is close to what it usually earns."}`;
  return (
    <section className="dv-card">
      <header><h3>{es ? "Qué tiene que pasar para que valga su precio" : "What has to happen for it to be worth its price"}</h3><p>{say}</p></header>
      <ul className="dv-imp">
        {rows.map((r) => <li key={r.k}><span>{r.k}</span><div className="dv-track" aria-hidden="true"><i data-tone={r.tone} style={{ left: 0, width: `${Math.max(0.8, (r.v / max) * 100)}%` }} /></div><strong>{pc(r.v)}</strong></li>)}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- 5. supuestos

function Assumptions({ model, average, drivers, scenario, now, price, run, onCustom, onReset, es }: {
  model: DcfModel; average: number | null; drivers: ModelDrivers; scenario: DcfScenarioId; now: number | null; price: number; run: (s: DcfScenarioId, d?: ModelDrivers) => DcfModel; onCustom: (d: ModelDrivers) => void; onReset: () => void; es: boolean;
}) {
  const c = model.calibration!;
  const [more, setMore] = useState(model.block === "no_capex");
  const set = (k: keyof ModelDrivers) => (v: number) => onCustom({ ...drivers, [k]: v });
  // Cuánto mueve el valor un punto más (o menos, si el tope no deja)
  const effect = (k: keyof ModelDrivers, d = 1): number | null => {
    if (now === null) return null;
    const m = run("custom", { ...drivers, [k]: drivers[k] + d });
    return m.block ? null : m.valuation!.fairValuePerShare - now;
  };
  const growthHint = [
    c.revenueCagr !== null && (es ? `${c.cagrYears} años: ${pc(c.revenueCagr)}` : `${c.cagrYears} years: ${pc(c.revenueCagr)}`),
    c.latestYoY !== null && (es ? `último año: ${pc(c.latestYoY)}` : `last year: ${pc(c.latestYoY)}`),
  ].filter(Boolean).join(" · ");
  const eq = model.equity;
  const main: Field[] = eq ? [
    { k: "revGrowth", label: es ? "Crecimiento del negocio" : "Business growth", unit: es ? "al año, 5 años" : "a year, 5 years", min: 0, max: 25, hint: es ? `ingresos, ${growthHint}` : `revenue, ${growthHint}` },
    ...(eq.light ? [] : [{ k: "opMargin" as const, label: es ? "Rentabilidad de su capital" : "Return on its capital", unit: es ? "en el año 5" : "in year 5", min: 0, max: 40, hint: (es ? `hoy: ${pc(c.opMargin)}` : `today: ${pc(c.opMargin)}`) + (c.opMarginHist !== null ? (es ? ` · habitual: ${pc(c.opMarginHist)}` : ` · usual: ${pc(c.opMarginHist)}`) : "") }]),
    { k: "wacc", label: es ? "Rentabilidad que exiges" : "Return you require", unit: es ? "al año" : "a year", min: 6, max: 16, hint: es ? `bono de EE. UU. ${pc(c.riskFreeRate)} + riesgo de la acción` : `US Treasury ${pc(c.riskFreeRate)} + share risk` },
  ] : [
    { k: "revGrowth", label: es ? "Crecimiento de las ventas" : "Sales growth", unit: model.assumptions?.growthShape ? (es ? "al año de media, 5 años" : "a year on average, 5 years") : es ? "al año, 5 años" : "a year, 5 years", min: -10, max: 40, hint: growthHint },
    { k: "opMargin", label: es ? "Margen operativo" : "Operating margin", unit: es ? "en el año 5" : "in year 5", min: 0, max: Math.max(40, Math.ceil(c.opMarginTarget / 10) * 10 + 10), hint: (es ? `hoy: ${pc(c.opMargin)}` : `today: ${pc(c.opMargin)}`) + (c.opMarginHist !== null ? (es ? ` · habitual: ${pc(c.opMarginHist)}` : ` · usual: ${pc(c.opMarginHist)}`) : "") },
    { k: "wacc", label: es ? "Rentabilidad que exiges" : "Return you require", unit: es ? "al año (WACC)" : "a year (WACC)", min: 6, max: 16, hint: es ? `bono de EE. UU. ${pc(c.riskFreeRate)} + riesgo de la empresa` : `US Treasury ${pc(c.riskFreeRate)} + company risk` },
  ];
  const forever: Field = { k: "gTerminal", label: es ? "Crecimiento para siempre" : "Growth forever", unit: es ? "desde el año 11" : "from year 11", min: 0, max: 4, hint: es ? "la economía crece un 3-4% con inflación" : "the economy grows 3-4% with inflation", step: 0.5 };
  const extra: Field[] = eq ? [forever] : [
    { k: "capexPct", label: es ? "Inversión (capex)" : "Investment (capex)", unit: es ? "de las ventas, año 5" : "of sales, year 5", min: 0, max: Math.max(20, Math.ceil(c.capexTarget / 10) * 10 + 10), hint: es ? `hoy: ${pc(c.capexPct)}` : `today: ${pc(c.capexPct)}` },
    forever,
    { k: "taxRate", label: es ? "Impuestos" : "Taxes", unit: es ? "del beneficio" : "of profit", min: 10, max: 35, hint: c.taxYears ? (es ? `media de ${c.taxYears} años` : `${c.taxYears}-year average`) : es ? "tipo general de EE. UU." : "US statutory rate" },
  ];
  return (
    <section className="dv-card dv-assume" id="dcf-assumptions">
      <header>
        <h3>{es ? "Cambia los supuestos del DCF" : "Change the DCF assumptions"}</h3>
        {scenario === "custom" && <button type="button" className="dv-reset" onClick={onReset}><RotateCcw size={13} />{es ? "Volver al base" : "Back to base"}</button>}
      </header>
      {now !== null && <p className="dv-live"><b>{usd(now)}</b><span>{average !== null && (es ? `valor según el DCF; la media queda en ${usd(average)}` : `value from the DCF; the average is ${usd(average)}`)}</span></p>}
      {main.map((f) => <Slider key={f.k} f={f} value={drivers[f.k]} effect={effect(f.k, f.step ?? 1)} onChange={set(f.k)} es={es} />)}
      <button type="button" className="dv-more" aria-expanded={more} onClick={() => setMore(!more)}>{es ? "Más supuestos" : "More assumptions"}<ChevronDown size={15} /></button>
      {more && extra.map((f) => <Slider key={f.k} f={f} value={drivers[f.k]} effect={effect(f.k, f.step ?? 1)} onChange={set(f.k)} es={es} />)}
    </section>
  );
}

interface Field { k: keyof ModelDrivers; label: string; unit: string; min: number; max: number; hint: string; step?: number }

function Slider({ f, value, effect, onChange, es }: { key?: string; f: Field; value: number; effect: number | null; onChange: (v: number) => void; es: boolean }) {
  const id = useId();
  const min = Math.min(f.min, Math.floor(value)), max = Math.max(f.max, Math.ceil(value));
  const pt = f.step ?? 1;
  return (
    <div className="dv-slider">
      <label htmlFor={id}><span>{f.label}</span><b>{pc(value)}</b></label>
      <input id={id} type="range" min={min} max={max} step={0.1} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ "--p": `${((value - min) / (max - min)) * 100}%` } as CSSProperties} aria-valuetext={`${pc(value)} ${f.unit}`} />
      <p><span>{f.hint}</span>{effect !== null && <span className="dv-effect">+{pt} {es ? (pt === 1 ? "punto" : "puntos") : pt === 1 ? "point" : "points"} = {effect >= 0 ? "+" : "−"}{usd(Math.abs(effect))}</span>}</p>
    </div>
  );
}

// ---------------------------------------------------------------- 6. detalle

function Details({ iv, tab, ticker, scenario, source, price, es }: { iv: IntrinsicValue; tab: "dcf" | "engines"; ticker: string; scenario: DcfScenarioId; source: string; price: number; es: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(memoText(ticker, iv, scenario, es)); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* sin permiso para copiar */ }
  };
  return (
    <div className="dv-details">
      {tab === "engines" && iv.engines && <EnginesDetails inputs={iv.engines.result.inputs} es={es} />}
      {tab === "dcf" && !iv.dcf.block && <DcfDetails model={iv.dcf} price={price} es={es} />}
      <footer>
        <p>{source}</p>
        <button type="button" className="dk-btn" onClick={copy}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? (es ? "Copiado" : "Copied") : es ? "Copiar el cálculo" : "Copy the calculation"}</button>
      </footer>
    </div>
  );
}

function DcfDetails({ model, price, es }: { model: DcfModel; price: number; es: boolean }) {
  const v = model.valuation!, c = model.calibration!, eq = model.equity;
  const y0 = Number(String(model.anchor!.date ?? "").slice(0, 4)) || new Date().getFullYear();
  const cols = v.sensitivityMatrix[0];
  return (
    <>
      <details>
        <summary>{es ? "Si cambian la rentabilidad exigida y el crecimiento final" : "If the required return and final growth change"}<ChevronDown size={16} /></summary>
        <p>{es ? "Valor por acción según el DCF. En verde, por encima del precio." : "Value per share from the DCF. In green, above the price."}</p>
        <div className="dv-scroll">
          <table className="dv-sens">
            <thead><tr><th scope="col">{es ? "Exigida \\ final" : "Required \\ final"}</th>{cols.map((x, i) => <th key={i} scope="col">{pc(x.terminalGrowth)}</th>)}</tr></thead>
            <tbody>
              {v.sensitivityMatrix.map((r, i) => (
                <tr key={i}><th scope="row">{pc(r[0].wacc)}</th>{r.map((x, j) => <td key={j} data-now={i === 2 && j === 2 ? "" : undefined} data-tone={x.valid && x.fairValue > price ? "up" : undefined}>{x.valid ? usd(x.fairValue) : "—"}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <details>
        <summary>{es ? "El DCF, año a año" : "The DCF, year by year"}<ChevronDown size={16} /></summary>
        <div className="dv-scroll">
          <table>
            <thead><tr>{(eq ? (es ? ["Año", "Capital", "Crece", "Beneficio", "Retiene", "Puede repartir", "Vale hoy"] : ["Year", "Capital", "Growth", "Earnings", "Retains", "Can pay out", "Worth today"]) : es ? ["Año", "Ventas", "Crece", "Beneficio tras impuestos", "Reinvierte", "Caja libre", "Vale hoy"] : ["Year", "Sales", "Growth", "Profit after tax", "Reinvests", "Free cash", "Worth today"]).map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>
              {v.years.map((y) => <tr key={y.year}><th scope="row">{y0 + y.year}</th><td>{big(y.revenue)}</td><td>{pc(y.growth * 100)}</td><td>{big(y.nopat)}</td><td>{big(y.reinvestment)}</td><td><b>{big(y.fcf)}</b></td><td>{big(y.pv)}</td></tr>)}
              <tr><th scope="row">{es ? "Después" : "After"}</th><td /><td>{pc(v.terminalGrowthUsed)}</td><td /><td /><td><b>{big(v.terminalValueGross)}</b></td><td>{big(v.pvTerminalValue)}</td></tr>
              <tr className="dv-sum"><th scope="row">{es ? "Total" : "Total"}</th><td /><td /><td /><td /><td /><td><b>{big(v.enterpriseValue)}</b></td></tr>
            </tbody>
          </table>
        </div>
        <p>{eq ? (es ? `Es ya el valor de las acciones: se divide entre ${(v.shares / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })} millones.` : `This is already the value of the shares: it is divided by ${(v.shares / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })} million.`) : es ? `Se resta la deuda neta (${big(v.netDebt)})${v.minorityInterest > 1e8 ? ` y la parte de otros socios (${big(v.minorityInterest)})` : ""} y se divide entre ${(v.shares / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })} millones de acciones.` : `Net debt (${big(v.netDebt)})${v.minorityInterest > 1e8 ? ` and other owners' share (${big(v.minorityInterest)})` : ""} is subtracted and the rest divided by ${(v.shares / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })} million shares.`}</p>
      </details>
      <details>
        <summary>{es ? "De dónde salen los supuestos del DCF" : "Where the DCF assumptions come from"}<ChevronDown size={16} /></summary>
        <dl className="dv-method">
          <div><dt>{es ? "Rentabilidad exigida" : "Required return"}</dt><dd>{eq ? (es ? `${pc(c.wacc)}, lo que pide un accionista: bono de EE. UU. a 10 años (${pc(c.riskFreeRate, 2)}) más ${c.betaAdjusted.toFixed(2)} veces la prima de la bolsa (${pc(c.equityRiskPremium)}). Como mínimo, un 8%.` : `${pc(c.wacc)}, what a shareholder asks for: the 10-year US Treasury (${pc(c.riskFreeRate, 2)}) plus ${c.betaAdjusted.toFixed(2)} times the equity premium (${pc(c.equityRiskPremium)}). At least 8%.`) : es ? `${pc(c.wacc)}. Los accionistas piden un ${pc(c.costOfEquity)} (bono de EE. UU. a 10 años, ${pc(c.riskFreeRate, 2)}, más ${c.betaAdjusted.toFixed(2)} veces la prima de la bolsa, ${pc(c.equityRiskPremium)}) y la deuda cuesta un ${pc(c.costOfDebtNet)} tras impuestos. Pesan un ${pc(c.weightEquity, 0)} y un ${pc(c.weightDebt, 0)}.` : `${pc(c.wacc)}. Shareholders ask for ${pc(c.costOfEquity)} (10-year US Treasury, ${pc(c.riskFreeRate, 2)}, plus ${c.betaAdjusted.toFixed(2)} times the equity premium, ${pc(c.equityRiskPremium)}) and debt costs ${pc(c.costOfDebtNet)} after tax. They weigh ${pc(c.weightEquity, 0)} and ${pc(c.weightDebt, 0)}.`}</dd></div>
          <div><dt>{es ? "Crecimiento" : "Growth"}</dt><dd>{growthWhy(c, es)}</dd></div>
          {eq && <div><dt>{es ? "Capital y rentabilidad" : "Capital and return"}</dt><dd>{eq.light ? (es ? "Es un negocio ligero: gana mucho con muy poco capital propio. Se supone que retiene lo justo para una rentabilidad del 40%." : "This is a capital-light business: it earns a lot on very little of its own capital. It is assumed to retain just enough for a 40% return.") : es ? `Capital: patrimonio neto sin fondo de comercio ni intangibles (${big(eq.capital)}). Rentabilidad del año 5: ${pc(c.opMarginTarget)}, entre la de hoy y la mediana de sus últimos ejercicios; en las aseguradoras, esa mediana si hoy ganan más.` : `Capital: equity without goodwill or intangibles (${big(eq.capital)}). Year 5 return: ${pc(c.opMarginTarget)}, between today's and the median of its recent fiscal years; for insurers, that median if they earn more today.`}</dd></div>}
          {!eq && <div><dt>{es ? "Margen" : "Margin"}</dt><dd>{c.kind === "cyclical" ? (es ? `Es un negocio cíclico: converge al margen mediano de todos sus años${c.spunOff ? " desde que se separó de parte del negocio" : ""}, para no proyectar un pico ni un valle.` : `This is a cyclical business: it converges to the median margin of all its years${c.spunOff ? " since it spun off or sold part of the business" : ""}, so neither a peak nor a trough is projected.`) : c.marginGain ? (es ? `Perdió dinero en alguno de sus tres últimos ejercicios y sigue mejorando: al margen de hoy (${pc(c.opMarginStart)}) se le suma la mitad de lo que ha ganado en el último trimestre frente al de hace un año (${c.marginGain.toFixed(1)} puntos).` : `It lost money in at least one of its last three fiscal years and keeps improving: half of the latest quarter's year-on-year gain (${c.marginGain.toFixed(1)} points) is added to today's margin (${pc(c.opMarginStart)}).`) : c.recentLosses ? (es ? `Perdió dinero en alguno de sus tres últimos ejercicios y ya no: se mantiene el margen de hoy (${pc(c.opMarginStart)}), sin mezclarlo con aquellos.` : `It lost money in at least one of its last three fiscal years and no longer does: today's margin (${pc(c.opMarginStart)}) is kept, without blending in those years.`) : es ? "Punto medio entre el actual y el habitual de los tres últimos ejercicios." : "Midpoint between today's margin and its usual level over the last three fiscal years."}</dd></div>}
          {!eq && c.nwcCashShare < 1 && <div><dt>{es ? "Circulante" : "Working capital"}</dt><dd>{c.nwcCashShare === 0 ? (es ? "Sus clientes le pagan por adelantado: crecer no le cuesta caja en existencias ni en facturas por cobrar." : "Customers pay in advance: growing doesn't tie up its cash in inventory or unpaid invoices.") : es ? `Clientes y otros acreedores adelantan parte del dinero: de lo que crecen existencias y facturas por cobrar, pone de su caja el ${pc(c.nwcCashShare * 100, 0)}.` : `Customers and other creditors advance part of the money: it funds ${pc(c.nwcCashShare * 100, 0)} of the growth in inventory and unpaid invoices from its own cash.`}</dd></div>}
          <div><dt>{es ? "Reinversión final" : "Final reinvestment"}</dt><dd>{es ? `Crecer cuesta: para crecer un ${pc(v.terminalGrowthUsed)} para siempre reinvierte el ${pc(v.terminalReinvestmentRate * 100, 0)} de su beneficio, con una rentabilidad del ${pc(v.ronic * 100, 0)}.` : `Growth has a cost: to grow ${pc(v.terminalGrowthUsed)} forever it reinvests ${pc(v.terminalReinvestmentRate * 100, 0)} of its profit, at a ${pc(v.ronic * 100, 0)} return.`}</dd></div>
          {!eq && <div><dt>{es ? "Pago en acciones" : "Stock pay"}</dt><dd>{es ? `Cuenta como gasto (${pc(c.sbcPct)} de las ventas): no se suma a la caja.` : `Counted as an expense (${pc(c.sbcPct)} of sales): it isn't added back to cash.`}</dd></div>}
        </dl>
      </details>
    </>
  );
}

function growthWhy(c: NonNullable<DcfModel["calibration"]>, es: boolean): string {
  const g = pc(c.growthNormalized), raw = pc(c.growthRaw);
  const spun = c.spunOff ? (es ? " Se separó de parte de su negocio, así que los años de antes no cuentan." : " It spun off or sold part of its business, so the years before that don't count.") : "";
  if (c.spunOff && c.growthRule === "cyclical" && c.cagrYears < 4) return (es ? `Es un negocio cíclico con pocos ejercicios comparables: se supone un ${g}.` : `This is a cyclical business with few comparable years: ${g} is assumed.`) + spun;
  if (c.spunOff && c.growthRule === "none" && c.cagrYears < 3) return (es ? `Media del último año (${pc(c.latestYoY)}) y el último trimestre (${pc(c.latestQuarterYoY)}).` : `Average of the last year (${pc(c.latestYoY)}) and the last quarter (${pc(c.latestQuarterYoY)}).`) + spun;
  switch (c.growthRule) {
    case "cut": return es ? `La media de su historia, el último año y el último trimestre es ${raw}. Nadie mantiene ese ritmo cinco años: las empresas que crecían así siguieron fuerte un año y luego frenaron. Se supone un ${g} anual de media, más al principio y menos al final.` : `The average of its history, last year and last quarter is ${raw}. Nobody keeps that up for five years: companies growing this fast stayed strong for a year and then slowed. ${g} a year is assumed on average, more at first and less at the end.`;
    case "cap": return es ? `La media de su historia, el último año y el último trimestre es ${raw}; el tope es el ${g}.` : `The average of its history, last year and last quarter is ${raw}; the cap is ${g}.`;
    case "floor": return es ? `Sus ventas caen un ${pc(Math.abs(c.growthRaw ?? 0))}; se limita al ${g}.` : `Sales are falling ${pc(Math.abs(c.growthRaw ?? 0))}; this is limited to ${g}.`;
    case "cyclical": return es ? `Es un negocio cíclico: se usa su crecimiento medio de varios años, entre el 0% y el 5% (${g}).` : `This is a cyclical business: its multi-year average growth is used, between 0% and 5% (${g}).`;
    case "acquisition": return es ? `Compró otra empresa hace poco: se usa el crecimiento de los ejercicios anteriores (${g}).` : `It bought another company recently: growth from earlier fiscal years is used (${g}).`;
    case "financial": return es ? `${g} al año: la media entre el crecimiento de sus ingresos y el de su capital, sin pasar de la rentabilidad que obtiene (para crecer más tendría que emitir acciones).` : `${g} a year: the average of its revenue growth and its capital growth, never above the return it earns (to grow faster it would have to issue shares).`;
    case "default": return es ? "No hay historia suficiente: se supone un 5%." : "There isn't enough history: 5% is assumed.";
    default: return (es ? `Media de su crecimiento de ${c.cagrYears} años (${pc(c.revenueCagr)}), el último año (${pc(c.latestYoY)}) y el último trimestre (${pc(c.latestQuarterYoY)}).` : `Average of its ${c.cagrYears}-year growth (${pc(c.revenueCagr)}), the last year (${pc(c.latestYoY)}) and the last quarter (${pc(c.latestQuarterYoY)}).`) + spun;
  }
}
