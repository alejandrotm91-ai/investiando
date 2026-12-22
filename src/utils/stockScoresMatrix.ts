import { SP500_SECTORS_TOP20 } from "../data/sp500Sectors";
import { SUPERINVESTORS } from "../superinvestors";
import { 
  buildScores, 
  getRawFeatures, 
  completeFeatures, 
  normalizeSectorName, 
  type DebtBrake,
  type ScoredRow
} from "./engine";
import { scoreStyle, type ScoreGrade } from "./scoreScale";
import { TICKER_CLASSIFICATION } from "../data/tickerClassification";
import { getScoreBenchmarkVersion } from "./scoreBenchmarks";

export interface UnifiedStockScore {
  symbol: string;
  name: string;
  sector: string;
  sector_es?: string;
  score: number; // 0-100
  grade: ScoreGrade;
  labelEN: string;
  labelES: string;
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
  colorHex: string;
  factors: {
    growth: number;
    quality: number;
    stability: number;
    valuation: number;
  };
  strategyScores: { balanced: number };
  /** El score está limitado por la deuda (engine.ts, debtBrakeOf) */
  debtBrake?: DebtBrake | null;
  archetype: string;
  type: string;
  valuationMethod: string;
  note: string;
  subscores?: Record<string, number | null>;
  /** Sin datos reales para ningún factor (los factores muestran 50 por defecto y no cuentan en agregados) */
  dataMissing?: boolean;
}

/** Nota, texto y colores del score (scoreScale.ts) con los nombres que usan las vistas. */
export function getScoreStyleConfig(score: number) {
  const c = scoreStyle(score);
  return { grade: c.grade, labelEN: c.EN, labelES: c.ES, badgeBg: c.bg, badgeBorder: c.border, badgeText: c.text, colorHex: c.hex };
}

export function normalizeTicker(sym: string): string {
  if (!sym) return "";
  let clean = sym.trim().toUpperCase();
  if (clean === "BRK.B") clean = "BRK-B";
  if (clean === "BF.B") clean = "BF-B";
  return clean;
}

export function getSectorForTicker(ticker: string, fallbackSector?: string): string {
  const norm = normalizeTicker(ticker);
  if (TICKER_CLASSIFICATION[norm]) {
    return TICKER_CLASSIFICATION[norm].sector;
  }
  const altKey = norm.replace("-", ".");
  if (TICKER_CLASSIFICATION[altKey]) {
    return TICKER_CLASSIFICATION[altKey].sector;
  }
  if (fallbackSector) {
    return normalizeSectorName(fallbackSector);
  }
  // Search in S&P 500 sectors
  for (const [sectorName, sectorData] of Object.entries(SP500_SECTORS_TOP20)) {
    if (sectorData.tickers.some((t) => normalizeTicker(t.symbol) === norm || t.symbol === norm)) {
      return sectorName;
    }
  }
  return "Unknown";
}

/** In-memory Master Scores Matrix Map (Singleton) */
const MATRIX_STORE = new Map<string, UnifiedStockScore>();

// ---------- ETF y fondos: score mirando a través de su cartera ----------------------------------
// Score de salud de un fondo = media ponderada del de las empresas que contiene (cada una comparada con
// su sector), con sus cuatro factores igual. Lo calcula /api/etf (src/worker/etf.ts) y lo registra
// utils/etf.ts al cargar el fondo; no se borra al cambiar la referencia (se vuelve a pedir en cada sesión).
export const FUND_TYPE = "ETF / Fund";
const FUND_STORE = new Map<string, UnifiedStockScore>();

export function registerFundScore(
  ticker: string,
  name: string,
  lt: { healthScore: number | null; factors: { growth: number | null; quality: number | null; stability: number | null; valuation: number | null }; coveragePct?: number | null }
): boolean {
  if (typeof lt.healthScore !== "number" || !Number.isFinite(lt.healthScore)) return false;
  const norm = normalizeTicker(ticker);
  const score = Math.round(lt.healthScore);
  const prev = FUND_STORE.get(norm);
  if (prev && prev.score === score) return false;
  const cfg = getScoreStyleConfig(score);
  const f = (v: number | null) => Math.round(v ?? 50);
  FUND_STORE.set(norm, {
    symbol: norm,
    name,
    sector: "Funds",
    sector_es: "Fondos y ETF",
    score,
    grade: cfg.grade,
    labelEN: cfg.labelEN,
    labelES: cfg.labelES,
    badgeBg: cfg.badgeBg,
    badgeBorder: cfg.badgeBorder,
    badgeText: cfg.badgeText,
    colorHex: cfg.colorHex,
    factors: { growth: f(lt.factors.growth), quality: f(lt.factors.quality), stability: f(lt.factors.stability), valuation: f(lt.factors.valuation) },
    strategyScores: { balanced: score },
    archetype: "Fund (look-through)",
    type: FUND_TYPE,
    valuationMethod: "Look-through P/E",
    note: `Media ponderada del score de sus empresas (cubre el ${Math.round(lt.coveragePct ?? 0)} % del fondo)`,
    dataMissing: false,
  });
  return true;
}

