import React from "react";
import type { ScatterPoint } from "../EarningsPriceScatter";
import { noPercent, type GrowthNote, type GrowthNotes } from "../../utils/growth";
import { noteFigures, noteLong } from "./growthText";

// Ejes del mapa «¿Siguen los precios a los beneficios?»: los usan la matriz del Stock Screener y la Stock Matrix

export interface MapRow {
  t: string;
  name: string | null;
  live: { m1?: number; m3?: number; m6?: number; y1?: number };
  f: Record<string, number | boolean | undefined>;
  g?: GrowthNotes;
  peDisc: number | null;
  histG: number | null;
  impliedG: number | null;
  fin: boolean;
}

export type YWin = "m1" | "m3" | "m6" | "y1";
// Métrica del eje X del mapa: todas "mejor cuanto más alta", así la zona dip sigue abajo a la derecha
export type XMetric =
  | "epsQ" | "revQ" | "niQ" | "epsTtm" | "revTtm" | "fcfTtm"
  | "epsCagr3" | "epsCagr5" | "revCagr3" | "revCagr5" | "fcfCagr5"
  | "opMarginChg" | "grossMarginChg" | "peDiscount" | "expGap";
export interface XMetricDef {
  id: XMetric;
  group: "q" | "ttm" | "multi" | "margin" | "value";
  es: string; en: string; // etiqueta del eje
  menuEs: string; menuEn: string; // opción del desplegable
  wordEs: string; wordEn: string; // palabra de los cuadrantes
  titleEs: string; titleEn: string;
  unit?: "pp";
  get: (r: MapRow) => number | null | undefined;
  note?: (r: MapRow) => GrowthNote | undefined;
}
const diff = (a?: number, b?: number) => (a !== undefined && b !== undefined ? a - b : undefined);
export const num = (v: unknown): number | undefined => (typeof v === "number" && isFinite(v) ? v : undefined);
/** El BPA del trimestre o, si la empresa no lo da, su beneficio neto. */
export const quarterNote = (r: MapRow) => (num(r.f.epsQYoY) !== undefined ? r.g?.epsQ : r.g?.niQ);
export const X_METRICS: XMetricDef[] = [
  { id: "epsQ", group: "q", es: "Crecimiento del BPA, último trimestre", en: "Earnings Growth, Latest Quarter", menuEs: "BPA", menuEn: "EPS", wordEs: "Beneficio", wordEn: "Earnings", titleEs: "¿Siguen los precios a los beneficios?", titleEn: "Are Stock Prices Following Earnings?", get: (r) => num(r.f.epsQYoY) ?? num(r.f.niQYoY), note: quarterNote },
  { id: "revQ", group: "q", es: "Crecimiento de las ventas, último trimestre", en: "Revenue Growth, Latest Quarter", menuEs: "Ventas", menuEn: "Revenue", wordEs: "Ventas", wordEn: "Sales", titleEs: "¿Siguen los precios a las ventas?", titleEn: "Are Stock Prices Following Revenue?", get: (r) => num(r.f.revQYoY) },
  { id: "niQ", group: "q", es: "Crecimiento del beneficio neto, último trimestre", en: "Net Income Growth, Latest Quarter", menuEs: "Beneficio neto", menuEn: "Net income", wordEs: "Beneficio", wordEn: "Earnings", titleEs: "¿Siguen los precios a los beneficios?", titleEn: "Are Stock Prices Following Earnings?", get: (r) => num(r.f.niQYoY), note: (r) => r.g?.niQ },
  { id: "epsTtm", group: "ttm", es: "Crecimiento del BPA, 12 meses", en: "Earnings Growth, Last 12 Months", menuEs: "BPA", menuEn: "EPS", wordEs: "Beneficio", wordEn: "Earnings", titleEs: "¿Siguen los precios a los beneficios?", titleEn: "Are Stock Prices Following Earnings?", get: (r) => num(r.f.epsTtmYoY), note: (r) => r.g?.epsTtm },
  { id: "revTtm", group: "ttm", es: "Crecimiento de las ventas, 12 meses", en: "Revenue Growth, Last 12 Months", menuEs: "Ventas", menuEn: "Revenue", wordEs: "Ventas", wordEn: "Sales", titleEs: "¿Siguen los precios a las ventas?", titleEn: "Are Stock Prices Following Revenue?", get: (r) => num(r.f.revTtmYoY) },
  { id: "fcfTtm", group: "ttm", es: "Crecimiento del flujo libre por acción, 12 meses", en: "FCF per Share Growth, Last 12 Months", menuEs: "Flujo libre por acción", menuEn: "FCF per share", wordEs: "Flujo libre", wordEn: "FCF", titleEs: "¿Siguen los precios al flujo de caja?", titleEn: "Are Stock Prices Following Cash Flow?", get: (r) => (r.fin ? undefined : num(r.f.fcfpsTtmYoY)), note: (r) => r.g?.fcfTtm },
  { id: "epsCagr3", group: "multi", es: "Crecimiento anual del BPA, 3 años", en: "EPS CAGR, 3 Years", menuEs: "BPA, 3 años", menuEn: "EPS, 3 years", wordEs: "Beneficio", wordEn: "Earnings", titleEs: "¿Siguen los precios a los beneficios?", titleEn: "Are Stock Prices Following Earnings?", get: (r) => num(r.f.epsCagr3) },
  { id: "epsCagr5", group: "multi", es: "Crecimiento anual del BPA, 5 años", en: "EPS CAGR, 5 Years", menuEs: "BPA, 5 años", menuEn: "EPS, 5 years", wordEs: "Beneficio", wordEn: "Earnings", titleEs: "¿Siguen los precios a los beneficios?", titleEn: "Are Stock Prices Following Earnings?", get: (r) => num(r.f.epsCagr5) },
  { id: "revCagr3", group: "multi", es: "Crecimiento anual de las ventas, 3 años", en: "Revenue CAGR, 3 Years", menuEs: "Ventas, 3 años", menuEn: "Revenue, 3 years", wordEs: "Ventas", wordEn: "Sales", titleEs: "¿Siguen los precios a las ventas?", titleEn: "Are Stock Prices Following Revenue?", get: (r) => num(r.f.revCagr3) },
  { id: "revCagr5", group: "multi", es: "Crecimiento anual de las ventas, 5 años", en: "Revenue CAGR, 5 Years", menuEs: "Ventas, 5 años", menuEn: "Revenue, 5 years", wordEs: "Ventas", wordEn: "Sales", titleEs: "¿Siguen los precios a las ventas?", titleEn: "Are Stock Prices Following Revenue?", get: (r) => num(r.f.revCagr5) },
  { id: "fcfCagr5", group: "multi", es: "Crecimiento anual del flujo libre por acción, 5 años", en: "FCF per Share CAGR, 5 Years", menuEs: "Flujo libre por acción, 5 años", menuEn: "FCF per share, 5 years", wordEs: "Flujo libre", wordEn: "FCF", titleEs: "¿Siguen los precios al flujo de caja?", titleEn: "Are Stock Prices Following Cash Flow?", get: (r) => (r.fin ? undefined : num(r.f.fcfpsCagr5)) },
  { id: "opMarginChg", group: "margin", es: "Margen operativo frente a hace 3 años (puntos)", en: "Operating Margin vs. 3 Years Ago (pts)", menuEs: "Margen operativo vs. hace 3 años", menuEn: "Operating margin vs. 3 yrs ago", wordEs: "Margen", wordEn: "Margin", titleEs: "¿Siguen los precios a los márgenes?", titleEn: "Are Stock Prices Following Margins?", unit: "pp", get: (r) => diff(num(r.f.opMargin), num(r.f.opMargin3y)) },
  { id: "grossMarginChg", group: "margin", es: "Margen bruto frente a hace 3 años (puntos)", en: "Gross Margin vs. 3 Years Ago (pts)", menuEs: "Margen bruto vs. hace 3 años", menuEn: "Gross margin vs. 3 yrs ago", wordEs: "Margen", wordEn: "Margin", titleEs: "¿Siguen los precios a los márgenes?", titleEn: "Are Stock Prices Following Margins?", unit: "pp", get: (r) => diff(num(r.f.grossMargin), num(r.f.grossMargin3y)) },
  { id: "peDiscount", group: "value", es: "Descuento del PER frente a su mediana de 5 años", en: "P/E Discount to Its 5-Year Median", menuEs: "Descuento del PER vs. 5 años", menuEn: "P/E discount vs. 5-yr median", wordEs: "Descuento", wordEn: "Discount", titleEs: "¿Más barata y aun así a la baja?", titleEn: "Cheaper and Still Falling?", get: (r) => (r.peDisc !== null && r.peDisc !== undefined ? -r.peDisc : undefined) },
  { id: "expGap", group: "value", es: "Crecimiento histórico − crecimiento que descuenta el precio (puntos)", en: "Historical − Priced-in Growth (pts)", menuEs: "Brecha de expectativas (DCF inverso)", menuEn: "Expectations gap (reverse DCF)", wordEs: "Brecha", wordEn: "Gap", titleEs: "¿Descuenta el precio menos de lo que ha crecido?", titleEn: "Is the Price Discounting Less Than Past Growth?", unit: "pp", get: (r) => (r.histG !== null && r.impliedG !== null ? r.histG - r.impliedG : undefined) },
];
const X_GROUPS: { id: XMetricDef["group"]; es: string; en: string }[] = [
  { id: "q", es: "Último trimestre (interanual)", en: "Latest quarter (YoY)" },
  { id: "ttm", es: "12 meses (interanual)", en: "Last 12 months (YoY)" },
  { id: "multi", es: "Crecimiento anual compuesto", en: "Compound annual growth" },
  { id: "margin", es: "Márgenes", en: "Margins" },
  { id: "value", es: "Valoración", en: "Valuation" },
];
export const Y_WINS: { id: YWin; label: string }[] = [{ id: "m1", label: "1M" }, { id: "m3", label: "3M" }, { id: "m6", label: "6M" }, { id: "y1", label: "1Y" }];
/** Etiqueta del eje Y: ES, EN. */
export const Y_LABEL: Record<YWin, [string, string]> = {
  m1: ["Variación del precio, 1 mes", "Stock Price Change, Past Month"],
  m3: ["Variación del precio, 3 meses", "Stock Price Change, Past 3 Months"],
  m6: ["Variación del precio, 6 meses", "Stock Price Change, Past 6 Months"],
  y1: ["Variación del precio, 1 año", "Stock Price Change, Past Year"],
};

/** Opciones del desplegable del eje X, por grupos. */
export function XMetricOptions({ es }: { es: boolean }) {
  return (
    <>
      {X_GROUPS.map((g) => (
        <optgroup key={g.id} label={es ? g.es : g.en}>
          {X_METRICS.filter((m) => m.group === g.id).map((m) => <option key={m.id} value={m.id}>{es ? m.menuEs : m.menuEn}</option>)}
        </optgroup>
      ))}
    </>
  );
}

/** Puntos del mapa; una empresa sin alguno de los dos datos no sale. */
export function mapPoints(rows: MapRow[], x: XMetricDef, y: YWin, es: boolean): ScatterPoint[] {
  return rows.flatMap((r) => {
    const xv = x.get(r), yv = r.live[y];
    if (xv === undefined || xv === null || !isFinite(xv) || yv === undefined) return [];
    const note = x.note?.(r);
    return [{ t: r.t, name: r.name, x: xv, y: yv, note: note && `${noteLong(note, es, x.id === "fcfTtm")} (${noteFigures(note)})`, apart: noPercent(note) && note!.k !== "to_loss" }];
  });
}
