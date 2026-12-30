// Informe de cartera con IA (Your Portfolio → Informe IA). Este módulo reúne los datos y CALCULA todas
// las cifras del informe en el navegador, con los mismos cálculos que el resto de la app:
// - Score de salud: calculatePortfolioScoreFromMatrix (Holdings → Health).
// - Valor razonable: BPA diluido TTM × PER mediano de 10 años (epsFairValue, Valuation de Holdings).
// - valor intrínseco del escenario base (media de varios métodos, intrinsicValue.ts) y objetivo medio de los analistas (Yahoo).
// - Rentabilidad esperada: Bogle a 5 años o historia del precio para fondos (expectedAnnualReturn).
// - Rendimiento a 1 año con los pesos actuales frente al S&P 500 (VOO) y el Nasdaq-100 (QQQ)
//   (/api/portfolio/chart, el mismo gráfico de Summary).
// La IA (worker/aiReport.ts) solo recibe estas cifras y las explica: no calcula ni inventa datos.
// Lo que no se puede calcular queda en null.

import type { Position } from "../types";
import { fetchFinancialsForTickers, getStock, getValuation } from "./financialsCache";
import { loadScoreBenchmarks } from "./scoreBenchmarks";
import { calculatePortfolioScoreFromMatrix, getFundScore } from "./stockScoresMatrix";
import { computeScoreMetrics, gicsSector } from "./scoreMetrics";
import { completeFeatures, debtBrakeOf, getRawFeatures, subsectorOf } from "./engine";
import { debtBrakeText } from "../components/HealthParts";
import { epsFairValue, multipleStats } from "./holdingsValuation";
import { intrinsicValue } from "./intrinsicValue";
import { expectedAnnualReturn } from "./expectedReturn";
import { getAnalystData } from "./analystData";
import { getTickerSector, registerTickerProfiles } from "../components/HoldingsTable";
import { TICKER_CLASSIFICATION } from "../data/tickerClassification";

/** Peso de cada sector en el S&P 500 (%), el mismo que usa el mapa de calor de Market. */
export const SP500_SECTOR_WEIGHTS: Record<string, number> = {
  Technology: 32,
  Financials: 13.5,
  "Consumer Discretionary": 10.5,
  "Communication Services": 10,
  Healthcare: 9,
  Industrials: 8.5,
  "Consumer Staples": 5.5,
  Energy: 3,
  Utilities: 2.5,
  "Real Estate": 2.2,
  Materials: 2,
};

export const SECTOR_ES: Record<string, string> = {
  Technology: "Tecnología",
  Financials: "Financiero",
  "Consumer Discretionary": "Consumo discrecional",
  "Communication Services": "Comunicaciones",
  Healthcare: "Salud",
  Industrials: "Industria",
  "Consumer Staples": "Consumo básico",
  Energy: "Energía",
  Utilities: "Servicios públicos",
  "Real Estate": "Inmobiliario",
  Materials: "Materiales",
  Funds: "Fondos y ETF",
  Cash: "Efectivo",
  Other: "Otros",
};

/** Tipo de interés del préstamo de margen que usa Holdings (6,25 % anual). */
export const MARGIN_RATE = 6.25;
/** Margen de mantenimiento habitual de los brókeres: el préstamo no puede pasar del 70 % de la cartera. */
export const MAINTENANCE_EQUITY = 0.3;

export type ValuationLabel = "cheap" | "fair" | "expensive" | "unknown";

