import React, { useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, ChevronRight, X } from "lucide-react";
import { explainScore, HEALTH_WEIGHTS, type Factor, type Metric, type MetricExplanation, type ScoredRow, type ScoreExplanation } from "../utils/engine";
import { BAND_CUTS, scoreBand, scoreTone } from "../utils/scoreScale";
import { FUND_TYPE } from "../utils/stockScoresMatrix";
import { getScoreBenchmarkAsOf } from "../utils/scoreBenchmarks";
import { usePhone } from "../lib/useMediaQuery";
import { debtBrakeText, factorMetrics, factorName, factorWord } from "./HealthParts";
import { getSectorSpanish } from "./HoldingsTable";
import Sheet from "./mobile/Sheet";

// "¿Por qué esta nota?": de dónde sale el score de salud y cada uno de sus factores, con las cifras de la
// empresa, las típicas de su sector y a cuántas supera. Hoja inferior en el teléfono, ventana en el resto.

export type ExplainTarget = "health" | Factor;
type Lang = "EN" | "ES";

const ORDER: Factor[] = ["quality", "stability", "growth", "valuation"];

/** Qué mide cada métrica, en palabras corrientes [ES, EN]. */
const MEANING: Record<Metric, [string, string]> = {
  eps_cagr: ["Cuánto sube cada año el beneficio por acción", "How much profit per share rises each year"],
  revenue_cagr: ["Cuánto suben cada año las ventas", "How much sales rise each year"],
  fcf_cagr: ["Cuánto sube cada año la caja que le sobra", "How much its spare cash rises each year"],
  roic: ["Lo que gana al año por cada 100 $ invertidos en el negocio", "What it earns a year on every $100 invested in the business"],
  operating_margin: ["De cada 100 $ vendidos, lo que queda tras los gastos", "Out of every $100 sold, what is left after costs"],
  fcf_margin: ["De cada 100 $ vendidos, los que acaban en caja libre", "Out of every $100 sold, what ends up as free cash"],
  gross_margin: ["De cada 100 $ vendidos, lo que queda tras producirlo", "Out of every $100 sold, what is left after making it"],
  beta: ["Cuánto se mueve la acción frente al mercado (1 = igual)", "How much the stock moves versus the market (1 = the same)"],
  rev_downside: ["Cuánto han caído las ventas en sus años malos", "How much sales have dropped in its bad years"],
  margin_downside: ["Cuánto ha caído el margen en sus años malos, en puntos", "How much the margin has dropped in its bad years, in points"],
  interest_cov: ["Cuántas veces paga su beneficio los intereses de la deuda", "How many times its profit pays the interest on its debt"],
  trailing_pe: ["Años de beneficio actual que pagas al comprarla", "Years of current profit you pay for the stock"],
  forward_pe: ["Lo mismo, con el beneficio que esperan los analistas", "The same, with the profit analysts expect"],
  ev_ebitda: ["Precio de toda la empresa, deuda incluida, frente a lo que genera", "Price of the whole company, debt included, versus what it generates"],
  fcf_yield: ["Caja libre que genera al año por cada 100 $ de precio", "Free cash it generates a year per $100 of price"],
};
const MEANING_FIN: Partial<Record<Metric, [string, string]>> = {
  roic: ["Lo que gana al año por cada 100 $ de los accionistas", "What it earns a year on every $100 of shareholders' money"],
  operating_margin: ["De cada 100 $ ingresados, lo que queda antes de impuestos", "Out of every $100 of revenue, what is left before tax"],
};

