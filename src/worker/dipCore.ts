// Núcleo puro del Dip Finder (sin D1 ni red): base por empresa con los estados de la SEC y los cierres
// mensuales de Yahoo, y la puntuación con el precio actual. Lo usan dipFinder.ts (ruta y tarea programada)
// y las pruebas locales.
//
// Idea: una acción está "en dip" cuando cotiza por debajo de lo que el mercado suele pagar por ELLA
// (su propio PER histórico, no el del mercado), confirmado por otros múltiplos, y el negocio no se ha
// roto: los beneficios y las ventas siguen creciendo, la caja acompaña al beneficio y el balance aguanta.
// Además se mira qué crecimiento descuenta el precio (DCF inverso) frente al que la empresa ha tenido,
// si el precio cae mientras el beneficio sube (compresión del múltiplo), si la caída es de la empresa o de
// su sector, y si los superinversores que sigue la app están comprando.

import { adjustForSplits, type Split } from "./sec/merge";

const DAY = 86400000;
const num = (v: any): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const r2 = (v: number | undefined | null, k = 2): number | null => (v === undefined || v === null || !Number.isFinite(v) ? null : Number(v.toFixed(k)));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const DIP_BASE_VERSION = 3;
export const HISTORY_MONTHS = 120;

export type Series = (number | null)[];

