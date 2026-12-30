// Núcleo puro del Dip Finder (sin D1 ni red): base por empresa con los estados de la SEC y los cierres
// mensuales de Yahoo, y la puntuación con el precio actual. Lo usan dipFinder.ts (ruta y tarea programada)
// y las pruebas locales.
//
// Idea: una acción está "en dip" cuando ha caído y cotiza por debajo de lo que el mercado suele pagar por
// ELLA (la mediana de todos sus múltiplos, no solo el PER). El Dip Score pondera precio, salud del negocio y
// expectativas, y resta el riesgo de que sea una trampa: cuántas señales tiene de las que, en el histórico,
// precedieron a desplomes del beneficio. Pesos, umbrales y validación: AGENTS.md §14.

import { epsQuarterNote, epsYearNote, growthNote, type GrowthNotes } from "../utils/growth";
import type { Profile } from "../utils/businessProfile";
import { comparableQuarters } from "../utils/perimeter";
import { adjustForSplits, spinDivisor, type Split } from "./sec/merge";

const DAY = 86400000;
const num = (v: any): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const r2 = (v: number | undefined | null, k = 2): number | null => (v === undefined || v === null || !Number.isFinite(v) ? null : Number(v.toFixed(k)));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const DIP_BASE_VERSION = 6;
export const HISTORY_MONTHS = 120;

export type Series = (number | null)[];

export interface DipFundamentals {
  epsQYoY?: number; // BPA diluido del último trimestre frente al mismo trimestre del año anterior
  epsQYoYPrev?: number; // lo mismo, trimestre anterior (aceleración)
  revQYoY?: number;
  niQYoY?: number;
  epsTtmYoY?: number;
  revTtmYoY?: number; // ingresos de 12 meses frente a los de un año antes
  fcfpsTtmYoY?: number; // flujo libre por acción de 12 meses frente al de un año antes
  epsCagr3?: number;
  epsCagr5?: number;
  revCagr3?: number;
  revCagr5?: number;
  fcfpsCagr5?: number;
  epsUp8?: number; // trimestres (de los últimos 8) con BPA mayor que un año antes
  epsN8?: number;
  revDownQ?: number; // trimestres seguidos con ingresos por debajo del año anterior
  fcfConv?: number; // flujo libre TTM ÷ beneficio neto TTM
  sbcShare?: number; // remuneración en acciones ÷ flujo libre
  opMargin?: number;
  opMargin3y?: number;
  grossMargin?: number;
  grossMargin3y?: number;
  ndEbitda?: number;
  intCov?: number;
  roe?: number;
  revTtm?: number;
  niTtm?: number;
}

export interface DipBase {
  v: number;
  ticker: string;
  name: string | null;
  sector: string | null;
  subsector: string | null;
  fin: boolean; // bancos, aseguradoras, gestoras: sin flujo libre ni EV/EBITDA significativos
  start: string; // "AAAA-MM" del primer mes de las series
  pe: Series;
  pfcf: Series;
  ev: Series;
  ps: Series;
  pb: Series;
  dy: Series; // %
  per: { eps?: number; fcf?: number; fcfAdj?: number; sales?: number; ebitda?: number; nd?: number; bv?: number; dps?: number; shares?: number };
  f: DipFundamentals;
  epsQ: { d: string; eps: number }[]; // últimos 8 trimestres
  /** Ahora, hace un año y lo normal en la empresa, para saber si el crecimiento se puede leer (growth.ts). */
  cmp?: { niQ?: [number, number, number?]; fcf?: [number, number] };
  q: { label: string | null; end: string | null; filed: string | null };
  priceAt: number | null; // último cierre usado (para detectar un split posterior al cálculo)
  profile?: Profile | null; // grupo según el análisis de sus cuentas (lo pone dipFinder.ts)
}

export interface ChartInput {
  timestamps: number[]; // segundos
  closes: (number | null)[];
  splits: Split[];
  dividends: { t: number; amount: number }[]; // t en ms
}

type Ttm = {
  from: number; end: number; kind: "Q" | "FY";
  eps?: number; rev?: number; fcf?: number; ocf?: number; ebitda?: number; ni?: number; op?: number; gross?: number; sbc?: number; interest?: number;
  equity?: number; debt?: number; cash?: number; shares?: number;
};

const ts = (d: any) => new Date(d).getTime();

