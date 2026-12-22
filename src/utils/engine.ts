/**
 * engine.ts — Sector-relative factor scoring (Growth/Quality/Stability/Valuation)
 * Puro: corre igual en el navegador y en el Worker, sin red. Metodología en AGENTS.md §13.
 */

import { TICKER_CLASSIFICATION } from "../data/tickerClassification";
import { computeScoreMetrics, gicsSector, type ScoreFlags, type ScoreMetric } from "./scoreMetrics";
import { getAllBenchmarks, getBenchmark } from "./scoreBenchmarks";

export type Metric = ScoreMetric;

export type Factor = "growth" | "quality" | "stability" | "valuation";
/** Solo queda la salud; "balanced" es su nombre histórico en las vistas. */
export type StrategyId = "balanced";

/** direction: "up" => raw alto mejor ; "down" => raw bajo mejor (multiplos) */
export const METRICS: Record<Metric, "up" | "down"> = {
  revenue_cagr: "up", eps_cagr: "up", fcf_cagr: "up",
  roic: "up", gross_margin: "up", operating_margin: "up", fcf_margin: "up",
  beta: "down", rev_downside: "down", margin_downside: "down", interest_cov: "up",
  trailing_pe: "down", forward_pe: "down", ev_ebitda: "down", fcf_yield: "up",
};

export const FACTOR_METRICS: Record<Factor, Partial<Record<Metric, number>>> = {
  growth:    { revenue_cagr: 0.35, eps_cagr: 0.40, fcf_cagr: 0.25 },
  quality:   { roic: 0.40, gross_margin: 0.10, operating_margin: 0.30, fcf_margin: 0.20 },
  stability: { beta: 0.30, rev_downside: 0.25, margin_downside: 0.25, interest_cov: 0.20 },
  valuation: { trailing_pe: 0.25, forward_pe: 0.25, ev_ebitda: 0.30, fcf_yield: 0.20 },
};

/**
 * Peso de cada factor en la salud. La valoración es una nota aparte (peso 0): una acción barata no es
 * una empresa sana. De 2019 a 2025, las del quintil más barato vieron caer su beneficio operativo más
 * del 30 % en los 12 meses siguientes unas tres veces más a menudo que las del más caro.
 */
export const HEALTH_WEIGHTS: Record<Factor, number> = { growth: 0.2, quality: 0.4, stability: 0.4, valuation: 0 };

/** Freno por deuda: score máximo si la deuda neta o la cobertura de intereses pasan del límite. */
export const DEBT_CAP = 49;
const DEBT_LIMITS: Record<string, { leverage: number; coverage: number | null }> = {
  default: { leverage: 5, coverage: 2 },
  // Ingresos regulados o alquileres a largo plazo: trabajan con más deuda
  Utilities: { leverage: 7.5, coverage: 1.5 },
  // Sin cobertura: la amortización de los edificios hunde el EBIT de un REIT solvente (Realty Income)
  "Real Estate": { leverage: 8, coverage: null },
};

export const MIN_SECTOR_N = 6;
const HI = 65, LO = 40, VHI = 75; // umbrales de tipificacion (tunables)

export type RawFeatures = { symbol: string; name: string; sector: string }
  & Partial<Record<Metric, number | null>> & ScoreFlags & Record<string, any>;

export interface ScoredRow {
  symbol: string; name: string; sector: string;
  sub: Record<Metric, number | null>;
  raw: RawFeatures;
  factors: Record<Factor, number | null>;
  scores: Record<StrategyId, number | null>;
  archetype: string;
  type: string;
  valuationMethod: string;
  note: string;
  /** Límite de deuda que supera (el score no puede pasar de DEBT_CAP), o null. */
  debtBrake: DebtBrake | null;
}

/** Solo lleva las cifras que pasan su límite. */
export interface DebtBrake { netDebtEbitda: number | null; interestCov: number | null; limits: { leverage: number; coverage: number | null } }

// ---------- helpers de normalizacion -----------------------------------------
const isNum = (x: unknown): x is number => typeof x === "number" && isFinite(x);

/** Valor de una métrica para ordenar: las de `worst` (pérdidas) entran como el peor posible. */
const rankValue = (r: RawFeatures, m: Metric): number | null =>
  r.worst?.includes(m) ? (METRICS[m] === "up" ? -Infinity : Infinity) : isNum(r[m]) ? (r[m] as number) : null;

/**
 * Percentil 0..100 (rango medio en los empates) de una empresa entre sus comparables, según la dirección
 * de la métrica. Percentil y no z-score: varias métricas son muy asimétricas (PER, cobertura) y con la
 * media la empresa del medio no salía en 50.
 */
