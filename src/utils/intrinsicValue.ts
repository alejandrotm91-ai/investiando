// Valor intrínseco por acción: la media simple de todos los métodos que sirven para esa empresa (AGENTS.md §11.7).
// Puerta única para Stock Explorer, Análisis, Posiciones, la ficha de cada posición y el informe con IA.
//
//  dcf        Caja futura. Empresas: flujo libre al WACC. Financieras: caja para el accionista (equityDcf.ts).
//  history    Su múltiplo habitual: beneficio por acción × su PER mediano de 10 años (inmobiliarias: caja × P/OCF).
//  peers      Comparables: beneficio previsto × PER previsto, entre la mediana de su grupo y la de su sector
//             (inmobiliarias: EV/EBITDA).
//  engines    Precio justo de los motores de retorno (bogleEngine.ts): beneficio dentro de 5 años × un PER a medio
//             camino entre el de hoy y el suyo de siempre, más los dividendos, a la rentabilidad exigida.
//  dividends  Dividendos descontados. Solo si reparte entre el 40 y el 100 % de lo que gana.
//  book       Valor contable × su P/VC mediano. Solo bancos, aseguradoras y similares.
//
// Un método entra o se queda fuera por reglas sobre la empresa, fijadas antes de ver la cifra; nunca porque el
// resultado parezca alto o bajo. Todos pesan lo mismo. El precio de hoy solo interviene en
// `engines`, a través del PER de salida.

import { MIN_COST_OF_EQUITY } from "./equityDcf";
import { runDcf, type DcfBlock, type DcfModel, type DcfScenarioId, type ModelDrivers } from "./threeStatementModel";
import { buildBogleInputs, computeBogle, defaultExitMultiples, defaultHurdle, ENGINES_YEARS, peakGrowth, type BogleInputs, type BogleResult } from "./bogleEngine";
import { median, multipleStats } from "./holdingsValuation";
import { getAllBenchmarks, getBenchmark, type BenchmarkRow } from "./scoreBenchmarks";
import { classificationOf } from "../data/tickerClassification";
import { computeScoreMetrics, gicsSector } from "./scoreMetrics";

export type ValueMethodId = "dcf" | "history" | "peers" | "engines" | "dividends" | "book";
export type SkipReason =
  | DcfBlock
  | "no_eps" // sin beneficio por acción positivo
  | "thin_eps" // gana, pero menos de la cuarta parte de lo previsto: un múltiplo sobre casi nada no dice nada
  | "one_off_eps" // el beneficio de 12 meses es un ingreso puntual y el negocio pierde en los dos últimos trimestres
  | "no_history" // sin historia suficiente de su múltiplo
  | "no_forward" // sin previsión de beneficio positiva
  | "no_peers" // menos de 5 comparables
  | "no_growth"
  | "no_cash" // inmobiliaria sin caja operativa
  | "reit_eps" // inmobiliaria: el BPA no mide lo que gana
  | "no_dividend"
  | "low_payout"
  | "high_payout"
  | "no_book";

export interface ValueMethod {
  id: ValueMethodId;
  value: number | null;
  skip?: SkipReason;
  /** Cifras con las que se explica: múltiplo, beneficio, crecimiento… */
  v: Record<string, number>;
  /** Comparables: nombre del grupo */
  group?: string;
}

/**
 * Supuestos de los motores que ha tocado el usuario; null = el de partida. `exit` multiplica el PER al vender de los tres
 * escenarios: cambiando solo uno, el base podría quedar por debajo del bajista.
 */
export interface EngineCustom { growth: number | null; hurdle: number | null; years: number | null; exit: number | null }
export type EngineScenario = "bear" | "base" | "bull";

/** Los motores de retorno: rentabilidad esperada, de dónde sale y precio justo. */
export interface EnginesView {
  result: BogleResult;
  /** Rentabilidad exigida de partida, por el riesgo de la acción */
  hurdle0: number;
  scenario: EngineScenario;
  custom: EngineCustom | null;
  /** Por qué su precio justo no cuenta en la media */
  skip?: SkipReason;
}