/** Cada métrica dentro de "Lo que más suma es…" [ES, EN]. */
const NOUN: Record<Metric, [string, string]> = {
  eps_cagr: ["el crecimiento del beneficio por acción", "earnings-per-share growth"],
  revenue_cagr: ["el crecimiento de las ventas", "revenue growth"],
  fcf_cagr: ["el crecimiento del flujo de caja libre", "free cash flow growth"],
  roic: ["el ROIC", "ROIC"],
  operating_margin: ["el margen operativo", "operating margin"],
  fcf_margin: ["el margen de flujo libre", "free cash flow margin"],
  gross_margin: ["el margen bruto", "gross margin"],
  beta: ["la beta", "beta"],
  rev_downside: ["la caída de las ventas en años malos", "how far sales drop in bad years"],
  margin_downside: ["la caída del margen en años malos", "how far the margin drops in bad years"],
  interest_cov: ["la cobertura de intereses", "interest coverage"],
  trailing_pe: ["el PER", "trailing P/E"],
  forward_pe: ["el PER previsto", "forward P/E"],
  ev_ebitda: ["el EV/EBITDA", "EV/EBITDA"],
  fcf_yield: ["la rentabilidad del flujo libre", "free cash flow yield"],
};
const NOUN_FIN: Partial<Record<Metric, [string, string]>> = {
  roic: ["el ROE", "ROE"],
  operating_margin: ["el margen antes de impuestos", "pre-tax margin"],
};

/** Frase de cada factor por banda (Fuerte, Bien, Vigilar, Débil) [ES, EN]. */
const VERDICT: Record<ExplainTarget, Record<ReturnType<typeof scoreBand>, [string, string]>> = {
  health: {
    strong: ["Negocio más sano que la mayoría de su sector.", "A healthier business than most of its sector."],
    solid: ["Negocio algo más sano que el típico de su sector.", "A slightly healthier business than is typical in its sector."],
    watch: ["Negocio algo menos sano que el típico de su sector.", "A slightly less healthy business than is typical in its sector."],
    weak: ["Negocio menos sano que la mayoría de su sector.", "A less healthy business than most of its sector."],
  },
  growth: {
    strong: ["Crece más que la mayoría de su sector.", "It grows faster than most of its sector."],
    solid: ["Crece algo más que la empresa típica de su sector.", "It grows a little faster than the typical company in its sector."],
    watch: ["Crece algo menos que la empresa típica de su sector.", "It grows a little slower than the typical company in its sector."],
    weak: ["Crece menos que la mayoría de su sector.", "It grows slower than most of its sector."],
  },
  quality: {
    strong: ["Es más rentable que la mayoría de su sector.", "It is more profitable than most of its sector."],
    solid: ["Es algo más rentable que la empresa típica de su sector.", "It is a little more profitable than the typical company in its sector."],
    watch: ["Es algo menos rentable que la empresa típica de su sector.", "It is a little less profitable than the typical company in its sector."],
    weak: ["Es menos rentable que la mayoría de su sector.", "It is less profitable than most of its sector."],
  },
  stability: {
    strong: ["Es más estable que la mayoría de su sector.", "It is steadier than most of its sector."],
    solid: ["Es algo más estable que la empresa típica de su sector.", "It is a little steadier than the typical company in its sector."],
    watch: ["Es algo menos estable que la empresa típica de su sector.", "It is a little less steady than the typical company in its sector."],
    weak: ["Es menos estable que la mayoría de su sector.", "It is less steady than most of its sector."],
  },
  valuation: {
    strong: ["Cotiza más barata que la mayoría de su sector.", "It trades cheaper than most of its sector."],
    solid: ["Cotiza algo más barata que la empresa típica de su sector.", "It trades a little cheaper than the typical company in its sector."],
    watch: ["Cotiza algo más cara que la empresa típica de su sector.", "It trades a little more expensive than the typical company in its sector."],
    weak: ["Cotiza más cara que la mayoría de su sector.", "It trades more expensive than most of its sector."],
  },
};

const UNIT: Partial<Record<Metric, "x" | "none">> = { beta: "none", interest_cov: "x", trailing_pe: "x", forward_pe: "x", ev_ebitda: "x" };

function show(m: Metric, v: number, es: boolean): string {
  if (m === "interest_cov" && v >= 100) return es ? "más de 100x" : "over 100x";
  if ((m === "rev_downside" || m === "margin_downside") && v < 0.05) return es ? "sin caídas" : "no drops";
  if (m === "beta") return v.toFixed(2);
  if (UNIT[m] === "x") return `${v.toFixed(1)}x`;
  const sign = m.endsWith("_cagr") && v > 0 ? "+" : "";
  return m === "margin_downside" ? `${v.toFixed(1)} pts` : `${sign}${v.toFixed(1)}${es ? "\u00a0" : ""}%`;
}

