// Une los estados de la SEC con los de Yahoo para los modelos.
//
// - Mandan las cifras de la SEC (10-K/10-Q oficiales).
// - Yahoo solo rellena los campos que la SEC no trae para ese mismo periodo (p. ej. el BPA de Visa
//   o Berkshire, que se publica por clase de acción, o la variación de circulante).
// - Periodos que solo tiene Yahoo: los más recientes (un trimestre que la SEC aún no ha procesado)
//   los más antiguos que la SEC no cubre y los que faltan en medio. Llevan source: "yahoo".

import type { SecPeriod } from "./normalize";

const TOLERANCE_MS = 10 * 24 * 60 * 60 * 1000;

const ts = (d: any) => new Date(d).getTime();

export function mergeSecWithYahoo(sec: SecPeriod[], yahoo: any[]): any[] {
  if (!sec.length) return yahoo;
  const used = new Set<number>();
  const merged = sec.map((p) => {
    const t = ts(p.date);
    let best = -1;
    let bestDiff = Infinity;
    yahoo.forEach((y, i) => {
      const diff = Math.abs(ts(y.date) - t);
      if (diff <= TOLERANCE_MS && diff < bestDiff && !used.has(i)) {
        best = i;
        bestDiff = diff;
      }
    });
    if (best < 0) return { ...p };
    used.add(best);
    const y = yahoo[best];
    const out: any = { ...p };
    const filled: string[] = [];
    for (const [k, v] of Object.entries(y)) {
      if (k === "date" || k === "periodType" || k === "TYPE") continue;
      if (out[k] === undefined && v !== null && v !== undefined) {
        out[k] = v;
        if (typeof v === "number") filled.push(k);
      }
    }
    // Beneficio bruto: si la empresa no lo publica (aseguradoras, petroleras…), el calculado con su
    // "coste de ventas" puede ser parcial; se usa el de Yahoo con su coste para que cuadren.
    if (p.derived?.includes("grossProfit") && typeof y.grossProfit === "number") {
      out.grossProfit = y.grossProfit;
      if (typeof y.costOfRevenue === "number") out.costOfRevenue = y.costOfRevenue;
      filled.push("grossProfit");
    }
    if (filled.length) out.yahooFilled = filled;
    return out;
  });
  const newest = Math.max(...sec.map((p) => ts(p.date)));
  const oldest = Math.min(...sec.map((p) => ts(p.date)));
  yahoo.forEach((y, i) => {
    if (used.has(i)) return;
    const t = ts(y.date);
    // Fecha como "AAAA-MM-DD", igual que las de la SEC (Yahoo da Date y quien ordena usa localeCompare)
    // Un hueco entre los de la SEC (el T4 de una recién salida a bolsa, que aún no tiene 10-K) también lo llena Yahoo
    const hole = Math.min(...sec.map((p) => Math.abs(ts(p.date) - t))) > (sec[0].periodType === "annual" ? 300 : 75) * 24 * 60 * 60 * 1000;
    if (t > newest + TOLERANCE_MS || t < oldest - TOLERANCE_MS || hole) merged.push({ ...y, date: Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : y.date, source: "yahoo" });
  });
  return merged.sort((a, b) => ts(b.date) - ts(a.date));
}

export interface Split { date: string | number | Date; numerator: number; denominator: number }

const PER_SHARE = ["dilutedEPS", "basicEPS"];
const SHARES = ["dilutedAverageShares", "basicAverageShares", "ordinarySharesNumber"];

/** Split de verdad: fracción de números pequeños (3:2, 1:10) o un entero (Ally 310:1; contrasplits 1:50…). */
const simple = (r: number) => {
  const whole = r >= 1 ? r : 1 / r;
  if (whole <= 1000 && Math.abs(whole - Math.round(whole)) < 1e-6) return true;
  for (let q = 1; q <= 20; q++) {
    const n = Math.round(r * q);
    if (n >= 1 && n <= 100 && Math.abs(n / q - r) < 1e-6) return true;
  }
  return false;
};

/**
 * Escisiones, para el PER histórico. Yahoo divide los precios de antes por lo que valía la parte separada (GE:
 * 1281:1000 con Healthcare y 1253:1000 con Vernova), pero el BPA de entonces sigue siendo el de la empresa entera:
 * precio ÷ BPA da un PER que nunca existió (GE: 15 en vez de 24). Dividiendo el BPA de cada periodo por las
 * escisiones posteriores a su cierre sale el PER que de verdad se pagó. Devuelve ese divisor para una fecha; 1 sin
 * escisiones. Solo para compararlo con precios: el BPA publicado no cambia.
 */