/** Base de una empresa. quarterly/annual: periodos de la SEC (normalize.ts), en cualquier orden. */
export function computeDipBase(input: {
  ticker: string; name: string | null; sector: string | null; subsector: string | null;
  quarterly: any[]; annual: any[]; chart: ChartInput; now?: number;
}): DipBase | null {
  const now = input.now ?? Date.now();
  const splits = input.chart.splits || [];
  const quarterly = adjustForSplits(input.quarterly || [], splits).filter((p: any) => p?.date).map((p: any) => ({ ...p })).sort((a: any, b: any) => a.date.localeCompare(b.date));
  const annual = adjustForSplits(input.annual || [], splits).filter((p: any) => p?.date).map((p: any) => ({ ...p })).sort((a: any, b: any) => a.date.localeCompare(b.date));
  if (quarterly.length < 4) return null;
  // Empresas que solo publican cifras básicas (ExxonMobil, Berkshire) y trimestres sin BPA (T4 sin acciones):
  // BPA diluido ← básico ← beneficio ÷ acciones medias
  for (const p of [...quarterly, ...annual] as any[]) {
    if (num(p.dilutedAverageShares) === undefined && num(p.basicAverageShares) !== undefined) p.dilutedAverageShares = p.basicAverageShares;
    if (num(p.dilutedEPS) === undefined && num(p.basicEPS) !== undefined) p.dilutedEPS = p.basicEPS;
  }
  for (let i = 0; i < quarterly.length; i++) {
    const p: any = quarterly[i];
    if (num(p.dilutedEPS) !== undefined || num(p.netIncome) === undefined) continue;
    const sh = num(p.dilutedAverageShares) ?? num(quarterly[i - 1]?.dilutedAverageShares) ?? num(quarterly[i + 1]?.dilutedAverageShares);
    if (sh) p.dilutedEPS = p.netIncome / sh;
  }

  // Desde cuándo es pública una cifra: fecha del informe (entre el cierre y 4 meses después) o cierre + 45/60 días
  const publicFrom = (p: any, lag: number) => {
    const end = ts(p.date);
    const filed = p.filed ? ts(p.filed) : NaN;
    return Number.isFinite(filed) && filed >= end && filed <= end + 120 * DAY ? filed : end + lag * DAY;
  };
  const sum4 = (qs: any[], k: string) => (qs.every((q) => num(q[k]) !== undefined) ? qs.reduce((a, q) => a + q[k], 0) : undefined);
  const sumRev = (qs: any[]) => sum4(qs, "totalRevenue");
  const bal = (p: any) => ({
    equity: num(p.stockholdersEquity),
    debt: num(p.totalDebt) ?? 0,
    cash: (num(p.cashAndCashEquivalents) ?? 0) + (num(p.shortTermInvestments) ?? 0),
    shares: num(p.ordinarySharesNumber) ?? num(p.dilutedAverageShares),
  });
  const ttm: Ttm[] = [];
  for (let i = 3; i < quarterly.length; i++) {
    const qs = quarterly.slice(i - 3, i + 1);
    const span = (ts(qs[3].date) - ts(qs[0].date)) / DAY;
    if (span < 250 || span > 310) continue;
    ttm.push({
      from: publicFrom(qs[3], 45), end: ts(qs[3].date), kind: "Q",
      eps: sum4(qs, "dilutedEPS"), rev: sum4(qs, "totalRevenue"), fcf: sum4(qs, "freeCashFlow"), ocf: sum4(qs, "operatingCashFlow"),
      ebitda: sum4(qs, "EBITDA"), ni: sum4(qs, "netIncome"), op: sum4(qs, "operatingIncome"), gross: sum4(qs, "grossProfit"),
      sbc: sum4(qs, "stockBasedCompensation"), interest: sum4(qs, "interestExpense"),
      ...bal(qs[3]),
    });
  }
  if (!ttm.length) return null;
  const firstTtm = ttm[0].from;
  const yearly: Ttm[] = annual
    .map((a: any) => ({
      from: publicFrom(a, 60), end: ts(a.date), kind: "FY" as const,
      eps: num(a.dilutedEPS), rev: num(a.totalRevenue), fcf: num(a.freeCashFlow), ocf: num(a.operatingCashFlow), ebitda: num(a.EBITDA),
      ni: num(a.netIncome), op: num(a.operatingIncome), gross: num(a.grossProfit), sbc: num(a.stockBasedCompensation), interest: num(a.interestExpense),
      ...bal(a),
    }))
    .filter((f) => f.from < firstTtm);
  // Sin BPA publicado (empresas que lo dan por clase de acción): beneficio ÷ acciones
  for (const f of [...yearly, ...ttm]) if (f.eps === undefined && f.ni !== undefined && f.shares) f.eps = f.ni / f.shares;
  const funds = [...yearly, ...ttm].sort((a, b) => a.from - b.from);

  // PER de cada fecha: el BPA de antes de una escisión, como el precio (Yahoo lo ajusta). El resto usa el publicado.
  const spinK = spinDivisor(splits);
  const epsPx = (f: Ttm): number | undefined => {
    if (f.eps === undefined || spinK(f.end - 370 * DAY) === 1) return f.eps;
    if (f.kind === "FY") return f.eps / spinK(f.end);
    const i = quarterly.findIndex((q: any) => ts(q.date) === f.end), qs = quarterly.slice(i - 3, i + 1);
    return i >= 3 && qs.every((q: any) => num(q.dilutedEPS) !== undefined) ? qs.reduce((a: number, q: any) => a + q.dilutedEPS / spinK(q.date), 0) : f.eps / spinK(f.end);
  };

  const divs = [...(input.chart.dividends || [])].sort((a, b) => a.t - b.t);
  const dpsAt = (t: number) => divs.filter((d) => d.t > t - 365 * DAY && d.t <= t).reduce((a, d) => a + d.amount, 0);

  // Múltiplos mes a mes (cierre de cada mes ÷ fundamentales públicos en esa fecha)
  const bars: { t: number; close: number }[] = [];
  input.chart.timestamps.forEach((s, i) => {
    const c = input.chart.closes[i];
    if (typeof c === "number" && c > 0) bars.push({ t: s * 1000, close: c });
  });
  if (bars.length < 12) return null;
  const recent = bars.slice(-HISTORY_MONTHS);
  const series: Record<"pe" | "pfcf" | "ev" | "ps" | "pb" | "dy", Series> = { pe: [], pfcf: [], ev: [], ps: [], pb: [], dy: [] };
  let fi = -1;
  for (const b of recent) {
    // Vela mensual: la fecha es el día 1 y el cierre el de fin de mes (o el de hoy en el mes en curso)
    const tEff = Math.min(b.t + 30 * DAY, now);
    while (fi + 1 < funds.length && funds[fi + 1].from <= tEff) fi++;
    const f = fi >= 0 ? funds[fi] : null;
    const p = b.close;
    const mcap = f?.shares ? p * f.shares : undefined;
    const eps = f ? epsPx(f) : undefined;
    series.pe.push(eps && eps > 0 ? r2(p / eps) : null);
    series.pfcf.push(mcap && f?.fcf && f.fcf > 0 ? r2(mcap / f.fcf) : null);
    series.ev.push(mcap && f?.ebitda && f.ebitda > 0 ? r2((mcap + (f.debt ?? 0) - (f.cash ?? 0)) / f.ebitda) : null);
    series.ps.push(mcap && f?.rev && f.rev > 0 ? r2(mcap / f.rev) : null);
    series.pb.push(mcap && f?.equity && f.equity > 0 ? r2(mcap / f.equity) : null);
    const dps = dpsAt(tEff);
    series.dy.push(dps > 0 ? r2((dps / p) * 100) : null);
  }
  const d0 = new Date(recent[0].t);
  const start = `${d0.getUTCFullYear()}-${String(d0.getUTCMonth() + 1).padStart(2, "0")}`;

  // Cifras por acción de los últimos 12 meses (unidades actuales, ya ajustadas por splits)
  const L = ttm[ttm.length - 1];
  const sh = L.shares;
  const per = (v: number | undefined) => (v !== undefined && sh ? v / sh : undefined);
  const dpsNow = dpsAt(now);

  // Fundamentales
  const f: DipFundamentals = {};
  const grow = (a?: number, b?: number) => (a !== undefined && b !== undefined && b !== 0 ? (a - b) / Math.abs(b) : undefined);
  const cagr = (a?: number, b?: number, yrs = 1) => (a !== undefined && b !== undefined && a > 0 && b > 0 ? Math.pow(a / b, 1 / yrs) - 1 : undefined);
  const yearBefore = (i: number) => {
    const t = ts(quarterly[i].date) - 365 * DAY;
    for (let j = i - 1; j >= 0; j--) if (Math.abs(ts(quarterly[j].date) - t) < 45 * DAY) return quarterly[j];
    return undefined;
  };
  const qi = quarterly.length - 1;
  // Trimestres con el negocio de hoy: si se ha separado de una parte, no se compara con los anteriores
  const same = comparableQuarters([...quarterly].reverse()) ?? Infinity;
  const lastQ = quarterly[qi];
  const yaQ = yearBefore(qi);
  if (yaQ) {
    f.epsQYoY = grow(num(lastQ.dilutedEPS), num(yaQ.dilutedEPS));
    f.revQYoY = grow(num(lastQ.totalRevenue), num(yaQ.totalRevenue));
    f.niQYoY = grow(num(lastQ.netIncome), num(yaQ.netIncome));
  }
  if (qi >= 1) {
    const ya = yearBefore(qi - 1);
    if (ya) f.epsQYoYPrev = grow(num(quarterly[qi - 1].dilutedEPS), num(ya.dilutedEPS));
  }
  let up = 0, n8 = 0;
  for (let i = qi; i >= Math.max(0, qi - 7); i--) {
    const ya = yearBefore(i);
    const a = num(quarterly[i].dilutedEPS), b = num(ya?.dilutedEPS);
    if (a === undefined || b === undefined) continue;
    n8++;
    if (a > b) up++;
  }
  if (n8) { f.epsUp8 = up; f.epsN8 = n8; }
  let revDown = 0;
  for (let i = qi; i >= 0; i--) {
    const ya = yearBefore(i);
    const a = num(quarterly[i].totalRevenue), b = num(ya?.totalRevenue);
    if (a === undefined || b === undefined || a >= b || qi - i + 5 > same) break;
    revDown++;
  }
  f.revDownQ = revDown;
  const ttmAt = (yearsBack: number) => {
    const target = L.end - yearsBack * 365.25 * DAY;
    let best: Ttm | undefined, diff = Infinity;
    for (const t of ttm) {
      const d = Math.abs(t.end - target);
      if (d < 50 * DAY && d < diff) { best = t; diff = d; }
    }
    return best;
  };
  const t1 = ttmAt(1), t3 = ttmAt(3), t5 = ttmAt(5);
  const same1 = same >= 8, same3 = same >= 16, same5 = same >= 24;
  f.epsTtmYoY = grow(L.eps, t1?.eps);
  const lastRev = (from: number, n: number) => sumRev(quarterly.slice(quarterly.length - from - n, quarterly.length - from));
  f.revTtmYoY = same1 ? grow(L.rev, t1?.rev) : same > 4 ? grow(lastRev(0, same - 4), lastRev(4, same - 4)) : undefined;
  if (same1) f.fcfpsTtmYoY = grow(per(L.fcf), t1?.fcf !== undefined && t1?.shares ? t1.fcf / t1.shares : undefined);
  f.epsCagr3 = cagr(L.eps, t3?.eps, 3);
  f.epsCagr5 = cagr(L.eps, t5?.eps, 5);
  if (same3) f.revCagr3 = cagr(L.rev, t3?.rev, 3);
  if (same5) f.revCagr5 = cagr(L.rev, t5?.rev, 5);
  if (same5) f.fcfpsCagr5 = cagr(per(L.fcf), t5?.fcf !== undefined && t5?.shares ? t5.fcf / t5.shares : undefined, 5);
  if (L.fcf !== undefined && L.ni !== undefined && L.ni > 0) f.fcfConv = L.fcf / L.ni;
  if (L.sbc !== undefined && L.fcf !== undefined && L.fcf > 0) f.sbcShare = L.sbc / L.fcf;
  if (L.op !== undefined && L.rev) f.opMargin = L.op / L.rev;
  if (same3 && t3?.op !== undefined && t3.rev) f.opMargin3y = t3.op / t3.rev;
  if (L.gross !== undefined && L.rev) f.grossMargin = L.gross / L.rev;
  if (same3 && t3?.gross !== undefined && t3.rev) f.grossMargin3y = t3.gross / t3.rev;
  if (L.ebitda !== undefined && L.ebitda > 0) f.ndEbitda = ((L.debt ?? 0) - (L.cash ?? 0)) / L.ebitda;
  if (L.op !== undefined && L.interest !== undefined && L.interest > 0) f.intCov = L.op / L.interest;
  if (L.ni !== undefined && L.equity && L.equity > 0) f.roe = L.ni / L.equity;
  f.revTtm = L.rev;
  f.niTtm = L.ni;
  for (const k of Object.keys(f) as (keyof DipFundamentals)[]) {
    const v = f[k];
    if (v === undefined || (typeof v === "number" && !Number.isFinite(v))) delete f[k];
    else if (typeof v === "number") (f as any)[k] = Number(v.toFixed(4));
  }

  const cmp: NonNullable<DipBase["cmp"]> = {};
  const niNow = num(lastQ.netIncome), niAgo = num(yaQ?.netIncome);
  if (niNow !== undefined && niAgo !== undefined) {
    const other = quarterly.slice(-8).filter((p: any) => p !== yaQ).map((p: any) => num(p.netIncome)).filter((x): x is number => x !== undefined);
    cmp.niQ = [niNow, niAgo, other.length >= 4 ? median(other.map(Math.abs)) ?? undefined : undefined];
  }
  if (f.fcfpsTtmYoY !== undefined) cmp.fcf = [Number(per(L.fcf)!.toFixed(4)), Number((t1!.fcf! / t1!.shares!).toFixed(4))];

  const sub = input.subsector || "";
  const fin = /bank|insur|reinsur|capital markets|asset manag|brokerage|consumer finance|mortgage|exchange|investment bank/i.test(sub) || L.fcf === undefined;
  const epsQ = quarterly
    .slice(-8)
    .filter((p: any) => num(p.dilutedEPS) !== undefined)
    .map((p: any) => ({ d: p.date, eps: Number(p.dilutedEPS.toFixed(4)) }));

  return {
    v: DIP_BASE_VERSION,
    ticker: input.ticker,
    name: input.name,
    sector: input.sector,
    subsector: input.subsector,
    fin,
    start,
    ...series,
    per: {
      eps: r2(L.eps, 4) ?? undefined,
      fcf: r2(per(L.fcf), 4) ?? undefined,
      fcfAdj: r2(per(L.fcf !== undefined ? L.fcf - (L.sbc ?? 0) : undefined), 4) ?? undefined,
      sales: r2(per(L.rev), 4) ?? undefined,
      ebitda: r2(per(L.ebitda), 4) ?? undefined,
      nd: r2(per((L.debt ?? 0) - (L.cash ?? 0)), 4) ?? undefined,
      bv: r2(per(L.equity), 4) ?? undefined,
      dps: dpsNow > 0 ? Number(dpsNow.toFixed(4)) : undefined,
      shares: sh,
    },
    f,
    epsQ,
    cmp,
    q: {
      label: lastQ.fiscalQuarter && lastQ.fiscalYear ? `Q${lastQ.fiscalQuarter} FY${lastQ.fiscalYear}` : null,
      end: lastQ.date ?? null,
      filed: lastQ.filed || null,
    },
    priceAt: recent[recent.length - 1].close,
  };
}