export interface PositionFacts {
  ticker: string;
  name: string;
  kind: "stock" | "fund";
  sector: string;
  isMargin: boolean;
  weightPct: number;
  value: number;
  shares: number;
  avgCost: number;
  price: number;
  gainPct: number | null;
  gainAmount: number;
  dayPct: number | null;
  beta: number | null;
  health: { score: number; grade: string; label: string; growth: number; quality: number; stability: number; valuation: number; debtLimit: string | null } | null;
  piotroski: number | null;
  fundamentals: {
    revenueGrowth3yPct: number | null;
    epsGrowth3yPct: number | null;
    operatingMarginPct: number | null;
    roicPct: number | null;
    fcfYieldPct: number | null;
    interestCoverage: number | null;
    negativeFreeCashFlow: boolean;
    revenueDeclining: boolean;
    marginsImproving: boolean;
  } | null;
  valuation: {
    pe: number | null;
    forwardPe: number | null;
    peMedian10y: number | null;
    fairValue: number | null;
    fairValueUpsidePct: number | null;
    intrinsicValue: number | null;
    intrinsicUpsidePct: number | null;
    analystTarget: number | null;
    analystUpsidePct: number | null;
    analystRecommendation: string | null;
    analysts: number | null;
    signals: number;
    label: ValuationLabel;
  };
  expectedReturnPct: number | null;
  expectedReturnSource: "bogle" | "history" | null;
  dividendYieldPct: number | null;
  annualDividendIncome: number | null;
  pctBelow52wHigh: number | null;
  vs200dPct: number | null;
  nextEarningsDate: string | null;
  earningsPreview: { period: string; revenueGrowthPct: number | null; netIncomeGrowthPct: number | null; epsGrowthPct: number | null } | null;
  /** Solo fondos/ETF: qué llevan dentro y sus métricas mirando a través (/api/etf). */
  fund: {
    expenseRatioPct: number | null;
    holdings: number | null;
    top10Pct: number | null;
    topHoldings: { ticker: string | null; name: string; pct: number | null }[];
    sectors: { sector: string; pct: number }[];
    lookThrough: {
      pe: number | null;
      forwardPe: number | null;
      peg: number | null;
      epsGrowth3yPct: number | null;
      revenueGrowth3yPct: number | null;
      operatingMarginPct: number | null;
      roicPct: number | null;
      fcfYieldPct: number | null;
      healthScore: number | null;
      coveragePct: number | null;
    } | null;
  } | null;
}

export interface ReportFacts {
  asOf: string;
  currency: "USD";
  totals: {
    value: number;
    costBasis: number;
    gainAmount: number;
    gainPct: number | null;
    dayAmount: number;
    dayPct: number | null;
    positions: number;
    stocks: number;
    funds: number;
    cash: number;
    cashPct: number;
  };
  performance1y: {
    portfolioPct: number | null;
    sp500Pct: number | null;
    nasdaqPct: number | null;
    maxDrawdownPct: number | null;
    maxDrawdownFrom: string | null;
    maxDrawdownTo: string | null;
    note: string;
  } | null;
  concentration: {
    largest: { ticker: string; weightPct: number } | null;
    top3Pct: number;
    top5Pct: number;
    effectivePositions: number | null;
    positionsAbove10Pct: string[];
  };
  sectors: { sector: string; weightPct: number; sp500Pct: number | null }[];
  missingSectors: string[];
  risk: {
    beta: number | null;
    betaCoveragePct: number;
    dropIfMarketFalls20Pct: number | null;
  };
  margin: {
    loan: number;
    loanPctOfPortfolio: number;
    annualInterest: number;
    interestRatePct: number;
    marginPositionsValue: number;
    dropBeforeMarginCallPct: number | null;
    interestVsDividendsPct: number | null;
  } | null;
  health: { score: number; grade: string; label: string; growth: number; quality: number; stability: number; valuation: number; coveragePct: number } | null;
  valuationMix: { cheapPct: number; fairPct: number; expensivePct: number; unknownPct: number; weightedPe: number | null };
  expectedReturn: { portfolioPct: number | null; coveragePct: number };
  dividends: { annualIncome: number; yieldPct: number; payers: number };
  upcomingEarnings: { ticker: string; date: string; daysAway: number }[];
  /** Exposición total a cada empresa: directa + a través de los fondos (las 15 mayores con algo vía fondos). */
  exposure: { ticker: string; name: string; directPct: number; viaFundsPct: number; totalPct: number; funds: string[] }[];
  positions: PositionFacts[];
}

import { loadFund, valueFund } from "./fundValue";
import { fetchEtf, type EtfData } from "./etf";

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const r1 = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const r2 = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const upside = (target: number | null, price: number) => (target !== null && target > 0 && price > 0 ? r1((target / price - 1) * 100) : null);
const isCashPos = (p: Position) => p.isCash || ["CASH", "USD"].includes(p.ticker.toUpperCase());

/** Firma de la cartera: el informe se vuelve a generar cuando cambia (posiciones, acciones o margen). */
export function portfolioSignature(positions: Position[]): string {
  return positions
    .filter((p) => p.ticker)
    .map((p) => `${p.ticker.toUpperCase()}:${Math.round((p.shares || 0) * 1e4) / 1e4}:${p.isMargin ? "m" : ""}${isCashPos(p) ? "c" : ""}`)
    .sort()
    .join("|");
}

