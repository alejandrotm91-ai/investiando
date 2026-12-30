// DCF para bancos, aseguradoras y gestoras: caja para el accionista (AGENTS.md §11.6).
//
// En un banco los depósitos y la deuda son su materia prima, así que no hay "deuda neta" que restar ni un flujo de
// la empresa con sentido. Lo que sí se puede medir es cuánto le queda al dueño: el beneficio menos el capital que
// el regulador (y la prudencia) obliga a guardar para poder crecer. Ese dinero se descuenta a lo que exige un
// accionista (CAPM), no al WACC, y el resultado ya es el valor de las acciones.
//
//   caja del año = beneficio − crecimiento × capital        beneficio = rentabilidad del capital × capital
//
// Capital: patrimonio neto sin fondo de comercio ni intangibles (el que cuenta como solvencia). En los negocios
// ligeros (gestoras, bolsas), que apenas necesitan, se acota para que la rentabilidad no pase del 40 %.

import type { DcfYear, ModelCalibration } from "./threeStatementModel";

const num = (v: any): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round1 = (v: number) => Math.round(v * 10) / 10;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const MAX_RETURN = 40; // % sobre el capital
/** Una beta baja (aseguradoras) no convierte a la acción en un bono: como mínimo se exige un 8 %, igual que en Bogle. */
export const MIN_COST_OF_EQUITY = 8;

export interface EquityBase {
  /** Beneficio para el accionista común, 12 meses */
  earnings: number;
  /** Capital de partida (patrimonio tangible, o acotado en negocios ligeros) */
  capital: number;
  /** El negocio apenas necesita capital: el patrimonio tangible no explica su beneficio */
  light: boolean;
  bookValue: number;
}

export interface EquityCore { years: DcfYear[]; terminalFcf: number; terminalValue: number; pvTerminal: number; ev: number; terminalReinvestmentRate: number; ronic: number }

const niOf = (p: any) => num(p?.netIncomeCommonStockholders) ?? num(p?.netIncome);
const tangible = (p: any) => {
  const e = num(p?.stockholdersEquity);
  return e === undefined ? undefined : e - (num(p?.goodwillAndOtherIntangibleAssets) ?? num(p?.goodwill) ?? 0);
};

/** Punto de partida y supuestos base. null si no hay beneficio o patrimonio con que calcular. */
export function calibrateEquity(a: any[], q: any[], cal: ModelCalibration, insurer = false): { base: EquityBase; calibration: ModelCalibration } | null {
  const year = q.length >= 4 && (new Date(q[0].date).getTime() - new Date(q[3].date).getTime()) / 864e5 < 300 ? q.slice(0, 4).map(niOf) : [];
  const ttm = year.length === 4 && year.every((v) => v !== undefined) ? (year as number[]).reduce((s, v) => s + v, 0) : niOf(a[0]);
  const latest = num(q[0]?.stockholdersEquity) !== undefined ? q[0] : a[0];
  const bookValue = num(latest?.stockholdersEquity);
  const te = tangible(latest);
  if (ttm === undefined || !(ttm > 0) || bookValue === undefined || te === undefined) return null;

  const past = a.slice(0, 6).map((p) => { const t = tangible(p), n = niOf(p); return t && t > 0 && n !== undefined ? (n / t) * 100 : undefined; }).filter((v): v is number => v !== undefined);
  const usual = past.length >= 3 ? median(past) : null;
  const light = te <= 0 || (usual ?? (ttm / te) * 100) > MAX_RETURN;
  const capital = light ? ttm / (MAX_RETURN / 100) : te;
  const now = round1((ttm / capital) * 100);
  // Rentabilidad del año 5: a medio camino entre la de hoy y la mediana de sus ejercicios. Aseguradoras: si hoy ganan
  // más de lo normal, vuelven a lo normal (sus precios van por ciclos de pocos años).
  const hist = light || usual === null ? null : round1(Math.max(0, usual));
  const target = hist === null ? now : insurer && now > hist ? hist : round1((now + hist) / 2);

  // Crecimiento: el de los ingresos, templado con el del capital (un banco no crece mucho más rápido que él)
  // y nunca por encima de su rentabilidad: para eso tendría que emitir acciones
  const caps = a.map(tangible).filter((v): v is number => v !== undefined && v > 0);
  const n = caps.length - 1;
  const capitalCagr = !light && n >= 3 ? (Math.pow(caps[0] / caps[n], 1 / n) - 1) * 100 : null;
  const income = Math.min(cal.growthNormalized, 25);
  const g = round1(clamp(capitalCagr === null ? income : (income + clamp(capitalCagr, -10, 25)) / 2, 0, Math.min(15, Math.max(target, 0))));
  const ke = round1(clamp(cal.costOfEquity, MIN_COST_OF_EQUITY, 14));
  return {
    base: { earnings: ttm, capital, light, bookValue },
    calibration: {
      ...cal, notes: [], missing: [], growthNormalized: g, growthShape: null, growthRule: "financial",
      opMargin: now, opMarginStart: now, opMarginHist: hist, opMarginTarget: target, recentLosses: false, marginGain: 0,
      waccRaw: cal.costOfEquity, wacc: ke, weightEquity: 100, weightDebt: 0,
      totalDebt: 0, totalCash: 0, minorityInterest: 0, roic: target, capexTarget: 0, capexPct: 0,
      terminalGrowth: round1(Math.min(2 + clamp(g, 0, 5) / 5, ke - 3)),
    },
  };
}

