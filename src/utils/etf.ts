// ETF y fondos: datos de /api/etf/:ticker (src/worker/etf.ts) — cartera del último N-PORT de la SEC,
// datos del fondo de Yahoo y métricas "mirando a través" de sus empresas. Lo usan Stock Explorer
// (EtfInside.tsx), Holdings → Valuation y el informe de cartera con IA.

import { registerFundScore } from "./stockScoresMatrix";
import { bumpScoreVersion } from "./scoreBenchmarks";
import { TICKER_CLASSIFICATION } from "../data/tickerClassification";

export interface EtfHolding {
  name: string;
  ticker: string | null;
  pct: number | null;
  value: number | null;
  type: string | null;
  country: string | null;
  sector?: string | null;
  pe?: number | null;
  forwardPe?: number | null;
  epsGrowth3y?: number | null;
  revenueGrowth3y?: number | null;
  roic?: number | null;
  score?: number | null;
}

export interface EtfLookThrough {
  source: "nport" | "yahoo";
  coveragePct: number | null;
  quotedPct: number | null;
  holdingsCovered: number;
  pe: number | null;
  peCoveragePct: number | null;
  forwardPe: number | null;
  forwardPeCoveragePct: number | null;
  epsGrowth3y: number | null;
  revenueGrowth3y: number | null;
  peg: number | null;
  operatingMargin: number | null;
  grossMargin: number | null;
  roic: number | null;
  fcfYield: number | null;
  dividendYield: number | null;
  beta: number | null;
  healthScore: number | null;
  factors: { growth: number | null; quality: number | null; stability: number | null; valuation: number | null };
  sectors: { sector: string; pct: number }[];
}

export interface EtfData {
  ticker: string;
  isFund: boolean;
  name?: string;
  quoteType?: string | null;
  profile?: {
    family: string | null;
    category: string | null;
    expenseRatio: number | null;
    categoryExpenseRatio: number | null;
    turnover: number | null;
    totalAssets: number | null;
    yield: number | null;
    inception: string | null;
    beta3y: number | null;
    ytdReturn: number | null;
    return3y: number | null;
    return5y: number | null;
    trailingPE: number | null;
  } | null;
  yahoo?: {
    top: { symbol: string | null; name: string; pct: number | null }[];
    sectors: { sector: string; pct: number }[];
    ratios: { pe: number | null; pb: number | null; ps: number | null; pcf: number | null };
    alloc: { stock: number | null; bond: number | null; cash: number | null; other: number | null };
  } | null;
  nport?: {
    seriesName: string | null;
    /** Fondo del mismo índice del que sale la cartera (SPY no la publica: la de VOO) */
    via?: string | null;
    filed: string;
    periodEnd: string | null;
    netAssets: number | null;
    count: number;
    equityPct: number | null;
    mappedPct: number | null;
    countries: { country: string; pct: number }[];
    holdings: EtfHolding[];
  } | null;
  lookThrough?: EtfLookThrough | null;
}

const cache = new Map<string, Promise<EtfData | null>>();
/** Datos de un ETF (una petición por ticker y sesión). */
export function fetchEtf(ticker: string): Promise<EtfData | null> {
  const t = ticker.toUpperCase();
  if (!cache.has(t)) {
    cache.set(
      t,
      fetch(`/api/etf/${encodeURIComponent(t)}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
        .then((d) => {
          if (!d) cache.delete(t);
          // Score de salud del fondo (media ponderada del de sus empresas) para todas las vistas de score
          else if (d.isFund && d.lookThrough && registerFundScore(t, d.name || t, d.lookThrough)) bumpScoreVersion();
          return d;
        })
    );
  }
  return cache.get(t)!;
}


/** ¿Es un fondo? Por el tipo de Yahoo de la cotización o, sin él, por la clasificación fija. */
export const isFundPosition = (p: { ticker: string; quoteType?: string | null; isCash?: boolean }) =>
  !p.isCash && (p.quoteType === "ETF" || p.quoteType === "MUTUALFUND" || TICKER_CLASSIFICATION[p.ticker.toUpperCase()]?.subsector === "ETF");

/** Carga los fondos de una cartera para que sus scores mirando a través estén disponibles (de 3 en 3). */
export async function loadFundScores(positions: { ticker: string; quoteType?: string | null; isCash?: boolean }[]): Promise<void> {
  const tickers = Array.from(new Set(positions.filter(isFundPosition).map((p) => p.ticker.toUpperCase())));
  for (let i = 0; i < tickers.length; i += 3) await Promise.all(tickers.slice(i, i + 3).map((t) => fetchEtf(t)));
}