function percentile(v: number | null, peers: (number | null)[], self: number | undefined, m: Metric): number | null {
  if (v === null) return null;
  let n = 1, below = 0, equal = 1;
  for (let i = 0; i < peers.length; i++) {
    const x = peers[i];
    if (x === null || i === self) continue;
    n++;
    if (x < v) below++;
    else if (x === v) equal++;
  }
  if (n < 3) return null;
  const pr = ((below + equal / 2) / n) * 100;
  return METRICS[m] === "down" ? 100 - pr : pr;
}

/** Sector GICS de un nombre de sector o subindustria; "Unknown" si no se reconoce (se compara con todo el mercado). */
export function normalizeSectorName(sector: string): string {
  return gicsSector(sector) ?? "Unknown";
}

/** Grupo con el que se compara: el sector GICS y, en Financials, los que prestan o aseguran aparte del resto. */
const peerGroup = (sector: string | null | undefined, balanceSheetFin?: boolean): string => {
  const s = normalizeSectorName(sector || "");
  return s === "Financials" && balanceSheetFin ? "Financials (balance)" : s;
};

/** Límite de deuda superado, o null. No se aplica a bancos y aseguradoras ni sin datos. */
export function debtBrakeOf(r: RawFeatures): DebtBrake | null {
  if (r.balanceSheetFin) return null;
  const lim = DEBT_LIMITS[normalizeSectorName(r.sector)] ?? DEBT_LIMITS.default;
  const lev = isNum(r.netDebtEbitda) && r.netDebtEbitda > lim.leverage ? r.netDebtEbitda : null;
  const cov = lim.coverage !== null && isNum(r.interest_cov) && r.interest_cov < lim.coverage && !r.netCash ? r.interest_cov : null;
  return lev === null && cov === null ? null : { netDebtEbitda: lev, interestCov: cov, limits: lim };
}

// ---------- buildScores: percentiles dentro del sector -------------------------
export function buildScores(rows: RawFeatures[]): ScoredRow[] {
  if (!rows || rows.length === 0) return [];
  const groups = new Map<string, RawFeatures[]>();
  rows.forEach((r) => {
    const g = peerGroup(r.sector, r.balanceSheetFin);
    groups.set(g, [...(groups.get(g) ?? []), r]);
  });

  const subs = new Map<Metric, Map<string, number | null>>();
  (Object.keys(METRICS) as Metric[]).forEach((m) => subs.set(m, new Map()));

  // Solo las empresas del universo sirven de comparables: las que alguien consulta suelta (empresas
  // pequeñas, extranjeras) no deben mover el score de las demás
  const bench = getAllBenchmarks().filter((b) => b.peer !== false);
  const benchGroups = new Map<string, typeof bench>();
  bench.forEach((b) => {
    const g = peerGroup(b.sector, b.flags?.balanceSheetFin);
    benchGroups.set(g, [...(benchGroups.get(g) ?? []), b]);
  });

  for (const [g, group] of groups) {
    // Con menos de MIN_SECTOR_N comparables, todo el mercado
    const same = benchGroups.get(g) ?? [];
    const peers = same.length >= MIN_SECTOR_N ? same : bench;
    const universe: RawFeatures[] = peers.map((b) => ({ symbol: b.symbol.toUpperCase(), name: b.symbol, sector: b.sector || g, ...b.metrics, ...(b.flags || {}) }));
    // Cada empresa se mide frente a los comparables (sin ella misma), no frente a las demás de la lista
    const index = new Map(universe.map((u, i) => [u.symbol, i]));
    for (const [m, acc] of subs) {
      const values = universe.map((u) => rankValue(u, m));
      for (const r of group) acc.set(r.symbol, percentile(rankValue(r, m), values, index.get(r.symbol.toUpperCase()), m));
    }
  }

  return rows.map((r) => {
    const sub = {} as Record<Metric, number | null>;
    for (const [m, acc] of subs) {
      const v = acc.get(r.symbol) ?? null;
      sub[m] = v === null ? null : +v.toFixed(1);
    }

    const factors = {} as Record<Factor, number | null>;
    for (const f of Object.keys(FACTOR_METRICS) as Factor[]) {
      let num = 0, den = 0;
      for (const [m, w] of Object.entries(FACTOR_METRICS[f]) as [Metric, number][]) {
        const v = sub[m];
        if (isNum(v)) { num += v * w; den += w; }
      }
      factors[f] = den > 0 ? +(num / den).toFixed(1) : null;
    }

    // Salud: con un solo factor no hay nota
    let num = 0, den = 0, n = 0;
    for (const [f, w] of Object.entries(HEALTH_WEIGHTS) as [Factor, number][]) {
      const v = factors[f];
      if (w > 0 && isNum(v)) { num += v * w; den += w; n++; }
    }
    const debtBrake = debtBrakeOf(r);
    let health = n >= 2 ? num / den : null;
    if (health !== null && debtBrake) health = Math.min(health, DEBT_CAP);
    const scores = { balanced: health === null ? null : +health.toFixed(1) } as Record<StrategyId, number | null>;

    const { archetype, note } = typify(factors.growth, factors.quality, factors.stability, factors.valuation);
    const { type, valuationMethod } = determineType(r, factors);
    return { symbol: r.symbol, name: r.name, sector: r.sector, sub, raw: r, factors, scores, archetype, note, type, valuationMethod, debtBrake };
  });
}

