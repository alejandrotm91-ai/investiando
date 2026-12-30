import React from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { scoreBand, type ScoreBand } from "../utils/scoreScale";

// Explicación del Dip Score: los tres pilares con su peso, la resta por riesgo de trampa y qué pasó con las
// empresas que tuvieron tantas señales como esta. El cálculo está en src/worker/dipCore.ts (scoreDip) y la
// validación, en AGENTS.md §14: si cambian pesos, umbrales o frecuencias, cambian también aquí.

export interface DipScoreRow {
  t: string;
  score: number;
  base?: number;
  penalty: number;
  isDip: boolean;
  comps: { P?: number | null; H?: number | null; E?: number | null };
  priceParts?: { own: number | null; sector: number | null };
  disc?: number | null;
  impliedG: number | null;
  histG: number | null;
  live: { dd52?: number };
  flags: string[];
}

export const DIP_PARTS: { k: "P" | "H" | "E"; w: number; es: string; en: string }[] = [
  { k: "P", w: 45, es: "Precio", en: "Price" },
  { k: "H", w: 35, es: "Salud del negocio", en: "Business health" },
  { k: "E", w: 20, es: "Expectativas", en: "Expectations" },
];

/** De cada 100 dips con 0, 1, 2, 3 y 4 o más señales, en cuántos el beneficio operativo cayó más de un 30 %
 *  en los 12 meses siguientes (S&P 500 de cada fecha, 2019-2025). ALL: cualquier empresa del índice. */
const TRAP_RATE = [14, 19, 27, 39, 59];
const TRAP_RATE_ALL = 14;

const COLOR: Record<ScoreBand, [string, string]> = {
  strong: ["#34d399", "#047857"],
  solid: ["#60a5fa", "#1d4ed8"],
  watch: ["#fbbf24", "#b45309"],
  weak: ["#f87171", "#b91c1c"],
};
/** Color del Dip Score y de sus pilares: los mismos cortes que el score de salud (65 / 50 / 35). */
export const dipColor = (s: number, light: boolean) => COLOR[scoreBand(s)][light ? 1 : 0];
const WORD: Record<ScoreBand, [string, string]> = {
  strong: ["Destacado", "Standout"],
  solid: ["Interesante", "Interesting"],
  watch: ["Con dudas", "Doubtful"],
  weak: ["Arriesgado", "Risky"],
};