function groupLabel(g: string | null, es: boolean): string {
  if (g === null || g === "Unknown") return es ? "todo el mercado" : "the whole market";
  if (g === "Financials (balance)") return es ? "bancos y aseguradoras" : "banks and insurers";
  if (g === "Financials") return es ? "pagos, bolsas y gestoras" : "payments, exchanges and asset managers";
  return es ? getSectorSpanish(g) : g;
}

/** La métrica o el factor que más ayuda y el que más pesa, por lo que mueven la nota (peso × distancia a 50). */
function drivers<T>(items: T[], pull: (t: T) => number): { up?: T; down?: T } {
  const sorted = [...items].sort((a, b) => pull(b) - pull(a));
  const up = sorted[0], down = sorted[sorted.length - 1];
  return { up: up !== undefined && pull(up) >= 1 ? up : undefined, down: down !== undefined && pull(down) <= -1 ? down : undefined };
}

interface Props {
  row: ScoredRow;
  target: ExplainTarget;
  onTarget: (t: ExplainTarget) => void;
  onClose: () => void;
  /** Abre el valor en Stock Explorer (no se pasa si ya estamos allí) */
  onOpen?: () => void;
  language: Lang;
}

export default function ScoreExplain({ row, target, onTarget, onClose, onOpen, language }: Props) {
  const es = language === "ES";
  const phone = usePhone();
  const fund = row.type === FUND_TYPE;
  const data = useMemo(() => (fund ? null : explainScore(row)), [row, fund]);
  const health = row.scores.balanced;
  const title = es ? `Por qué esta nota: ${row.symbol}` : `Why this score: ${row.symbol}`;

  const body = (
    <div className="sx">
      <nav className="sx-nav" aria-label={es ? "Notas" : "Scores"}>
        {(["health", ...ORDER] as ExplainTarget[]).map((t) => {
          const v = t === "health" ? health : row.factors[t];
          return (
            <button key={t} type="button" aria-pressed={t === target} data-tone={scoreTone(v)} onClick={() => onTarget(t)}>
              <b>{typeof v === "number" ? Math.round(v) : "—"}</b>
              <span>{t === "health" ? (es ? "Salud" : "Health") : factorName(t, language)}</span>
            </button>
          );
        })}
      </nav>
      <Verdict row={row} target={target} data={data} es={es} language={language} />
      {target === "health"
        ? <HealthBreakdown row={row} data={data} fund={fund} es={es} language={language} onTarget={onTarget} />
        : data && <Metrics items={data.factors[target]} factor={target} raw={row.raw} es={es} language={language} />}
      <Notes data={data} fund={fund} accounts={fund ? undefined : row.raw.accounts} target={target} es={es} />
    </div>
  );

  return phone
    ? (
      <Sheet onClose={onClose} label={title} title={title}>
        {body}
        {onOpen && (
          <div className="ps-cta">
            <button type="button" className="ms-cta" onClick={onOpen}>{es ? "Ver análisis completo" : "Open full analysis"}<ArrowUpRight size={18} /></button>
          </div>
        )}
      </Sheet>
    )
    : (
      <Dialog
        onClose={onClose} title={title} closeLabel={es ? "Cerrar" : "Close"}
        action={onOpen && <button type="button" className="ps-open" onClick={onOpen}>{es ? "Análisis completo" : "Full analysis"}</button>}
      >
        {body}
      </Dialog>
    );
}