// ---------- Precio actual y puntuación ------------------------------------------------------------

export interface LiveInput {
  price: number;
  closes: number[]; // cierres diarios de un año (el último, hoy)
  high52?: number;
}

export interface LiveStats {
  m1?: number; m3?: number; m6?: number; y1?: number;
  dd52?: number; // distancia al máximo de 52 semanas (negativa)
  ma200?: number; // precio ÷ media de 200 sesiones − 1
  rsi?: number;
}

export function liveStats(l: LiveInput): LiveStats {
  const c = l.closes.length ? [...l.closes.slice(0, -1), l.price] : [l.price];
  const n = c.length;
  const back = (k: number) => (n > k ? c[n - 1] / c[n - 1 - k] - 1 : undefined);
  const out: LiveStats = { m1: back(21), m3: back(63), m6: back(126), y1: n > 200 ? c[n - 1] / c[0] - 1 : undefined };
  const hi = Math.max(...c, l.high52 ?? 0);
  if (hi > 0) out.dd52 = l.price / hi - 1;
  if (n >= 200) {
    const avg = c.slice(-200).reduce((a, b) => a + b, 0) / 200;
    out.ma200 = l.price / avg - 1;
  }
  if (n >= 30) {
    // RSI de 14 sesiones (suavizado de Wilder)
    let g = 0, d = 0;
    for (let i = 1; i <= 14; i++) {
      const ch = c[i] - c[i - 1];
      if (ch > 0) g += ch; else d -= ch;
    }
    g /= 14; d /= 14;
    for (let i = 15; i < n; i++) {
      const ch = c[i] - c[i - 1];
      g = (g * 13 + Math.max(ch, 0)) / 14;
      d = (d * 13 + Math.max(-ch, 0)) / 14;
    }
    out.rsi = d === 0 ? 100 : 100 - 100 / (1 + g / d);
  }
  return out;
}