type Kind = "good" | "trap" | "note";
export const SIGNALS: Record<string, { ES: string; EN: string; tipES: string; tipEN: string; kind: Kind }> = {
  // A favor (informativas)
  multiple_compression: { ES: "Beneficio ↑ precio ↓", EN: "Earnings ↑ price ↓", tipES: "El BPA del trimestre crece más de un 5 % y la acción ha caído en 3 meses: el múltiplo se ha comprimido.", tipEN: "Quarterly EPS grows over 5% while the stock fell over 3 months: the multiple compressed.", kind: "good" },
  accelerating: { ES: "Acelera", EN: "Accelerating", tipES: "El crecimiento del BPA del último trimestre supera en 5 puntos al del anterior.", tipEN: "Latest quarterly EPS growth beats the prior quarter's by 5+ points.", kind: "good" },
  expectations_gap: { ES: "Expectativas bajas", EN: "Low expectations", tipES: "El precio descuenta un crecimiento al menos 5 puntos menor que el que ha tenido la empresa (DCF inverso).", tipEN: "The price implies growth at least 5 points below the company's track record (reverse DCF).", kind: "good" },
  net_cash: { ES: "Caja neta", EN: "Net cash", tipES: "Tiene más caja e inversiones a corto que deuda.", tipEN: "More cash and short-term investments than debt.", kind: "good" },
  smart_money: { ES: "Superinversores", EN: "Superinvestors", tipES: "Superinversores que sigue la app compraron o aumentaron (≥5 %) en su último 13F. Es información con más de un mes de retraso: no cambia la nota.", tipEN: "Superinvestors tracked by the app bought or added (≥5%) in their latest 13F. The data is over a month old, so it doesn't change the score.", kind: "good" },
  // Señales de trampa: restan
  revenue_falling: { ES: "Ventas cayendo", EN: "Falling sales", tipES: "Las ventas del último trimestre caen más de un 3 % frente al año anterior.", tipEN: "Latest quarter sales are down more than 3% year over year.", kind: "trap" },
  earnings_falling: { ES: "Beneficio cayendo", EN: "Falling earnings", tipES: "El BPA del último trimestre cae más de un 15 % frente al año anterior.", tipEN: "Latest quarter EPS is down more than 15% year over year.", kind: "trap" },
  peak_earnings: { ES: "Beneficio en máximos", EN: "Peak earnings", tipES: "El beneficio está muy por encima de lo habitual en la empresa (BPA de 12 meses +60 %, sin contar una pérdida puntual del año anterior; margen neto 1,5 veces el normal o margen operativo 12 puntos mayor que hace 3 años). Si se normaliza, la acción no era tan barata.", tipEN: "Earnings are far above the company's norm (12-month EPS +60%, ignoring a one-off loss the year before; net margin 1.5× its usual level or operating margin 12 points above 3 years ago). If they normalize, the stock was not that cheap.", kind: "trap" },
  very_low_pe: { ES: "PER menor que 9", EN: "P/E under 9", tipES: "Un PER tan bajo suele indicar que el mercado espera que el beneficio caiga. No cuenta en financieras.", tipEN: "A P/E this low usually means the market expects earnings to fall. Not applied to financials.", kind: "trap" },
  falling_knife: { ES: "Caída sin freno", EN: "Still falling", tipES: "Cotiza más de un 15 % por debajo de su media de 200 sesiones.", tipEN: "Trades over 15% below its 200-day average.", kind: "trap" },
  cyclical: { ES: "Negocio cíclico", EN: "Cyclical business", tipES: "Petróleo, materiales, semiconductores, automóvil, vivienda, aerolíneas y transporte: su beneficio sube y baja con el ciclo.", tipEN: "Oil, materials, semiconductors, autos, homebuilding, airlines and trucking: earnings rise and fall with the cycle.", kind: "trap" },
  low_fcf_conversion: { ES: "Poca caja", EN: "Low cash conversion", tipES: "El flujo libre es menos de la mitad del beneficio neto: el beneficio no se convierte en caja.", tipEN: "Free cash flow is under half of net income: earnings are not turning into cash.", kind: "trap" },
  extreme_discount: { ES: "Descuento extremo", EN: "Extreme discount", tipES: "Para volver a sus múltiplos habituales tendría que subir más de un 50 %. Un descuento así suele deberse a que el mercado espera peores resultados.", tipEN: "It would need to rise over 50% to return to its usual multiples. A gap this wide usually means the market expects worse results.", kind: "trap" },
  // Avisos: se muestran, no restan
  no_earnings: { ES: "Sin beneficios", EN: "No earnings", tipES: "BPA de los últimos 12 meses negativo: no hay PER y el precio frente a su historia puntúa 70 como máximo.", tipEN: "Trailing EPS is negative: no P/E, and price vs. its own history scores 70 at most.", kind: "note" },
  fcf_negative: { ES: "Flujo libre negativo", EN: "Negative FCF", tipES: "El flujo de caja libre de los últimos 12 meses es negativo.", tipEN: "Trailing 12-month free cash flow is negative.", kind: "note" },
  high_leverage: { ES: "Deuda alta", EN: "High debt", tipES: "Supera el límite de deuda del score de salud, que por eso no pasa de 49.", tipEN: "Over the health score's debt limit, which caps that score at 49.", kind: "note" },
  high_sbc: { ES: "Mucho pago en acciones", EN: "Heavy stock comp", tipES: "La remuneración en acciones supera el 35 % del flujo libre. Ya se descuenta en las expectativas.", tipEN: "Stock-based compensation exceeds 35% of free cash flow. Already deducted in expectations.", kind: "note" },
  oversold: { ES: "Sobrevendida", EN: "Oversold", tipES: "RSI de 14 sesiones por debajo de 32. No es señal de rebote: en el histórico, casi la mitad de estos dips cayó otro 30 % o más en algún momento del año siguiente.", tipEN: "14-session RSI below 32. Not a rebound signal: historically, almost half of these dips fell another 30% or more at some point over the next year.", kind: "note" },
  cheapest_5y: { ES: "PER mínimo 5 años", EN: "5-yr low P/E", tipES: "El PER actual está en el 5 % más bajo de los últimos 5 años.", tipEN: "Current P/E is in the bottom 5% of the last 5 years.", kind: "note" },
};