// ---------- explicación del score ---------------------------------------------
export interface MetricExplanation {
  metric: Metric;
  value: number | null;
  /** Sin cifra porque hay pérdidas: cuenta como la peor del grupo. */
  loss: boolean;
  /** 0-100 dentro del grupo; null = no cuenta. */
  score: number | null;
  /** Peso real en el factor (0-1), repartido el de las métricas sin dato. */
  weight: number;
  /** Mediana de las comparables (null si es una pérdida o no hay dato). */
  median: number | null;
  /** Comparables con dato, a cuántas supera y con cuántas empata. */
  of: number; beats: number; ties: number;
}
export interface ScoreExplanation {
  /** Sector GICS, "Financials (balance)" o null si se compara con todo el mercado. */
  group: string | null;
  peers: number;
  factors: Record<Factor, MetricExplanation[]>;
  /** Salud antes del freno por deuda. */
  uncapped: number | null;
}

/** De dónde sale cada nota de `row`, con las mismas comparables que buildScores. */
export function explainScore(row: ScoredRow): ScoreExplanation {
  const r = row.raw;
  const bench = getAllBenchmarks().filter((b) => b.peer !== false);
  const g = peerGroup(row.sector, r.balanceSheetFin);
  const same = bench.filter((b) => peerGroup(b.sector, b.flags?.balanceSheetFin) === g);
  const own = same.length >= MIN_SECTOR_N;
  const others = (own ? same : bench)
    .filter((b) => b.symbol.toUpperCase() !== r.symbol.toUpperCase())
    .map((b) => ({ symbol: b.symbol, name: b.symbol, sector: b.sector || g, ...b.metrics, ...(b.flags || {}) }) as RawFeatures);

  const factors = {} as ScoreExplanation["factors"];
  for (const f of Object.keys(FACTOR_METRICS) as Factor[]) {
    const entries = Object.entries(FACTOR_METRICS[f]) as [Metric, number][];
    const total = entries.reduce((a, [m, w]) => a + (isNum(row.sub[m]) ? w : 0), 0);
    factors[f] = entries.map(([m, w]) => {
      const score = isNum(row.sub[m]) ? row.sub[m] : null;
      const v = rankValue(r, m);
      const xs = others.map((o) => rankValue(o, m)).filter((x): x is number => x !== null).sort((a, b) => a - b);
      const k = Math.floor(xs.length / 2);
      const mid = !xs.length ? null : xs.length % 2 ? xs[k] : (xs[k - 1] + xs[k]) / 2;
      return {
        metric: m,
        value: isNum(r[m]) ? (r[m] as number) : null,
        loss: !!r.worst?.includes(m),
        score,
        weight: score !== null && total > 0 ? w / total : 0,
        median: isNum(mid) ? mid : null,
        of: xs.length,
        beats: v === null ? 0 : xs.filter((x) => (METRICS[m] === "up" ? x < v : x > v)).length,
        ties: v === null ? 0 : xs.filter((x) => x === v).length,
      };
    }).sort((a, b) => b.weight - a.weight);
  }

  let num = 0, den = 0;
  for (const [f, w] of Object.entries(HEALTH_WEIGHTS) as [Factor, number][]) {
    const v = row.factors[f];
    if (w > 0 && isNum(v)) { num += v * w; den += w; }
  }
  return { group: own ? g : null, peers: others.length, factors, uncapped: den > 0 ? num / den : null };
}