/** Score de un fondo registrado (null si no es un fondo o aún no se ha cargado). */
export const getFundScore = (ticker: string): UnifiedStockScore | null => FUND_STORE.get(normalizeTicker(ticker)) ?? null;

/**
 * Score de una acción con todos sus datos (referencia + estados financieros + cotización), con las cifras
 * que necesita su explicación (ScoreExplain). Lo usan Stock Explorer, Holdings y Watchlist: misma nota en todas.
 * Fondos: la media de sus empresas, registrada al cargar el fondo (utils/etf.ts).
 */
export function scoreStockRow(ticker: string, name: string, sector: string, financials: any, quote?: any): ScoredRow {
  const symbol = ticker.toUpperCase();
  const raw = getRawFeatures(symbol, name, sector);
  const fund = getFundScore(symbol);
  if (fund) {
    return {
      symbol, name, sector: "Funds", sub: {} as ScoredRow["sub"], raw,
      factors: fund.factors, scores: fund.strategyScores,
      archetype: fund.archetype, type: fund.type, valuationMethod: fund.valuationMethod, note: fund.note, debtBrake: null,
    };
  }
  return buildScores([completeFeatures(raw, financials, quote)])[0];
}

/** Map ScoredRow to UnifiedStockScore */
function mapRowToUnifiedScore(row: ScoredRow): UnifiedStockScore {
  const balancedScore = Math.round(row.scores.balanced ?? 50);
  const cfg = getScoreStyleConfig(balancedScore);

  const growth = Math.round(row.factors.growth ?? 50);
  const quality = Math.round(row.factors.quality ?? 50);
  const stability = Math.round(row.factors.stability ?? 50);
  const valuation = Math.round(row.factors.valuation ?? 50);

  const sectorClass = TICKER_CLASSIFICATION[normalizeTicker(row.symbol)] || TICKER_CLASSIFICATION[row.symbol];
  const dataMissing = row.scores.balanced === null;

  return {
    symbol: normalizeTicker(row.symbol),
    name: row.name || row.symbol,
    sector: row.sector,
    sector_es: sectorClass?.sector_es,
    score: balancedScore,
    grade: cfg.grade,
    labelEN: cfg.labelEN,
    labelES: cfg.labelES,
    badgeBg: cfg.badgeBg,
    badgeBorder: cfg.badgeBorder,
    badgeText: cfg.badgeText,
    colorHex: cfg.colorHex,
    factors: {
      growth,
      quality,
      stability,
      valuation,
    },
    strategyScores: { balanced: balancedScore },
    debtBrake: row.debtBrake,
    archetype: row.archetype,
    type: row.type,
    valuationMethod: row.valuationMethod,
    note: row.note,
    subscores: row.sub,
    dataMissing,
  };
}

/** La caché se vacía cuando cambia la referencia de datos reales (scoreBenchmarks) */
let matrixVersion = -1;
function syncMatrixVersion() {
  const v = getScoreBenchmarkVersion();
  if (v !== matrixVersion) {
    MATRIX_STORE.clear();
    matrixVersion = v;
  }
}

/**
 * Get the standardized, sector-normalized score for ANY stock.
 * Guaranteed to be 100% identical regardless of which tab or component calls it.
 */