export interface TickerData {
  stock: any | null;
  points: any[];
  preview: any | null;
  etf?: EtfData | null;
  /** Fondos: valor intrínseco ÷ precio en el escenario base (fundValue.ts) */
  fundRatio?: number | null;
}

export interface GatheredData {
  fin: Record<string, any>;
  perTicker: Record<string, TickerData>;
  chart1y: any[];
}

const getJson = (url: string, init?: RequestInit) =>
  fetch(url, init)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);

/** Descarga lo que necesita el informe: estados de la SEC, resumen de Yahoo, múltiplos, avance de resultados y rendimiento a 1 año. */
export async function gatherReportData(positions: Position[], onProgress?: (done: number, total: number) => void): Promise<GatheredData> {
  const visible = positions.filter((p) => p.ticker !== "MARGIN_PAID");
  const tickers = Array.from(new Set(visible.filter((p) => !isCashPos(p)).map((p) => p.ticker.toUpperCase())));
  const total = tickers.length + 2;
  let done = 0;
  const tick = () => onProgress?.(++done, total);

  const [fin, chart1y] = await Promise.all([
    Promise.all([fetchFinancialsForTickers(tickers), loadScoreBenchmarks()]).then(([f]) => {
      tick();
      return f as Record<string, any>;
    }),
    getJson("/api/portfolio/chart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbol: "PORTFOLIO", timeframe: "1Y", positions: visible }),
    }).then((j) => {
      tick();
      return Array.isArray(j) ? j : [];
    }),
  ]);

  const perTicker: Record<string, TickerData> = {};
  const enc = encodeURIComponent;
  const run = async (t: string) => {
    // Sin estados de la SEC puede ser un fondo: su cartera y métricas mirando a través (/api/etf)
    const maybeFund = !(finFor(fin, t)?.annual?.length > 0);
    const [stock, val, preview, etf] = await Promise.all([
      getStock(t),
      getValuation(t),
      getJson(`/api/sec/preview/${enc(t)}`),
      maybeFund ? fetchEtf(t) : Promise.resolve(null),
    ]);
    const fund = etf?.isFund ? await loadFund(t).catch(() => null) : null;
    perTicker[t] = { fundRatio: fund ? valueFund(fund, 1).value?.base ?? null : null, stock, points: Array.isArray(val?.points) ? val.points : [], preview: preview && preview.periodEnd ? preview : null, etf: etf?.isFund ? etf : null };
    tick();
  };
  // De 4 en 4, como la vista Valuation de Holdings
  for (let i = 0; i < tickers.length; i += 4) await Promise.all(tickers.slice(i, i + 4).map(run));
  registerTickerProfiles(tickers.map((t) => ({ ticker: t, sector: perTicker[t]?.stock?.profile?.sector, industry: perTicker[t]?.stock?.profile?.industry })));
  return { fin, perTicker, chart1y };
}

/** Mayor caída desde un máximo en una serie de rentabilidades acumuladas en % desde el inicio. */
function maxDrawdown(points: { date: string; selection: number | null }[]) {
  let peak = -Infinity;
  let peakDate = "";
  let worst = 0;
  let from: string | null = null;
  let to: string | null = null;
  for (const p of points) {
    if (typeof p.selection !== "number") continue;
    const v = 1 + p.selection / 100;
    if (v > peak) {
      peak = v;
      peakDate = p.date;
    }
    const dd = (v / peak - 1) * 100;
    if (dd < worst) {
      worst = dd;
      from = peakDate;
      to = p.date;
    }
  }
  return { pct: r1(worst), from, to };
}

function valuationLabel(ups: (number | null)[]): { label: ValuationLabel; signals: number } {
  const v = ups.filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (!v.length) return { label: "unknown", signals: 0 };
  const m = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  return { label: m >= 15 ? "cheap" : m <= -15 ? "expensive" : "fair", signals: v.length };
}

const finFor = (fin: Record<string, any>, t: string) => fin[t] || fin[t.replace("-", ".")] || fin[t.replace(".", "-")];