export interface IntrinsicValue {
  value: number | null; // media de los métodos que sirven; null si no hay al menos dos
  low: number | null;
  high: number | null;
  used: number;
  methods: ValueMethod[]; // en orden de pantalla; los que no sirven, con `skip`
  dcf: DcfModel;
  /** null si no se pueden calcular (sin beneficio, sin precio…) */
  engines: EnginesView | null;
}

/** Tope de los múltiplos históricos: por encima, el beneficio estaba hundido o el precio disparado. */
const MAX_PE = 40;
const MIN_PEERS = 5;
/** Con un solo método no hay media: se enseña su cifra, pero no se da un valor intrínseco. */
export const MIN_METHODS = 2;
/** Un banco no gana mucho más rápido de lo que crece su capital. */
const MAX_BANK_GROWTH = 12;

const num = (v: any): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Bajista y alcista: los mismos cambios de crecimiento que el DCF, y múltiplos un 15 % más bajos o más altos. */
const growthIn = (g: number, s: DcfScenarioId) => (s === "bear" ? g - Math.max(2, Math.abs(g) * 0.4) : s === "bull" ? g + Math.max(2, Math.abs(g) * 0.25) : g);
const multipleIn = (m: number, s: DcfScenarioId) => (s === "bear" ? m * 0.85 : s === "bull" ? m * 1.15 : m);

/**
 * Comparables: a medio camino entre la mediana de su subsector (si hay al menos 5) y la de su sector. Solo con el
 * subsector, unas pocas empresas en un momento raro mandaban (memorias en pico para Apple, PER de 200 en Internet).
 * Bancos y aseguradoras se comparan solo entre ellos.
 */
function peersOf(symbol: string, metric: "forward_pe" | "ev_ebitda", isBank: boolean): { multiple: number; n: number; group: string; near: number } | null {
  const me = classificationOf(symbol);
  const sector = getBenchmark(symbol)?.sector ?? gicsSector(me?.sector);
  if (!sector) return null;
  const own = symbol.replace(".", "-");
  const rows = getAllBenchmarks().filter((r) => r.peer !== false && r.symbol.replace(".", "-") !== own && r.sector === sector && !!r.flags?.balanceSheetFin === isBank);
  const pick = (x: BenchmarkRow[]) => x.map((r) => num(r.metrics[metric])).filter((v): v is number => v !== null && v > 0 && v < 100);
  const wide = pick(rows);
  if (wide.length < MIN_PEERS) return null;
  const near = me?.subsector ? pick(rows.filter((r) => classificationOf(r.symbol)?.subsector === me.subsector)) : [];
  return near.length >= MIN_PEERS
    ? { multiple: Math.min(MAX_PE, (median(near) + median(wide)) / 2), n: near.length, group: me!.subsector, near: 1 }
    : { multiple: Math.min(MAX_PE, median(wide)), n: wide.length, group: sector, near: 0 };
}

const sum4 = (q: any[], k: string): number | null => {
  // Cuatro trimestres seguidos: si falta uno en medio, no son 12 meses
  if (q[0]?.date && q[3]?.date && Math.abs((Date.parse(q[0].date) - Date.parse(q[3].date)) / 864e5 - 275) > 35) return null;
  const v = q.slice(0, 4).map((p) => num(p?.[k]));
  return v.length === 4 && v.every((x) => x !== null) ? (v as number[]).reduce((s, x) => s + x, 0) : null;
};