export function getStockScore(
  ticker: string,
  fallbackSector?: string,
  customName?: string
): UnifiedStockScore {
  if (!ticker) {
    return createDefaultScore("UNKNOWN", "Unknown", "Technology");
  }

  syncMatrixVersion();
  const norm = normalizeTicker(ticker);
  const fund = FUND_STORE.get(norm);
  if (fund) return fund;
  if (MATRIX_STORE.has(norm)) {
    return MATRIX_STORE.get(norm)!;
  }
  const dotNorm = norm.replace("-", ".");
  if (MATRIX_STORE.has(dotNorm)) {
    return MATRIX_STORE.get(dotNorm)!;
  }

  // Not in matrix yet: dynamically evaluate against sector universe and cache
  const sector = getSectorForTicker(norm, fallbackSector);
  const name = customName || `${norm} Corporation`;
  const raw = getRawFeatures(norm, name, sector);

  const scoredList = buildScores([raw]);
  if (scoredList.length > 0) {
    const unified = mapRowToUnifiedScore(scoredList[0]);
    MATRIX_STORE.set(norm, unified);
    if (norm.includes("-")) {
      MATRIX_STORE.set(norm.replace("-", "."), unified);
    }
    return unified;
  }

  const def = createDefaultScore(norm, name, sector);
  MATRIX_STORE.set(norm, def);
  return def;
}

/** Default fallback if calculation is impossible */
function createDefaultScore(symbol: string, name: string, sector: string): UnifiedStockScore {
  const cfg = getScoreStyleConfig(50);
  return {
    symbol,
    name,
    sector,
    score: 50,
    grade: cfg.grade,
    labelEN: cfg.labelEN,
    labelES: cfg.labelES,
    badgeBg: cfg.badgeBg,
    badgeBorder: cfg.badgeBorder,
    badgeText: cfg.badgeText,
    colorHex: cfg.colorHex,
    factors: {
      growth: 50,
      quality: 55,
      stability: 55,
      valuation: 50,
    },
    strategyScores: { balanced: 50 },
    archetype: "Solid but Unremarkable",
    type: "Promedio / Equilibrado",
    valuationMethod: "DCF / Múltiplos",
    note: "Perfil promedio balanceado respecto a su sector",
  };
}

/** Update a single stock in the matrix with verified financial statements */
export function updateStockScoreWithFinancials(
  ticker: string,
  financials: { annual: any[]; quarterly: any[] }
): UnifiedStockScore {
  const norm = normalizeTicker(ticker);
  const current = getStockScore(norm);
  const sector = current.sector;
  
  let raw = getRawFeatures(norm, current.name, sector);
  raw = completeFeatures(raw, financials);

  const scoredList = buildScores([raw]);
  if (scoredList.length > 0) {
    const updated = mapRowToUnifiedScore(scoredList[0]);
    MATRIX_STORE.set(norm, updated);
    if (norm.includes("-")) {
      MATRIX_STORE.set(norm.replace("-", "."), updated);
    }
    return updated;
  }
  return current;
}

/** Batch lookup of stock scores */
export function getBatchStockScores(tickers: string[]): Record<string, UnifiedStockScore> {
  const result: Record<string, UnifiedStockScore> = {};
  tickers.forEach((t) => {
    const norm = normalizeTicker(t);
    result[norm] = getStockScore(norm);
    result[t.toUpperCase()] = result[norm];
  });
  return result;
}

/** Get the entire master scores matrix as a dictionary */
export function getAllStockScoresMatrix(): Record<string, UnifiedStockScore> {
  const result: Record<string, UnifiedStockScore> = {};
  MATRIX_STORE.forEach((val, key) => {
    result[key] = val;
  });
  return result;
}

/** Get all stock scores as a sorted array */
export function getAllStockScoresList(): UnifiedStockScore[] {
  const seen = new Set<string>();
  const list: UnifiedStockScore[] = [];
  MATRIX_STORE.forEach((score) => {
    if (!seen.has(score.symbol)) {
      seen.add(score.symbol);
      list.push(score);
    }
  });
  return list.sort((a, b) => b.score - a.score);
}

/**
 * Standardized portfolio score calculation using the unified Matrix.
 * Guarantees that any portfolio (User, Superinvestor, Watchlist, Summary, Holdings)
 * gets calculated consistently and reproducibly, taking financials into account when loaded.
 */