/** Calcula todas las cifras del informe. `positions` es la cartera completa (incluida MARGIN_PAID). */
export function buildReportFacts(positions: Position[], data: GatheredData, language: "EN" | "ES"): ReportFacts {
  const today = new Date();
  const marginPaid = positions.find((p) => p.ticker === "MARGIN_PAID")?.shares || 0;
  const visible = positions.filter((p) => p.ticker !== "MARGIN_PAID" && p.ticker);
  const valueOf = (p: Position) => (num(p.mktValue) ?? (p.shares || 0) * (p.price || 0)) || 0;
  const totalValue = visible.reduce((a, p) => a + valueOf(p), 0);
  const cash = visible.filter(isCashPos).reduce((a, p) => a + valueOf(p), 0);
  const w = (p: Position) => (totalValue > 0 ? (valueOf(p) / totalValue) * 100 : 0);

  const stockPositions = visible.filter((p) => !isCashPos(p));
  const positionsOut: PositionFacts[] = stockPositions.map((p) => {
    const t = p.ticker.toUpperCase();
    const d = data.perTicker[t] || { stock: null, points: [], preview: null };
    const fin = finFor(data.fin, t);
    const stock = d.stock;
    const hasStatements = Array.isArray(fin?.annual) && fin.annual.length > 0;
    // Fondo/ETF: clasificado como ETF o sin estados financieros ni sector de empresa en Yahoo
    const etf = d.etf ?? null;
    const isFund = !!etf || stock?.quoteType === "ETF" || stock?.quoteType === "MUTUALFUND" || TICKER_CLASSIFICATION[t]?.subsector === "ETF" || (!hasStatements && !stock?.profile?.sector);
    const price = num(p.price) ?? num(stock?.price) ?? 0;
    const value = valueOf(p);
    const cost = (p.shares || 0) * (p.avgCost || 0);

    // Fondos y ETF aparte: no sabemos qué empresas llevan dentro
    const sectorLabel = gicsSector(getTickerSector(t, false)) ?? gicsSector(stock?.profile?.sector) ?? "Other";
    const sector = isFund ? "Funds" : sectorLabel;

    // Score de salud con los mismos datos que Holdings → Health (fondos: el de sus empresas, mirando a través)
    let health: PositionFacts["health"] = null;
    if (!isFund || getFundScore(t)) {
      const s = calculatePortfolioScoreFromMatrix([{ ...p, weight: 1 }], fin ? { [t]: fin } : null);
      if (s.drivers.length) {
        const brake = isFund ? null : debtBrakeOf(completeFeatures(getRawFeatures(t, p.name, sectorLabel), fin, p));
        health = { score: s.score, grade: s.grade, label: language === "EN" ? s.labelEN : s.labelES, ...s.factors, debtLimit: brake ? debtBrakeText(brake, language) : null };
      }
    }

    let fundamentals: PositionFacts["fundamentals"] = null;
    if (!isFund) {
      const { metrics: m, flags } = computeScoreMetrics(fin?.annualAll ?? fin?.annual, fin?.quarterlyAll ?? fin?.quarterly, {
        price,
        marketCap: num(stock?.marketCap),
        trailingPE: num(stock?.trailingPE),
        forwardPE: num(stock?.forwardPE),
        beta: num(stock?.beta),
        sector: sectorLabel,
        subsector: subsectorOf(t),
      });
      // Bancos y aseguradoras: el flujo de caja libre no tiene sentido (los depósitos y préstamos son su negocio)
      const fin_ = !!flags.balanceSheetFin;
      fundamentals = {
        revenueGrowth3yPct: r1(m.revenue_cagr),
        epsGrowth3yPct: r1(m.eps_cagr),
        operatingMarginPct: r1(m.operating_margin),
        roicPct: r1(m.roic),
        fcfYieldPct: fin_ ? null : r1(m.fcf_yield),
        interestCoverage: r1(m.interest_cov),
        negativeFreeCashFlow: !fin_ && !!flags.negativeFcf,
        revenueDeclining: !!flags.revenueDecline,
        marginsImproving: !!flags.marginsImproving,
      };
    }

    // Valoración: valor razonable (PER mediano 10 años), valor intrínseco del escenario base y objetivo medio de los analistas
    let fairValue: number | null = null;
    let peMedian: number | null = null;
    let iv: number | null = null;
    if (!isFund) {
      fairValue = epsFairValue(d.points, "10Y")?.value ?? null;
      peMedian = multipleStats(d.points, "pe", "10Y")?.median ?? null;
      try {
        iv = intrinsicValue(fin, stock, d.points || []).value;
      } catch {
        iv = null;
      }
    } else if (d.fundRatio) iv = d.fundRatio * price;
    const analyst = getAnalystData({ ...p, targetMeanPrice: p.targetMeanPrice ?? stock?.targetMeanPrice, recommendationKey: p.recommendationKey ?? stock?.recommendationKey });
    const fvUp = upside(fairValue, price);
    const ivUp = upside(iv, price);
    const anUp = upside(analyst.avgTarget, price);
    const vl = isFund ? { label: "unknown" as ValuationLabel, signals: 0 } : valuationLabel([fvUp, ivUp, anUp]);

    let er: ReturnType<typeof expectedAnnualReturn> = null;
    try {
      er = expectedAnnualReturn(t, fin, stock, d.points, price);
    } catch {
      er = null;
    }

    const dps = num(p.dividendRate) ?? num(stock?.dividendRate);
    const hi = num(p.fiftyTwoWeekHigh) ?? num(stock?.fiftyTwoWeekHigh);
    const ma200 = num(p.twoHundredDayAverage) ?? num(stock?.twoHundredDayAverage);
    const ne = stock?.nextEarningsDate ? String(stock.nextEarningsDate).slice(0, 10) : null;

    const pv = d.preview;
    const pct = (g: unknown) => (typeof g === "number" && Number.isFinite(g) ? r1(g * 100) : null);
    const earningsPreview = pv
      ? {
          period: pv.fiscalQuarter ? `Q${pv.fiscalQuarter} FY${pv.fiscalYear ?? ""}` : String(pv.periodEnd).slice(0, 10),
          revenueGrowthPct: pct(pv.yoy?.revenue),
          netIncomeGrowthPct: pct(pv.yoy?.netIncome),
          epsGrowthPct: pct(pv.yoy?.dilutedEPS),
        }
      : null;

    return {
      ticker: t,
      name: p.name || stock?.name || t,
      kind: isFund ? "fund" : "stock",
      sector,
      isMargin: !!p.isMargin,
      weightPct: r1(w(p)) ?? 0,
      value: Math.round(value),
      shares: p.shares,
      avgCost: r2(p.avgCost) ?? 0,
      price: r2(price) ?? 0,
      gainPct: cost > 0 ? r1((value / cost - 1) * 100) : null,
      gainAmount: Math.round(value - cost),
      dayPct: r2(num(p.chgPct)),
      beta: r2(num(p.beta) ?? num(stock?.beta)),
      health,
      piotroski: num(p.piotroskiScore) ?? num(stock?.piotroskiScore),
      fundamentals,
      valuation: {
        pe: r1(num(p.pe) ?? num(stock?.trailingPE)),
        forwardPe: r1(num(p.fwdPe) ?? num(stock?.forwardPE)),
        peMedian10y: r1(peMedian),
        fairValue: r2(fairValue),
        fairValueUpsidePct: fvUp,
        intrinsicValue: r2(iv),
        intrinsicUpsidePct: ivUp,
        analystTarget: r2(analyst.avgTarget),
        analystUpsidePct: anUp,
        analystRecommendation: analyst.recommendation,
        analysts: num(p.numberOfAnalystOpinions) ?? num(stock?.numberOfAnalystOpinions),
        signals: vl.signals,
        label: vl.label,
      },
      expectedReturnPct: r1(er?.rate ?? null),
      expectedReturnSource: er?.source ?? null,
      dividendYieldPct: dps !== null && price > 0 ? r2((dps / price) * 100) : null,
      annualDividendIncome: dps !== null ? Math.round(dps * (p.shares || 0)) : null,
      pctBelow52wHigh: hi && price > 0 ? r1((price / hi - 1) * 100) : null,
      vs200dPct: ma200 && price > 0 ? r1((price / ma200 - 1) * 100) : null,
      nextEarningsDate: ne,
      earningsPreview,
      fund: isFund ? fundFacts(etf) : null,
    };
  });
  // Fondos: PER y PER previsto mirando a través de su cartera
  positionsOut.forEach((p) => {
    const lt = p.fund?.lookThrough;
    if (lt) {
      p.valuation.pe = lt.pe ?? p.valuation.pe;
      p.valuation.forwardPe = lt.forwardPe ?? p.valuation.forwardPe;
    }
  });
  positionsOut.sort((a, b) => b.weightPct - a.weightPct);

  // Totales
  const costBasis = stockPositions.reduce((a, p) => a + (p.shares || 0) * (p.avgCost || 0), 0) + cash;
  const dayAmount = stockPositions.reduce((a, p) => a + (num(p.dailyPnL) ?? 0), 0);
  const prevValue = totalValue - dayAmount;

  // Rendimiento a 1 año con los pesos actuales
  const pts = (data.chart1y || []).filter((x) => x && x.date);
  const lastWith = (k: string) => {
    for (let i = pts.length - 1; i >= 0; i--) if (typeof pts[i][k] === "number") return pts[i][k] as number;
    return null;
  };
  const dd = maxDrawdown(pts);
  const performance1y = pts.length
    ? {
        portfolioPct: r1(lastWith("selection")),
        sp500Pct: r1(lastWith("voo")),
        nasdaqPct: r1(lastWith("qqq")),
        maxDrawdownPct: dd.pct,
        maxDrawdownFrom: dd.from ? String(dd.from).slice(0, 10) : null,
        maxDrawdownTo: dd.to ? String(dd.to).slice(0, 10) : null,
        note:
          language === "EN"
            ? "Price return of today's holdings and weights over the last 12 months (no dividends, no past trades)."
            : "Rentabilidad del precio de las posiciones y pesos actuales en los últimos 12 meses (sin dividendos ni operaciones pasadas).",
      }
    : null;

  // Concentración
  const weights = positionsOut.map((p) => p.weightPct);
  const sumTop = (n: number) => r1(weights.slice(0, n).reduce((a, b) => a + b, 0)) ?? 0;
  const fracs = visible.map((p) => w(p) / 100).filter((x) => x > 0);
  const hhi = fracs.reduce((a, x) => a + x * x, 0);

  // Sectores frente al S&P 500
  // Los fondos se reparten entre los sectores de su cartera (mirando a través); sin datos, "Funds"
  const bySector = new Map<string, number>();
  const add = (s: string, v: number) => bySector.set(s, (bySector.get(s) || 0) + v);
  positionsOut.forEach((p) => {
    const fs = p.fund?.sectors ?? [];
    const tot = fs.reduce((a, x) => a + x.pct, 0);
    if (p.kind === "fund" && tot > 0) fs.forEach((x) => add(x.sector in SP500_SECTOR_WEIGHTS ? x.sector : "Other", (p.weightPct * x.pct) / tot));
    else add(p.sector, p.weightPct);
  });
  if (cash > 0) bySector.set("Cash", (bySector.get("Cash") || 0) + (r1((cash / totalValue) * 100) ?? 0));
  const sectors = Object.keys(SP500_SECTOR_WEIGHTS)
    .map((s) => ({ sector: s, weightPct: r1(bySector.get(s) || 0) ?? 0, sp500Pct: SP500_SECTOR_WEIGHTS[s] }))
    .concat(
      [...bySector.entries()]
        .filter(([s]) => !(s in SP500_SECTOR_WEIGHTS))
        .map(([s, v]) => ({ sector: s, weightPct: r1(v) ?? 0, sp500Pct: null as any }))
    )
    .sort((a, b) => b.weightPct - a.weightPct || (b.sp500Pct ?? 0) - (a.sp500Pct ?? 0));
  const missingSectors = Object.keys(SP500_SECTOR_WEIGHTS).filter((s) => !(bySector.get(s) || 0));

  // Riesgo: beta media ponderada (el efectivo cuenta con beta 0; sin dato, fuera de la media)
  let betaSum = 0;
  let betaW = 0;
  positionsOut.forEach((p) => {
    if (p.beta !== null) {
      betaSum += p.beta * p.weightPct;
      betaW += p.weightPct;
    }
  });
  const cashW = totalValue > 0 ? (cash / totalValue) * 100 : 0;
  betaW += cashW;
  const beta = betaW > 0 ? r2(betaSum / betaW) : null;

  // Margen (mismo cálculo que Holdings: coste de las posiciones con margen menos lo ya devuelto)
  const marginPos = stockPositions.filter((p) => p.isMargin);
  const loan = Math.max(0, marginPos.reduce((a, p) => a + (p.shares || 0) * (p.avgCost || 0), 0) - marginPaid);
  const annualInterest = loan * (MARGIN_RATE / 100);
  const dividendsTotal = positionsOut.reduce((a, p) => a + (p.annualDividendIncome ?? 0), 0);
  const margin =
    loan > 0
      ? {
          loan: Math.round(loan),
          loanPctOfPortfolio: r1((loan / totalValue) * 100) ?? 0,
          annualInterest: Math.round(annualInterest),
          interestRatePct: MARGIN_RATE,
          marginPositionsValue: Math.round(marginPos.reduce((a, p) => a + valueOf(p), 0)),
          // Caída de la cartera hasta que el préstamo sea el 70 % de su valor (margen de mantenimiento del 30 %)
          dropBeforeMarginCallPct: totalValue > 0 ? r1(Math.max(0, (1 - loan / ((1 - MAINTENANCE_EQUITY) * totalValue)) * 100)) : null,
          interestVsDividendsPct: dividendsTotal > 0 ? r1((annualInterest / dividendsTotal) * 100) : null,
        }
      : null;

  // Salud de la cartera (media ponderada, como Holdings → Health)
  const ph = calculatePortfolioScoreFromMatrix(
    visible.map((p) => ({ ...p, weight: valueOf(p) })),
    data.fin
  );
  const healthCovered = positionsOut.filter((p) => p.health).reduce((a, p) => a + p.weightPct, 0);
  const health = ph.drivers.length
    ? { score: ph.score, grade: ph.grade, label: language === "EN" ? ph.labelEN : ph.labelES, ...ph.factors, coveragePct: r1(healthCovered) ?? 0 }
    : null;

  // Mezcla de valoración (por peso) y PER medio ponderado (media armónica: rentabilidad de beneficios)
  const mix = { cheap: 0, fair: 0, expensive: 0, unknown: 0 };
  let eySum = 0;
  let eyW = 0;
  positionsOut.forEach((p) => {
    mix[p.valuation.label] += p.weightPct;
    if ((p.kind === "stock" || p.fund?.lookThrough?.pe) && p.valuation.pe && p.valuation.pe > 0) {
      eySum += (1 / p.valuation.pe) * p.weightPct;
      eyW += p.weightPct;
    }
  });

  // Rentabilidad esperada ponderada (el efectivo al 0 %)
  let erSum = 0;
  let erW = 0;
  positionsOut.forEach((p) => {
    if (p.expectedReturnPct !== null) {
      erSum += p.expectedReturnPct * p.weightPct;
      erW += p.weightPct;
    }
  });
  const erCovered = erW;
  erW += cashW;

  // Exposición total a cada empresa: directa + vía fondos (peso del fondo × peso de la empresa en él)
  const expo = new Map<string, { name: string; direct: number; via: number; funds: Set<string> }>();
  const keyOf = (t: string) => (t === "GOOG" ? "GOOGL" : t === "BRK-A" ? "BRK-B" : t);
  positionsOut.forEach((p) => {
    if (p.kind === "stock") {
      const k = keyOf(p.ticker.replace(".", "-"));
      const e = expo.get(k) ?? { name: p.name, direct: 0, via: 0, funds: new Set<string>() };
      e.direct += p.weightPct;
      expo.set(k, e);
    }
  });
  stockPositions.forEach((pos) => {
    const t = pos.ticker.toUpperCase();
    const etf = data.perTicker[t]?.etf;
    const fw = w(pos);
    const list = etf?.nport?.holdings?.length ? etf.nport.holdings : (etf?.yahoo?.top ?? []).map((h) => ({ ticker: h.symbol, name: h.name, pct: h.pct }));
    list.forEach((h) => {
      if (!h.ticker || !h.pct) return;
      const k = keyOf(h.ticker.toUpperCase().replace(".", "-"));
      const e = expo.get(k) ?? { name: h.name, direct: 0, via: 0, funds: new Set<string>() };
      e.via += (fw * h.pct) / 100;
      e.funds.add(t);
      expo.set(k, e);
    });
  });
  const exposure = [...expo.entries()]
    .filter(([, e]) => e.via > 0)
    .map(([ticker, e]) => ({ ticker, name: e.name, directPct: r1(e.direct) ?? 0, viaFundsPct: r1(e.via) ?? 0, totalPct: r1(e.direct + e.via) ?? 0, funds: [...e.funds] }))
    .sort((a, b) => b.totalPct - a.totalPct)
    .slice(0, 15);

  const upcomingEarnings = positionsOut
    .filter((p) => p.nextEarningsDate)
    .map((p) => ({ ticker: p.ticker, date: p.nextEarningsDate as string, daysAway: Math.round((new Date(`${p.nextEarningsDate}T12:00:00Z`).getTime() - today.getTime()) / 86400000) }))
    .filter((e) => e.daysAway >= 0 && e.daysAway <= 45)
    .sort((a, b) => a.daysAway - b.daysAway);

  return {
    asOf: today.toISOString().slice(0, 10),
    currency: "USD",
    totals: {
      value: Math.round(totalValue),
      costBasis: Math.round(costBasis),
      gainAmount: Math.round(totalValue - costBasis),
      gainPct: costBasis > 0 ? r1((totalValue / costBasis - 1) * 100) : null,
      dayAmount: Math.round(dayAmount),
      dayPct: prevValue > 0 ? r2((dayAmount / prevValue) * 100) : null,
      positions: positionsOut.length,
      stocks: positionsOut.filter((p) => p.kind === "stock").length,
      funds: positionsOut.filter((p) => p.kind === "fund").length,
      cash: Math.round(cash),
      cashPct: r1(cashW) ?? 0,
    },
    performance1y,
    concentration: {
      largest: positionsOut[0] ? { ticker: positionsOut[0].ticker, weightPct: positionsOut[0].weightPct } : null,
      top3Pct: sumTop(3),
      top5Pct: sumTop(5),
      effectivePositions: hhi > 0 ? r1(1 / hhi) : null,
      positionsAbove10Pct: positionsOut.filter((p) => p.weightPct >= 10).map((p) => p.ticker),
    },
    sectors,
    missingSectors,
    risk: {
      beta,
      betaCoveragePct: r1(betaW) ?? 0,
      dropIfMarketFalls20Pct: beta !== null ? r1(-beta * 20) : null,
    },
    margin,
    health,
    valuationMix: {
      cheapPct: r1(mix.cheap) ?? 0,
      fairPct: r1(mix.fair) ?? 0,
      expensivePct: r1(mix.expensive) ?? 0,
      unknownPct: r1(mix.unknown) ?? 0,
      weightedPe: eyW > 0 && eySum > 0 ? r1(eyW / eySum) : null,
    },
    expectedReturn: { portfolioPct: erCovered > 0 ? r1(erSum / erW) : null, coveragePct: r1(erCovered) ?? 0 },
    dividends: {
      annualIncome: Math.round(dividendsTotal),
      yieldPct: totalValue > 0 ? r2((dividendsTotal / totalValue) * 100) ?? 0 : 0,
      payers: positionsOut.filter((p) => (p.annualDividendIncome ?? 0) > 0).length,
    },
    upcomingEarnings,
    exposure,
    positions: positionsOut,
  };
}