export function spinDivisor(splits: Split[] | undefined): (date: any) => number {
  const spins = (splits || []).filter((s) => s && s.denominator > 0).map((s) => ({ t: ts(s.date), r: s.numerator / s.denominator })).filter((s) => s.r > 1.005 && s.r < 3 && !simple(s.r));
  return (date) => { const d = ts(date); return spins.reduce((k, s) => (s.t > d ? k * s.r : k), 1); };
}

/**
 * Ajusta BPA y número de acciones por los splits posteriores al informe. La SEC guarda las cifras
 * tal como se publicaron: un 10-K presentado antes de un split 25:1 (Booking, 2026) lleva el BPA
 * sin dividir, mientras que el precio actual ya es posterior al split. Los informes nuevos reexpresan
 * los periodos que repiten, así que solo se ajusta lo publicado antes de cada split.
 */
export function adjustForSplits(periods: any[], splits: Split[]): any[] {
  // Solo splits de verdad (2:1, 3:2, 1:10…). Yahoo registra los spin-offs como "splits" de
  // ratio cercano a 1 (S&P Global 1057:1000) para ajustar precios; el BPA no cambia por eso.
  // Tampoco las escisiones grandes, que Yahoo da como 1973:1000 (Dell con VMware, 2021) o 1941:1000
  // (Liberty Global con Sunrise, 2024): ver `simple` y `spinDivisor`.
  const valid = (splits || []).filter((s) => {
    if (!s || !(s.numerator > 0 && s.denominator > 0)) return false;
    const r = s.numerator / s.denominator;
    return (r >= 1.5 || r <= 2 / 3) && simple(r);
  });
  if (!valid.length) return periods;
  return periods.map((p) => {
    if (p.source !== "sec") return p;
    // Fecha del informe del que sale cada cifra (no la del balance, que se repite después). Cada una
    // la suya: Apple rehízo el BPA del T3 2019 tras el split 4:1 pero sus acciones medias solo están en
    // informes de antes. Sin fecha por cifra (datos guardados antes), la más reciente de BPA y acciones.
    const end = ts(p.date);
    const factorFor = (k: string) => {
      const filed = ts(p.keyFiled?.[k] || p.perShareFiled || p.filed || p.date);
      let f = 1;
      for (const s of valid) {
        const d = ts(s.date);
        if (d > filed && d > end) f *= s.numerator / s.denominator;
      }
      return f;
    };
    const factors: Record<string, number> = {};
    for (const k of [...PER_SHARE, ...SHARES]) if (typeof p[k] === "number") { const f = factorFor(k); if (f !== 1) factors[k] = f; }
    // Algunas empresas repiten en un informe posterior al split cifras sin rehacer (Intuitive Surgical:
    // el 10-K de 2021, tras el split 3:1, trae el BPA trimestral de 2020 sin dividir). Si BPA y
    // beneficio ÷ acciones no cuadran y ajustando del todo la cifra que se quedó atrás sí, se ajusta.
    let total = 1;
    for (const s of valid) if (ts(s.date) > end) total *= s.numerator / s.denominator;
    const ni = typeof p.netIncomeCommonStockholders === "number" ? p.netIncomeCommonStockholders : p.netIncome;
    if (total !== 1 && typeof ni === "number" && ni !== 0) {
      for (const [e, sh] of [["dilutedEPS", "dilutedAverageShares"], ["basicEPS", "basicAverageShares"]]) {
        if (typeof p[e] !== "number" || !(p[sh] > 0) || p[e] === 0) continue;
        const fe = factors[e] || 1, fs = factors[sh] || 1;
        const implied = ni / (p[sh] * fs);
        const close = (v: number, ref: number, tol: number) => Math.abs(v / ref - 1) <= tol;
        if (close(p[e] / fe, implied, 0.3)) continue;
        if (fe !== total && close(p[e] / total, implied, 0.03)) factors[e] = total;
        else if (fs !== total && close(p[e] / fe, ni / (p[sh] * total), 0.03)) factors[sh] = total;
      }
    }
    if (!Object.keys(factors).length) return p;
    const out = { ...p, splitAdjusted: Number(Math.max(...Object.values(factors)).toFixed(6)) };
    for (const k of PER_SHARE) if (factors[k]) out[k] = out[k] / factors[k];
    for (const k of SHARES) if (factors[k]) out[k] = out[k] * factors[k];
    return out;
  });
}