/** Nota, palabra, frase en lenguaje corriente y su lugar en la escala. */
function Verdict({ row, target, data, es, language }: { row: ScoredRow; target: ExplainTarget; data: ScoreExplanation | null; es: boolean; language: Lang }) {
  const v = target === "health" ? row.scores.balanced : row.factors[target];
  const i = es ? 0 : 1;
  if (typeof v !== "number") {
    return <p className="sx-say">{es ? "No hay datos suficientes para dar esta nota." : "There is not enough data for this score."}</p>;
  }
  const lines: string[] = [];
  if (data && target === "health") {
    const { up, down } = drivers(ORDER.filter((f) => HEALTH_WEIGHTS[f] > 0 && row.factors[f] !== null), (f) => HEALTH_WEIGHTS[f] * ((row.factors[f] ?? 50) - 50));
    const s = (f: Factor) => `${factorName(f, language)} (${Math.round(row.factors[f] ?? 0)})`;
    if (up) lines.push(es ? `Lo que más suma es ${s(up)}.` : `${s(up)} helps the most.`);
    if (down) lines.push(es ? `Lo que más resta es ${s(down)}.` : `${s(down)} hurts the most.`);
  } else if (data && target !== "health") {
    const items = data.factors[target].filter((x) => x.score !== null);
    const { up, down } = drivers(items, (x) => x.weight * ((x.score ?? 50) - 50));
    const s = (x: MetricExplanation) => {
      const name = ((row.raw.balanceSheetFin && NOUN_FIN[x.metric]) || NOUN[x.metric])[i];
      if (x.loss || x.value === null) return es ? `${name}: tiene pérdidas` : `${name}: it has losses`;
      const val = show(x.metric, x.value, es);
      const typical = x.median === null ? null : show(x.metric, x.median, es);
      const year = !x.metric.endsWith("_cagr") ? "" : es ? " al año" : " a year";
      return `${name}: ${val}${year}${typical !== null && typical !== val ? (es ? `; lo típico es ${typical}` : `; typical is ${typical}`) : ""}`;
    };
    if (up) lines.push(es ? `Lo que más suma es ${s(up)}.` : `What helps most is ${s(up)}.`);
    if (down) lines.push(es ? `Lo que más resta es ${s(down)}.` : `What hurts most is ${s(down)}.`);
  }
  return (
    <section className="sx-top" data-tone={scoreTone(v)}>
      <p className="sx-big"><b>{Math.round(v)}</b><span>{factorWord(target, v, language)}</span></p>
      <p className="sx-say">
        {data
          ? VERDICT[target][scoreBand(v)][i]
          : es ? "Media de las notas de las empresas que tiene dentro, según su peso." : "Average of the scores of the companies it holds, by weight."}
      </p>
      {lines.map((l) => <p key={l} className="sx-why">{l}</p>)}
      <Scale value={v} target={target} language={language} />
    </section>
  );
}

