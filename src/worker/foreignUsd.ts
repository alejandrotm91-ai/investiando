// Cuentas en otra moneda → dólares por ADR, para valorar extranjeras como TSMC o ASML (AGENTS.md §11.10). Cálculo puro.
//
// - Todas las cifras, también las de años anteriores, se pasan al cambio de hoy: así los crecimientos y márgenes son los
//   que publica la empresa y no suben o bajan con la moneda. El valor que sale está en dólares de hoy.
// - Lo que se compara con un precio de otra fecha (PER histórico, múltiplos) usa el cambio de esa fecha (`fxAt`).
// - Acciones por ADR = acciones de la empresa ÷ (capitalización ÷ precio del ADR). Tiene que salir un número redondo
//   (TSMC 5, Alibaba 8, SK Hynix 1/10): si no sale, no hay cifras por acción ni valor intrínseco.

import type { FxInfo } from "../data/localCurrency";

type Row = Record<string, any>;
/** Cambio de fin de mes: [milisegundos, unidades por dólar], de antiguo a reciente. */
export type FxHistory = [number, number][];

const num = (v: any): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const DAY = 86400000;

const RATIOS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 16, 20, 25, 30, 40, 50, 80, 100].flatMap((n) => (n === 1 ? [1] : [n, 1 / n]));
/** Margen: recompras y acciones propias entre el último balance y hoy. */
const TOLERANCE = 0.06;

/** Acciones por ADR, o null si el cociente no es un número redondo. */
export function adrRatio(shares: number | null, adrShares: number | null): number | null {
  if (!shares || !adrShares || shares <= 0 || adrShares <= 0) return null;
  const raw = shares / adrShares;
  const best = RATIOS.reduce((a, b) => (Math.abs(Math.log(raw / b)) < Math.abs(Math.log(raw / a)) ? b : a));
  return Math.abs(raw / best - 1) <= TOLERANCE ? best : null;
}

const isoDate = (d: any): string => {
  const t = new Date(d);
  return Number.isFinite(t.getTime()) ? t.toISOString().slice(0, 10) : String(d);
};

// Lo que no es dinero. Las cifras por acción se rehacen aparte
const NOT_MONEY = /shares|^shareIssued$|rate(ForCalcs)?$|EPS$|perShare/i;
const PER_SHARE = ["dilutedEPS", "basicEPS", "dilutedAverageShares", "basicAverageShares", "ordinarySharesNumber", "shareIssued", "treasurySharesNumber", "preferredSharesNumber"];

function money(p: Row, rate: number): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(p)) {
    if (PER_SHARE.includes(k)) continue;
    out[k] = typeof v === "number" && !NOT_MONEY.test(k) ? v / rate : v;
  }
  return out;
}

const common = (p: Row) => num(p.netIncomeCommonStockholders) ?? num(p.netIncome);
/** Acciones medias de un ejercicio de la SEC: las publicadas o beneficio ÷ BPA. */
const sharesOf = (p: Row): number | null => {
  const s = num(p.dilutedAverageShares) ?? num(p.basicAverageShares);
  if (s && s > 0) return s;
  const ni = common(p), eps = num(p.dilutedEPS) ?? num(p.basicEPS);
  return ni && eps && ni / eps > 0 ? ni / eps : null;
};

const DA = ["depreciationAndAmortization", "depreciationAmortizationDepletion", "reconciledDepreciation"];
/** Arrendamientos de más de la mitad de las ventas de un año y casi toda su deuda (aerolíneas; no los centros de datos de GDS). */
const heavyLeases = (rows: any[]): boolean => {
  const p = [...(Array.isArray(rows) ? rows : [])].reverse().find((x) => num(x?.capitalLeaseObligations) !== null && num(x?.operatingRevenue) !== null);
  return !!p && p.capitalLeaseObligations > p.operatingRevenue * 0.4 && p.capitalLeaseObligations > (num(p.totalDebt) ?? Infinity) * 0.5;
};