/** EBITDA de 12 meses; si no viene hecho (Realty Income), beneficio + impuestos + intereses + amortizaciones. */
function ebitda(q: any[], a: any[]): number | null {
  const direct = sum4(q, "EBITDA") ?? num(a[0]?.EBITDA);
  if (direct !== null) return direct;
  const rows = sum4(q, "netIncome") !== null && sum4(q, "reconciledDepreciation") !== null ? q.slice(0, 4) : a.slice(0, 1);
  const add = (k: string) => rows.reduce((s, p) => s + Math.abs(num(p?.[k]) ?? 0), 0);
  const ni = rows.reduce((s, p) => s + (num(p?.netIncome) ?? NaN), 0);
  return rows.length && Number.isFinite(ni) && add("reconciledDepreciation") > 0 ? ni + add("taxProvision") + add("interestExpense") + add("reconciledDepreciation") : null;
}

const isBankOf = (symbol: string, stock: any, annual: any[], quarterly: any[]): boolean => {
  const cls = classificationOf(symbol);
  return !!(getBenchmark(symbol)?.flags ?? computeScoreMetrics(annual, quarterly, { sector: cls?.sector ?? stock?.profile?.sector, subsector: cls?.subsector }).flags).balanceSheetFin;
};

/** Si la serie de /api/valuation cambia algo: solo el P/VC de las financieras y el P/OCF de las inmobiliarias. */
export function needsPoints(stock: any, fin: any): boolean {
  const annual: any[] = fin?.annual ?? [], quarterly: any[] = fin?.quarterly ?? [];
  return isBankOf(String(stock?.symbol ?? "").toUpperCase(), stock, annual, quarterly) || runDcf(annual, quarterly, stock, "base").calibration?.kind === "reit";
}

/**
 * Entradas de los motores de retorno con los ajustes que necesita una valoración: una cíclica en un buen momento
 * (Micron) parte del beneficio de su margen de medio ciclo, el mismo que usa el DCF, y crece como sus ventas de
 * varios años (`peakGrowth`), no como el año excepcional; una financiera no crece más de un 12 %. `cycle` es esa proporción de márgenes (1 si no hay ajuste).
 */
function adjustInputs(raw: BogleInputs, fin: any, cal: DcfModel["calibration"], isBank: boolean): { inputs: BogleInputs; cycle: number } {
  const quarterly: any[] = fin?.quarterly ?? [];
  const cycle = cal?.kind === "cyclical" && cal.opMarginStart > 0 && cal.opMarginTarget > 0 ? clamp(cal.opMarginTarget / cal.opMarginStart, 0, 1) : 1;
  // BPA de partida: 12 meses o, en cíclicas y años con partidas extraordinarias, el normalizado (bogleEngine.ts).
  // Sin cotización completa, el de la suma de los cuatro trimestres.
  const eps0 = raw.epsBase ?? sum4(quarterly, "dilutedEPS");
  const eps = eps0 === null ? null : raw.profile === "cyclical" ? eps0 : eps0 * cycle;
  const g = raw.epsGrowthModel, growth = g !== null && isBank ? Math.min(g, MAX_BANK_GROWTH) : g;
  const inputs: BogleInputs = { ...raw, epsTTM: raw.epsTTM ?? eps, epsBase: eps, epsGrowthModel: growth, pe0: raw.price && eps !== null && eps > 0 ? raw.price / eps : null };
  if (eps !== null && eps0 !== null && eps0 > 0 && eps < eps0 * 0.98) {
    const was = raw.epsTTM ?? eps0;
    inputs.profileNotes = [{
      en: `Cyclical company in a good moment: it starts from the profit of a normal year ($${eps.toFixed(2)} per share), not that of the last 12 months ($${was.toFixed(2)}).`,
      es: `Empresa cíclica en un buen momento: se parte del beneficio de un año normal ($${eps.toFixed(2)} por acción), no del de los últimos 12 meses ($${was.toFixed(2)}).`,
    }];
    if (g !== null && raw.profile !== "cyclical") {
      const p = peakGrowth(fin?.annualAll?.length ? fin.annualAll : fin?.annual, quarterly, raw.buybackYield);
      inputs.epsGrowthModel = p.g;
      inputs.growthNotes = [p.note];
    }
  } else if (growth !== g) inputs.growthNotes = [...raw.growthNotes, `tope del ${MAX_BANK_GROWTH}% por ser una financiera`];
  return { inputs, cycle };
}