// ---------- tipificacion ------------------------------------------------------
export function typify(
  G: number | null, Q: number | null, S: number | null, V: number | null,
): { archetype: string;
  type: string;
  valuationMethod: string; note: string } {
  const g = G ?? 50, q = Q ?? 50, s = S ?? 50, v = V ?? 50;
  if (q >= HI && v >= HI) return { archetype: "Wonderful Co. @ Fair Price", type: "Calidad / Valor", valuationMethod: "DCF / Múltiplos", note: "calidad alta y barata: el sweet spot tipo Buffett" };
  if (q >= HI && g >= LO && v < HI) return { archetype: "High-Quality Compounder", type: "Calidad", valuationMethod: "DCF / ROIC", note: "negocio excelente que cotiza con prima; pagas calidad" };
  if (g >= VHI && v < LO) return { archetype: "Hyper-Growth / Story", type: "Crecimiento", valuationMethod: "EV/Ventas", note: "crecimiento muy alto, valuacion exigente" };
  if (g >= HI && v >= LO && q >= LO) return { archetype: "GARP", type: "GARP", valuationMethod: "PEG / P/E", note: "crecimiento bueno a precio razonable con calidad decente" };
  if (s >= HI && g < LO && q >= LO) return { archetype: "Defensive / Bond-Proxy", type: "Defensivo", valuationMethod: "Dividend Yield", note: "estable y predecible, poco crecimiento" };
  if (v >= HI && q >= LO) return { archetype: "Deep Value", type: "Valor Profundo", valuationMethod: "P/E / EV/EBITDA", note: "barata con calidad aceptable; mean-reversion play" };
  if (v >= HI && q < LO) return { archetype: "Value Trap", type: "Trampa de Valor", valuationMethod: "P/E", note: "barata por una razon: calidad debil" };
  if (s < LO && q >= LO && v >= LO) return { archetype: "Cyclical / Volatile", type: "Cíclico", valuationMethod: "P/B / EV/EBITDA", note: "earnings ciclicos; el score oscila con el ciclo" };
  if (g >= HI && q < LO) return { archetype: "Speculative / Story", type: "Especulativo", valuationMethod: "EV/Ventas", note: "crece pero sin calidad/rentabilidad probada" };
  if (q < LO && s < LO) return { archetype: "Distressed / Falling Knife", type: "Riesgo Elevado", valuationMethod: "Valor de Liquidación", note: "calidad y estabilidad bajas: alto riesgo" };
  return { archetype: "Solid but Unremarkable", type: "Promedio", valuationMethod: "P/E Relativo", note: "perfil promedio sin un factor dominante" };
}

/** Subindustria de la clasificación fija (o null). */
export const subsectorOf = (symbol: string): string | null => {
  const t = symbol.toUpperCase();
  return (TICKER_CLASSIFICATION[t] || TICKER_CLASSIFICATION[t.replace("-", ".")])?.subsector ?? null;
};

// ---------- métricas reales ---------------------------------------------------
/**
 * Métricas de una empresa que no está en la referencia, con sus estados financieros (misma definición
 * que la del servidor, scoreMetrics.ts) y los múltiplos de su cotización. Las de la referencia no se
 * tocan: lo que allí falta es a propósito (deuda desconocida, bancos) y así el score es el mismo en
 * todas las vistas.
 */
export function completeFeatures(
  raw: RawFeatures,
  fin?: { annual?: any[]; quarterly?: any[]; [key: string]: any } | null,
  quote?: { pe?: number | null; fwdPe?: number | null; evEbitda?: number | null } | null
): RawFeatures {
  if (getBenchmark(raw.symbol)) return raw;
  const out: RawFeatures = { ...raw };
  if (fin) {
    const annual = Array.isArray(fin.annualAll) && fin.annualAll.length ? fin.annualAll : fin.annual;
    const quarterly = Array.isArray(fin.quarterlyAll) && fin.quarterlyAll.length ? fin.quarterlyAll : fin.quarterly;
    const { metrics, flags } = computeScoreMetrics(annual, quarterly, {
      trailingPE: fin.trailingPE ?? fin.stockData?.trailingPE ?? null,
      forwardPE: fin.forwardPE ?? fin.stockData?.forwardPE ?? null,
      price: fin.currentPrice ?? fin.stockData?.price ?? null,
      marketCap: fin.marketCap ?? fin.stockData?.marketCap ?? null,
      beta: fin.beta ?? fin.stockData?.beta ?? null,
      sector: raw.sector || null,
      subsector: subsectorOf(raw.symbol),
    });
    Object.assign(out, metrics, flags);
  }
  const pos = (v: number | null | undefined) => (isNum(v) && v > 0 ? v : null);
  out.trailing_pe ??= pos(quote?.pe);
  out.forward_pe ??= pos(quote?.fwdPe);
  if (!out.balanceSheetFin) out.ev_ebitda ??= pos(quote?.evEbitda);
  return out;
}