/**
 * Con las normas internacionales el alquiler de los aviones sale como amortización e intereses, no como gasto: si pesa
 * mucho, sumar esa amortización a la caja sería olvidar el alquiler. Se deja en lo que invierte.
 */
function rentIsCost(p: Row): Row {
  const capex = num(p.capitalExpenditure);
  if (capex !== null) for (const k of DA) if (num(p[k]) !== null) p[k] = Math.min(p[k], Math.abs(capex));
  return p;
}

/** Yahoo: fechas de texto, ventas, resultado operativo publicado y deuda sin arrendamientos, como en las demás empresas. */
function cleanYahoo(rows: any[], heavy = false): Row[] {
  return (Array.isArray(rows) ? rows : [])
    .map((r) => {
      const p: Row = { ...r, date: isoDate(r?.date) };
      // `operatingRevenue` se deja a veces ingresos menores (Alibaba, Canadian National): el total es coste + beneficio bruto
      const sum = (num(p.grossProfit) ?? NaN) + (num(p.costOfRevenue) ?? NaN), op = num(p.operatingRevenue);
      if (num(p.totalRevenue) === null && op !== null) p.totalRevenue = sum > op && sum < op * 1.15 ? sum : op;
      const liquid = num(p.cashCashEquivalentsAndShortTermInvestments);
      if (liquid !== null) {
        p.cashAndCashEquivalents = num(p.cashAndCashEquivalents) ?? liquid;
        p.shortTermInvestments = Math.max(0, liquid - p.cashAndCashEquivalents);
      }
      if (num(p.totalOperatingIncomeAsReported) !== null) p.operatingIncome = p.totalOperatingIncomeAsReported;
      const da = num(p.reconciledDepreciation), ebit = num(p.EBIT) ?? num(p.operatingIncome);
      if (num(p.EBITDA) === null) p.EBITDA = num(p.normalizedEBITDA) ?? (da !== null && ebit !== null ? ebit + da : undefined);
      const leases = num(p.capitalLeaseObligations);
      if (num(p.totalDebt) !== null && leases !== null && leases > 0 && leases < p.totalDebt && !heavy) p.totalDebt -= leases;
      return heavy ? rentIsCost(p) : p;
    })
    .filter((p) => num(p.totalRevenue) !== null && p.totalRevenue > 0 && common(p) !== null)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export interface UsdStatements { annual: Row[]; quarterly: Row[]; fx: FxInfo }

/**
 * @param sec ejercicios de la SEC en su moneda (sec/scoreAccounts.ts), del más reciente al más antiguo; [] si no hay
 * @param adrShares capitalización ÷ precio del ADR: la empresa entera contada en ADR
 * @param knownRatio acciones por ADR si no hay capitalización con que deducirlas
 */
export function toUsdPerAdr(o: { sec: any[]; yahooAnnual: any[]; yahooQuarterly: any[]; currency: string; rate: number; adrShares: number | null; knownRatio?: number }): UsdStatements {
  const { rate, currency } = o;
  const heavy = heavyLeases(o.yahooAnnual);
  const ya = cleanYahoo(o.yahooAnnual, heavy), yq = cleanYahoo(o.yahooQuarterly, heavy);
  const ordinary = num([...yq, ...ya].find((p) => num(p.ordinarySharesNumber))?.ordinarySharesNumber);
  const adrShares = o.adrShares ?? (o.knownRatio && ordinary ? ordinary / o.knownRatio : null);
  const byYahoo = adrRatio(ordinary, adrShares);
  // Cada fuente cuenta las acciones a su manera (Coca-Cola FEMSA: Yahoo da unidades de 8 acciones), así que cada una lleva
  // su proporción
  const secRows = o.sec.filter((p) => num(p.totalRevenue) !== null);
  const secShares = secRows.length ? sharesOf(secRows[0]) : null;
  const bySec = adrRatio(secShares, adrShares);
  const ratio = byYahoo ?? bySec;
  const usable = ratio !== null;
  const near = (rows: Row[], date: string) => rows.find((p) => Math.abs(Date.parse(p.date) - Date.parse(date)) <= 10 * DAY);

  // Opciones y convertibles: diluidas ÷ en circulación en el último ejercicio con las dos cifras
  const lastSec = secRows[0], yahooSame = lastSec && near(ya, lastSec.date);
  const dilution = bySec && byYahoo && secShares && yahooSame?.ordinarySharesNumber
    ? Math.min(1.1, Math.max(1, secShares / bySec / (yahooSame.ordinarySharesNumber / byYahoo))) : 1;

  const perAdr = (p: Row, shares: number | null, basic: number | null): Row => {
    const ni = common(p);
    if (!usable || !shares || shares <= 0) return {};
    return { dilutedAverageShares: shares, ...(ni !== null ? { dilutedEPS: ni / rate / shares, basicEPS: ni / rate / (basic && basic > 0 && basic <= shares ? basic : shares) } : {}) };
  };
  const yahooRow = (p: Row, periodType: string): Row => {
    const n = byYahoo && num(p.ordinarySharesNumber) ? p.ordinarySharesNumber / byYahoo : null;
    return { ...money(p, rate), ...perAdr(p, n && n * dilution, n), ...(usable && n ? { ordinarySharesNumber: n } : {}), periodType, source: "yahoo", ...(usable ? { fxFrom: currency } : {}) };
  };

  const yearly = ya.map((p) => yahooRow(p, "12M"));
  let prev = secShares;
  const annual = secRows.map((p) => {
    let shares = sharesOf(p);
    // Un salto de acciones de ×3 o más es un split sin rehacer: de ahí hacia atrás, sin cifras por acción
    if (shares && prev && (shares / prev > 3 || prev / shares > 3)) { shares = null; prev = -1; }
    else if (prev === -1) shares = null;
    else if (shares) prev = shares;
    const y = near(yearly, p.date) ?? {};
    const own = bySec && shares ? perAdr(p, shares / bySec, (num(p.basicAverageShares) ?? 0) / bySec) : {};
    const row = { ...y, ...money(p, rate), ...(Object.keys(own).length ? own : { dilutedEPS: y.dilutedEPS, dilutedAverageShares: y.dilutedAverageShares }) };
    const full: Row = { ...row, periodType: "12M", source: "sec-local", ...(usable ? { fxFrom: currency } : {}) };
    return heavy ? rentIsCost({ ...full, totalDebt: y.totalDebt ?? full.totalDebt }) : full;
  });
  // Ejercicios que solo tiene Yahoo (el último antes de que se presente el 20-F, o toda la historia)
  const newest = annual[0]?.date;
  for (const y of yearly) if (!near(annual, y.date) && (!newest || y.date > newest)) annual.push(y);
  annual.sort((a, b) => b.date.localeCompare(a.date));

  // Trimestres: solo la racha más reciente sin huecos y, al menos, 12 meses (Ferrovial publica cada seis)
  const quarterly: Row[] = [];
  for (const p of yq) {
    const last = quarterly[quarterly.length - 1];
    const gap = last ? (Date.parse(last.date) - Date.parse(p.date)) / DAY : 91;
    if (gap < 80 || gap > 100) break;
    quarterly.push(yahooRow(p, "3M"));
  }
  return { annual, quarterly: quarterly.length >= 4 ? quarterly : [], fx: { currency, rate, ratio } };
}

/** Cambio en una fecha (el del último mes cerrado); sin historia, el de hoy. */
export function fxAt(hist: FxHistory, t: number, today: number): number {
  let r = hist.length ? hist[0][1] : today;
  for (const [d, v] of hist) { if (d > t) break; r = v; }
  return r;
}

/** ADR en que se divide la empresa: capitalización ÷ precio, las dos en dólares. */
export const adrShareCount = (q: any): number | null => {
  const cap = num(q?.marketCap), price = num(q?.regularMarketPrice) ?? num(q?.price);
  return cap && price && cap > 0 && price > 0 ? cap / price : null;
};

const TOTALS = ["totalCash", "totalDebt", "freeCashflow", "operatingCashflow", "totalRevenue", "ebitda"];

/**
 * Ficha de /api/stock de una empresa con cuentas en otra moneda: Yahoo mezcla el precio en dólares con sus totales en la
 * moneda de las cuentas (P/B de 1.195 en ASML, PER previsto de 1,4 en Alibaba). Sin cambio (`rate` null), esos campos quedan sin dato.
 */
export function usdQuote<T extends Row>(d: T, currency: string, rate: number | null): T {
  if (currency === "USD" || d.fxRate !== undefined) return d;
  const out: Row = { ...d, financialCurrency: currency, fxRate: rate };
  for (const k of TOTALS) if (num(d[k]) !== null) out[k] = rate ? d[k] / rate : null;
  const cap = num(d.marketCap), price = num(d.price), te = num(d.trailingEps);
  // BPA previsto: casi siempre ya en dólares por ADR; si no guarda proporción con el actual, se pasa por el cambio
  const fwd = num(d.forwardEps);
  const fits = (x: number) => te === null || te <= 0 || (x > te / 3 && x < te * 3);
  out.forwardEps = fwd === null ? null : fits(fwd) ? fwd : rate && fits(fwd / rate) ? fwd / rate : null;
  out.forwardPE = out.forwardEps > 0 && price ? price / out.forwardEps : null;
  out.priceToBook = null;
  out.priceToSales = cap && out.totalRevenue > 0 ? cap / out.totalRevenue : null;
  const net = num(out.totalDebt) !== null && num(out.totalCash) !== null ? out.totalDebt - out.totalCash : null;
  out.enterpriseValue = cap && net !== null ? cap + net : null;
  out.evEbitda = out.enterpriseToEbitda = out.enterpriseValue > 0 && out.ebitda > 0 ? out.enterpriseValue / out.ebitda : null;
  // BPA trimestral ajustado: en dólares (TSMC) o en su moneda (Novo) según la empresa; se decide por cuál cuadra con el de 12 meses
  const act = (Array.isArray(d.earningsQuarterly) ? d.earningsQuarterly : []).map((e: any) => num(e.actual)).filter((x: number | null): x is number => x !== null);
  if (rate && act.length >= 2 && te && te > 0) {
    const year = (act.reduce((s: number, x: number) => s + x, 0) / act.length) * 4, off = year > 0 ? Math.log(year / te) : 0;
    if (Math.abs(off - Math.log(rate)) < Math.abs(off)) {
      const conv = (e: any) => ({ ...e, ...(num(e.actual) !== null ? { actual: e.actual / rate } : {}), ...(num(e.estimate) !== null ? { estimate: e.estimate / rate } : {}) });
      out.earningsQuarterly = d.earningsQuarterly.map(conv);
      if (d.earningsNext) out.earningsNext = conv(d.earningsNext);
    }
  }
  return out as T;
}

/** PER previsto en dólares: precio ÷ BPA previsto por ADR; el de Yahoo divide a veces dólares entre la otra moneda. */
export function forwardPeUsd(price: unknown, forwardEps: unknown, trailingPe: unknown, yahoo: unknown): number | null {
  const p = num(price), e = num(forwardEps), t = num(trailingPe), y = num(yahoo);
  const fits = (x: number) => x > 0 && (t === null || t <= 0 || (x > t / 3 && x < t * 3));
  return p && e && e > 0 && fits(p / e) ? p / e : y !== null && fits(y) ? y : null;
}

/**
 * Rentabilidad por dividendo en %, con el dividendo anunciado. La de los 12 últimos meses de Yahoo divide el dividendo
 * en la moneda de las cuentas entre el precio en dólares (Coca-Cola FEMSA: 70 % en lugar de 3,9 %), así que solo vale
 * de repuesto en las que llevan sus cuentas en dólares.
 */
export function dividendYieldPct(q: any): number | null {
  if (typeof q?.dividendYield === "number") return Number(q.dividendYield.toFixed(2));
  const paid = q?.trailingAnnualDividendYield;
  if (typeof paid !== "number" || (paid > 0 && q.financialCurrency && q.financialCurrency !== "USD")) return null;
  return Number((paid * 100).toFixed(2));
}
