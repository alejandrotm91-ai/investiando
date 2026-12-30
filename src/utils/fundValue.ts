// Valor intrínseco de un ETF o fondo de acciones: lo que valen las empresas que lleva dentro, con el mismo valor
// intrínseco que la app da a cada una (intrinsicValue.ts). AGENTS.md §11.8.
//
//   valor = precio del fondo × (1 + Σ peso × (valor de la acción ÷ su precio − 1))
//
// Solo se valoran las que pueden mover el resultado (`pickHoldings`). El resto, y las que no se pueden valorar, cuentan a
// su precio de mercado: no suman ni restan. No se extrapola lo que dicen las grandes a todo el fondo: con las 15
// mayores de VOO saldría el doble de recorrido que con las 503.

import { fetchEtf, type EtfData, type EtfHolding } from "./etf";
import { getFinancials, getStock, getValuation } from "./financialsCache";
import { intrinsicValue, needsPoints, type EngineScenario } from "./intrinsicValue";
import { LOCAL_CURRENCY_SCORE } from "../data/localCurrency";

/**
 * Peso mínimo, en %. Lo normal es que valor y precio de una empresa difieran un 23 % (mediana de 420): con menos de
 * este peso mueve el fondo menos de un 0,2 %. Con este corte y el tope, 11 ETF quedan a menos de un 1 % (MOAT, 2 %) de
 * lo que sale valorando la cartera entera.
 */
export const MIN_WEIGHT = 0.75;
const MAX_COMPANIES = 30;
/** Con menos cartera valorada que esto la cifra sería casi el propio precio. */
const MIN_VALUED = 30;
const PARALLEL = 5;

/** Por qué no hay valor para el fondo. */
export type FundBlock = "leveraged" | "no_holdings" | "not_stocks" | "too_spread" | "uncovered";
/** Por qué una empresa cuenta a su precio. */
export type CompanySkip = "unknown" | "foreign" | "no_data" | "failed" | "few_methods";

interface Company { ticker: string | null; name: string; pct: number; fin?: any; quote?: any; points?: any[]; skip?: CompanySkip }
export interface FundData { ticker: string; block?: FundBlock; companies: Company[]; /** Empresas de la cartera que no se han mirado */ rest: number; asOf: string | null; via: string | null; partial: boolean }

type ByScenario = Record<EngineScenario, number>;
export interface FundRow {
  ticker: string | null;
  name: string;
  pct: number;
  /** Valor ÷ precio de la empresa, menos 1; null si cuenta a su precio */
  gap: ByScenario | null;
  /** Lo que suma o resta a cada acción del fondo, en dólares */
  adds: ByScenario | null;
  skip?: CompanySkip;
}
export interface FundValue {
  block?: FundBlock;
  value: ByScenario | null;
  rows: FundRow[]; // de la que más mueve a la que menos; al final, las que no se pueden valorar
  valued: number;
  valuedPct: number;
  /** Las que no se han mirado: cuántas y el peso de todo lo que no son las elegidas */
  rest: number;
  minPct: number;
}

const stocksOf = (etf: EtfData): EtfHolding[] =>
  (etf.nport?.holdings?.length
    ? etf.nport.holdings.filter((h) => h.type === "EC" || h.type === null)
    : (etf.yahoo?.top ?? []).map((h) => ({ name: h.name, ticker: h.symbol?.replace(/\./g, "-") ?? null, pct: h.pct, value: null, type: "EC", country: null }))
  ).filter((h) => (h.pct ?? 0) > 0).sort((a, b) => b.pct! - a.pct!);

/** Las empresas que pueden mover el valor del fondo, o por qué no se puede valorar. */
export function pickHoldings(etf: EtfData | null): { block?: FundBlock; picked: EtfHolding[]; total: number } {
  if (!etf?.isFund) return { block: "no_holdings", picked: [], total: 0 };
  const all = stocksOf(etf), weight = etf.nport?.equityPct ?? 0; // el servidor solo manda las 300 mayores
  if (/leverag|inverse/i.test(etf.profile?.category ?? "") || /\b([23]x|ultrapro|ultrashort|inverse)\b/i.test(etf.name ?? "") || weight > 120) return { block: "leveraged", picked: [], total: 0 };
  if (!all.length) return { block: "no_holdings", picked: [], total: 0 };
  // Yahoo solo da las 10 mayores: su suma no dice qué parte del fondo son acciones
  if (etf.nport?.holdings?.length ? weight < 50 : (etf.yahoo?.alloc.stock ?? 100) < 50) return { block: "not_stocks", picked: [], total: all.length };
  const picked = all.filter((h) => h.pct! >= MIN_WEIGHT).slice(0, MAX_COMPANIES);
  return { block: picked.length ? undefined : "too_spread", picked, total: (etf.nport?.count ?? 0) > 300 ? etf.nport!.count : all.length };
}