export interface DipFundamentals {
  epsQYoY?: number; // BPA diluido del último trimestre frente al mismo trimestre del año anterior
  epsQYoYPrev?: number; // lo mismo, trimestre anterior (aceleración)
  epsQBaseNeg?: boolean; // el trimestre de comparación tenía pérdidas (crecimiento sobre |base|)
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
  q: { label: string | null; end: string | null; filed: string | null };
  priceAt: number | null; // último cierre usado (para detectar un split posterior al cálculo)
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
    if (span < 250 || span > 300) continue;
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
    series.pe.push(f?.eps && f.eps > 0 ? r2(p / f.eps) : null);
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
  const lastQ = quarterly[qi];
  const yaQ = yearBefore(qi);
  if (yaQ) {
    f.epsQYoY = grow(num(lastQ.dilutedEPS), num(yaQ.dilutedEPS));
    f.epsQBaseNeg = (num(yaQ.dilutedEPS) ?? 0) < 0 || undefined;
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
    if (a === undefined || b === undefined || a >= b) break;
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
  f.epsTtmYoY = grow(L.eps, t1?.eps);
  f.revTtmYoY = grow(L.rev, t1?.rev);
  f.fcfpsTtmYoY = grow(per(L.fcf), t1?.fcf !== undefined && t1?.shares ? t1.fcf / t1.shares : undefined);
  f.epsCagr3 = cagr(L.eps, t3?.eps, 3);
  f.epsCagr5 = cagr(L.eps, t5?.eps, 5);
  f.revCagr3 = cagr(L.rev, t3?.rev, 3);
  f.revCagr5 = cagr(L.rev, t5?.rev, 5);
  f.fcfpsCagr5 = cagr(per(L.fcf), t5?.fcf !== undefined && t5?.shares ? t5.fcf / t5.shares : undefined, 5);
  if (L.fcf !== undefined && L.ni !== undefined && L.ni > 0) f.fcfConv = L.fcf / L.ni;
  if (L.sbc !== undefined && L.fcf !== undefined && L.fcf > 0) f.sbcShare = L.sbc / L.fcf;
  if (L.op !== undefined && L.rev) f.opMargin = L.op / L.rev;
  if (t3?.op !== undefined && t3.rev) f.opMargin3y = t3.op / t3.rev;
  if (L.gross !== undefined && L.rev) f.grossMargin = L.gross / L.rev;
  if (t3?.gross !== undefined && t3.rev) f.grossMargin3y = t3.gross / t3.rev;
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

export type DipFlag =
  | "earnings_falling" | "revenue_falling" | "fcf_negative" | "high_leverage" | "one_off_eps"
  | "margin_squeeze" | "falling_knife" | "no_earnings" | "low_fcf_conversion" | "high_sbc";
export type DipPositive =
  | "multiple_compression" | "cheapest_5y" | "accelerating" | "smart_money" | "expectations_gap" | "oversold" | "net_cash";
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
  fairPrice: number | null; // BPA TTM × PER mediano de 5 años
  impliedG: number | null;
  histG: number | null;
  f: DipFundamentals;
  comps: { V: number | null; M: number | null; Q: number | null; E: number | null; D: number | null };
  bonus: number;
  penalty: number;
  score: number;
  isDip: boolean;
  type: DipType;
  flags: DipFlag[];
  positives: DipPositive[];
  smart: { name: string; act: string }[];
  relSector3m: number | null;
  peSpark: Series; // PER mensual de los últimos 60 meses
  sparkStart: string;
  epsQ: { d: string; eps: number }[];
  q: DipBase["q"];
  fin: boolean;
}

const addMonths = (ym: string, k: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + k, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export function scoreDip(
  base: DipBase,
  live: LiveInput,
  ctx: { sectorMed3m?: number | null; smart?: { name: string; act: string }[] } = {},
): DipRow {
  const price = live.price;
  const ls = liveStats(live);
  const P = base.per;
  const last = (s: Series, k: number) => s.slice(-k);
  const view = (s: Series, cur: number | null): MultipleView => {
    if (cur === null || !Number.isFinite(cur) || cur <= 0) return { v: null, med5: r2(median(last(s, 60))), pct5: null, pct10: null };
    return { v: r2(cur), med5: r2(median(last(s, 60))), pct5: r2(percentile(last(s, 60), cur), 1), pct10: r2(percentile(s, cur, 84), 1) };
  };
  const mcapPs = (v?: number) => (v !== undefined && v > 0 ? price / v : null);
  const pe = view(base.pe, P.eps !== undefined && P.eps > 0 ? price / P.eps : null);
  const pfcf = view(base.pfcf, base.fin ? null : mcapPs(P.fcf));
  const ev = view(base.ev, base.fin || !(P.ebitda && P.ebitda > 0) ? null : (price + (P.nd ?? 0)) / P.ebitda);
  const ps = view(base.ps, mcapPs(P.sales));
  const pb = view(base.pb, mcapPs(P.bv));
  const dy = view(base.dy, P.dps ? (P.dps / price) * 100 : null);

  // --- V: valoración frente a su propia historia (percentil del múltiplo; 0 = el más barato en 5 años)
  const cheap = (m: MultipleView, invert = false) => {
    if (m.pct5 === null) return null;
    const p = m.pct10 !== null ? 0.7 * m.pct5 + 0.3 * m.pct10 : m.pct5;
    return invert ? p : 100 - p; // rentabilidad por dividendo: alta = barata
  };
  const others = [cheap(pfcf), cheap(ev), cheap(ps), base.fin ? cheap(pb) : null, P.dps ? cheap(dy, true) : null].filter((x): x is number => x !== null);
  const othersAvg = others.length ? others.reduce((a, b) => a + b, 0) / others.length : null;
  const peCheap = cheap(pe);
  let V: number | null = null;
  if (peCheap !== null && othersAvg !== null) V = 0.55 * peCheap + 0.45 * othersAvg;
  else if (peCheap !== null) V = peCheap;
  else if (othersAvg !== null) V = Math.min(othersAvg, 70); // sin beneficios: nunca "muy barata" solo por ventas
  const peDisc = pe.v !== null && pe.med5 ? pe.v / pe.med5 - 1 : null;
  const fairPrice = pe.med5 && P.eps && P.eps > 0 ? P.eps * pe.med5 : null;

  // --- M: impulso del negocio (beneficio y ventas del último trimestre, constancia)
  const f = base.f;
  const gq = f.epsQYoY ?? f.niQYoY;
  let M: number | null = null;
  {
    const parts: [number, number][] = [];
    if (gq !== undefined) parts.push([clamp(50 + clamp(gq, -0.5, 0.5) * 100, 0, 100), 0.4]);
    if (f.revQYoY !== undefined) parts.push([clamp(50 + clamp(f.revQYoY, -0.25, 0.25) * 200, 0, 100), 0.35]);
    if (f.epsN8) parts.push([(100 * (f.epsUp8 ?? 0)) / f.epsN8, 0.25]);
    const w = parts.reduce((a, p) => a + p[1], 0);
    if (w) M = parts.reduce((a, p) => a + p[0] * p[1], 0) / w;
  }

  // --- Q: calidad y balance (la caja acompaña al beneficio, márgenes, deuda)
  let Q: number | null = null;
  {
    const parts: [number, number][] = [];
    if (!base.fin && f.fcfConv !== undefined) parts.push([clamp(f.fcfConv * 100, 0, 100), 0.35]);
    if (f.opMargin !== undefined && f.opMargin3y !== undefined) parts.push([clamp(50 + (f.opMargin - f.opMargin3y) * 500, 0, 100), 0.3]);
    if (!base.fin && f.ndEbitda !== undefined) {
      const lim = base.sector === "Utilities" || base.sector === "Real Estate" ? 6 : 3.5;
      parts.push([clamp(100 - (Math.max(f.ndEbitda, 0) / lim) * 70, 0, 100), 0.35]);
    } else if (f.roe !== undefined) parts.push([clamp(f.roe * 500, 0, 100), 0.35]);
    const w = parts.reduce((a, p) => a + p[1], 0);
    if (w) Q = parts.reduce((a, p) => a + p[0] * p[1], 0) / w;
  }

  // --- E: expectativas. Crecimiento que descuenta el precio (DCF inverso sobre el flujo libre menos la
  // remuneración en acciones; BPA en financieras) frente al que ha tenido la empresa.
  const ownerEarnings = !base.fin && P.fcfAdj !== undefined && P.fcfAdj > 0 ? P.fcfAdj : P.eps !== undefined && P.eps > 0 ? P.eps : undefined;
  const impliedG = ownerEarnings ? impliedGrowth(price, ownerEarnings) : null;
  const hist = [f.epsCagr3, f.epsCagr5, f.revCagr3, f.revCagr5, base.fin ? undefined : f.fcfpsCagr5]
    .filter((x): x is number => x !== undefined)
    .map((x) => clamp(x, -0.2, 0.4))
    .sort((a, b) => a - b);
  const histG = hist.length ? (hist.length % 2 ? hist[(hist.length - 1) / 2] : (hist[hist.length / 2 - 1] + hist[hist.length / 2]) / 2) : null;
  const E = impliedG !== null && histG !== null ? clamp(50 + (histG - impliedG) * 300, 0, 100) : null;

  // --- D: dislocación del precio (caída desde máximos y precio que baja mientras el beneficio sube)
  let D: number | null = null;
  {
    const parts: number[] = [];
    if (ls.dd52 !== undefined) parts.push(clamp((-ls.dd52 / 0.4) * 100, 0, 100));
    if (gq !== undefined && ls.m3 !== undefined) parts.push(clamp(50 + (clamp(gq, -0.5, 1) - ls.m3) * 150, 0, 100));
    if (parts.length) D = parts.reduce((a, b) => a + b, 0) / parts.length;
  }

  const comps = { V, M, Q, E, D };
  const weights: Record<keyof typeof comps, number> = { V: 0.35, M: 0.2, Q: 0.15, E: 0.15, D: 0.15 };
  let wsum = 0, ssum = 0;
  for (const k of Object.keys(comps) as (keyof typeof comps)[]) {
    const v = comps[k];
    if (v === null) continue;
    wsum += weights[k];
    ssum += v * weights[k];
  }
  const raw = wsum ? ssum / wsum : 0;

  // --- Señales a favor y trampas de valor
  const flags: DipFlag[] = [];
  const positives: DipPositive[] = [];
  let penalty = 0;
  const flag = (k: DipFlag, p: number) => { flags.push(k); penalty += p; };
  if (P.eps === undefined || P.eps <= 0) flag("no_earnings", 10);
  if (gq !== undefined && gq < -0.1 && (f.epsQYoYPrev === undefined || f.epsQYoYPrev < 0)) flag("earnings_falling", 10);
  if ((f.revDownQ ?? 0) >= 2 && (f.revQYoY ?? 0) < -0.03) flag("revenue_falling", 6);
  if (!base.fin && P.fcf !== undefined && P.fcf < 0) flag("fcf_negative", 8);
  else if (!base.fin && f.fcfConv !== undefined && f.fcfConv < 0.5 && (P.eps ?? 0) > 0) flag("low_fcf_conversion", 4);
  if (!base.fin && f.ndEbitda !== undefined) {
    const lim = base.sector === "Utilities" || base.sector === "Real Estate" ? 6.5 : 3.5;
    if (f.ndEbitda > lim || (f.intCov !== undefined && f.intCov < 3)) flag("high_leverage", 6);
  }
  // PER barato pero flujo libre y EV/EBITDA no: el beneficio puede estar inflado por partidas puntuales
  if (pe.pct5 !== null && pe.pct5 <= 30 && ((ev.pct5 ?? -1) >= 60 || (pfcf.pct5 ?? -1) >= 60) && !((ev.pct5 ?? 100) < 50 || (pfcf.pct5 ?? 100) < 50)) flag("one_off_eps", 8);
  if (f.opMargin !== undefined && f.opMargin3y !== undefined && f.opMargin - f.opMargin3y < -0.04) flag("margin_squeeze", 5);
  if (ls.ma200 !== undefined && ls.ma200 < -0.15 && (ls.m1 ?? 0) < -0.08) flag("falling_knife", 5);
  if (!base.fin && (f.sbcShare ?? 0) > 0.35) flag("high_sbc", 3);

  if (gq !== undefined && gq > 0.05 && ls.m3 !== undefined && ls.m3 < -0.03) positives.push("multiple_compression");
  if (pe.pct5 !== null && pe.pct5 <= 5) positives.push("cheapest_5y");
  if (gq !== undefined && f.epsQYoYPrev !== undefined && gq > 0.1 && gq > f.epsQYoYPrev + 0.05) positives.push("accelerating");
  if (impliedG !== null && histG !== null && histG - impliedG > 0.05) positives.push("expectations_gap");
  if (ls.rsi !== undefined && ls.rsi < 32) positives.push("oversold");
  if (!base.fin && (P.nd ?? 0) < 0) positives.push("net_cash");
  const smart = ctx.smart ?? [];
  if (smart.length) positives.push("smart_money");
  const bonus = Math.min(9, smart.length * 3);
  penalty = Math.min(penalty, 30);
  const score = Math.round(clamp(raw + bonus - penalty, 0, 100));

  const relSector3m = ls.m3 !== undefined && ctx.sectorMed3m !== undefined && ctx.sectorMed3m !== null ? ls.m3 - ctx.sectorMed3m : null;
  let type: DipType = "none";
  if (gq !== undefined && gq > 0.05 && (ls.m3 ?? 0) < -0.05) type = "compression";
  else if (gq !== undefined && gq < -0.05 && (ls.m3 ?? 0) < -0.05) type = "earnings_drop";
  else if ((ctx.sectorMed3m ?? 0) < -0.06 && relSector3m !== null && Math.abs(relSector3m) < 0.05) type = "sector";
  else if (pe.pct5 !== null && pe.pct5 <= 20) type = "historic";

  const isDip = peDisc !== null ? peDisc <= -0.1 || (pe.pct5 ?? 100) <= 30 : (V ?? 0) >= 70;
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
    impliedG: r2(impliedG, 4),
    histG: r2(histG, 4),
    f,
    comps: { V: r2(V, 0), M: r2(M, 0), Q: r2(Q, 0), E: r2(E, 0), D: r2(D, 0) },
    bonus,
    penalty,
    score,
    isDip,
    type,
    flags,
    positives,
    smart,
    relSector3m: r2(relSector3m, 4),
    peSpark: base.pe.slice(-sparkLen),
    sparkStart: addMonths(base.start, base.pe.length - sparkLen),
    epsQ: base.epsQ,
    q: base.q,
    fin: base.fin,
  };
}