/** Las mismas entradas para quien solo necesita la rentabilidad: agregado de la cartera, Posiciones y Simulación. */
export function engineInputs(symbol: string, stock: any, fin: any, price?: number | null): BogleInputs {
  const annual: any[] = fin?.annual ?? [], quarterly: any[] = fin?.quarterly ?? [];
  const cal = runDcf(annual, quarterly, stock, "base").calibration;
  const raw = buildBogleInputs(symbol, stock, fin, price, cal?.kind);
  if (!raw.valid) return raw;
  return adjustInputs(raw, fin, cal, isBankOf(symbol, stock, annual, quarterly)).inputs;
}

/**
 * @param fin respuesta de /api/portfolio/financials (annual, quarterly, annualAll, medianas de PER)
 * @param points serie de /api/valuation (para el P/VC de los bancos y el P/OCF de las inmobiliarias)
 */
export function intrinsicValue(fin: any, stock: any, points: any[] | null | undefined, scenario: DcfScenarioId = "base", custom?: ModelDrivers, engineCustom?: EngineCustom | null): IntrinsicValue {
  const annual: any[] = fin?.annual ?? [], quarterly: any[] = fin?.quarterly ?? [];
  const dcf = runDcf(annual, quarterly, stock, scenario, custom);
  const symbol = String(stock?.symbol ?? "").toUpperCase();
  const cal = dcf.calibration;
  // Los supuestos propios del DCF solo lo mueven a él; los demás métodos se quedan en su caso base
  const s: EngineScenario = scenario === "custom" ? "base" : scenario;
  let engines: EnginesView | null = null;
  const done = (methods: ValueMethod[]): IntrinsicValue => {
    const ok = methods.map((m) => m.value).filter((v): v is number => v !== null);
    return { value: ok.length >= MIN_METHODS ? ok.reduce((x, y) => x + y, 0) / ok.length : null, low: ok.length ? Math.min(...ok) : null, high: ok.length ? Math.max(...ok) : null, used: ok.length, methods, dcf, engines };
  };
  const out = (id: ValueMethodId, skip: SkipReason, v: Record<string, number> = {}): ValueMethod => ({ id, value: null, skip, v });
  const put = (id: ValueMethodId, value: number, v: Record<string, number>, group?: string): ValueMethod => (value > 0 && Number.isFinite(value) ? { id, value, v, group } : out(id, "no_eps"));

  const mDcf: ValueMethod = dcf.block ? out("dcf", dcf.block) : { id: "dcf", value: dcf.valuation!.fairValuePerShare, v: { growth: dcf.assumptions!.revenueGrowthRate, rate: dcf.assumptions!.discountRateWacc } };
  // Los tres escenarios promedian los mismos métodos, los que sirven en el base: si no, uno que entra o sale podría dejar
  // el bajista por encima. Un DCF que en el bajista se queda sin valor cuenta como 0.
  if (s !== "base") {
    const base = runDcf(annual, quarterly, stock, "base").block;
    if (base && mDcf.value !== null) { mDcf.value = null; mDcf.skip = base; }
    else if (!base && mDcf.value === null) { mDcf.value = 0; delete mDcf.skip; }
  }
  if (!cal || dcf.block === "foreign" || dcf.block === "no_data" || dcf.block === "no_shares") return done([mDcf]);

  const reit = cal.kind === "reit";
  const isBank = isBankOf(symbol, stock, annual, quarterly);
  const raw = buildBogleInputs(symbol, stock, fin, null, cal.kind);
  const { inputs, cycle } = adjustInputs(raw, fin, cal, isBank);
  const eps = inputs.epsBase;
  const fwd0 = num(stock?.forwardEps), fwd = fwd0 === null ? null : fwd0 * cycle;
  const thin = eps !== null && eps > 0 && fwd !== null && eps < fwd * 0.25;
  // Gana dinero en 12 meses por un ingreso puntual, pero su negocio pierde en los dos últimos trimestres (Lakefront)
  const oneOff = (eps === 0 && (raw.epsTTM ?? 0) > 0) || eps !== null && eps > 0 && !isBank && !reit && (dcf.block === "past_losses" || dcf.block === "no_profit") && [0, 1].every((i) => (num(quarterly[i]?.operatingIncome) ?? 0) < 0 && (num(quarterly[i]?.dilutedEPS) ?? 0) < eps * 0.05);
  const hasEps = eps !== null && eps > 0 && !thin && !oneOff;
  const norm = eps !== null && raw.epsTTM && Math.abs(eps / raw.epsTTM - 1) > 0.02 ? 1 : 0; // no es el de los últimos 12 meses
  const noEps: SkipReason = thin ? "thin_eps" : oneOff ? "one_off_eps" : "no_eps";
  const g = inputs.epsGrowthModel;
  const ke = clamp(cal.costOfEquity, MIN_COST_OF_EQUITY, 14) / 100;
  const list = Array.isArray(points) ? points : [];
  const last = (k: string) => num([...list].reverse().find((p) => num(p?.[k]) !== null)?.[k]);
  const ownPe = inputs.peMedianHist;

  // --- Su múltiplo habitual
  let mHistory: ValueMethod;
  if (reit) {
    const stats = list.length ? multipleStats(list, "pocf", "10Y") : null, cash = last("ocfps");
    mHistory = !stats || cash === null ? out("history", "no_history") : cash <= 0 ? out("history", "no_cash")
      : put("history", cash * multipleIn(stats.median, s), { multiple: multipleIn(stats.median, s), base: cash, cash: 1 });
  } else {
    const m = ownPe === null ? null : multipleIn(Math.min(ownPe, MAX_PE), s);
    mHistory = !hasEps ? out("history", noEps) : m === null ? out("history", "no_history")
      : put("history", eps * m, { multiple: m, base: eps, norm, ...(ownPe! > MAX_PE ? { raw: ownPe! } : {}) });
  }

  // --- Comparables
  let mPeers: ValueMethod;
  const peerPe = reit ? null : peersOf(symbol, "forward_pe", isBank);
  if (reit) {
    const p = peersOf(symbol, "ev_ebitda", false), e = ebitda(quarterly, annual);
    const m = p && multipleIn(p.multiple, s);
    const value = p && e !== null ? (e * m! - cal.totalDebt + cal.totalCash - cal.minorityInterest) / cal.dilutedShares : null;
    mPeers = !p ? out("peers", "no_peers") : value === null ? out("peers", "no_eps") : !(value > 0) ? (s === "bear" && value + (e! * (p.multiple - m!)) / cal.dilutedShares > 0 ? { id: "peers", value: 0, v: { multiple: m!, base: e!, n: p.n, near: p.near, ev: 1 }, group: p.group } : out("peers", "debt_exceeds")) : put("peers", value, { multiple: m!, base: e!, n: p.n, near: p.near, ev: 1 }, p.group);
  } else {
    const m = peerPe && multipleIn(peerPe.multiple, s);
    mPeers = !peerPe ? out("peers", "no_peers") : fwd === null || fwd <= 0 ? out("peers", "no_forward") : put("peers", fwd * m!, { multiple: m!, base: fwd, n: peerPe.n, near: peerPe.near, norm: cycle < 0.98 ? 1 : 0 }, peerPe.group);
  }

  const d0 = num(stock?.dividendRate) ?? 0;

  // --- Motores de retorno (bogleEngine.ts): el precio justo del escenario. Se calculan siempre que haya beneficio, para
  // enseñar la rentabilidad esperada, aunque su precio justo no cuente en la media.
  if (inputs.price !== null && inputs.price > 0 && eps !== null && eps > 0 && g !== null) {
    const hurdle0 = defaultHurdle(inputs.beta), e = engineCustom, pe = defaultExitMultiples(inputs), k = e?.exit ?? 1;
    const result = computeBogle({ ...inputs, valid: true }, { horizon: e?.years ?? ENGINES_YEARS, hurdle: e?.hurdle ?? hurdle0, growth: e?.growth, peExitBear: pe.bear * k, peExitBase: pe.base * k, peExitBull: pe.bull * k });
    if (result) engines = { result, hurdle0, scenario: s, custom: e ?? null };
  }
  let mEngines: ValueMethod;
  if (reit) mEngines = out("engines", "reit_eps");
  else if (!hasEps) mEngines = out("engines", noEps);
  else if (g === null) mEngines = out("engines", "no_growth");
  // Sin su PER de siempre saldría a vender al de hoy: la cifra sería el propio precio
  else if (ownPe === null) mEngines = out("engines", "no_history");
  else if (!engines) mEngines = out("engines", "no_data");
  else {
    const r = engines.result, sc = r[engines.scenario];
    mEngines = put("engines", sc.P_star, { growth: r.g, base: sc.EPS_H, multiple: sc.peExit, rate: r.r * 100, today: inputs.pe0!, usual: ownPe, years: r.H });
  }
  if (engines && mEngines.skip) engines.skip = mEngines.skip;

  // --- Dividendos
  let mDividends: ValueMethod;
  if (!(d0 > 0)) mDividends = out("dividends", "no_dividend");
  else {
    // Lo que gana de verdad por acción: en una inmobiliaria, su caja
    const earns = reit ? last("ocfps") : hasEps ? eps : null;
    const payout = earns !== null && earns > 0 ? d0 / earns : null;
    if (payout === null) mDividends = out("dividends", noEps);
    else if (payout < 0.4) mDividends = out("dividends", "low_payout", { payout: payout * 100 });
    else if (payout > 1) mDividends = out("dividends", "high_payout", { payout: payout * 100 });
    else {
      const g0 = reit ? Math.min(cal.growthNormalized, 6) : (g ?? cal.growthNormalized);
      const gs = clamp(growthIn(clamp(g0, 0, 12), s), -5, 14) / 100;
      const gT = Math.min(cal.terminalGrowth / 100, ke - 0.03);
      // Al madurar crece menos y puede repartir más: todo menos lo que necesita para crecer a gT
      const roe = clamp((cal.roic ?? 0) / 100, ke, 0.4);
      const mature = Math.max(payout, reit ? payout : Math.min(0.85, 1 - gT / ((ke + roe) / 2)));
      let d = d0, e = d0 / payout, pv = 0;
      for (let t = 1; t <= 10; t++) {
        const gt = t <= 5 ? gs : gs + ((gT - gs) * (t - 5)) / 5;
        e *= 1 + gt;
        d = e * (t <= 5 ? payout : payout + ((mature - payout) * (t - 5)) / 5);
        pv += d / Math.pow(1 + ke, t - 0.5);
      }
      pv += (e * (1 + gT) * mature) / (ke - gT) / Math.pow(1 + ke, 9.5);
      mDividends = put("dividends", pv, { base: d0, payout: payout * 100, growth: gs * 100, rate: ke * 100, cash: reit ? 1 : 0 });
    }
  }

  const methods = [mDcf, mHistory, mPeers, mEngines, mDividends];
  // --- Valor contable
  if (isBank) {
    const stats = list.length ? multipleStats(list, "pb", "10Y") : null, bv = last("bvps");
    methods.splice(2, 0, !stats || bv === null || bv <= 0 ? out("book", "no_book") : put("book", bv * multipleIn(stats.median, s), { multiple: multipleIn(stats.median, s), base: bv }));
  }
  return done(methods);
}