async function loadCompany(h: EtfHolding): Promise<Company> {
  const base = { ticker: h.ticker, name: h.name, pct: h.pct! };
  if (!h.ticker) return { ...base, skip: "unknown" };
  if (LOCAL_CURRENCY_SCORE.has(h.ticker)) return { ...base, skip: "foreign" };
  const [fin, quote] = await Promise.all([getFinancials(h.ticker), getStock(h.ticker)]);
  if (!fin || !(Number(quote?.price) > 0)) return { ...base, skip: "failed" };
  if (!fin.annual?.length) return { ...base, skip: "no_data" };
  // La serie de múltiplos solo hace falta en financieras e inmobiliarias: una descarga menos en las demás
  const points = needsPoints(quote, fin) ? await getValuation(h.ticker) : null;
  return { ...base, fin, quote, points: Array.isArray(points?.points) ? points.points : [] };
}

/** Descarga lo necesario. Todo sale de las mismas cachés que el resto de la app, así que repetirlo cuesta poco. */
export async function loadFund(ticker: string, onProgress?: (done: number, total: number) => void): Promise<FundData> {
  const etf = await fetchEtf(ticker), { block, picked, total } = pickHoldings(etf);
  const out: FundData = { ticker, block, companies: [], rest: Math.max(0, total - picked.length), asOf: etf?.nport?.periodEnd ?? null, via: etf?.nport?.via ?? null, partial: !etf?.nport };
  if (block) return out;
  const companies: Company[] = new Array(picked.length);
  let next = 0, done = 0;
  onProgress?.(0, picked.length);
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < picked.length) {
      const i = next++;
      companies[i] = await loadCompany(picked[i]);
      onProgress?.(++done, picked.length);
    }
  }));
  return { ...out, companies };
}

const SCENARIOS: EngineScenario[] = ["bear", "base", "bull"];

/** El valor en los tres escenarios. Rehacer cuando cambien los comparables (`useScoreBenchmarks`). */
export function valueFund(data: FundData, price: number): FundValue {
  const none: FundValue = { block: data.block, value: null, rows: [], valued: 0, valuedPct: 0, rest: data.rest, minPct: 0 };
  if (data.block || !(price > 0)) return none;
  const rows = data.companies.map((c): FundRow => {
    const row = { ticker: c.ticker, name: c.name, pct: c.pct };
    if (c.skip) return { ...row, gap: null, adds: null, skip: c.skip };
    let v: (number | null)[] = [null], foreign = false;
    try {
      const all = SCENARIOS.map((s) => intrinsicValue(c.fin, c.quote, c.points, s));
      v = all.map((x) => x.value);
      foreign = all[1].dcf.block === "foreign";
    } catch { /* una empresa que no se puede calcular cuenta a su precio */ }
    if (v.some((x) => x === null)) return { ...row, gap: null, adds: null, skip: foreign ? "foreign" : "few_methods" };
    const by = (f: (x: number) => number) => Object.fromEntries(SCENARIOS.map((s, i) => [s, f(v[i]! / c.quote.price - 1)])) as ByScenario;
    return { ...row, gap: by((g) => g), adds: by((g) => (price * c.pct * g) / 100) };
  });
  const ok = rows.filter((r) => r.adds), valuedPct = ok.reduce((s, r) => s + r.pct, 0);
  rows.sort((a, b) => (a.adds && b.adds ? Math.abs(b.adds.base) - Math.abs(a.adds.base) : a.adds ? -1 : b.adds ? 1 : b.pct - a.pct));
  const out: FundValue = { ...none, rows, valued: ok.length, valuedPct, minPct: Math.min(...rows.map((r) => r.pct)) };
  if (valuedPct < MIN_VALUED) return { ...out, block: "uncovered" };
  const at = (s: EngineScenario) => price + ok.reduce((x, r) => x + r.adds![s], 0);
  return { ...out, value: { bear: at("bear"), base: at("base"), bull: at("bull") } };
}