export function calculatePortfolioScoreFromMatrix(
  positions: Array<{
    ticker: string;
    weight?: number;
    mktValue?: number;
    shares?: number;
    price?: number;
    avgCost?: number;
    valueM?: number;
    isCash?: boolean;
    portfolioWeight?: number;
    pe?: number | null;
    fwdPe?: number | null;
    evEbitda?: number | null;
    name?: string;
  }>,
  financialsMap?: Record<string, any> | null
) {
  const stockPositions = positions.filter(
    (p) => !p.isCash && p.ticker && p.ticker.toUpperCase() !== "CASH" && p.ticker.toUpperCase() !== "USD"
  );

  if (stockPositions.length === 0) {
    return {
      score: 50,
      roundedScore: 50,
      grade: scoreStyle(50).grade,
      labelEN: scoreStyle(50).EN,
      labelES: scoreStyle(50).ES,
      dominantType: "Mature Compounder",
      factors: { growth: 50, quality: 50, stability: 50, valuation: 50 },
      drivers: [],
    };
  }

  let totalWeight = 0;
  let weightedScoreSum = 0;
  let weightedGrowth = 0;
  let weightedQuality = 0;
  let weightedStability = 0;
  let weightedValuation = 0;
  const typeWeights = new Map<string, number>();
  const drivers: Array<{ ticker: string; weight: number; score: number }> = [];

  stockPositions.forEach((pos) => {
    const sym = normalizeTicker(pos.ticker);
    const sector = getSectorForTicker(pos.ticker);
    const unified = getStockScore(sym, sector, pos.name);
    
    // Check if financials are provided
    const finData = financialsMap
      ? (financialsMap[pos.ticker] || financialsMap[sym] || financialsMap[pos.ticker.toUpperCase()])
      : null;

    let score = unified.strategyScores?.balanced ?? unified.score ?? 50;
    let growth = unified.factors?.growth ?? 50;
    let quality = unified.factors?.quality ?? 50;
    let stability = unified.factors?.stability ?? 50;
    let valuation = unified.factors?.valuation ?? 50;
    let dominantItemType = unified.type;
    let hasData = !unified.dataMissing;
    const isFund = unified.type === FUND_TYPE;

    // Fondos: su score mirando a través (sus estados no son los de una empresa)
    if (finData && !isFund) {
      let raw = { ...getRawFeatures(pos.ticker, pos.name || unified.name, sector) };
      raw = completeFeatures(raw, finData, pos);
      const scoredList = buildScores([raw]);
      if (scoredList && scoredList.length > 0) {
        hasData = scoredList[0].scores.balanced !== null;
        score = scoredList[0].scores?.balanced ?? score;
        growth = scoredList[0].factors?.growth ?? growth;
        quality = scoredList[0].factors?.quality ?? quality;
        stability = scoredList[0].factors?.stability ?? stability;
        valuation = scoredList[0].factors?.valuation ?? valuation;
        if (scoredList[0].type) {
          dominantItemType = scoredList[0].type;
        }
      }
    }

    // Sin datos reales: no cuenta en la media (antes entraba como 50)
    if (!hasData) return;

    const w =
      pos.portfolioWeight ??
      pos.weight ??
      pos.mktValue ??
      pos.valueM ??
      (pos.shares && pos.price ? pos.shares * pos.price : (pos.shares && pos.avgCost ? pos.shares * pos.avgCost : 1));

    totalWeight += w;
    weightedScoreSum += score * w;
    weightedGrowth += growth * w;
    weightedQuality += quality * w;
    weightedStability += stability * w;
    weightedValuation += valuation * w;

    if (dominantItemType) {
      typeWeights.set(dominantItemType, (typeWeights.get(dominantItemType) || 0) + w);
    }

    drivers.push({ ticker: sym, weight: w, score });
  });

  const finalScore = totalWeight > 0 ? (weightedScoreSum / totalWeight) : 50;
  const growth = totalWeight > 0 ? (weightedGrowth / totalWeight) : 50;
  const quality = totalWeight > 0 ? (weightedQuality / totalWeight) : 50;
  const stability = totalWeight > 0 ? (weightedStability / totalWeight) : 50;
  const valuation = totalWeight > 0 ? (weightedValuation / totalWeight) : 50;

  let dominantType = "Mature Compounder";
  let maxW = 0;
  typeWeights.forEach((w, type) => {
    if (w > maxW) {
      maxW = w;
      dominantType = type;
    }
  });

  const roundedScore = Math.round(finalScore);
  const cfg = getScoreStyleConfig(roundedScore);
  drivers.sort((a, b) => b.weight - a.weight);

  return {
    score: roundedScore,
    roundedScore,
    grade: cfg.grade,
    labelEN: cfg.labelEN,
    labelES: cfg.labelES,
    badgeBg: cfg.badgeBg,
    badgeBorder: cfg.badgeBorder,
    badgeText: cfg.badgeText,
    colorHex: cfg.colorHex,
    dominantType,
    factors: {
      growth: Math.round(growth),
      quality: Math.round(quality),
      stability: Math.round(stability),
      valuation: Math.round(valuation),
    },
    drivers: drivers.slice(0, 5),
  };
}