/** Años 1-5: crece a `g` y su rentabilidad va hacia el objetivo. Años 6-10: todo baja hacia el régimen final. */
export function discountEquity(base: EquityBase, o: { growth: number; roeStart: number; roeTarget: number; ke: number; gT: number }): EquityCore {
  const { growth: g1, ke, gT } = o;
  // Rentabilidad de lo que se retiene a perpetuidad: a medio camino entre la suya (hasta el 25 %) y lo que exige el accionista
  const ronic = (ke + clamp(o.roeTarget, ke, 0.25)) / 2;
  const rrT = clamp(gT / ronic, 0, 0.9);
  const df = (t: number) => 1 / Math.pow(1 + ke, t - 0.5);
  const years: DcfYear[] = [];
  let capital = base.capital;
  for (let t = 1; t <= 5; t++) {
    const roe = o.roeStart + (o.roeTarget - o.roeStart) * (t / 5);
    const before = capital;
    capital *= 1 + g1;
    const nopat = capital * roe;
    const reinvestment = capital - before;
    const fcf = nopat - reinvestment;
    years.push({ year: t, revenue: capital, growth: g1, nopat, reinvestment, fcf, discountFactor: df(t), pv: fcf * df(t) });
  }
  const rr5 = years[4].nopat > 0 ? years[4].reinvestment / years[4].nopat : rrT;
  for (let t = 6; t <= 10; t++) {
    const w = (t - 5) / 5, g = g1 + (gT - g1) * w, prev = years[years.length - 1];
    const nopat = prev.nopat * (1 + g);
    const reinvestment = nopat * (rr5 + (rrT - rr5) * w);
    const fcf = nopat - reinvestment;
    years.push({ year: t, revenue: prev.revenue + reinvestment, growth: g, nopat, reinvestment, fcf, discountFactor: df(t), pv: fcf * df(t) });
  }
  const terminalFcf = years[9].nopat * (1 + gT) * (1 - rrT);
  const terminalValue = terminalFcf / (ke - gT);
  const pvTerminal = terminalValue * df(10);
  return { years, terminalFcf, terminalValue, pvTerminal, ev: years.reduce((s, y) => s + y.pv, 0) + pvTerminal, terminalReinvestmentRate: rrT, ronic };
}
