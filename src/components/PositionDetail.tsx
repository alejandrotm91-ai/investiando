import React, { useEffect, useMemo, useState } from "react";
import type { Position } from "../types";
import { getAnalystData } from "../utils/analystData";
import { getFinancials, getStock, getValuation } from "../utils/financialsCache";
import { isFundPosition } from "../utils/etf";
import { useFundValues } from "../utils/useFundValues";
import { intrinsicValue } from "../utils/intrinsicValue";
import { useScoreBenchmarks } from "../utils/useScoreBenchmarks";
import { epsFairValue, type DcfScenario, type FvRange } from "../utils/holdingsValuation";
import { money, pct, toneOf, type Lang } from "./mobile/Lists";

// Ficha de una posición: tus cifras, el precio frente a las valoraciones, el BPA de cada trimestre frente al
// consenso, los últimos ejercicios y las cifras del valor. La usan la hoja del teléfono (PositionSheet) y la
// ventana del ordenador (HoldingsTable). Estilos en src/mobile.css (prefijo ps-).
// Datos: /api/stock (Yahoo), BPA anual de la SEC (/api/portfolio/financials) con el precio al cierre de cada
// ejercicio (/api/chart 10Y mensual) y /api/valuation para el valor razonable. Sin dato → "—" o no sale.

type StockInfo = {
  previousClose?: number | null; open?: number | null; fiftyTwoWeekLow?: number | null; fiftyTwoWeekHigh?: number | null;
  volume?: number | null; avgVolume?: number | null; marketCap?: number | null; beta?: number | null;
  trailingPE?: number | null; forwardPE?: number | null; pegRatio?: number | null; trailingEps?: number | null; forwardEps?: number | null;
  targetLowPrice?: number | null; targetMeanPrice?: number | null; targetHighPrice?: number | null; numberOfAnalystOpinions?: number | null;
  dividendRate?: number | null; dividendYield?: number | null; nextEarningsDate?: string | null; quoteType?: string | null;
  earningsQuarterly?: { quarter: string; actual: number | null; estimate: number | null }[];
  earningsNext?: { quarter: string; estimate: number } | null;
};
type Financials = { annual: any[]; quarterly: any[] };

interface Props {
  position: Position;
  language: Lang;
  financialsData?: Financials;
  dividend: number | null;
  activity?: string | null;
  dcfScenario?: DcfScenario;
  fvRange?: FvRange;
}

const DAY = 86400000;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** Dólares por acción, con el signo delante. */
const usd = (v: number | null | undefined, d = 2) =>
  isNum(v) ? `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}` : "—";
const big = (v: number | null | undefined) =>
  !isNum(v) || v <= 0 ? "—" : v >= 1e12 ? `${(v / 1e12).toFixed(2)}T` : v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v.toLocaleString("en-US");
/** Múltiplo; con pérdidas no tiene sentido y sale "—". */
const times = (v: number | null | undefined, d = 1) => (isNum(v) && v > 0 ? `${v.toFixed(d)}×` : "—");
const change = (v: number | null | undefined, base: number | null | undefined) => (isNum(v) && isNum(base) && base > 0 ? (v / base - 1) * 100 : null);