/** Percentil (0-100) de v entre los valores de la serie; null con menos de min datos. */
export function percentile(series: Series, v: number, min = 24): number | null {
  const xs = series.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  if (xs.length < min) return null;
  let below = 0, eq = 0;
  for (const x of xs) {
    if (x < v) below++;
    else if (x === v) eq++;
  }
  return ((below + eq / 2) / xs.length) * 100;
}

export function median(series: Series): number | null {
  const xs = series.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!xs.length) return null;
  const m = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2;
}

/** Crecimiento anual que descuenta el precio: 10 años creciendo a g y después al 2,5 %, descontado al r. */
export function impliedGrowth(price: number, base: number, r = 0.09, gT = 0.025, years = 10): number | null {
  if (!(price > 0) || !(base > 0)) return null;
  const pv = (g: number) => {
    let s = 0, cf = base;
    for (let t = 1; t <= years; t++) {
      cf *= 1 + g;
      s += cf / Math.pow(1 + r, t);
    }
    return s + (cf * (1 + gT)) / (r - gT) / Math.pow(1 + r, years);
  };
  let lo = -0.3, hi = 0.8;
  if (price <= pv(lo)) return lo;
  if (price >= pv(hi)) return hi;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (pv(mid) < price) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Señales de trampa de valor: cada una suma riesgo (RISK_POINTS). */
export type DipFlag =
  | "revenue_falling" | "earnings_falling" | "peak_earnings" | "very_low_pe" | "falling_knife"
  | "cyclical" | "low_fcf_conversion" | "extreme_discount";
/** Avisos que se muestran pero no restan: en el histórico no aumentaron los desplomes del beneficio. */
export type DipNote = "no_earnings" | "fcf_negative" | "high_leverage" | "high_sbc" | "oversold" | "cheapest_5y";
export type DipPositive =
  | "multiple_compression" | "accelerating" | "smart_money" | "expectations_gap" | "net_cash";
export type DipType = "compression" | "earnings_drop" | "sector" | "historic" | "none";

export interface MultipleView { v: number | null; med5: number | null; pct5: number | null; pct10: number | null }

export interface DipRow {
  t: string;
  name: string | null;
  sector: string | null;
  price: number;
  live: LiveStats;
  pe: MultipleView;
  pfcf: MultipleView;
  ev: MultipleView;
  ps: MultipleView;
  pb: MultipleView;
  dy: MultipleView;
  peDisc: number | null; // PER actual ÷ mediana de 5 años − 1
  fairPrice: number | null; // precio a sus múltiplos medianos de 5 años (mediana de los de todos los múltiplos)
  disc: number | null; // precio ÷ fairPrice − 1 (negativo = por debajo)
  impliedG: number | null;
  histG: number | null;
  f: DipFundamentals;
  /** Pilares 0-100: precio, salud del negocio y expectativas. */
  comps: { P: number | null; H: number | null; E: number | null };
  /** Precio por partes: frente a su propia historia y frente a su sector. */
  priceParts: { own: number | null; sector: number | null };
  base: number; // media ponderada de los pilares, antes de restar el riesgo
  penalty: number; // puntos que resta el riesgo de trampa (RISK_POINTS según las señales)
  score: number;
  isDip: boolean;
  type: DipType;
  flags: DipFlag[];
  notes: DipNote[];
  positives: DipPositive[];
  smart: { name: string; act: string }[];
  relSector3m: number | null;
  peSpark: Series; // PER mensual de los últimos 60 meses
  sparkStart: string;
  epsQ: { d: string; eps: number }[];
  /** Crecimientos que no se pueden leer como un % (growth.ts); sin entrada, el % vale. */
  g: GrowthNotes;
  q: DipBase["q"];
  fin: boolean;
  profile?: Profile | null;
}

const addMonths = (ym: string, k: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + k, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export const DIP_WEIGHTS = { P: 0.45, H: 0.35, E: 0.2 } as const;
/** Puntos que restan 0, 1, 2, 3 y 4 o más señales de trampa. */
export const RISK_POINTS = [0, 8, 20, 35, 45] as const;

/** Negocios cuyo beneficio sigue al ciclo: un PER bajo suele ser el pico del beneficio, no una ganga. */
export function isCyclical(sector: string | null, subsector: string | null): boolean {
  const sub = subsector || "";
  if (sector === "Energy") return !/storage & transportation/i.test(sub);
  if (sector === "Materials") return !/industrial gases/i.test(sub);
  return /semiconductor|homebuild|automobile manufacturers|automotive parts|airlines|cargo ground/i.test(sub);
}

const mid = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function scoreDip(
  base: DipBase,
  live: LiveInput,
  ctx: {
    sectorMed3m?: number | null;
    smart?: { name: string; act: string }[];
    /** Score de salud de la app y su nota de valoración frente al sector (engine.ts). */
    health?: { score: number | null; valuation: number | null; debtBrake?: boolean } | null;
  } = {},
): DipRow {
  const price = live.price;
  const ls = liveStats(live);
  const P = base.per;
  const f = base.f;
  const last = (s: Series, k: number) => s.slice(-k);
  const view = (s: Series, cur: number | null): MultipleView => {
    if (cur === null || !Number.isFinite(cur) || cur <= 0) return { v: null, med5: r2(median(last(s, 60))), pct5: null, pct10: null };
    return { v: r2(cur), med5: r2(median(last(s, 60))), pct5: r2(percentile(last(s, 60), cur), 1), pct10: r2(percentile(s, cur, 84), 1) };
  };
  const mcapPs = (v?: number) => (v !== undefined && v > 0 ? price / v : null);
  const hasEps = P.eps !== undefined && P.eps > 0;
  const pe = view(base.pe, hasEps ? price / P.eps! : null);
  const pfcf = view(base.pfcf, base.fin ? null : mcapPs(P.fcf));
  const ev = view(base.ev, base.fin || !(P.ebitda && P.ebitda > 0) ? null : (price + (P.nd ?? 0)) / P.ebitda);
  const ps = view(base.ps, mcapPs(P.sales));
  const pb = view(base.pb, mcapPs(P.bv));
  const dy = view(base.dy, P.dps ? (P.dps / price) * 100 : null);

  // --- P: precio. Frente a su historia, el precio que tendría a la mediana de 5 años de cada múltiplo y, de
  // todos ellos, la mediana. Solo con el PER el descuento engaña: cuando el PER está muy por debajo de lo
  // habitual, lo normal es que después caiga el beneficio (AGENTS.md §14).
  const ok = (m: MultipleView) => m.pct5 !== null && m.med5 !== null && m.med5 > 0;
  const implied: number[] = [];
  if (ok(pe)) implied.push(P.eps! * pe.med5!);
  if (ok(pfcf)) implied.push(P.fcf! * pfcf.med5!);
  if (ok(ev)) implied.push(P.ebitda! * ev.med5! - (P.nd ?? 0));
  if (ok(ps)) implied.push(P.sales! * ps.med5!);
  if (base.fin && ok(pb)) implied.push(P.bv! * pb.med5!);
  const fair = mid(implied);
  const fairPrice = fair !== null && fair > 0 ? fair : null;
  const upside = fair !== null ? fair / price - 1 : null;
  // El descuento suma hasta el 35 %: más allá no es mejor oportunidad, es más riesgo (extreme_discount)
  let own = upside !== null ? clamp(50 + Math.min(upside, 0.35) * 140, 0, 100) : null;
  if (own !== null && !hasEps) own = Math.min(own, 70); // sin beneficios: nunca "muy barata"
  const h = ctx.health ?? null;
  const sectorVal = h?.valuation ?? null;
  const Pr = own !== null && sectorVal !== null ? 0.6 * own + 0.4 * sectorVal : own ?? sectorVal;
  const peDisc = pe.v !== null && pe.med5 ? pe.v / pe.med5 - 1 : null;

  // --- E: expectativas. Crecimiento que descuenta el precio (DCF inverso sobre el flujo libre menos la
  // remuneración en acciones; BPA en financieras) frente al que ha tenido la empresa. Si el margen neto está
  // muy por encima de su mediana de 5 años, la caja de partida se rebaja en proporción (beneficio normalizado).
  const margins = base.pe.map((v, i) => (v && base.ps[i] ? base.ps[i]! / v : null)).slice(-60);
  const medMargin = margins.filter((x) => x !== null).length >= 24 ? median(margins) : null;
  const marginPeak = hasEps && P.sales && medMargin && medMargin > 0 ? P.eps! / P.sales / medMargin : null;
  const ownerEarnings = !base.fin && P.fcfAdj !== undefined && P.fcfAdj > 0 ? P.fcfAdj : hasEps ? P.eps : undefined;
  const impliedG = ownerEarnings ? impliedGrowth(price, ownerEarnings * (marginPeak !== null && marginPeak > 1.2 ? 1.2 / marginPeak : 1)) : null;
  const histG = mid([f.revCagr3, f.revCagr5, f.epsCagr5].filter((x): x is number => x !== undefined).map((x) => clamp(x, -0.2, 0.25)));
  const E = impliedG !== null && histG !== null ? clamp(50 + (histG - impliedG) * 300, 0, 100) : null;

  const comps = { P: Pr, H: h?.score ?? null, E };
  // Un pilar sin dato cuenta como neutral: repartir su peso inflaría la nota de una empresa barata sin salud conocida
  const raw = (Object.keys(DIP_WEIGHTS) as (keyof typeof DIP_WEIGHTS)[]).reduce((a, k) => a + DIP_WEIGHTS[k] * (comps[k] ?? 50), 0);

  // --- Riesgo de trampa de valor
  const gq = f.epsQYoY ?? f.niQYoY;
  // Crecimientos que no se pueden leer como un porcentaje (hace un año había pérdidas o casi nada)
  const [ni, niAgo, niUsual] = base.cmp?.niQ ?? [], [fcf, fcfAgo] = base.cmp?.fcf ?? [];
  const g: GrowthNotes = {
    epsQ: f.epsQYoY !== undefined ? epsQuarterNote(base.epsQ, 0, f.revQYoY) : undefined,
    niQ: growthNote(ni, niAgo, niUsual, f.revQYoY),
    epsTtm: f.epsTtmYoY !== undefined ? epsYearNote(base.epsQ, f.revTtmYoY) : undefined,
    fcfTtm: growthNote(fcf, fcfAgo),
  };
  const gqNote = f.epsQYoY !== undefined ? g.epsQ : g.niQ;
  const growing = gq !== undefined && gq > 0.05 && gqNote?.k !== "less_loss"; // perder menos no es ganar más
  // Un trimestre de pérdidas puntual en el año anterior no pone el beneficio en máximos (Kroger)
  const ttmGrowth = g.epsTtm?.k === "one_loss" ? g.epsTtm.b / g.epsTtm.n! - 1 : f.epsTtmYoY ?? 0;
  const flags: DipFlag[] = [];
  if (f.revQYoY !== undefined && f.revQYoY < -0.03) flags.push("revenue_falling");
  if (gq !== undefined && gq < -0.15) flags.push("earnings_falling");
  const marginJump = f.opMargin !== undefined && f.opMargin3y !== undefined ? f.opMargin - f.opMargin3y : 0;
  if (hasEps && (ttmGrowth > 0.6 || (marginPeak ?? 0) > 1.5 || marginJump > 0.12)) flags.push("peak_earnings");
  if (!base.fin && hasEps && price / P.eps! < 9) flags.push("very_low_pe");
  if (ls.ma200 !== undefined && ls.ma200 < -0.15) flags.push("falling_knife");
  if (isCyclical(base.sector, base.subsector)) flags.push("cyclical");
  if (!base.fin && f.fcfConv !== undefined && f.fcfConv >= 0 && f.fcfConv < 0.5) flags.push("low_fcf_conversion");
  if (upside !== null && upside > 0.5) flags.push("extreme_discount");
  const penalty = RISK_POINTS[Math.min(flags.length, RISK_POINTS.length - 1)];
  const baseScore = Math.round(raw);
  const score = Math.round(clamp(baseScore - penalty, 0, 100));

  // --- Avisos y señales a favor (informativos: no cambian la nota)
  const notes: DipNote[] = [];
  if (!hasEps) notes.push("no_earnings");
  if (!base.fin && P.fcf !== undefined && P.fcf < 0) notes.push("fcf_negative");
  if (h?.debtBrake) notes.push("high_leverage");
  if (!base.fin && (f.sbcShare ?? 0) > 0.35) notes.push("high_sbc");
  if (ls.rsi !== undefined && ls.rsi < 32) notes.push("oversold");
  if (pe.pct5 !== null && pe.pct5 <= 5) notes.push("cheapest_5y");
  const positives: DipPositive[] = [];
  if (growing && ls.m3 !== undefined && ls.m3 < -0.03) positives.push("multiple_compression");
  if (gq !== undefined && f.epsQYoYPrev !== undefined && gq > 0.1 && gq > f.epsQYoYPrev + 0.05 && !gqNote && !epsQuarterNote(base.epsQ, 1)) positives.push("accelerating");
  if (impliedG !== null && histG !== null && histG - impliedG > 0.05) positives.push("expectations_gap");
  if (!base.fin && (P.nd ?? 0) < 0) positives.push("net_cash");
  const smart = ctx.smart ?? [];
  if (smart.length) positives.push("smart_money");

  const relSector3m = ls.m3 !== undefined && ctx.sectorMed3m !== undefined && ctx.sectorMed3m !== null ? ls.m3 - ctx.sectorMed3m : null;
  let type: DipType = "none";
  if (growing && (ls.m3 ?? 0) < -0.05) type = "compression";
  else if (gq !== undefined && gq < -0.05 && (ls.m3 ?? 0) < -0.05) type = "earnings_drop";
  else if ((ctx.sectorMed3m ?? 0) < -0.06 && relSector3m !== null && Math.abs(relSector3m) < 0.05) type = "sector";
  else if (pe.pct5 !== null && pe.pct5 <= 20) type = "historic";

  // En dip: al menos un 10 % bajo su máximo de 52 semanas y un 10 % de recorrido hasta sus múltiplos medianos,
  // con dos múltiplos o más que lo confirmen
  const isDip = implied.length >= 2 && upside !== null && upside >= 0.1 && (ls.dd52 ?? 0) <= -0.1;
  const sparkLen = Math.min(60, base.pe.length);

  return {
    t: base.ticker,
    name: base.name,
    sector: base.sector,
    price,
    live: Object.fromEntries(Object.entries(ls).map(([k, v]) => [k, v === undefined ? undefined : Number((v as number).toFixed(4))])) as LiveStats,
    pe, pfcf, ev, ps, pb, dy,
    peDisc: r2(peDisc, 4),
    fairPrice: r2(fairPrice),
    disc: r2(fairPrice !== null ? price / fairPrice - 1 : null, 4),
    impliedG: r2(impliedG, 4),
    histG: r2(histG, 4),
    f,
    comps: { P: r2(comps.P, 0), H: r2(comps.H, 0), E: r2(comps.E, 0) },
    priceParts: { own: r2(own, 0), sector: r2(sectorVal, 0) },
    base: baseScore,
    penalty,
    score,
    isDip,
    type,
    flags,
    notes,
    positives,
    smart,
    relSector3m: r2(relSector3m, 4),
    peSpark: base.pe.slice(-sparkLen),
    sparkStart: addMonths(base.start, base.pe.length - sparkLen),
    epsQ: base.epsQ,
    g,
    q: base.q,
    fin: base.fin,
    ...(base.v >= 5 ? { profile: base.profile ?? null } : {}), // sin el campo: base anterior a los perfiles
  };
}