/** Métricas de la empresa en la referencia (datos reales) o vacías. Nunca valores inventados. */
export function getRawFeatures(symbol: string, name: string, sector: string): RawFeatures {
  const ticker = symbol.toUpperCase();
  const b = getBenchmark(ticker);
  if (b) return { symbol: ticker, name, sector: sector || b.sector || "", ...b.metrics, ...(b.flags || {}) };
  return { symbol: ticker, name, sector };
}

// ---------- tipificacion de tipo y metodo -------------------------------------------
export function determineType(r: RawFeatures, factors: Record<Factor, number | null>): { type: string; valuationMethod: string } {
  const g = factors.growth ?? 0;
  const q = factors.quality ?? 0;
  const s = factors.stability ?? 0;
  
  // Sector GICS normalizado (la clasificación trae a veces la subindustria)
  const sec = normalizeSectorName(r.sector || "");
  const isFinancial = sec === "Financials";
  const isUtilityOrRealEstate = sec === "Utilities" || sec === "Real Estate";
  const commodityExposure = sec === "Energy" || sec === "Materials";
  
  const negativeFcf = r.negativeFcf ?? false;
  const heavyDilution = r.shareDilution3y != null && r.shareDilution3y > 5;
  const revenueDecline = r.revenueDecline ?? false;
  const capexRatio = r.capexRatio ?? 0;
  const revenueCagr3y = r.revenue_cagr ?? 0;
  const earningsVolatility = r.earningsVolatility ?? 0;
  // El tipo depende del crecimiento real (CAGR a 3 años), no del score de Growth, que es relativo al
  // sector: un 77 entre empresas de consumo básico no es "hipercrecimiento". Sin datos, el score.
  const revG = r.revenue_cagr;
  const epsG = r.eps_cagr;
  const hyper = revG != null ? revG >= 20 : g >= 75;
  const growing = revG != null ? revG >= 8 || (epsG != null && epsG >= 12) : g >= 50;
  const someGrowth = revG != null ? revG >= 5 : g >= 40;

  if (isFinancial) return { type: "Financial / Fintech", valuationMethod: "P/B + Earnings Power" };

  if (revenueDecline && r.marginsImproving && r.epsRevisionPositive) 
    return { type: "Turnaround", valuationMethod: "Normalized DCF + Sum of Parts" };

  // Speculative: Negative FCF + Dilution or Low Stability
  if (negativeFcf && (heavyDilution || s < 40)) 
    return { type: "Speculative", valuationMethod: "Revenue Multiple + Scenario Analysis" };

  // Utilities / Heavy Infrastructure
  if (isUtilityOrRealEstate || (capexRatio > 20 && revenueCagr3y < 10 && !commodityExposure)) 
    return { type: "Infrastructure / Utility", valuationMethod: "EV/EBITDA + FCF" };

  // Cyclicals - pure commodity plays
  if (commodityExposure) 
    return { type: "Cyclical", valuationMethod: "Normalized Earnings + EV/EBITDA" };

  // Top Tier Growth
  if (hyper && !negativeFcf) 
    return { type: "Hypergrowth", valuationMethod: "DCF + PEG + Revenue Multiple" };
  
  if (growing && q >= 50 && !negativeFcf) 
    return { type: "Growth Compounder", valuationMethod: "DCF + PEG" };

  // Top Tier Quality / Stalwarts
  if (q >= 60 && s >= 60 && !negativeFcf) 
    return { type: "Mature Compounder", valuationMethod: "DCF + Dividend Discount" };
  
  if (someGrowth && q >= 40 && !negativeFcf) 
    return { type: "Growth Compounder", valuationMethod: "DCF + PEG" };
  
  if (s >= 50 && !negativeFcf) 
    return { type: "Mature Compounder", valuationMethod: "DCF + Dividend Discount" };

  // Secondary Cyclical check (Volatile earnings but not top tier compounders)
  if (earningsVolatility > 0.35) 
    return { type: "Cyclical", valuationMethod: "Normalized Earnings + EV/EBITDA" };
    
  if (negativeFcf) 
    return { type: "Speculative", valuationMethod: "Revenue Multiple + Scenario Analysis" };
    
  if (someGrowth)
    return { type: "Growth Compounder", valuationMethod: "DCF + PEG" };
    
  return { type: "Mature Compounder", valuationMethod: "DCF + Dividend Discount" };
}