function Scale({ value, target, language }: { value: number; target: ExplainTarget; language: Lang }) {
  const now = scoreBand(value);
  const bands = [
    { b: "weak" as const, from: 0, to: BAND_CUTS.watch },
    { b: "watch" as const, from: BAND_CUTS.watch, to: BAND_CUTS.solid },
    { b: "solid" as const, from: BAND_CUTS.solid, to: BAND_CUTS.strong },
    { b: "strong" as const, from: BAND_CUTS.strong, to: 100 },
  ];
  // Tramos del mismo ancho (para que quepan los textos): la marca va en su lugar dentro del suyo
  const i = bands.findIndex((x) => x.b === now);
  const shown = Math.round(value);
  const at = ((i + Math.max(0.04, Math.min(0.96, (shown - bands[i].from) / (bands[i].to - bands[i].from)))) / bands.length) * 100;
  return (
    <div className="sx-scale">
      <i style={{ left: `${at}%` }} aria-hidden />
      <ol>
        {bands.map(({ b, from, to }) => (
          <li key={b} data-tone={b} aria-current={b === now || undefined}>
            <span>{factorWord(target, from, language)}</span>
            <small>{from}–{to === 100 ? 100 : to - 1}</small>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Los tres factores ocupan su peso; lo relleno de cada uno es su nota: el total relleno es la salud. */
function HealthBreakdown({ row, data, fund, es, language, onTarget }: { row: ScoredRow; data: ScoreExplanation | null; fund: boolean; es: boolean; language: Lang; onTarget: (t: ExplainTarget) => void }) {
  const parts = ORDER.filter((f) => HEALTH_WEIGHTS[f] > 0 && row.factors[f] !== null);
  const total = parts.reduce((a, f) => a + HEALTH_WEIGHTS[f], 0) || 1;
  const val = row.factors.valuation;
  return (
    <section>
      <h3>{fund ? (es ? "Sus tres notas" : "Its three scores") : es ? "Cómo se suma" : "How it adds up"}</h3>
      {!fund && (
        <div className="sx-stack" aria-hidden>
          {parts.map((f) => (
            <span key={f} data-tone={scoreTone(row.factors[f])} style={{ flexGrow: HEALTH_WEIGHTS[f] }}>
              <i style={{ width: `${row.factors[f]}%` }} />
            </span>
          ))}
        </div>
      )}
      <ul className="sx-list">
        {parts.map((f) => {
          const v = row.factors[f] as number;
          const w = HEALTH_WEIGHTS[f] / total;
          return (
            <li key={f}>
              <button type="button" className="sx-factor" data-tone={scoreTone(v)} onClick={() => onTarget(f)}>
                <span><b>{factorName(f, language)}</b><small>{factorWord(f, v, language)}</small></span>
                <span className="sx-num">
                  {fund ? <b>{Math.round(v)}</b> : <><small>{Math.round(v)} × {Math.round(w * 100)}{es ? "\u00a0" : ""}%</small><b>{(v * w).toFixed(1)}</b></>}
                </span>
                <ChevronRight size={16} aria-hidden />
              </button>
            </li>
          );
        })}
        {!fund && data?.uncapped != null && (
          <li className="sx-total"><span>{es ? "Suma" : "Total"}</span><b>{Math.round(data.uncapped)}</b></li>
        )}
      </ul>
      {row.debtBrake && <p className="sx-note" data-tone="watch">{debtBrakeText(row.debtBrake, language)}</p>}
      {val !== null && (
        <p className="sx-note">
          {es
            ? `La valoración (${Math.round(val)}, ${factorWord("valuation", val, language).toLowerCase()}) va aparte: dice si la acción está cara o barata, no si el negocio es bueno.`
            : `Valuation (${Math.round(val)}, ${factorWord("valuation", val, language).toLowerCase()}) is kept apart: it says whether the stock is cheap or expensive, not whether the business is good.`}
        </p>
      )}
    </section>
  );
}

const labelOf = (f: Factor, m: Metric, raw: any, language: Lang): string =>
  (factorMetrics(f, language, raw).find((x) => x.key === m) ?? factorMetrics(f, language).find((x) => x.key === m))?.label ?? m;

function Metrics({ items, factor, raw, es, language }: { items: MetricExplanation[]; factor: Factor; raw: any; es: boolean; language: Lang }) {
  const used = new Set(factorMetrics(factor, language, raw).map((x) => x.key));
  // En bancos y aseguradoras algunas métricas no se aplican: no son "sin dato"
  const rows = items.filter((x) => x.score !== null || used.has(x.metric));
  const i = es ? 0 : 1;
  return (
    <section>
      <h3>{es ? "Las cifras detrás de la nota" : "The figures behind the score"}</h3>
      <ul className="sx-list">
        {rows.map((x) => {
          const meaning = ((raw?.balanceSheetFin && MEANING_FIN[x.metric]) || MEANING[x.metric])[i];
          const name = labelOf(factor, x.metric, raw, language);
          return (
            <li key={x.metric} className="sx-metric" data-tone={scoreTone(x.score)}>
              <p className="sx-line">
                <b>{name}</b>
                <b>{x.value !== null ? show(x.metric, x.value, es) : x.loss ? (es ? "pérdidas" : "losses") : es ? "sin dato" : "no data"}</b>
              </p>
              <p className="sx-line">
                <span>{meaning}</span>
                {x.score !== null && x.median !== null && <span className="sx-med">{es ? "Típica" : "Typical"}: {show(x.metric, x.median, es)}</span>}
              </p>
              {x.score !== null ? (
                <>
                  <div className="sx-bar" aria-hidden><i style={{ width: `${x.score}%` }} /></div>
                  <p className="sx-line sx-rank">
                    <span>
                      {x.loss
                        ? es ? "Con pérdidas cuenta como la peor del grupo" : "With losses it counts as the worst of the group"
                        : x.beats === 0 && x.ties === 0 ? es ? `La peor de las ${x.of + 1}` : `Worst of the ${x.of + 1}`
                        : x.beats === x.of ? es ? `La mejor de las ${x.of + 1}` : `Best of the ${x.of + 1}`
                        : es ? `Mejor que ${x.beats} de ${x.of}` : `Better than ${x.beats} of ${x.of}`}
                      {!x.loss && x.ties >= 3 && (es ? `, empata con ${x.ties}` : `, tied with ${x.ties}`)}
                    </span>
                    <span>{es ? "nota" : "score"} {Math.round(x.score)} · {es ? "cuenta un" : "weight"} {Math.round(x.weight * 100)}{es ? "\u00a0" : ""}%</span>
                  </p>
                </>
              ) : (
                <p className="sx-line sx-rank"><span>{es ? "No cuenta; su peso se reparte entre las demás" : "Not counted; its weight goes to the others"}</span></p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Moneda y ejercicio de las cuentas, en las extranjeras que se puntúan con las suyas (TSMC, ASML…). */
function accountsNote(a: { currency: string; period: string }, es: boolean): string {
  let currency = a.currency;
  try {
    currency = new Intl.DisplayNames([es ? "es" : "en"], { type: "currency" }).of(a.currency) ?? a.currency;
  } catch { /* se queda el código */ }
  const end = new Date(`${a.period}T00:00:00Z`).toLocaleDateString(es ? "es-ES" : "en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return es
    ? `Empresa extranjera: la nota usa su informe anual (ejercicio cerrado el ${end}). Moneda de sus cuentas: ${currency} (${a.currency}). Las demás empresas usan los últimos 12 meses.`
    : `Foreign company: the score uses its annual report (fiscal year ended ${end}). Accounts currency: ${currency} (${a.currency}). Other companies use the last 12 months.`;
}

function Notes({ data, fund, accounts, target, es }: { data: ScoreExplanation | null; fund: boolean; accounts?: { currency: string; period: string }; target: ExplainTarget; es: boolean }) {
  const asOf = getScoreBenchmarkAsOf();
  const date = asOf && !Number.isNaN(Date.parse(asOf)) ? new Date(asOf).toLocaleDateString(es ? "es-ES" : "en-US", { day: "numeric", month: "short", year: "numeric" }) : null;
  return (
    <section className="sx-foot">
      {data && (
        <p>
          {es
            ? `Comparada con ${data.peers} grandes empresas de EE. UU. (${groupLabel(data.group, es)}). `
            : `Compared with ${data.peers} large US companies (${groupLabel(data.group, es)}). `}
          {target !== "health" && (es
            ? "Cada cifra recibe una nota de 0 a 100 según a cuántas supera, y la nota es la media según lo que cuenta cada una: 50 es la empresa del medio."
            : "Each figure gets a score from 0 to 100 depending on how many it beats, and the score is their average by weight: 50 is the company in the middle.")}
        </p>
      )}
      {accounts && <p>{accountsNote(accounts, es)}</p>}
      <p>
        {es ? "El score compara negocios; no predice lo que hará la acción." : "The score compares businesses; it does not predict what the stock will do."}
        {!fund && (es ? ` Datos: informes a la SEC y precios de Yahoo${date ? `, ${date}` : ""}.` : ` Data: SEC filings and Yahoo prices${date ? `, ${date}` : ""}.`)}
      </p>
    </section>
  );
}

function Dialog({ onClose, title, closeLabel, action, children }: { onClose: () => void; title: string; closeLabel: string; action?: React.ReactNode; children: React.ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    // En captura y sin seguir: puede estar encima de la ficha de una posición, que también se cierra con Escape
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close.current(); } };
    window.addEventListener("keydown", key, true);
    panel.current?.focus({ preventScroll: true });
    return () => { window.removeEventListener("keydown", key, true); back?.focus?.({ preventScroll: true }); };
  }, []);
  return createPortal(
    <div className="dk-sheet ps-back" onClick={onClose}>
      <div className="ps-modal sx-modal" ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="ps-head">
          <h2>{title}</h2>
          {action}
          <button type="button" className="dk-icon" onClick={onClose} aria-label={closeLabel}><X size={18} /></button>
        </header>
        {children}
      </div>
    </div>,
    document.body
  );
}