export default function DipScoreWhy({ r, language, light }: { r: DipScoreRow; language: "ES" | "EN"; light: boolean }) {
  const es = language === "ES";
  if (r.comps.P === undefined) return null; // respuesta guardada de la versión anterior
  const parts = DIP_PARTS.map((p) => ({ ...p, v: r.comps[p.k] ?? null }));
  const traps = r.flags.filter((k) => SIGNALS[k]?.kind === "trap");
  const n = traps.length;
  const rate = TRAP_RATE[Math.min(n, 4)];
  const track = light ? "#ebe7dd" : "rgba(148,163,184,0.18)";
  const text = (k: "P" | "H" | "E"): string => {
    if (k === "P") {
      const d = r.disc;
      const own = d === null || d === undefined ? "" : d < 0
        ? es ? `Cotiza un ${Math.round(-d * 100)} % por debajo de sus múltiplos habituales` : `Trades ${Math.round(-d * 100)}% below its usual multiples`
        : es ? `Cotiza un ${Math.round(d * 100)} % por encima de sus múltiplos habituales` : `Trades ${Math.round(d * 100)}% above its usual multiples`;
      const pp = r.priceParts;
      const both = pp && pp.own !== null && pp.sector !== null ? (es ? ` (${pp.own}) y frente a su sector saca ${pp.sector}` : ` (${pp.own}) and scores ${pp.sector} vs. its sector`) : "";
      return own ? `${own}${both}.` : es ? "Solo frente a su sector: no hay historia suficiente." : "Versus its sector only: not enough history.";
    }
    if (k === "H") return es ? "El score de salud de la app: calidad, estabilidad y crecimiento frente a su sector." : "The app's health score: quality, stability and growth vs. its sector.";
    if (r.impliedG === null || r.histG === null) return "";
    const n = (v: number) => Math.round(Math.abs(v) * 100);
    // El crecimiento histórico entra en la nota con un tope del 25 %
    return es
      ? `El precio descuenta ${r.impliedG < 0 ? "una caída" : "un crecimiento"} del ${n(r.impliedG)} % al año; ha ${r.histG < 0 ? "caído" : "crecido"} ${r.histG >= 0.25 ? "un 25 % o más" : `un ${n(r.histG)} %`}.`
      : `The price implies a ${n(r.impliedG)}% annual ${r.impliedG < 0 ? "decline" : "growth rate"}; it has ${r.histG < 0 ? "shrunk" : "grown"} ${r.histG >= 0.25 ? "25% or more" : `${n(r.histG)}%`} a year.`;
  };
  const band = WORD[scoreBand(r.score)][es ? 0 : 1];
  return (
    <section className="dip-why text-xs" aria-label={es ? "Por qué esta nota" : "Why this score"}>
      <div className="flex items-baseline gap-2 mb-3">
        <h4 className="text-sm font-bold text-theme-text-bright">{es ? `¿Por qué ${r.score}?` : `Why ${r.score}?`}</h4>
        <span className="font-semibold" style={{ color: dipColor(r.score, light) }}>{band}</span>
        {!r.isDip && <span className="text-theme-text-muted">· {es ? "ahora no está en dip" : "not in a dip right now"}</span>}
      </div>
      <div className="grid lg:grid-cols-2 gap-x-8 gap-y-4">
        <div className="space-y-3">
          {parts.map((p) => (
            <div key={p.k}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-semibold text-theme-text-bright">
                  {es ? p.es : p.en} <span className="font-normal text-theme-text-muted">× {p.w}{es ? " %" : "%"}</span>
                </span>
                <span className="font-bold tabular-nums" style={{ color: p.v === null ? undefined : dipColor(p.v, light) }}>{p.v ?? (es ? "sin dato" : "no data")}</span>
              </div>
              <span className="block h-1.5 rounded-full overflow-hidden my-1.5" style={{ background: track }}>
                <span className="block h-full rounded-full" style={{ width: `${p.v ?? 50}%`, background: p.v === null ? (light ? "#cfc9ba" : "#475569") : dipColor(p.v, light) }} />
              </span>
              <p className="text-theme-text-muted leading-snug">{p.v !== null ? text(p.k) : es ? "Cuenta como neutral (50)." : "Counts as neutral (50)."}</p>
            </div>
          ))}
        </div>
        <div>
          <div className="flex items-center justify-between gap-3">
            <span className="font-semibold text-theme-text-bright inline-flex items-center gap-1.5">
              {n ? <ShieldAlert size={13} style={{ color: dipColor(n > 1 ? 0 : 40, light) }} /> : <ShieldCheck size={13} style={{ color: dipColor(100, light) }} />}
              {es ? "Riesgo de trampa" : "Trap risk"}
              <span className="font-normal text-theme-text-muted">{n === 1 ? (es ? "1 señal" : "1 signal") : `${n} ${es ? "señales" : "signals"}`}</span>
            </span>
            <span className="font-bold tabular-nums" style={{ color: r.penalty ? dipColor(0, light) : undefined }}>{r.penalty ? `−${r.penalty}` : "0"}</span>
          </div>
          {n > 0 && (
            <ul className="mt-2 space-y-1.5">
              {traps.map((k) => (
                <li key={k} className="leading-snug text-theme-text-muted">
                  <span className="font-semibold text-theme-text-bright">{es ? SIGNALS[k].ES : SIGNALS[k].EN}.</span> {es ? SIGNALS[k].tipES : SIGNALS[k].tipEN}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 leading-snug text-theme-text-muted">
            {es
              ? `De los dips del S&P 500 con ${n >= 4 ? "4 señales o más" : n === 1 ? "1 señal" : n ? `${n} señales` : "ninguna señal"}, el beneficio operativo cayó más de un 30 % al año siguiente en ${rate} de cada 100 (${TRAP_RATE_ALL} de cada 100 en cualquier empresa; 2019-2025).`
              : `Among S&P 500 dips with ${n >= 4 ? "4 or more signals" : n === 1 ? "1 signal" : n ? `${n} signals` : "no signals"}, operating income fell more than 30% the following year in ${rate} out of 100 (${TRAP_RATE_ALL} out of 100 for any company; 2019-2025).`}
          </p>
          <div className="mt-3 pt-3 flex items-baseline justify-between gap-3 border-t border-theme-border">
            <span className="text-theme-text-muted">{r.base ?? r.score + r.penalty}{r.penalty ? ` − ${r.penalty}` : ""}</span>
            <span className="font-bold text-theme-text-bright">Dip Score <span className="tabular-nums" style={{ color: dipColor(r.score, light) }}>{r.score}</span></span>
          </div>
        </div>
      </div>
    </section>
  );
}