export default function PositionDetail({ position: pos, language, financialsData, dividend, activity, dcfScenario = "base", fvRange = "10Y" }: Props) {
  const es = language === "ES";
  // undefined = cargando; null = sin datos
  const [stock, setStock] = useState<StockInfo | null | undefined>(undefined);
  const [finLocal, setFinLocal] = useState<Financials | null | undefined>(undefined);
  const [prices, setPrices] = useState<{ date: string; close: number }[]>([]);
  const [points, setPoints] = useState<any[]>([]);
  const hasFin = !!financialsData?.annual?.length;
  const fin = hasFin ? financialsData : finLocal;

  useEffect(() => {
    let active = true;
    const t = pos.ticker;
    getStock(t).then((d) => active && setStock(d && !d.isFallback ? d : null));
    if (!hasFin) getFinancials(t).then((d) => active && setFinLocal(d ?? null));
    getValuation(t).then((d) => active && Array.isArray(d?.points) && setPoints(d.points));
    fetch(`/api/chart/${encodeURIComponent(t)}?range=10Y`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => active && Array.isArray(d) && setPrices(d.filter((x: any) => x?.date && isNum(x.close))))
      .catch(() => {});
    return () => { active = false; };
  }, [pos.ticker, hasFin]);

  const isFund = /ETF|FUND/i.test(String(pos.quoteType ?? stock?.quoteType ?? ""));
  return (
    <div className="ps-body">
      <div className="ps-col">
        <Mine pos={pos} dividend={dividend || (stock?.dividendRate ?? dividend)} activity={activity} es={es} />
        <PriceField pos={pos} stock={stock} fin={fin} points={points} scenario={dcfScenario} range={fvRange} es={es} />
        {!isFund && <KeyFigures pos={pos} stock={stock} es={es} />}
      </div>
      <div className="ps-col">
        {isFund && <KeyFigures pos={pos} stock={stock} es={es} fund />}
        {!isFund && <Earnings stock={stock} es={es} />}
        {!isFund && <Years fin={fin} stock={stock} prices={prices} price={pos.price} es={es} />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ tu posición

function Mine({ pos, dividend, activity, es }: { pos: Position; dividend: number | null; activity?: string | null; es: boolean }) {
  const short = (v: number) => money(v, { sign: true, cents: Math.abs(v) < 1000 });
  const cells: { k: string; v: string; sub?: string; tone?: string }[] = [
    { k: es ? "Ganancia total" : "Total return", v: short(pos.returnAmt), sub: pct(pos.returnPct, 1), tone: toneOf(pos.returnAmt) },
    { k: es ? "Hoy" : "Today", v: short(pos.dailyPnL), sub: pct(pos.chgPct), tone: toneOf(pos.dailyPnL) },
    { k: es ? "Acciones" : "Shares", v: pos.shares.toLocaleString("en-US", { maximumFractionDigits: 4 }) },
    { k: es ? "Costo medio" : "Average cost", v: usd(pos.avgCost) },
    { k: es ? "Peso en la cartera" : "Portfolio weight", v: `${pos.weight.toFixed(1)}%` },
    {
      k: es ? "Dividendo al año" : "Yearly dividend",
      v: dividend === null ? "—" : dividend === 0 ? (es ? "No reparte" : "None") : money(dividend * pos.shares, { cents: true }),
      sub: dividend ? `${((dividend / (pos.price || 1)) * 100).toFixed(2)}%` : undefined,
    },
    ...(activity ? [{ k: es ? "Último 13F" : "Latest 13F", v: activity }] : []),
  ];
  return (
    <section className="ps-sec ps-mine">
      <header className="ps-h"><h3>{es ? "Tu posición" : "Your position"}</h3></header>
      <dl className="ps-card ps-grid">
        {cells.map((c) => (
          <div key={c.k} data-tone={c.tone}>
            <dt>{c.k}</dt>
            <dd>{c.v}{c.sub && <small>{c.sub}</small>}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// ------------------------------------------------------------------ precio frente a las valoraciones

function PriceField({ pos, stock, fin, points, scenario, range, es }: {
  pos: Position; stock: StockInfo | null | undefined; fin: Financials | null | undefined; points: any[]; scenario: DcfScenario; range: FvRange; es: boolean;
}) {
  const price = pos.price;
  const peersV = useScoreBenchmarks();
  // Fondos: lo que valen sus empresas (fundValue.ts)
  const fund = useFundValues([pos.ticker.toUpperCase()], !!stock && isFundPosition({ ticker: pos.ticker, quoteType: pos.quoteType ?? stock.quoteType }))[pos.ticker.toUpperCase()];
  const iv = useMemo(() => {
    if (fund) return fund[scenario] * price;
    try { return stock && fin?.annual?.length ? intrinsicValue(fin, stock, points, scenario).value : null; } catch { return null; }
  }, [stock, fin, points, scenario, peersV, fund, price]);
  const fair = useMemo(() => epsFairValue(points, range), [points, range]);
  if (!(price > 0)) return null;

  const a = getAnalystData(pos);
  const mean = stock?.targetMeanPrice ?? a.avgTarget;
  const high = stock?.targetHighPrice ?? a.highTarget;
  const low = stock?.targetLowPrice ?? null;
  const analysts = stock?.numberOfAnalystOpinions ?? pos.numberOfAnalystOpinions;
  const lo52 = stock?.fiftyTwoWeekLow, hi52 = stock?.fiftyTwoWeekHigh ?? pos.fiftyTwoWeekHigh;
  const scen = { bear: es ? "bajista" : "bear", base: "base", bull: es ? "alcista" : "bull" }[scenario];
  const span = range === "ALL" ? (es ? "de toda su historia" : "all-time")
    : range === "YTD" ? (es ? "de este año" : "year-to-date")
    : es ? `de ${range === "1Y" ? "1 año" : range.replace("Y", " años")}` : range.replace("Y", "-year");

  const rows: { k: string; note?: string; band?: [number, number]; dot?: number; value: string; up?: number | null }[] = [];
  if (isNum(lo52) && isNum(hi52) && hi52 > lo52) rows.push({ k: es ? "52 semanas" : "52 weeks", band: [lo52, hi52], value: `${usd(lo52)} – ${usd(hi52)}` });
  if (isNum(mean) && mean > 0)
    rows.push({
      k: es ? "Analistas" : "Analysts",
      note: isNum(analysts) && analysts > 0 ? `${analysts} · ${es ? "media" : "average"}` : es ? "media" : "average",
      band: isNum(high) && high > 0 ? [isNum(low) && low > 0 ? low : Math.min(mean, high), Math.max(mean, high)] : undefined,
      dot: mean, value: usd(mean), up: change(mean, price),
    });
  if (isNum(iv)) rows.push({ k: es ? "Valor intrínseco" : "Intrinsic value", note: scen, dot: iv, value: usd(iv), up: change(iv, price) });
  if (fair) rows.push({ k: es ? "Valor razonable" : "Fair value", note: `${es ? "PER" : "P/E"} ${fair.multiple.toFixed(0)}×`, dot: fair.value, value: usd(fair.value), up: change(fair.value, price) });
  if (!rows.length) return null;

  // Una sola escala para todas las filas; lo que quede muy lejos se pega al borde para no aplastar el resto
  const near = [price, lo52, hi52, low, mean, high].filter((v): v is number => isNum(v) && v > 0);
  const cap = Math.max(...near) * 1.6, floor = Math.min(...near) * 0.4;
  const all = [...near, ...rows.map((r) => r.dot).filter(isNum).map((v) => Math.min(cap, Math.max(floor, v)))];
  const min = Math.min(...all), max = Math.max(...all);
  const x = (v: number) => 2 + Math.max(0, Math.min(1, (v - min) / (max - min || 1))) * 96;

  return (
    <section className="ps-sec">
      <header className="ps-h">
        <h3>{es ? "El precio en contexto" : "Price in context"}</h3>
        <span className="ps-now"><i />{es ? "Precio" : "Price"} <b>{usd(price)}</b></span>
      </header>
      <ul className="ps-card ps-field">
        {rows.map((r) => (
          <li key={r.k}>
            <p>
              <span>{r.k}{r.note && <small>{r.note}</small>}</span>
              <b>{r.value}</b>
              {isNum(r.up) && <em className="mr-pill" data-tone={toneOf(Math.round(r.up))}>{pct(Math.round(r.up) || 0, 0)}</em>}
            </p>
            <div className="ps-track" aria-hidden="true">
              {r.band && <span style={{ left: `${x(r.band[0])}%`, right: `${100 - x(r.band[1])}%` }} />}
              <i style={{ left: `${x(price)}%` }} />
              {r.dot !== undefined && <u data-tone={toneOf(Math.round(r.up ?? 0))} style={{ left: `${x(r.dot)}%` }} />}
            </div>
          </li>
        ))}
      </ul>
      {rows.some((x) => x.dot !== undefined) && <p className="ps-foot">
        {es ? "Banda: del mínimo al máximo. Punto: valor estimado." : "Band: low to high. Dot: estimated value."}
        {fair && (es ? ` El valor razonable usa el PER mediano ${span}.` : ` Fair value uses the ${span} median P/E.`)}
      </p>}
    </section>
  );
}

// ------------------------------------------------------------------ BPA frente al consenso

/** BPA ajustado de los últimos trimestres con su consenso y la estimación del siguiente (Yahoo). */
function earningsRows(stock: StockInfo | null | undefined, es: boolean) {
  const name = (q: string) => {
    const m = /^(\d)Q(\d{4})$/.exec(q);
    return m ? { short: `${es ? "T" : "Q"}${m[1]} ’${m[2].slice(-2)}`, long: `${es ? "T" : "Q"}${m[1]} ${m[2]}` } : { short: q, long: q };
  };
  const rows: { short: string; long: string; estimate: number; actual: number | null }[] = [];
  for (const e of stock?.earningsQuarterly || []) if (isNum(e.estimate)) rows.push({ ...name(e.quarter), estimate: e.estimate, actual: isNum(e.actual) ? e.actual : null });
  const next = stock?.earningsNext;
  if (next && isNum(next.estimate)) rows.push({ ...name(next.quarter), estimate: next.estimate, actual: null });
  return rows;
}

function Earnings({ stock, es }: { stock: StockInfo | null | undefined; es: boolean }) {
  const rows = useMemo(() => earningsRows(stock, es), [stock, es]);
  const [picked, setPicked] = useState<number | null>(null);
  const title = es ? "BPA frente al consenso" : "EPS vs. consensus";
  if (!rows.length)
    return (
      <section className="ps-sec">
        <header className="ps-h"><h3>{title}</h3></header>
        {stock === undefined ? <div className="ps-card ps-wait" style={{ height: 262 }} /> : <p className="ps-card ps-none">{es ? "No hay estimaciones de BPA de analistas para esta empresa." : "There are no analyst EPS estimates for this company."}</p>}
      </section>
    );

  // Yahoo tarda en actualizar la fecha tras publicar: solo vale si es futura
  const next = stock?.nextEarningsDate && new Date(stock.nextEarningsDate).getTime() >= Date.now() - DAY ? new Date(stock.nextEarningsDate) : null;
  const day = (o: Intl.DateTimeFormatOptions) => (next ? next.toLocaleDateString(es ? "es-ES" : "en-US", { timeZone: "America/New_York", ...o }) : null);
  const lastReported = rows.reduce((acc, r, i) => (r.actual !== null ? i : acc), rows.length - 1);
  const index = picked !== null && picked < rows.length ? picked : lastReported;
  const sel = rows[index];
  const verdict = (r: { estimate: number; actual: number | null }) => {
    if (r.actual === null) return null;
    const diff = r.actual - r.estimate;
    return { diff, tone: toneOf(diff) };
  };
  const v = verdict(sel);
  // El % sobre un consenso casi a cero no dice nada
  const rel = v && Math.abs(v.diff) <= Math.abs(sel.estimate) && Math.abs(sel.estimate) >= 0.05 ? ` (${Math.abs((v.diff / sel.estimate) * 100).toFixed(1)}%)` : "";
  const words = !v ? null : v.tone === "flat" ? (es ? "En línea" : "In line") : `${v.tone === "up" ? (es ? "Superó por" : "Beat by") : es ? "Faltaron" : "Missed by"} ${usd(Math.abs(v.diff))}${rel}`;

  const values = rows.flatMap((r) => (r.actual === null ? [r.estimate] : [r.estimate, r.actual]));
  let lo = Math.min(...values), hi = Math.max(...values);
  if (hi - lo < Math.abs(hi) * 0.1) { const c = (hi + lo) / 2, h = Math.max(Math.abs(c) * 0.05, 0.01); lo = c - h; hi = c + h; }
  const y = (n: number) => ((n - lo) / (hi - lo)) * 100;

  return (
    <section className="ps-sec">
      <header className="ps-h">
        <h3>{title}</h3>
        <span className="ps-key"><i data-k="est" />{es ? "Estimado" : "Estimate"}<i data-k="real" />{es ? "Real" : "Reported"}</span>
      </header>
      <div className="ps-card ps-eps">
        <div className="ps-eps-top" aria-live="polite">
          <p>
            <small>{sel.long}{!v && ` · ${es ? "previsto" : "expected"}`}</small>
            <b>{usd(v ? sel.actual : sel.estimate)}</b>
          </p>
          <p>
            {v ? <span className="mr-pill" data-tone={v.tone}>{words}</span> : <span className="mr-pill" data-tone="flat">{next ? day({ day: "numeric", month: "short", year: "numeric" }) : es ? "Sin fecha" : "No date yet"}</span>}
            <small>{v ? `${es ? "Consenso" : "Consensus"} ${usd(sel.estimate)}` : es ? "Aún sin publicar" : "Not reported yet"}</small>
          </p>
        </div>
        <div className="ps-plot">
          {rows.map((r, i) => {
            const d = verdict(r);
            const above = !d || d.diff >= 0;
            const at = d ? (r.actual as number) : r.estimate;
            return (
              <button
                key={r.long} type="button" aria-pressed={i === index} onClick={() => setPicked(i)} data-tone={d?.tone ?? "flat"}
                aria-label={`${r.long}: ${es ? "estimado" : "estimate"} ${usd(r.estimate)}, ${d ? `${es ? "publicado" : "reported"} ${usd(r.actual)}` : es ? "sin publicar" : "not reported"}`}
              >
                <span className="ps-area">
                  {d && <s style={{ bottom: `${Math.min(y(r.estimate), y(at))}%`, height: `${Math.abs(y(at) - y(r.estimate))}%` }} />}
                  <i data-k="est" data-next={d ? undefined : ""} style={{ bottom: `${y(r.estimate)}%` }} />
                  {d && <i data-k="real" style={{ bottom: `${y(at)}%` }} />}
                  <em style={{ bottom: `${y(at)}%` }} data-below={above ? undefined : ""}>{Math.abs(at) >= 100 ? at.toFixed(0) : at.toFixed(2)}</em>
                </span>
                <b>{r.short}</b>
                <small>{d ? (d.tone === "flat" ? "=" : `${d.diff > 0 ? "+" : "-"}${Math.abs(d.diff).toFixed(2)}`) : day({ day: "numeric", month: "short" }) ?? "—"}</small>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ año a año

function Years({ fin, stock, prices, price, es }: { fin: Financials | null | undefined; stock: StockInfo | null | undefined; prices: { date: string; close: number }[]; price: number; es: boolean }) {
  const rows = useMemo(() => {
    // Cierre mensual del cierre del ejercicio. Cada barra lleva la fecha de inicio del mes y su cierre es el del
    // final, así que vale la del mismo mes, o la del anterior si el ejercicio acaba en los primeros días.
    const byMonth = new Map(prices.map((p) => [p.date.slice(0, 7), p.close]));
    const priceAt = (date: string): number | null => {
      const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
      if (d.getUTCDate() < 15) d.setUTCDate(0);
      return byMonth.get(d.toISOString().slice(0, 7)) ?? null;
    };
    return [...(fin?.annual || [])]
      .map((a) => ({ date: String(a?.date || a?.fiscalDateEnding || ""), eps: a?.dilutedEPS ?? a?.basicEPS }))
      .filter((a) => a.date && isNum(a.eps))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-5)
      .map((a) => ({ year: a.date.slice(0, 4), eps: a.eps as number, price: priceAt(a.date) }));
  }, [fin, prices]);
  const title = es ? "Año a año" : "Year by year";
  if (!rows.length)
    return (
      <section className="ps-sec">
        <header className="ps-h"><h3>{title}</h3></header>
        {fin === undefined ? <div className="ps-card ps-wait" style={{ height: 300 }} /> : <p className="ps-card ps-none">{es ? "Esta empresa no tiene cuentas anuales en la SEC." : "This company has no annual statements at the SEC."}</p>}
      </section>
    );

  // Crecimiento anual del BPA desde el primer ejercicio con beneficio
  const first = rows.find((r) => r.eps > 0), last = rows[rows.length - 1];
  const n = first ? Number(last.year) - Number(first.year) : 0;
  const cagr = first && last.eps > 0 && n > 0 ? (Math.pow(last.eps / first.eps, 1 / n) - 1) * 100 : null;
  const epsNote = (eps: number, before?: number) =>
    before === undefined ? null
    : before > 0 && eps > 0 ? { t: pct((eps / before - 1) * 100, 0), tone: toneOf(eps - before) }
    : before <= 0 && eps > 0 ? { t: es ? "pasa a ganar" : "now profitable", tone: "up" }
    : before > 0 ? { t: es ? "pasa a perder" : "now a loss", tone: "down" }
    : null;
  // El BPA previsto de Yahoo es el del ejercicio siguiente al que está en curso: no se compara con el último publicado
  const fwd = stock?.forwardEps;

  return (
    <section className="ps-sec">
      <header className="ps-h">
        <h3>{title}</h3>
        {cagr !== null && (
          <span className="mr-pill" data-tone={toneOf(cagr)}>
            {es ? "BPA" : "EPS"} {pct(cagr, 0)} {n > 1 ? (es ? `al año desde ${first!.year}` : `a year since ${first!.year}`) : es ? "en un año" : "in a year"}
          </span>
        )}
      </header>
      <div className="ps-card ps-years" role="table" aria-label={title}>
        <div role="row">
          <span role="columnheader">{es ? "Ejercicio" : "Year"}</span>
          <span role="columnheader">{es ? "Precio" : "Price"}</span>
          <span role="columnheader">{es ? "BPA" : "EPS"}</span>
          <span role="columnheader">{es ? "PER" : "P/E"}</span>
        </div>
        {isNum(fwd) && (
          <div role="row" data-next="">
            <span role="cell"><b>{es ? "Previsto" : "Forecast"}</b><small>{es ? "analistas" : "analysts"}</small></span>
            <span role="cell">{usd(price)}<small>{es ? "ahora" : "now"}</small></span>
            <span role="cell">{usd(fwd)}</span>
            <span role="cell">{fwd > 0 ? times(price / fwd) : "—"}</span>
          </div>
        )}
        {[...rows].reverse().map((r, i) => {
          const before = rows[rows.length - 2 - i];
          const dp = change(r.price, before?.price);
          return (
            <div role="row" key={r.year}>
              <span role="cell"><b>{r.year}</b></span>
              <span role="cell">{usd(r.price)}<Note n={dp === null ? null : { t: pct(dp, 0), tone: toneOf(dp) }} /></span>
              <span role="cell">{usd(r.eps)}<Note n={epsNote(r.eps, before?.eps)} /></span>
              <span role="cell">{r.eps <= 0 ? <i>{es ? "pérdidas" : "loss"}</i> : isNum(r.price) ? times(r.price / r.eps) : "—"}</span>
            </div>
          );
        })}
      </div>
      <p className="ps-foot">
        {es
          ? "BPA diluido de los informes a la SEC y precio al cierre de cada ejercicio. El consenso usa BPA ajustado (Yahoo), por eso puede no coincidir."
          : "Diluted EPS from SEC filings and price at each fiscal year-end. Consensus uses adjusted EPS (Yahoo), so the two can differ."}
      </p>
    </section>
  );
}

const Note = ({ n }: { n: { t: string; tone: string } | null }) => (n ? <small data-tone={n.tone}>{n.t}</small> : null);

// ------------------------------------------------------------------ cifras del valor

function KeyFigures({ pos, stock, es, fund }: { pos: Position; stock: StockInfo | null | undefined; es: boolean; fund?: boolean }) {
  if (stock === undefined) return <section className="ps-sec ps-last"><header className="ps-h"><h3>{es ? "Cifras clave" : "Key figures"}</h3></header><div className="ps-card ps-wait" style={{ height: 300 }} /></section>;
  const ma = (v: number | null | undefined) => ({ v: usd(v), sub: change(pos.price, v) });
  const m50 = ma(pos.fiftyDayAverage), m200 = ma(pos.twoHundredDayAverage);
  const cells: { k: string; v: string; sub?: string; tone?: string }[] = [
    { k: es ? "Capitalización" : "Market cap", v: big(stock?.marketCap) === "—" ? "—" : `$${big(stock?.marketCap)}` },
    { k: "Beta", v: isNum(stock?.beta ?? pos.beta) ? ((stock?.beta ?? pos.beta) as number).toFixed(2) : "—" },
    { k: es ? "PER (12 meses)" : "P/E (12 months)", v: times(stock?.trailingPE ?? pos.pe) },
    { k: es ? "PER previsto" : "Forward P/E", v: times(stock?.forwardPE ?? pos.fwdPe) },
    { k: "PEG", v: isNum(stock?.pegRatio ?? pos.peg) ? ((stock?.pegRatio ?? pos.peg) as number).toFixed(2) : "—" },
    { k: es ? "BPA (12 meses)" : "EPS (12 months)", v: usd(stock?.trailingEps) },
    { k: es ? "Media 50 sesiones" : "50-day average", v: m50.v, sub: m50.sub === null ? undefined : pct(m50.sub, 1), tone: toneOf(m50.sub) },
    { k: es ? "Media 200 sesiones" : "200-day average", v: m200.v, sub: m200.sub === null ? undefined : pct(m200.sub, 1), tone: toneOf(m200.sub) },
    { k: es ? "Apertura" : "Open", v: usd(stock?.open) },
    { k: es ? "Cierre anterior" : "Previous close", v: usd(stock?.previousClose) },
    { k: es ? "Volumen" : "Volume", v: big(stock?.volume) },
    { k: es ? "Volumen medio" : "Average volume", v: big(stock?.avgVolume) },
  ].filter((c) => !fund || c.v !== "—"); // un fondo no tiene capitalización, PEG…
  return (
    <section className="ps-sec ps-last">
      <header className="ps-h"><h3>{es ? "Cifras clave" : "Key figures"}</h3></header>
      <dl className="ps-card ps-grid ps-grid-sm">
        {cells.map((c) => (
          <div key={c.k}>
            <dt>{c.k}</dt>
            <dd>{c.v}{c.sub && <small data-tone={c.tone}>{c.sub}</small>}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
