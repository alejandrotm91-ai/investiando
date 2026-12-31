import React from "react";
import type { GrowthKind, GrowthNote } from "../../utils/growth";

// Textos de los crecimientos que no se pueden leer como un porcentaje (reglas en src/utils/growth.ts)

type Pair = [string, string]; // ES, EN
const SHORT: Record<GrowthKind, Pair> = {
  to_profit: ["Sale de pérdidas", "Back to profit"],
  less_loss: ["Pierde menos", "Smaller loss"],
  more_loss: ["Pierde más", "Bigger loss"],
  to_loss: ["Entra en pérdidas", "Now at a loss"],
  low_base: ["Base muy baja", "Very low base"],
  one_loss: ["Pérdida puntual", "One-off loss"],
  jump: ["", ""],
};
const LONG: Record<GrowthKind, Pair> = {
  to_profit: ["De pérdidas a beneficios", "From loss to profit"],
  less_loss: ["Sigue perdiendo, pero menos", "Still losing money, but less"],
  more_loss: ["Pierde más que hace un año", "Losing more than a year ago"],
  to_loss: ["De beneficios a pérdidas", "From profit to loss"],
  low_base: ["Hace un año ganó muy poco", "Very little profit a year ago"],
  one_loss: ["Hace un año hubo una pérdida puntual", "One-off loss a year ago"],
  jump: ["Puede haber una partida puntual", "May include a one-off item"],
};
const CASH: Partial<Record<GrowthKind, Pair>> = {
  to_profit: ["De negativo a positivo", "From negative to positive"],
  less_loss: ["Sigue en negativo, pero menos", "Still negative, but less"],
  more_loss: ["Más negativo que hace un año", "More negative than a year ago"],
  to_loss: ["De positivo a negativo", "From positive to negative"],
};
/** Dos o tres palabras, para una celda. */
export const noteShort = (g: GrowthNote, es: boolean) => SHORT[g.k][es ? 0 : 1];
/** `cash`: es flujo de caja, no beneficio. */
export const noteLong = (g: GrowthNote, es: boolean, cash = false) => ((cash && CASH[g.k]) || LONG[g.k])[es ? 0 : 1];

/** Por acción o, en el beneficio neto, en millones. */
const money = (v: number) => {
  const a = Math.abs(v), s = v < 0 ? "−" : "";
  return a >= 1e5 ? `${s}$${Math.round(a / 1e6).toLocaleString("en-US")}M` : `${s}$${a.toFixed(2)}`;
};
export const noteFigures = (g: GrowthNote) => `${money(g.a)} → ${money(g.b)}`;

const pct = (v: number) => `${Math.abs(v * 100).toFixed(0)}%`;

/** Explicación completa, con sus cifras. */
export function noteSentence(g: GrowthNote, es: boolean, growth?: number, sales?: number): string {
  const f = noteFigures(g);
  if (g.k === "to_profit") return es ? `Pasa de pérdidas a beneficios (${f}). Frente a una pérdida, un porcentaje no diría cuánto crece.` : `It moved from a loss to a profit (${f}). Against a loss, a percentage wouldn't tell how much it is growing.`;
  if (g.k === "less_loss") return es ? `Sigue perdiendo dinero, aunque menos que hace un año (${f}).` : `Still losing money, though less than a year ago (${f}).`;
  if (g.k === "more_loss") return es ? `Pierde más que hace un año (${f}).` : `Losing more than a year ago (${f}).`;
  if (g.k === "to_loss") return es ? `Pasa de beneficios a pérdidas (${f}).` : `It moved from a profit to a loss (${f}).`;
  if (g.k === "low_base") return es ? `Hace un año ganó mucho menos de lo normal en ella (${f}), así que el porcentaje saldría enorme sin decir cuánto crece de verdad.` : `A year ago it earned far less than usual (${f}), so the percentage would be huge without telling how much it is really growing.`;
  if (g.k === "one_loss") {
    const like = g.b / (g.n ?? g.a) - 1;
    return es
      ? `${f}. Hace un año, un solo trimestre de pérdidas hundió la cifra. Si hubiera sido como los otros tres, ahora ${like < 0 ? "bajaría" : "subiría"} alrededor de un ${pct(like)}.`
      : `${f}. A year ago, a single loss-making quarter dragged the figure down. Had it been like the other three, it would now be ${like < 0 ? "down" : "up"} about ${pct(like)}.`;
  }
  const s = sales === undefined ? ""
    : Math.abs(sales) < 0.005 ? (es ? " con las ventas planas" : " on flat sales")
    : sales > 0 ? (es ? ` y las ventas, un ${pct(sales)}` : ` while sales rose ${pct(sales)}`)
    : es ? ` y las ventas bajan un ${pct(sales)}` : ` while sales fell ${pct(sales)}`;
  const up = growth === undefined ? (es ? "Sube mucho más que las ventas" : "It rose far more than sales") : es ? `Sube un ${pct(growth)}${s}` : `It rose ${pct(growth)}${s}`;
  return es
    ? `${up} (${f}). Con esa diferencia, puede haber una partida puntual en uno de los dos periodos: una venta, un impuesto o un deterioro. Míralo en sus cuentas.`
    : `${up} (${f}). A gap that wide may mean a one-off item in one of the two periods: a sale, a tax charge or an impairment. Check its financials.`;
}

const TONE: Partial<Record<GrowthKind, "up" | "down">> = { to_profit: "up", more_loss: "down", to_loss: "down" };

/** Crecimiento en una celda: el porcentaje o, si no se puede leer, la palabra que lo explica. */
export function Growth({ v, note, es, light, format }: { v?: number; note?: GrowthNote | null; es: boolean; light: boolean; format: (v?: number) => string }) {
  const up = light ? "#047857" : "#34d399", down = light ? "#b91c1c" : "#f87171";
  if (!note || note.k === "jump")
    return (
      <span className="font-mono font-bold" style={{ color: v === undefined || v === 0 ? undefined : v > 0 ? up : down }} title={note ? `${noteLong(note, es)}: ${noteFigures(note)}` : undefined}>
        {format(v)}{note ? "*" : ""}
      </span>
    );
  const t = TONE[note.k];
  return (
    <span className={`growth-word font-semibold ${t ? "" : "text-theme-text-bright"}`} style={{ color: t && (t === "up" ? up : down) }} title={`${noteLong(note, es)}: ${noteFigures(note)}`}>
      {SHORT[note.k][es ? 0 : 1]}
    </span>
  );
}
