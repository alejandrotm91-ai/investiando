// Finanzas → Análisis: lo que esperan los analistas, junto a los años ya publicados. Barra lisa = publicado; rayada =
// previsto, con una línea de la previsión más baja a la más alta. Cálculo en utils/forecast.ts; el DCF no las usa.
import { useEffect, useMemo, useState } from "react";
import { getEstimates } from "../../utils/financialsCache";
import { forecastSeries, type Estimates, type Point, type Series, type YearToDate } from "../../utils/forecast";
import { big, usd } from "../dcf/dcfText";
import { monthOf, sg, turn } from "./analysisText";

/** Previsiones de un valor: undefined mientras llegan, null si no hay. */
export function useEstimates(ticker: string): Estimates | null | undefined {
  const [got, setGot] = useState<{ t: string; e: Estimates | null } | null>(null);
  useEffect(() => {
    let live = true;
    getEstimates(ticker).then((e) => live && setGot({ t: ticker, e }));
    return () => { live = false; };
  }, [ticker]);
  return got?.t === ticker ? got.e : undefined;
}

export const dayOf = (iso: string, es: boolean) => new Intl.DateTimeFormat(es ? "es-ES" : "en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
export const analysts = (n: number, es: boolean) => (es ? `${n} ${n === 1 ? "analista" : "analistas"}` : `${n} ${n === 1 ? "analyst" : "analysts"}`);

/** Sobre las barras, tres cifras como mucho: $423B; la cifra completa va en la lista de debajo. */
const short = (t: string) => t.replace(/\d{3}\.\d+(?=[BM]?$)/, (x) => Number(x).toFixed(0));
const HEIGHT = 124;
function Bars({ s, fmt, es }: { s: Series; fmt: (v: number) => string; es: boolean }) {
  const all = s.points.flatMap((p) => [p.v, p.est?.low ?? p.v, p.est?.high ?? p.v]);
  const hi = Math.max(0, ...all), lo = Math.min(0, ...all), span = hi - lo || 1, y = (v: number) => ((hi - v) / span) * HEIGHT;
  return (
    <ol className="fc-bars">
      {s.points.map((p) => {
        const top = y(Math.max(0, p.v, p.est?.high ?? p.v));
        return (
          <li key={p.date} data-est={p.est ? "" : undefined}>
            <div style={{ height: HEIGHT + 22 }} aria-hidden="true">
              <b style={{ top }}>{short(fmt(p.v))}</b>
              <i data-neg={p.v < 0 || undefined} style={{ top: 22 + y(Math.max(0, p.v)), height: Math.max(2, (Math.abs(p.v) / span) * HEIGHT) }} />
              {p.ytd && p.ytd.v < p.v && <s style={{ top: 22 + y(p.ytd.v), height: Math.max(2, (p.ytd.v / span) * HEIGHT) }}>{(p.ytd.v / span) * HEIGHT >= 20 && `${Math.floor((p.ytd.v / p.v) * 100)}%`}</s>}
              {p.est && p.est.low !== null && p.est.high !== null && p.est.high > p.est.low && <u style={{ top: 22 + y(p.est.high), height: Math.max(3, y(p.est.low) - y(p.est.high)) }} />}
            </div>
            <span>{monthOf(p.date, es)}</span>
            <span className="sr-only">{`${p.est ? (es ? "previsto" : "forecast") : es ? "publicado" : "reported"}: ${fmt(p.v)}`}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** "Lleva $11.1B en 9 meses…": lo ya publicado del ejercicio en curso y lo que falta para llegar a la previsión. */
function progress({ v, ytd }: { v: number; ytd: YearToDate }, fmt: (v: number) => string, es: boolean): [string, string] {
  const months = ytd.n * 3, rest = v - ytd.v;
  const lead = es ? `Ya lleva ${fmt(ytd.v)} en ${months} meses` : `Already ${fmt(ytd.v)} in ${months} months`;
  if (rest <= 0) return [lead, es ? ", más de lo previsto para todo el año: esperan perder en lo que queda." : ", more than forecast for the full year: they expect a loss in what is left."];
  const before = ytd.lastQuarter !== null ? (es ? `; hace un año, ese trimestre fue de ${fmt(ytd.lastQuarter)}` : `; a year ago that quarter was ${fmt(ytd.lastQuarter)}`) : "";
  return [lead, es ? ` (${Math.floor((ytd.v / v) * 100)}%). Faltan ${fmt(rest)}${ytd.n === 3 ? " en el último trimestre" : ""}${before}.` : ` (${Math.floor((ytd.v / v) * 100)}%). ${fmt(rest)} to go${ytd.n === 3 ? " in the last quarter" : ""}${before}.`];
}

const list = (xs: string[], es: boolean) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} ${es ? "y" : "and"} ${xs.at(-1)}` : xs[0]);

function Metric({ s, es }: { key?: string; s: Series; es: boolean }) {
  const fmt = s.id === "rev" ? big : usd, next = s.points.filter((p): p is Point & { est: NonNullable<Point["est"]> } => !!p.est);
  const change = (p: (typeof next)[number]) => (p.growth != null ? sg(p.growth) : p.est.ago !== null ? turn(p.v, p.est.ago, es) : "—");
  const first = next[0], moved = first.est.was && first.est.was > 0 && first.v > 0 ? (first.v / first.est.was - 1) * 100 : null;
  const others = s.other && list(s.other.points.map((p) => `${usd(p.est.avg)} ${es ? "en" : "in"} ${monthOf(p.date, es)}${p.growth != null ? ` (${sg(p.growth)})` : ""}`), es);
  const notes = [
    s.kind === "adj" && (es ? "Las barras publicadas son el beneficio contable; las previstas van sin partidas puntuales, porque casi nadie estima el contable." : "Reported bars are accounting profit; forecast bars leave out one-offs, because hardly anyone forecasts the accounting figure."),
    s.other && (s.other.kind === "adj"
      ? es ? `Sin partidas puntuales, que es la cifra que dan las noticias, esperan ${others}.` : `Without one-offs, the figure quoted in the news, they expect ${others}.`
      : es ? `El contable lo estiman en ${others}.` : `They put the accounting figure at ${others}.`),
    s.spun && (es ? `Su cifra de ${monthOf(s.spun.date, es)} (${fmt(s.spun.whole)}) aún cuenta un negocio del que la empresa ya se ha separado. El crecimiento va frente a ${fmt(s.spun.kept)}, sin él.` : `Their figure for ${monthOf(s.spun.date, es)} (${fmt(s.spun.whole)}) still counts a business the company has since separated from. Growth is against ${fmt(s.spun.kept)}, without it.`),
    s.base?.fx && (es ? `Para ${monthOf(s.base.date, es)} ellos cuentan ${fmt(s.base.theirs)} y nosotros ${fmt(s.base.published)}, porque pasamos las cuentas a dólares al cambio de hoy.` : `For ${monthOf(s.base.date, es)} they count ${fmt(s.base.theirs)} and we show ${fmt(s.base.published)}, because we convert the accounts to dollars at today's rate.`),
    s.base && !s.base.fx && s.kind !== "adj" && (es ? `Para ${monthOf(s.base.date, es)} ellos cuentan ${fmt(s.base.theirs)} y las cuentas dicen ${fmt(s.base.published)}: no miden lo mismo. Fíjate en el crecimiento, no en el salto entre barras.` : `For ${monthOf(s.base.date, es)} they count ${fmt(s.base.theirs)} and the accounts say ${fmt(s.base.published)}: they don't measure the same thing. Look at the growth, not the step between bars.`),
    moved !== null && Math.abs(moved) >= 1 && (es ? `En 90 días han ${moved > 0 ? "subido" : "bajado"} un ${Math.abs(moved).toFixed(0)}% lo que esperan para ${monthOf(first.date, es)}.` : `In 90 days they have ${moved > 0 ? "raised" : "cut"} what they expect for ${monthOf(first.date, es)} by ${Math.abs(moved).toFixed(0)}%.`),
    Math.min(...next.map((p) => p.est.n)) < 5 && (es ? "Con tan pocas previsiones, la media dice poco." : "With so few forecasts, the average says little."),
  ].filter(Boolean) as string[];
  return (
    <div className="fc-metric">
      <h4>{s.id === "rev" ? (es ? "Ventas" : "Sales") : es ? "Beneficio por acción" : "Earnings per share"}</h4>
      <Bars s={s} fmt={fmt} es={es} />
      <ul>
        {next.map((p) => (
          <li key={p.date}>
            <b>{monthOf(p.date, es)}</b><small>{p.est.low !== null && p.est.high !== null && p.est.high > p.est.low ? (es ? `de ${fmt(p.est.low)} a ${fmt(p.est.high)} · ` : `${fmt(p.est.low)} to ${fmt(p.est.high)} · `) : ""}{analysts(p.est.n, es)}</small>
            <strong>{fmt(p.v)}<small data-tone={p.growth != null ? (p.growth >= 0 ? "up" : "down") : undefined}>{change(p)}</small></strong>
            {p.ytd && (([a, b]) => <p><b>{a}</b>{b}</p>)(progress({ v: p.v, ytd: p.ytd }, fmt, es))}
          </li>
        ))}
      </ul>
      {notes.map((n) => <p key={n} className="dv-note">{n}</p>)}
    </div>
  );
}

export default function Forecast({ ticker, financials, es }: { ticker: string; financials: any; es: boolean }) {
  const e = useEstimates(ticker), [by, setBy] = useState<"y" | "q">("y");
  const views = useMemo(() => (e ? { y: forecastSeries(e, financials, "y"), q: forecastSeries(e, financials, "q") } : null), [e, financials]);
  if (!e || !views || (!views.y.length && !views.q.length)) return null;
  const at = views[by].length ? by : by === "y" ? "q" : "y", series = views[at], rev = series.find((s) => s.id === "rev") ?? series[0];
  const next = rev.points.filter((p) => p.est), fmt = rev.id === "rev" ? big : usd, up = (g?: number | null) => (g != null ? ` (${sg(g)})` : "");
  const what = rev.id === "rev" ? (es ? "ventas" : "sales") : es ? "un beneficio por acción" : "earnings per share";
  const period = at === "y" ? (es ? "el ejercicio que cierra" : "the fiscal year ending") : es ? "el trimestre que cierra" : "the quarter ending";
  return (
    <section className="dv-card fc" id="analyst-forecast">
      <header>
        <div className="fc-top">
          <h3>{es ? "Lo que esperan los analistas" : "What analysts expect"}</h3>
          {views.y.length > 0 && views.q.length > 0 && (
            <div className="dv-seg" role="group" aria-label={es ? "Periodo de las previsiones" : "Forecast period"}>
              <button type="button" aria-pressed={at === "y"} onClick={() => setBy("y")}>{es ? "Años" : "Years"}</button>
              <button type="button" aria-pressed={at === "q"} onClick={() => setBy("q")}>{es ? "Trimestres" : "Quarters"}</button>
            </div>
          )}
        </div>
        <p>{es
          ? `Esperan ${what} de ${fmt(next[0].v)}${up(next[0].growth)} en ${period} en ${monthOf(next[0].date, es)}${next[1] ? ` y de ${fmt(next[1].v)}${up(next[1].growth)} en el siguiente` : ""}.`
          : `They expect ${what} of ${fmt(next[0].v)}${up(next[0].growth)} in ${period} ${monthOf(next[0].date, es)}${next[1] ? ` and ${fmt(next[1].v)}${up(next[1].growth)} in the next one` : ""}.`}</p>
      </header>
      <div className="fc-two">{series.map((s) => <Metric key={s.id} s={s} es={es} />)}</div>
      <ul className="dv-legend">
        <li><i data-kind="past" />{es ? "Publicado" : "Reported"}</li>
        {series.some((s) => s.points.some((p) => p.ytd && p.ytd.v < p.v)) && <li><i className="fc-got" />{es ? "Ya publicado de este ejercicio" : "Already reported this year"}</li>}
        <li><i className="fc-swatch" />{es ? "Previsto (media)" : "Forecast (average)"}</li>
        <li><u />{es ? "De la previsión más baja a la más alta" : "From the lowest to the highest forecast"}</li>
      </ul>
      <p className="dv-note">{es
        ? `Previsiones recogidas por Yahoo Finance${e.asOf ? ` el ${dayOf(e.asOf, es)}` : ""}. Son opiniones y se equivocan más cuanto más lejos miran. El DCF no las usa.`
        : `Forecasts collected by Yahoo Finance${e.asOf ? ` on ${dayOf(e.asOf, es)}` : ""}. They are opinions, and the further out they look the more they miss. The DCF doesn't use them.`}</p>
    </section>
  );
}