/** Datos de un fondo para el informe: gastos, mayores posiciones, sectores y métricas mirando a través. */
function fundFacts(etf: EtfData | null): PositionFacts["fund"] {
  if (!etf) return null;
  const holdings = etf.nport?.holdings?.filter((h) => h.type === "EC" || h.type === null) ?? [];
  const top = holdings.length ? holdings.slice(0, 10).map((h) => ({ ticker: h.ticker, name: h.name, pct: h.pct })) : (etf.yahoo?.top ?? []).map((h) => ({ ticker: h.symbol, name: h.name, pct: h.pct }));
  const lt = etf.lookThrough;
  return {
    expenseRatioPct: etf.profile?.expenseRatio ?? null,
    holdings: etf.nport?.count ?? null,
    top10Pct: r1(top.reduce((a, h) => a + (h.pct ?? 0), 0)),
    topHoldings: top,
    sectors: etf.yahoo?.sectors?.length ? etf.yahoo.sectors : lt?.sectors ?? [],
    lookThrough: lt
      ? {
          pe: r1(lt.pe),
          forwardPe: r1(lt.forwardPe),
          peg: r2(lt.peg),
          epsGrowth3yPct: r1(lt.epsGrowth3y),
          revenueGrowth3yPct: r1(lt.revenueGrowth3y),
          operatingMarginPct: r1(lt.operatingMargin),
          roicPct: r1(lt.roic),
          fcfYieldPct: r1(lt.fcfYield),
          healthScore: r1(lt.healthScore),
          coveragePct: r1(lt.coveragePct),
        }
      : null,
  };
}
