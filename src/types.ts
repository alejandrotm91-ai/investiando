export interface Holding {
  ticker: string;
  shares: number;
  avgCost: number;
  isCash?: boolean;
  isMargin?: boolean;
}

export interface Position {
  ticker: string;
  name: string;
  price: number;
  shares: number;
  avgCost: number;
  mktValue: number;
  weight: number;
  pe: number | null;
  fwdPe: number | null;
  peg: number | null;
  dividendRate?: number | null;
  evEbitda?: number | null;
  dailyPnL: number;
  chgPct: number;
  returnAmt: number;
  returnPct: number;
  isCash: boolean;
  isMargin?: boolean;
  fiftyTwoWeekHigh?: number | null;
  targetMeanPrice?: number | null;
  targetHighPrice?: number | null;
  /** Origen de la cotización en /api/portfolio/quotes: Yahoo en vivo, último precio real guardado o provisional */
  dataSource?: "live" | "cached" | "synthetic";
  /** Fecha del precio (ISO) cuando no es en vivo */
  quoteAsOf?: string | null;
  isAfterHoursPrice?: boolean;
  marketState?: string | null;
  postMarketPrice?: number | null;
  preMarketPrice?: number | null;
  piotroskiScore?: number | null;
  fiftyDayAverage?: number | null;
  twoHundredDayAverage?: number | null;
  /** De Yahoo vía /api/portfolio/quotes (null si no hay dato) */
  beta?: number | null;
  recommendationKey?: string | null;
  numberOfAnalystOpinions?: number | null;
  sector?: string | null;
  industry?: string | null;
  /** EQUITY, ETF, MUTUALFUND… (los fondos se puntúan mirando a través de su cartera, utils/etf.ts) */
  quoteType?: string | null;
}

export interface PortfolioTotals {
  mktValue: number;
  costBasis: number;
  dailyPnL: number;
  dailyPnLPercent: number;
  totalReturn: number;
  totalReturnPercent: number;
  marginCostBasis?: number;
  marginMktValue?: number;
  marginAnnualCost?: number;
  marginMonthlyCost?: number;
}

export interface PortfolioData {
  positions: Position[];
  totals: PortfolioTotals;
}

export interface SearchResult {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
}

export interface ChartDataPoint {
  date: string;
  close?: number;
  selection?: number;
  voo?: number;
  qqq?: number;
  // Velas de la selección (rentabilidad en % frente al inicio del periodo): apertura, máximo y mínimo; el cierre es `selection`
  sOpen?: number;
  sHigh?: number;
  sLow?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "model";
  content: string;
  timestamp: string;
}

export interface UserPortfolio {
  id: string;
  name: string;
  holdings: Holding[];
  createdAt?: string;
  updatedAt?: string;
}

export type TabType = "summary" | "holdings" | "analyst" | "score" | "whatif" | "askai" | "analysis" | "aireport";

export type SidebarTabType = "market" | "portfolios" | "stocks" | "dipfinder" | "screener" | "watchlist" | "earnings" | "support" | "account" | "logout";

