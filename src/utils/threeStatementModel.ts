// src/utils/threeStatementModel.ts
// Motor del modelo de 3 estados (resultados, balance y flujo de caja) y de la valoración DCF.
// Metodología: AGENTS.md §11. `runDcf` es la única puerta de entrada: la usan la pantalla de Análisis, la vista
// Valoración de Posiciones, la ficha de cada posición y el informe con IA, para que todas den la misma cifra.
//
// Principios:
//  - Solo datos reportados: una partida que falta no se inventa. Si sin ella no se puede valorar (bancos,
//    inmobiliarias, empresas con pérdidas, sin capex publicado) no se da un valor: `status` dice por qué.
//  - Crecer cuesta dinero: en los años 6-10 y a perpetuidad la reinversión sale del crecimiento (g ÷ RONIC),
//    no del capex de la fase rápida.
//  - Se descuenta el flujo libre ANTES de intereses (FCFF) al WACC, a mitad de cada año; la deuda se resta después.
//  - La compensación en acciones (SBC) no se suma al flujo: es un coste real.

import { comparableQuarters, comparableYears } from "./perimeter";
import { calibrateEquity, discountEquity, type EquityBase } from "./equityDcf";
import { classificationOf } from "../data/tickerClassification";
import { LOCAL_CURRENCY_SCORE } from "../data/localCurrency";
import { gicsSector } from "./scoreMetrics";

export interface StatementPeriod {
  yearLabel: string;
  isHistorical: boolean;
  isTTM?: boolean;
  periodType?: "annual" | "quarterly" | "ttm";
  date?: string;

  // Estado de resultados
  revenue: number;
  revenueGrowth: number; // decimal
  costOfRevenue: number;
  grossProfit: number;
  grossMargin: number;
  operatingExpenses: number;
  operatingIncome: number; // EBIT
  operatingMargin: number;
  depreciationAmortization: number;
  netInterestExpense: number;
  preTaxIncome: number;
  taxExpense: number;
  taxRate: number;
  netIncome: number;
  netMargin: number;

  // Balance
  cashAndEquivalents: number;
  accountsReceivable: number;
  inventory: number;
  otherCurrentAssets: number;
  totalCurrentAssets: number;
  netPPE: number;
  goodwillAndIntangibles: number;
  otherNonCurrentAssets: number;
  totalAssets: number;

  accountsPayable: number;
  shortTermDebt: number;
  otherCurrentLiabilities: number;
  totalCurrentLiabilities: number;
  longTermDebt: number;
  totalDebt: number;
  otherNonCurrentLiabilities: number;
  totalLiabilities: number;
  stockholdersEquity: number;
  totalLiabilitiesAndEquity: number;
  balanceDiscrepancy: number; // Activos − (Pasivos + Patrimonio + minoritarios)

  // Flujo de caja
  netIncomeCF: number;
  depreciationCF: number;
  changeInWorkingCapital: number; // aumento del circulante (resta caja)
  operatingCashFlow: number;
  capitalExpenditures: number; // en positivo
  freeCashFlow: number; // FCF apalancado = OCF − capex
  investingCashFlow: number;
  debtNetIssuance: number;
  equityRepurchaseDividends: number; // dividendos + recompras (en positivo)
  financingCashFlow: number;
  netChangeInCash: number;
  endingCash: number;

  // Ratios
  currentRatio: number;
  netDebt: number;
  netDebtToEbitda: number;
  interestCoverage: number;
  debtToEquity: number;
  fcfConversion: number; // FCF / beneficio neto

  // Extras
  fcff?: number; // flujo de caja libre no apalancado
  stockBasedCompensation?: number;
  minorityInterest?: number;
}

/** CAGR históricos en %. NaN cuando no hay datos suficientes. */
export interface HistoricalCAGRs {
  revenueCAGR: number;
  costOfRevenueCAGR: number;
  grossProfitCAGR: number;
  operatingExpensesCAGR: number;
  operatingIncomeCAGR: number;
  netIncomeCAGR: number;
  depreciationCAGR: number;
  capexCAGR: number;
  fcfCAGR: number;
  operatingCashFlowCAGR: number;
}

export interface ModelAssumptions {
  scenario: "base" | "bull" | "bear" | "custom";
  historicalCAGRs?: HistoricalCAGRs;
  revenueGrowthRate: number; // % crecimiento medio anual de las ventas en la fase 1 (años 1–5)
  growthShape?: number[] | null; // empresas que crecen muy rápido: cómo se reparte ese crecimiento entre los 5 años
  operatingMarginStart: number; // % margen EBIT de partida
  operatingMarginTarget: number; // % margen EBIT que se alcanza en el año 5
  grossMarginTarget: number; // % (informativo: el gasto operativo se mantiene en % de ventas)
  taxRateTarget: number; // % tipo efectivo
  capexPercentRevenue: number; // % capex/ventas en el año 5
  deprecPercentRevenue: number; // % D&A/ventas en el año 5
  nwcPercentRevenue: number; // % circulante operativo / ventas (informativo, sale del balance)
  nwcCashShare?: number; // parte del aumento del circulante que paga con su caja (1 si no se indica)
  costOfDebtInterestRate: number; // % coste bruto de la deuda
  annualDebtRepaymentPct?: number; // obsoleto: la deuda se mantiene
  dividendPayoutRatio: number; // % del beneficio que se reparte (dividendos + recompras)

  discountRateWacc: number; // %
  terminalGrowthRate: number; // %
  dilutedShares: number;
  riskFreeRate: number; // %
  equityRiskPremium: number; // %
  beta: number; // beta usada en el CAPM (ajustada)
  acquiredAmortPct: number; // % de ventas: amortización de intangibles comprados (no es un coste recurrente)
  roic: number | null; // % rentabilidad del capital invertido sin fondo de comercio
}

/** Avisos: el texto (ES/EN) lo pone la pantalla con `flagText` (components/dcf/dcfText.ts). */
export interface DCFFlag {
  level: "ok" | "warn" | "bad";
  code:
    | "stale_quote" | "terminal_growth_capped" | "negative_fcff" | "terminal_heavy" | "ebitda_gap" | "terminal_multiple"
    | "history_negative_fcf" | "low_margin" | "wacc_capped" | "ke_capped" | "return_reset" | "beta_missing" | "beta_odd" | "leverage" | "margin_reset" | "recent_losses" | "one_off" | "acquisition" | ModelCalibration["notes"][number];
  v?: Record<string, number>;
}

/** Por qué no se puede valorar una empresa con un DCF. */
export type DcfBlock = "financial" | "reit" | "no_profit" | "past_losses" | "no_capex" | "no_shares" | "no_data" | "debt_exceeds" | "burns_capital" | "foreign";

export interface DcfYear {
  year: number;
  revenue: number;
  growth: number; // decimal
  nopat: number; // beneficio operativo después de impuestos (sin amortización de intangibles comprados)
  reinvestment: number; // lo que se reinvierte para crecer
  fcf: number; // FCFF = nopat − reinversión
  discountFactor: number;
  pv: number;
}

export interface DCFValuationResult {
  years: DcfYear[];
  sumPvFcf: number;
  terminalFcf: number; // FCFF del año 11
  terminalReinvestmentRate: number; // decimal
  ronic: number; // decimal: rentabilidad de lo que se invierte a perpetuidad
  terminalValueGross: number;
  pvTerminalValue: number;
  pctTerminalValue: number;
  enterpriseValue: number;
  totalDebt: number;
  totalCash: number;
  netDebt: number;
  minorityInterest: number;
  equityValue: number;
  shares: number;
  fairValuePerShare: number;
  currentPrice: number;
  upsideDownsidePct: number;
  costOfEquity: number; // %
  costOfDebtNet: number; // %
  weightEquity: number; // %
  weightDebt: number; // %
  terminalGrowthUsed: number; // %
  impliedEvEbitda: number | null;
  marketEvEbitda: number | null;
  terminalExitMultiple: number | null; // VT / EBITDA del año 10
  sensitivityMatrix: { wacc: number; terminalGrowth: number; fairValue: number; valid: boolean }[][];
  flags: DCFFlag[];
}

export type CompanyKind = "general" | "cyclical" | "financial" | "reit";

export interface ModelCalibration {
  kind: CompanyKind;
  notes: ("float_cash" | "captive_finance" | "capex_assumed" | "da_missing")[];
  missing: string[]; // partidas sin publicar que cambian el resultado (capex, amortizaciones)
  revenueCagr: number | null; // %
  cagrYears: number;
  spunOff?: boolean; // se separó de parte del negocio: cagrYears solo cuenta los ejercicios comparables
  latestYoY: number | null; // % 12 meses frente a los 12 anteriores (o último ejercicio)
  latestQuarterYoY: number | null; // %
  growthRaw: number | null; // %
  growthNormalized: number; // %
  growthShape: number[] | null; // reparto del crecimiento entre los años 1-5 (null: el mismo cada año)
  growthRule: "none" | "cut" | "cap" | "floor" | "cyclical" | "acquisition" | "financial" | "default";
  grossMargin: number; // %
  opMargin: number; // % actual (12 meses)
  opMarginStart: number; // % punto de partida: el actual, sin cargos de un solo trimestre
  opMarginHist: number | null; // % mediana de 3 ejercicios (cíclicas: media de todos)
  opMarginTarget: number; // % en el año 5
  recentLosses: boolean; // perdió dinero en alguno de los 3 últimos ejercicios: su margen no se mezcla con el de entonces
  marginGain: number; // puntos de margen que se suman al de hoy si, tras las pérdidas, sigue mejorando
  daPct: number; // % (último dato)
  daTarget: number; // % (año 5)
  acquiredAmortPct: number; // %
  capexPct: number; // % (último dato)
  capexHistAvg: number; // %
  capexTarget: number; // % (año 5)
  nwcPct: number; // %
  nwcCashShare: number; // 0-1: parte del circulante comercial que al crecer sale de su caja (el resto lo adelantan sus clientes)
  taxRate: number; // %
  taxYears: number; // ejercicios usados (0: tipo estándar)
  costOfDebt: number; // % lo que costaría hoy (para el WACC)
  interestRate: number; // % lo que paga de verdad (para los intereses proyectados)
  payoutRatio: number; // %
  sbcPct: number; // % SBC / ventas
  roic: number | null; // %
  beta: number | null;
  betaAdjusted: number;
  riskFreeRate: number; // %
  equityRiskPremium: number; // %
  costOfEquity: number; // %
  costOfDebtNet: number; // %
  weightEquity: number; // %
  weightDebt: number; // %
  waccRaw: number; // %
  wacc: number; // %
  dilutedShares: number;
  totalDebt: number;
  debtSource: "sec" | "yahoo";
  totalCash: number;
  terminalGrowth: number; // %
  minorityInterest: number;
  marketCap: number;
}

/** Supuestos de mercado: el bono a 10 años llega de Yahoo en /api/stock (`riskFreeRate`); este es el de respaldo. */
export const DEFAULT_RISK_FREE = 5.0;
/** Punto medio entre las dos referencias habituales: Damodaran (4,2 %, implícita) y Kroll (5,0 %). Revisar cada año. */
export const EQUITY_RISK_PREMIUM = 4.6;
const WACC_FLOOR = 7;
const WACC_CEIL = 14;

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

const DAY = 24 * 60 * 60 * 1000;

function num(v: any): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round1 = (v: number) => Math.round(v * 10) / 10;
const time = (d: any) => new Date(d).getTime();

const median = (xs: number[]) => {
  const v = [...xs].sort((x, y) => x - y);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/** Gasto por intereses: la partida de resultados o lo más parecido que publique la empresa. */
const interestOf = (p: any) => Math.abs(num(p?.interestExpense) ?? num(p?.interestExpenseOther) ?? num(p?.interestPaid) ?? 0);

/** EBIT: beneficio operativo o, si la empresa no publica esa línea (J&J, ExxonMobil, KLA), antes de impuestos + intereses. */
export function ebitOf(p: any): number | undefined {
  const oi = num(p?.operatingIncome) ?? num(p?.EBIT);
  if (oi !== undefined) return oi;
  const pt = num(p?.pretaxIncome);
  return pt === undefined ? undefined : pt + interestOf(p);
}

/** Periodos válidos (con ingresos), sin fechas repetidas, del más reciente al más antiguo. */
export function cleanPeriods(rows: any[] | undefined | null): any[] {
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  return rows
    .filter((p) => p && p.date && !isNaN(time(p.date)) && (num(p.totalRevenue) ?? 0) > 0)
    .sort((a, b) => time(b.date) - time(a.date))
    .filter((p) => {
      const key = String(p.date).slice(0, 10);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function fiscalYearOf(dateStr: string): number {
  const d = new Date(dateStr);
  return d.getUTCFullYear();
}

function monthLabel(dateStr: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  const months = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
  return `${months[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(-2)}`;
}

function quarterLabel(dateStr: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "Qtr";
  const q = Math.floor(d.getUTCMonth() / 3) + 1;
  return `Q${q}'${String(d.getUTCFullYear()).slice(-2)} (${monthLabel(dateStr)})`;
}

/** Convierte un periodo de Yahoo en un StatementPeriod sin inventar partidas. */
function statementFromRaw(
  p: any,
  prevRevenue: number | undefined,
  yearLabel: string,
  periodType: "annual" | "quarterly",
  prevCash?: number
): StatementPeriod {
  const rev = num(p.totalRevenue) ?? 0;
  const reportedGross = num(p.grossProfit);
  const reportedCost = num(p.costOfRevenue);
  const costOfRevenue = reportedCost ?? (reportedGross !== undefined ? rev - reportedGross : 0);
  const grossProfit = reportedGross ?? rev - costOfRevenue;
  const opInc = ebitOf(p) ?? 0;
  const opEx = num(p.operatingExpense) ?? grossProfit - opInc;
  const da = Math.abs(num(p.reconciledDepreciation) ?? num(p.depreciationAndAmortization) ?? 0);
  const interest = interestOf(p);
  const preTax = num(p.pretaxIncome) ?? opInc - interest;
  const taxExp = num(p.taxProvision) ?? 0;
  const netInc = num(p.netIncomeCommonStockholders) ?? num(p.netIncome) ?? preTax - taxExp;

  const cash = num(p.cashAndCashEquivalents) ?? 0;
  const ar = num(p.accountsReceivable) ?? num(p.receivables) ?? 0;
  const inv = num(p.inventory) ?? 0;
  const totalCA = num(p.currentAssets) ?? cash + ar + inv;
  const otherCA = Math.max(0, totalCA - cash - ar - inv);
  const netPPE = num(p.netPPE) ?? 0;
  const gw = num(p.goodwillAndOtherIntangibleAssets) ?? 0;
  const totalAssets = num(p.totalAssets) ?? totalCA + netPPE + gw;
  const otherNCA = totalAssets - totalCA - netPPE - gw;

  const ap = num(p.accountsPayable) ?? num(p.payables) ?? 0;
  const stDebt = num(p.currentDebt) ?? num(p.currentDebtAndCapitalLeaseObligation) ?? 0;
  const totalDebt = num(p.totalDebt) ?? num(p.debtOther) ?? stDebt + (num(p.longTermDebt) ?? 0);
  const ltDebt = Math.max(0, totalDebt - stDebt);
  const totalCL = num(p.currentLiabilities) ?? ap + stDebt;
  const otherCL = Math.max(0, totalCL - ap - stDebt);
  const equity = num(p.stockholdersEquity) ?? num(p.commonStockEquity) ?? 0;
  const minority = num(p.minorityInterest) ?? 0;
  const totalLiab = num(p.totalLiabilitiesNetMinorityInterest) ?? totalAssets - equity - minority;
  const otherNCL = totalLiab - totalCL - ltDebt;

  const ocf = num(p.operatingCashFlow) ?? netInc + da;
  const capex = Math.abs(num(p.capitalExpenditure) ?? 0);
  const fcf = num(p.freeCashFlow) ?? ocf - capex;
  const cfi = num(p.investingCashFlow) ?? -capex;
  const cff = num(p.financingCashFlow) ?? 0;
  const distributions = Math.abs(num(p.cashDividendsPaid) ?? 0) + Math.abs(num(p.repurchaseOfCapitalStock) ?? 0);
  const changeWC = -(num(p.changeInWorkingCapital) ?? 0); // Yahoo: negativo = consume caja
  const netChange = num(p.changesInCash) ?? (prevCash !== undefined ? cash - prevCash : ocf + cfi + cff);
  const sbc = num(p.stockBasedCompensation) ?? 0;

  const taxRate = preTax > 0 ? clamp(taxExp / preTax, 0, 0.5) : 0;
  const netDebt = totalDebt - cash;
  const ebitda = opInc + da;

  return {
    yearLabel,
    isHistorical: true,
    periodType,
    date: p.date,
    revenue: rev,
    revenueGrowth: prevRevenue && prevRevenue > 0 ? rev / prevRevenue - 1 : NaN,
    costOfRevenue,
    grossProfit,
    grossMargin: rev > 0 ? grossProfit / rev : 0,
    operatingExpenses: opEx,
    operatingIncome: opInc,
    operatingMargin: rev > 0 ? opInc / rev : 0,
    depreciationAmortization: da,
    netInterestExpense: interest,
    preTaxIncome: preTax,
    taxExpense: taxExp,
    taxRate,
    netIncome: netInc,
    netMargin: rev > 0 ? netInc / rev : 0,

    cashAndEquivalents: cash,
    accountsReceivable: ar,
    inventory: inv,
    otherCurrentAssets: otherCA,
    totalCurrentAssets: totalCA,
    netPPE,
    goodwillAndIntangibles: gw,
    otherNonCurrentAssets: otherNCA,
    totalAssets,

    accountsPayable: ap,
    shortTermDebt: stDebt,
    otherCurrentLiabilities: otherCL,
    totalCurrentLiabilities: totalCL,
    longTermDebt: ltDebt,
    totalDebt,
    otherNonCurrentLiabilities: otherNCL,
    totalLiabilities: totalLiab,
    stockholdersEquity: equity,
    totalLiabilitiesAndEquity: totalLiab + equity + minority,
    balanceDiscrepancy: Math.round(totalAssets - totalLiab - equity - minority),

    netIncomeCF: netInc,
    depreciationCF: da,
    changeInWorkingCapital: changeWC,
    operatingCashFlow: ocf,
    capitalExpenditures: capex,
    freeCashFlow: fcf,
    investingCashFlow: cfi,
    debtNetIssuance: num(p.netIssuancePaymentsOfDebt) ?? 0,
    equityRepurchaseDividends: distributions,
    financingCashFlow: cff,
    netChangeInCash: netChange,
    endingCash: cash,

    currentRatio: totalCL > 0 ? totalCA / totalCL : 0,
    netDebt,
    netDebtToEbitda: ebitda > 0 ? netDebt / (periodType === "quarterly" ? ebitda * 4 : ebitda) : 0,
    interestCoverage: interest > 0 ? opInc / interest : Infinity,
    debtToEquity: equity > 0 ? totalDebt / equity : 0,
    fcfConversion: netInc > 0 ? fcf / netInc : 0,

    fcff: opInc * (1 - (taxRate || 0.21)) + da - capex - changeWC,
    stockBasedCompensation: sbc,
    minorityInterest: minority,
  };
}

// ---------------------------------------------------------------------------
// Históricos, TTM y año en curso
// ---------------------------------------------------------------------------

export function buildHistoricalStatements(annualData: any[], _shares = 1): StatementPeriod[] {
  const clean = cleanPeriods(annualData).reverse(); // del más antiguo al más reciente
  return clean.map((p, idx) => {
    const prev = idx > 0 ? clean[idx - 1] : undefined;
    return statementFromRaw(
      p,
      prev ? num(prev.totalRevenue) : undefined,
      `FY${fiscalYearOf(p.date)}`,
      "annual",
      prev ? num(prev.cashAndCashEquivalents) : undefined
    );
  });
}

export function buildQuarterlyHistoricalStatements(quarterlyData: any[], _shares = 1): StatementPeriod[] {
  const clean = cleanPeriods(quarterlyData).reverse();
  return clean.map((p, idx) => {
    // Crecimiento interanual (mismo trimestre del año anterior) si existe; si no, trimestral.
    const yearAgo = clean.slice(0, idx).find((q) => Math.abs(time(p.date) - time(q.date) - 365 * DAY) < 45 * DAY);
    const prev = yearAgo ?? (idx > 0 ? clean[idx - 1] : undefined);
    return statementFromRaw(
      p,
      prev ? num(prev.totalRevenue) : undefined,
      quarterLabel(p.date),
      "quarterly",
      idx > 0 ? num(clean[idx - 1].cashAndCashEquivalents) : undefined
    );
  });
}

/**
 * Últimos doce meses: suma de los 4 últimos trimestres válidos y balance del más reciente.
 * Devuelve null si no hay 4 trimestres o si el último trimestre coincide con el cierre anual
 * (en ese caso el último ejercicio ya es el TTM).
 */
export function buildTTMStatementPeriod(quarterlyData: any[], annualData: any[]): StatementPeriod | null {
  const q = cleanPeriods(quarterlyData);
  const a = cleanPeriods(annualData);
  if (q.length < 4) return null;
  const last4 = q.slice(0, 4);
  // Los 4 trimestres deben ser consecutivos (aprox. 1 año entre el primero y el último).
  const span = time(last4[0].date) - time(last4[3].date);
  if (span > 310 * DAY || span < 240 * DAY) return null;
  if (a[0] && time(q[0].date) <= time(a[0].date) + 20 * DAY) return null;

  const sum = (k: string, abs = false) =>
    last4.reduce((s, p) => {
      const v = num(p[k]);
      return s + (v === undefined ? 0 : abs ? Math.abs(v) : v);
    }, 0);
  const has = (k: string) => last4.every((p) => num(p[k]) !== undefined);

  const latest = { ...q[0] };
  const flowKeys = [
    "totalRevenue", "costOfRevenue", "grossProfit", "operatingIncome", "operatingExpense", "pretaxIncome",
    "taxProvision", "netIncomeCommonStockholders", "netIncome", "operatingCashFlow", "freeCashFlow",
    "investingCashFlow", "financingCashFlow", "changeInWorkingCapital", "stockBasedCompensation",
    "netIssuancePaymentsOfDebt", "changesInCash",
  ];
  // Un trimestre sin la partida (capex o amortizaciones que solo van en el 10-K): la del último ejercicio en % de ventas
  const scale = a[0] && num(a[0].totalRevenue)! > 0 ? sum("totalRevenue") / num(a[0].totalRevenue)! : 0;
  const fromFY = (k: string) => (scale > 0 && num(a[0]?.[k]) !== undefined ? num(a[0][k])! * scale : undefined);
  latest.EBIT = undefined; // el del trimestre, no el de 12 meses
  latest.EBITDA = undefined;
  for (const k of flowKeys) latest[k] = has(k) ? sum(k) : undefined;
  latest.interestExpenseOther = has("interestExpenseOther") ? sum("interestExpenseOther", true) : fromFY("interestExpenseOther");
  latest.interestPaid = has("interestPaid") ? sum("interestPaid", true) : fromFY("interestPaid");
  if (latest.operatingIncome === undefined && latest.pretaxIncome === undefined) latest.operatingIncome = fromFY("operatingIncome");
  if (latest.operatingCashFlow === undefined) latest.operatingCashFlow = fromFY("operatingCashFlow");
  latest.reconciledDepreciation = has("reconciledDepreciation") ? sum("reconciledDepreciation", true)
    : has("depreciationAndAmortization") ? sum("depreciationAndAmortization", true) : fromFY("reconciledDepreciation");
  latest.depreciationAndAmortization = undefined;
  latest.interestExpense = has("interestExpense") ? sum("interestExpense", true) : fromFY("interestExpense");
  latest.capitalExpenditure = has("capitalExpenditure") ? -sum("capitalExpenditure", true) : fromFY("capitalExpenditure");
  latest.cashDividendsPaid = sum("cashDividendsPaid", true);
  latest.repurchaseOfCapitalStock = sum("repurchaseOfCapitalStock", true);
  if (latest.freeCashFlow === undefined && latest.operatingCashFlow !== undefined && latest.capitalExpenditure !== undefined) {
    latest.freeCashFlow = latest.operatingCashFlow + latest.capitalExpenditure;
  }

  const period = statementFromRaw(latest, a[0] ? num(a[0].totalRevenue) : undefined, "TTM (LTM)", "annual",
    a[0] ? num(a[0].cashAndCashEquivalents) : undefined);
  return { ...period, isTTM: true, periodType: "ttm" };
}

// ---------------------------------------------------------------------------
// CAGR históricos
// ---------------------------------------------------------------------------

/** CAGR entre el dato más reciente y el más antiguo positivos (en %). NaN si no se puede calcular. */
function cagrOf(values: (number | undefined)[]): number {
  // values: del más reciente al más antiguo
  const latestIdx = values.findIndex((v) => v !== undefined);
  if (latestIdx < 0) return NaN;
  const latest = values[latestIdx]!;
  if (latest <= 0) return NaN;
  for (let i = values.length - 1; i > latestIdx; i--) {
    const v = values[i];
    if (v !== undefined && v > 0) return (Math.pow(latest / v, 1 / (i - latestIdx)) - 1) * 100;
  }
  return NaN;
}

export function computeHistoricalCAGRs(annualData: any[]): HistoricalCAGRs {
  const a = cleanPeriods(annualData);
  const col = (k: string, abs = false) => a.map((p) => {
    const v = num(p[k]);
    return v === undefined ? undefined : abs ? Math.abs(v) : v;
  });
  const fcf = a.map((p) => {
    const v = num(p.freeCashFlow);
    if (v !== undefined) return v;
    const ocf = num(p.operatingCashFlow);
    const capex = num(p.capitalExpenditure);
    return ocf !== undefined ? ocf - Math.abs(capex ?? 0) : undefined;
  });
  const r = (v: number) => (Number.isFinite(v) ? round1(v) : NaN);
  return {
    revenueCAGR: r(cagrOf(col("totalRevenue"))),
    costOfRevenueCAGR: r(cagrOf(col("costOfRevenue"))),
    grossProfitCAGR: r(cagrOf(col("grossProfit"))),
    operatingExpensesCAGR: r(cagrOf(col("operatingExpense"))),
    operatingIncomeCAGR: r(cagrOf(a.map(ebitOf))),
    netIncomeCAGR: r(cagrOf(col("netIncomeCommonStockholders"))),
    depreciationCAGR: r(cagrOf(col("reconciledDepreciation", true))),
    capexCAGR: r(cagrOf(col("capitalExpenditure", true))),
    fcfCAGR: r(cagrOf(fcf)),
    operatingCashFlowCAGR: r(cagrOf(col("operatingCashFlow"))),
  };
}

// ---------------------------------------------------------------------------
// Calibración (escenario base)
// ---------------------------------------------------------------------------

/**
 * Normaliza un crecimiento histórico para proyectarlo como media anual de 5 años: tope del 25 % y suelo del −10 %. Por
 * encima del 40 %, un tercio de lo que crece, entre el 25 y el 30 %: lo que mantuvieron de media las que crecían así.
 */
export function normalizeGrowth(raw: number): { g: number; rule: ModelCalibration["growthRule"] } {
  if (raw > 40) return { g: round1(clamp(raw / 3, 25, 30)), rule: "cut" };
  if (raw > 25) return { g: 25, rule: "cap" };
  if (raw < -10) return { g: -10, rule: "floor" };
  return { g: round1(raw), rule: "none" };
}

/**
 * Una empresa que crece a más del 40 % no pasa a crecer lo mismo cada año: el primero hace el 60 % de su ritmo (hasta el
 * 60 %) y lo que pasa del 20 % se queda en un tercio cada año. Devuelve cuánto se aparta cada año de la media (producto 1),
 * para que el crecimiento medio siga siendo el supuesto que se enseña y se puede cambiar.
 */
function fastGrowthShape(raw: number): number[] {
  const first = Math.min(60, raw * 0.6);
  const path = [0, 1, 2, 3, 4].map((t) => 1 + (20 + (first - 20) * Math.pow(0.35, t)) / 100);
  const mean = Math.pow(path.reduce((x, y) => x * y, 1), 1 / path.length);
  return path.map((x) => x / mean);
}

/** Crecimiento de cada uno de los años 1-5 (decimal). */
export const growthPath = (a: Pick<ModelAssumptions, "revenueGrowthRate" | "growthShape">): number[] =>
  [0, 1, 2, 3, 4].map((i) => (1 + a.revenueGrowthRate / 100) * (a.growthShape?.[i] ?? 1) - 1);

/** Cíclica con menos de 5 ejercicios comparables: el punto medio del intervalo de 0-5 %. */
const CYCLICAL_SPIN_GROWTH = 2.5;

const PAYMENTS_AND_DATA = /payment|exchanges & data|insurance brokers/i;
const CYCLICAL = /airline|machinery|automobile|automotive parts|homebuilding|steel|copper|aluminum|commodity chemicals|fertilizer|agricultural chemicals|trucking|cargo ground|marine/i;
/** Aseguradoras médicas: casi toda su caja responde de siniestros pendientes de pago; no es del accionista. */
const HEALTH_PLANS = /managed health care|healthcare plans/i;
/** Con financiera propia: su deuda incluye los préstamos a clientes y el DCF, que la resta entera, sale bajo. */
const CAPTIVE_FINANCE = new Set(["F", "GM", "DE", "CAT", "PCAR", "HOG", "CNH", "TM", "HMC"]);
/** De ciclos aunque sus cuentas no lo enseñen: las de SanDisk y las de Western Digital sin ella empiezan en plena caída. */
const KNOWN_CYCLICAL = new Set(["SNDK", "WDC"]);
const STABLE_MATERIALS = /industrial gases|specialty chemicals|packaging/i;

/**
 * Tipo de empresa: decide si el DCF sirve y cómo se normaliza. Bancos, aseguradoras, gestoras e
 * inmobiliarias (REIT) no se pueden valorar con un flujo antes de intereses. Cíclica: por sector o porque
 * algún ejercicio acabó en pérdidas operativas con las ventas a la baja (Micron, Intel, SanDisk). Tras separarse de
 * parte del negocio solo cuentan los ejercicios comparables: las pérdidas del conglomerado no hacen cíclica a GE.
 */
export function companyKind(quote: any, annual: any[], quarterly: any[]): CompanyKind {
  const c = quote?.symbol ? classificationOf(String(quote.symbol)) : undefined;
  const sector = gicsSector(c?.sector ?? quote?.sector ?? quote?.profile?.sector) ?? "";
  const sub = c?.subsector ?? quote?.industry ?? quote?.profile?.industry ?? "";
  if (sector === "Financials" && !PAYMENTS_AND_DATA.test(sub) && !/credit services/i.test(sub)) return "financial";
  if (/\bREIT|real estate development/i.test(sub)) return "reit";
  if (sector === "Energy" || (sector === "Materials" && !STABLE_MATERIALS.test(sub)) || CYCLICAL.test(sub) || KNOWN_CYCLICAL.has(String(quote?.symbol ?? ""))) return "cyclical";
  const own = cleanPeriods(annual), asc = own.slice(0, comparableYears(own, cleanPeriods(quarterly))).reverse();
  for (let i = 1; i < asc.length; i++) {
    const e = ebitOf(asc[i]);
    if (e !== undefined && e < 0 && num(asc[i].totalRevenue)! < num(asc[i - 1].totalRevenue)! * 0.95) return "cyclical";
  }
  return "general";
}

/** Supuestos del escenario base a partir de los estados y de la cotización. */
export function calibrateModel(annualData: any[], quarterlyData: any[], quote: any, anchor: StatementPeriod | undefined): ModelCalibration {
  const a = cleanPeriods(annualData);
  const q = cleanPeriods(quarterlyData);
  const kind = companyKind(quote, a, q);
  const missing: string[] = [];
  const known = (k: string) => a.slice(0, 2).some((p) => num(p[k]) !== undefined) || q.slice(0, 4).some((p) => num(p[k]) !== undefined);
  // Sin capex publicado: con poco inmovilizado (Airbnb) se toma igual a las amortizaciones; si no, no se valora
  const netPPE = num(q[0]?.netPPE) ?? num(a[0]?.netPPE);
  const lightCapex = !known("capitalExpenditure") && netPPE !== undefined && netPPE < 0.05 * (num(a[0]?.totalRevenue) ?? 0);
  if (!known("capitalExpenditure") && !lightCapex) missing.push("capex");
  if (!known("reconciledDepreciation") && !known("depreciationAndAmortization")) missing.push("da");

  // Crecimiento: media de tres lecturas, de la más estructural a la más reciente: crecimiento anual medio de
  // los ejercicios disponibles, últimos 12 meses frente a los 12 anteriores y último trimestre interanual.
  // Si se separó de parte del negocio, los ejercicios de antes no cuentan: harían parecer que sus ventas caen.
  const comparable = comparableYears(a, q), sameQuarters = comparableQuarters(q) ?? Infinity;
  const years = comparable !== undefined ? a.slice(0, comparable) : a; // [] si aún no ha rehecho ningún ejercicio
  const cagrs = computeHistoricalCAGRs(years);
  const revenueCagr = Number.isFinite(cagrs.revenueCAGR) ? cagrs.revenueCAGR : null;
  const revOf = (p: any) => num(p?.totalRevenue) ?? 0;
  const gap = (x: any, y: any) => Math.round((time(x.date) - time(y.date)) / DAY);
  let latestYoY: number | null = null;
  if (sameQuarters < 8) {
    // Se separó hace menos de dos años: solo los trimestres comparables que tienen también el de un año antes
    const m = sameQuarters - 4, sum = (from: number) => q.slice(from, from + m).reduce((s, p) => s + revOf(p), 0);
    if (m > 0 && Math.abs(gap(q[0], q[4]) - 365) < 20 && sum(4) > 0) latestYoY = round1((sum(0) / sum(4) - 1) * 100);
  } else if (q.length >= 8 && Math.abs(gap(q[0], q[4]) - 365) < 20 && Math.abs(gap(q[0], q[7]) - 640) < 40) {
    const now = q.slice(0, 4).reduce((s, p) => s + revOf(p), 0);
    const prev = q.slice(4, 8).reduce((s, p) => s + revOf(p), 0);
    if (prev > 0) latestYoY = round1((now / prev - 1) * 100);
  } else if (a[1] && revOf(a[1]) > 0) latestYoY = round1((revOf(a[0]) / revOf(a[1]) - 1) * 100);
  const yearAgo = q[0] && q.slice(0, sameQuarters === Infinity ? undefined : sameQuarters).find((x) => Math.abs(gap(q[0], x) - 365) < 20);
  const qYahoo = num(quote?.revenueGrowth);
  const latestQuarterYoY = yearAgo && revOf(yearAgo) > 0
    ? round1((revOf(q[0]) / revOf(yearAgo) - 1) * 100)
    : qYahoo !== undefined && Math.abs(qYahoo) < 5 ? round1(qYahoo * 100) : null;
  // Con menos de 4 ejercicios comparables, uno solo pesa demasiado (Becton Dickinson: una compra): quedan las otras dos
  const history = comparable !== undefined && comparable < 4 ? null : revenueCagr;
  const parts = [history, latestYoY, latestQuarterYoY].filter((v): v is number => v !== null);
  let growthRaw = parts.length ? round1(parts.reduce((s, v) => s + v, 0) / parts.length) : null;
  let { g: growthNormalized, rule: growthRule } = growthRaw === null ? { g: 5, rule: "default" as const } : normalizeGrowth(growthRaw);
  // Compra reciente (fondo de comercio e intangibles suben más del 10 % del activo en los dos últimos años, que son
  // los que comparan los 12 meses): el salto de ventas no se repite. Vale el crecimiento de los ejercicios
  // cerrados, si es menor (Keurig Dr Pepper con JDE Peet's, Synopsys con Ansys).
  const gwNow = num(q[0]?.goodwillAndOtherIntangibleAssets), assets = num(q[0]?.totalAssets);
  const gwBefore = [yearAgo, q[7]].map((p) => num(p?.goodwillAndOtherIntangibleAssets)).filter((v): v is number => v !== undefined);
  if (gwNow !== undefined && gwBefore.length && assets && gwNow - Math.min(...gwBefore) > assets * 0.1 && revenueCagr !== null && revenueCagr < growthNormalized) {
    growthNormalized = Math.min(growthNormalized, normalizeGrowth(Math.max(revenueCagr, 2)).g); // al menos la inflación (Lowe's)
    growthRule = "acquisition";
  }
  if (kind === "cyclical" && comparable !== undefined && comparable < 5) {
    // Tan pocos ejercicios no cubren un ciclo: Western Digital sale de su mínimo creciendo al 27 %
    growthRaw = revenueCagr;
    growthNormalized = round1(clamp(revenueCagr ?? CYCLICAL_SPIN_GROWTH, 0, CYCLICAL_SPIN_GROWTH));
    growthRule = "cyclical";
  } else if (kind === "cyclical" && revenueCagr !== null) {
    // Cíclica: el último año dice en qué punto del ciclo está, no a qué ritmo crece
    growthRaw = revenueCagr;
    growthNormalized = round1(clamp(revenueCagr, 0, 5));
    growthRule = "cyclical";
  }

  const growthShape = growthRule === "cut" && growthRaw !== null ? fastGrowthShape(growthRaw) : null;

  const rev = anchor?.revenue || revOf(a[0]) || 0;
  const pct = (v: number) => (rev > 0 ? (v / rev) * 100 : 0);
  const opMargin = round1(anchor ? anchor.operatingMargin * 100 : 0);
  const grossMargin = round1(anchor ? anchor.grossMargin * 100 : 0);

  // Margen del año 5: punto medio entre el actual y la mediana de 3 ejercicios, para que un cargo o un año
  // excepcional no se proyecte para siempre. Cíclicas: la mediana de todos los ejercicios (medio ciclo)
  // con el perímetro de hoy: los del conglomerado hundían el margen de GE del 17,7 % al 6,5 %.
  const margins = years.slice(0, kind === "cyclical" ? 11 : 3)
    .map((p) => { const e = ebitOf(p); return e === undefined ? undefined : (e / revOf(p)) * 100; })
    .filter((v): v is number => v !== undefined);
  const opMarginHist = margins.length >= 2 ? round1(median(margins)) : null;
  // Cargo puntual (compra de investigación de Gilead, deterioros): hunde un trimestre, no los cuatro. Si el margen de
  // 12 meses queda muy por debajo del trimestre mediano, el punto de partida es ese trimestre mediano.
  const qm = q.slice(0, 4).map((p) => { const e = ebitOf(p); return e === undefined ? undefined : (e / revOf(p)) * 100; }).filter((v): v is number => v !== undefined);
  const typical = anchor?.isTTM && qm.length === 4 ? median(qm) : opMargin;
  const opMarginStart = typical > 0 && typical - opMargin > Math.max(3, typical * 0.25) ? round1(typical) : opMargin;
  // Cíclica por debajo de su media: no se da por hecha la recuperación completa
  const midMargin = opMarginHist === null ? opMarginStart : round1((opMarginStart + opMarginHist) / 2);
  // Ha dejado atrás las pérdidas y sigue vendiendo más: esos años no son "lo habitual" y no tiran del margen hacia abajo.
  // En 59 empresas con ese patrón, mantenerlo se equivocó menos que el punto medio a uno, tres y cinco años (AGENTS.md §11).
  const recentLosses = kind === "general" && opMarginStart > midMargin && margins.some((m) => m < 0) && (latestYoY ?? 0) > 0 && !!a[1] && revOf(a[0]) > revOf(a[1]);
  // Y si sigue mejorando, se suma la mitad de lo que ganó el margen en el último trimestre interanual (hasta 10 puntos), sin pasar del de ese trimestre:
  // los 12 meses van por detrás de una empresa que acaba de darse la vuelta (GE Vernova).
  const marginOf = (p: any) => { const e = p && ebitOf(p); return e === undefined ? undefined : (e / revOf(p)) * 100; };
  const lastM = marginOf(q[0]), agoM = marginOf(yearAgo), before = q.slice(4, 8), prevRev = before.reduce((s, p) => s + revOf(p), 0);
  const prevM = before.length === 4 && sameQuarters >= 8 && before.every((p) => ebitOf(p) !== undefined) ? (before.reduce((s, p) => s + ebitOf(p)!, 0) / prevRev) * 100 : undefined;
  const marginGain = recentLosses && opMarginStart > 0 && lastM !== undefined && agoM !== undefined && lastM > agoM && prevM !== undefined && opMargin > prevM ? round1(clamp(lastM - opMarginStart, 0, Math.min(lastM - agoM, 10) / 2)) : 0;
  const opMarginTarget = recentLosses ? round1(opMarginStart + marginGain)
    : kind === "cyclical" && opMarginHist !== null ? Math.min(opMarginHist, midMargin)
    : midMargin;

  // Capex: punto medio entre el actual y la media de 4 ejercicios (normaliza picos de inversión)
  const reportedDa = round1(anchor ? pct(anchor.depreciationAmortization) : 0);
  const capexPct = lightCapex ? round1(Math.min(reportedDa, pct(netPPE ?? 0))) : round1(anchor ? pct(anchor.capitalExpenditures) : 0);
  const capexRatios = (years.length ? years : a).slice(0, 4).filter((p) => num(p.capitalExpenditure) !== undefined).map((p) => (Math.abs(num(p.capitalExpenditure)!) / revOf(p)) * 100);
  if (anchor?.isTTM && known("capitalExpenditure")) capexRatios.unshift(capexPct);
  const capexHistAvg = round1(capexRatios.length ? capexRatios.reduce((s, v) => s + v, 0) / capexRatios.length : capexPct);
  const capexMid = (capexPct + capexHistAvg) / 2;
  // Amortizaciones: la parte de intangibles comprados con adquisiciones (Broadcom, Salesforce) no hay que
  // reponerla; el resto converge al 75 % del capex y el capex nunca baja de ella. Sin publicar: ese 75 %.
  let daPct = reportedDa;
  if (missing.includes("da")) daPct = round1(capexPct * 0.75);
  const intangibles = num(q[0]?.otherIntangibleAssets) ?? num(a[0]?.otherIntangibleAssets) ?? 0;
  const acquiredAmortPct = round1(clamp(daPct - capexMid, 0, pct(intangibles * 0.3)));
  const depreciation = Math.max(daPct - acquiredAmortPct, capexMid * 0.75);
  const daTarget = round1(depreciation + acquiredAmortPct);
  const capexTarget = round1(Math.max(capexMid, depreciation));

  const nwcPct = round1(anchor ? pct(anchor.accountsReceivable + anchor.inventory - anchor.accountsPayable) : 0);
  // Quien cobra por adelantado (turbinas, suscripciones) no pone de su bolsillo el circulante con el que crece: cuenta todo
  // el del último ejercicio (activo y pasivo corrientes, sin caja ni deuda), no solo clientes + existencias − proveedores.
  const y0 = a[0], trade = y0 ? (num(y0.accountsReceivable) ?? NaN) + (num(y0.inventory) ?? 0) - (num(y0.accountsPayable) ?? NaN) : NaN;
  const whole = y0 ? (num(y0.currentAssets) ?? NaN) - (num(y0.cashAndCashEquivalents) ?? 0) - (num(y0.shortTermInvestments) ?? 0) - (num(y0.currentLiabilities) ?? NaN) + (num(y0.currentDebt) ?? 0) : NaN;
  const nwcCashShare = nwcPct > 0 && trade > 0 && Number.isFinite(whole) ? Math.round(clamp(whole / trade, 0, 1) * 100) / 100 : 1;

  // Tipo efectivo de los 3 últimos ejercicios, entre el 15 % (mínimo global) y el 30 %
  let taxRate = 21;
  const taxRows = a.slice(0, 3).filter((p) => (num(p.pretaxIncome) ?? 0) > 0 && num(p.taxProvision) !== undefined);
  if (taxRows.length) {
    const t = taxRows.reduce((s, p) => s + num(p.taxProvision)!, 0) / taxRows.reduce((s, p) => s + num(p.pretaxIncome)!, 0);
    taxRate = round1(clamp(t * 100, 15, 30));
  }

  // Remuneración al accionista: (dividendos + recompras) / beneficio neto de los 3 últimos ejercicios
  const payRows = a.slice(0, 3);
  const niSum = payRows.reduce((s, p) => s + (num(p.netIncomeCommonStockholders) ?? num(p.netIncome) ?? 0), 0);
  const distSum = payRows.reduce((s, p) => s + Math.abs(num(p.cashDividendsPaid) ?? 0) + Math.abs(num(p.repurchaseOfCapitalStock) ?? 0), 0);
  const payoutRatio = niSum > 0 ? round1(clamp((distSum / niSum) * 100, 0, 100)) : 0;
  const sbcPct = round1(anchor ? pct(anchor.stockBasedCompensation ?? 0) : 0);

  // Acciones diluidas. Las de Yahoo son solo las de la clase cotizada (Alphabet: 5.900 M de 12.300 M), así que
  // valen únicamente si cuadran con las del informe; si no, las diluidas del informe. Con participaciones
  // canjeables (Restaurant Brands), también las del informe.
  const latest = q[0] ?? a[0];
  const dil = num(latest?.dilutedAverageShares);
  const basic = num(latest?.basicAverageShares);
  const so = num(quote?.sharesOutstanding);
  const price = num(quote?.price) ?? 0;
  const cap = num(quote?.marketCap);
  const byCap = cap && price > 0 ? cap / price : undefined; // la capitalización de Yahoo sí suma todas las clases
  const spread = dil && basic && dil >= basic ? dil / basic : 1;
  const near = (x: number | undefined, y: number | undefined) => !!x && !!y && Math.abs(x / y - 1) < 0.08;
  let dilutedShares: number;
  if (basic && dil && spread > 1.15) dilutedShares = dil;
  else if (so && (!basic || near(so, basic) || near(so, byCap))) dilutedShares = so * spread;
  else if (byCap && basic && byCap / basic > 0.7 && byCap / basic < 1.4) dilutedShares = byCap * spread;
  else dilutedShares = dil ?? byCap ?? so ?? num(latest?.ordinarySharesNumber) ?? 0;
  const marketCap = cap ?? price * dilutedShares;

  // Deuda del último balance de la SEC: la de Yahoo suma los alquileres operativos (Starbucks, Kroger, Delta),
  // que ya se pagan dentro del beneficio operativo y se restarían dos veces.
  const secDebt = num(q[0]?.totalDebt) ?? num(q[0]?.debtOther) ?? num(a[0]?.totalDebt) ?? num(a[0]?.debtOther);
  const totalDebt = secDebt ?? num(quote?.totalDebt) ?? anchor?.totalDebt ?? 0;
  const secCash = num(q[0]?.cashAndCashEquivalents) !== undefined
    ? num(q[0].cashAndCashEquivalents)! + (num(q[0].shortTermInvestments) ?? 0)
    : undefined;
  const floatCash = HEALTH_PLANS.test(classificationOf(quote?.symbol)?.subsector ?? quote?.profile?.industry ?? "");
  const totalCash = floatCash ? 0 : Math.max(num(quote?.totalCash) ?? 0, secCash ?? 0);

  // WACC por CAPM con beta ajustada (Blume: 0,67·β + 0,33). La deuda cuesta al menos el bono + 0,8 %: lo que
  // costaría hoy, no el cupón de hace años.
  const rf = num(quote?.riskFreeRate) ?? DEFAULT_RISK_FREE;
  const erp = EQUITY_RISK_PREMIUM;
  const interest = anchor?.netInterestExpense ?? 0;
  const costOfDebt = round1(clamp(totalDebt > 0 && interest > 0 ? (interest / totalDebt) * 100 : 0, rf + 0.8, 10));
  const interestRate = totalDebt > 0 && interest > 0 ? round1(Math.min(10, (interest / totalDebt) * 100)) : totalDebt > 0 ? costOfDebt : 0;
  const beta = num(quote?.beta) ?? null;
  const betaAdjusted = Math.round((beta !== null ? 0.67 * clamp(beta, 0, 3) + 0.33 : 1) * 100) / 100;
  const costOfEquity = rf + betaAdjusted * erp;
  const costOfDebtNet = costOfDebt * (1 - taxRate / 100);
  const V = marketCap + totalDebt;
  const we = V > 0 ? marketCap / V : 1;
  const waccRaw = we * costOfEquity + (1 - we) * costOfDebtNet;
  const wacc = round1(clamp(waccRaw, WACC_FLOOR, WACC_CEIL));

  // Rentabilidad del capital invertido sin fondo de comercio: lo que rinde lo que se invierte para crecer
  const equity = num(q[0]?.stockholdersEquity) ?? num(a[0]?.stockholdersEquity);
  const invested = equity === undefined ? undefined : equity + totalDebt - totalCash - (num(q[0]?.goodwillAndOtherIntangibleAssets) ?? num(a[0]?.goodwillAndOtherIntangibleAssets) ?? 0);
  const nopat = rev * ((opMarginTarget + acquiredAmortPct) / 100) * (1 - taxRate / 100);
  const roic = invested === undefined || nopat <= 0 ? null : invested <= 0 ? 100 : round1(clamp((nopat / invested) * 100, 0, 100));

  const notes: ModelCalibration["notes"] = [];
  if (floatCash) notes.push("float_cash");
  if (CAPTIVE_FINANCE.has(String(quote?.symbol ?? ""))) notes.push("captive_finance");
  if (lightCapex) notes.push("capex_assumed");
  if (missing.includes("da")) notes.push("da_missing");

  return {
    kind, missing, notes, revenueCagr, cagrYears: Math.max(0, years.length - 1), spunOff: comparable !== undefined, latestYoY, latestQuarterYoY, growthRaw, growthNormalized, growthShape, growthRule,
    grossMargin, opMargin, opMarginStart, opMarginHist, opMarginTarget, recentLosses, marginGain, daPct, daTarget, acquiredAmortPct, capexPct, capexHistAvg, capexTarget, nwcPct, nwcCashShare,
    taxRate, taxYears: taxRows.length, costOfDebt, interestRate, payoutRatio, sbcPct, roic,
    beta, betaAdjusted, riskFreeRate: rf, equityRiskPremium: erp,
    costOfEquity: round1(costOfEquity), costOfDebtNet: round1(costOfDebtNet),
    weightEquity: round1(we * 100), weightDebt: round1((1 - we) * 100),
    waccRaw: round1(waccRaw), wacc, dilutedShares,
    totalDebt, debtSource: secDebt !== undefined ? "sec" : "yahoo", totalCash,
    // De un 2 % (inflación) si no crece a un 3 % si crece al 5 % o más; siempre 3 puntos por debajo del WACC
    terminalGrowth: round1(Math.min(2 + clamp(growthNormalized, 0, 5) / 5, wacc - 3)),
    minorityInterest: num(latest?.minorityInterest) ?? num(a[0]?.minorityInterest) ?? 0,
    marketCap,
  };
}

// ---------------------------------------------------------------------------
// Proyección
// ---------------------------------------------------------------------------

interface PathOptions {
  periodsToTarget: number; // periodos hasta alcanzar los objetivos del año 5
  annualize: number; // 1 anual, 4 trimestral (para ratios de balance sobre ventas anuales)
  labels: string[];
  dates: (string | undefined)[];
  periodType: "annual" | "quarterly";
  growthShown: number[]; // crecimiento mostrado por periodo (decimal)
}

/** Proyecta los 3 estados a partir del ancla y de una senda de ingresos ya calculada. */
function projectPath(anchor: StatementPeriod, revenues: number[], a: ModelAssumptions, o: PathOptions): StatementPeriod[] {
  const out: StatementPeriod[] = [];
  const k = o.annualize;
  const rev0 = anchor.revenue || 1;
  const annualRev0 = rev0 * k;

  // Ratios de partida (último dato) y objetivos (año 5).
  const opM0 = a.operatingMarginStart / 100;
  const opexPct = Math.max(0, anchor.grossMargin - opM0);
  const da0 = anchor.depreciationAmortization / rev0;
  const capex0 = anchor.capitalExpenditures / rev0;
  const opMT = a.operatingMarginTarget / 100;
  const daT = a.deprecPercentRevenue / 100;
  const capexT = a.capexPercentRevenue / 100;
  const tax = a.taxRateTarget / 100;
  const kd = a.costOfDebtInterestRate / 100 / k;
  const payout = clamp(a.dividendPayoutRatio / 100, 0, 1);

  // Circulante operativo en % de ventas anuales.
  const arPct = anchor.accountsReceivable / annualRev0;
  const invPct = anchor.inventory / annualRev0;
  const apPct = anchor.accountsPayable / annualRev0;

  // Partidas que se mantienen constantes; las "otras" absorben cualquier diferencia del dato de
  // partida para que el ancla cuadre exactamente.
  const otherCA = anchor.otherCurrentAssets;
  const gw = anchor.goodwillAndIntangibles;
  const otherNCA = anchor.totalAssets - anchor.cashAndEquivalents - anchor.accountsReceivable - anchor.inventory - otherCA - anchor.netPPE - gw;
  let otherCL = anchor.otherCurrentLiabilities;
  const stShare = anchor.totalDebt > 0 ? anchor.shortTermDebt / anchor.totalDebt : 0.15;
  const otherNCL = anchor.totalAssets - anchor.stockholdersEquity - anchor.accountsPayable - otherCL - anchor.totalDebt;

  let prev = {
    revenue: rev0,
    cash: anchor.cashAndEquivalents,
    debt: anchor.totalDebt,
    ppe: anchor.netPPE,
    equity: anchor.stockholdersEquity,
    ar: anchor.accountsReceivable,
    inv: anchor.inventory,
    ap: anchor.accountsPayable,
    otherCL,
  };
  const advanced = 1 - (a.nwcCashShare ?? 1); // lo que adelantan los clientes, en otros pasivos corrientes

  revenues.forEach((revenue, i) => {
    const w = Math.min(1, (i + 1) / o.periodsToTarget);
    const opM = opM0 + (opMT - opM0) * w;
    const daPctT = da0 + (daT - da0) * w;
    const capexPctT = capex0 + (capexT - capex0) * w;

    const grossMargin = Math.min(0.98, opM + opexPct);
    const grossProfit = revenue * grossMargin;
    const operatingIncome = revenue * opM;
    const operatingExpenses = grossProfit - operatingIncome;
    const da = revenue * daPctT;
    const capex = revenue * capexPctT;

    const interest = prev.debt * kd;
    const preTax = operatingIncome - interest;
    const taxExpense = Math.max(0, preTax * tax);
    const netIncome = preTax - taxExpense;

    const annualRev = revenue * k;
    const ar = annualRev * arPct;
    const inv = annualRev * invPct;
    const ap = annualRev * apPct;
    const deltaTrade = (ar + inv - ap) - (prev.ar + prev.inv - prev.ap);
    const deltaNWC = deltaTrade * (1 - advanced);
    otherCL = prev.otherCL + deltaTrade * advanced;

    const ocf = netIncome + da - deltaNWC;
    const fcf = ocf - capex;
    const fcff = operatingIncome * (1 - tax) + da - capex - deltaNWC;

    // Remuneración al accionista sin dejar la caja por debajo del 2 % de las ventas anuales;
    // si aun así falta caja, se dispone de deuda (revolving).
    const minCash = annualRev * 0.02;
    const cashBefore = prev.cash + ocf - capex;
    const distributions = Math.max(0, Math.min(payout * Math.max(0, netIncome), cashBefore - minCash));
    let cash = cashBefore - distributions;
    let debt = prev.debt;
    let newDebt = 0;
    if (cash < minCash) {
      newDebt = minCash - cash;
      debt += newDebt;
      cash = minCash;
    }

    const ppe = prev.ppe + capex - da;
    const equity = prev.equity + netIncome - distributions;
    const shortTermDebt = debt * stShare;
    const longTermDebt = debt - shortTermDebt;

    const totalCurrentAssets = cash + ar + inv + otherCA;
    const totalAssets = totalCurrentAssets + ppe + gw + otherNCA;
    const totalCurrentLiabilities = ap + otherCL + shortTermDebt;
    const totalLiabilities = totalCurrentLiabilities + longTermDebt + otherNCL;
    const ebitda = operatingIncome + da;
    const netDebt = debt - cash;

    const period: StatementPeriod = {
      yearLabel: o.labels[i],
      isHistorical: false,
      periodType: o.periodType,
      date: o.dates[i],
      revenue,
      revenueGrowth: o.growthShown[i],
      costOfRevenue: revenue - grossProfit,
      grossProfit,
      grossMargin,
      operatingExpenses,
      operatingIncome,
      operatingMargin: opM,
      depreciationAmortization: da,
      netInterestExpense: interest,
      preTaxIncome: preTax,
      taxExpense,
      taxRate: tax,
      netIncome,
      netMargin: revenue > 0 ? netIncome / revenue : 0,

      cashAndEquivalents: cash,
      accountsReceivable: ar,
      inventory: inv,
      otherCurrentAssets: otherCA,
      totalCurrentAssets,
      netPPE: ppe,
      goodwillAndIntangibles: gw,
      otherNonCurrentAssets: otherNCA,
      totalAssets,

      accountsPayable: ap,
      shortTermDebt,
      otherCurrentLiabilities: otherCL,
      totalCurrentLiabilities,
      longTermDebt,
      totalDebt: debt,
      otherNonCurrentLiabilities: otherNCL,
      totalLiabilities,
      stockholdersEquity: equity,
      totalLiabilitiesAndEquity: totalLiabilities + equity,
      balanceDiscrepancy: Math.round(totalAssets - totalLiabilities - equity),

      netIncomeCF: netIncome,
      depreciationCF: da,
      changeInWorkingCapital: deltaNWC,
      operatingCashFlow: ocf,
      capitalExpenditures: capex,
      freeCashFlow: fcf,
      investingCashFlow: -capex,
      debtNetIssuance: newDebt,
      equityRepurchaseDividends: distributions,
      financingCashFlow: newDebt - distributions,
      netChangeInCash: cash - prev.cash,
      endingCash: cash,

      currentRatio: totalCurrentLiabilities > 0 ? totalCurrentAssets / totalCurrentLiabilities : 0,
      netDebt,
      netDebtToEbitda: ebitda > 0 ? netDebt / (ebitda * k) : 0,
      interestCoverage: interest > 0 ? operatingIncome / interest : Infinity,
      debtToEquity: equity > 0 ? debt / equity : 0,
      fcfConversion: netIncome > 0 ? fcf / netIncome : 0,
      fcff,
      stockBasedCompensation: 0,
    };
    out.push(period);
    prev = { revenue, cash, debt, ppe, equity, ar, inv, ap, otherCL };
  });
  return out;
}

/** Proyección anual a N años con el crecimiento de la fase 1 (`growthPath`). */
export function projectStatements(anchor: StatementPeriod, assumptions: ModelAssumptions, projectionYears = 5): StatementPeriod[] {
  const path = growthPath(assumptions), g = (i: number) => path[Math.min(i, path.length - 1)];
  const baseYear = anchor.date ? new Date(anchor.date).getUTCFullYear() : new Date().getUTCFullYear();
  const revenues: number[] = [];
  let r = anchor.revenue;
  for (let i = 0; i < projectionYears; i++) {
    r = r * (1 + g(i));
    revenues.push(r);
  }
  return projectPath(anchor, revenues, assumptions, {
    periodsToTarget: 5,
    annualize: 1,
    labels: revenues.map((_, i) => `Y+${i + 1} (${baseYear + i + 1}E)`),
    dates: revenues.map(() => undefined),
    periodType: "annual",
    growthShown: revenues.map((_, i) => g(i)),
  });
}

/**
 * Proyección trimestral con estacionalidad: cada trimestre = mismo trimestre del año anterior ×
 * (1 + crecimiento anual). Si no hay 4 trimestres de historia, crecimiento trimestral equivalente.
 */
export function projectQuarterlyStatements(
  latestQuarter: StatementPeriod,
  assumptions: ModelAssumptions,
  quartersCount = 8,
  historicalQuarters: StatementPeriod[] = []
): StatementPeriod[] {
  const path = growthPath(assumptions);
  const hist = historicalQuarters.length ? historicalQuarters : [latestQuarter];
  const series = hist.map((h) => h.revenue);
  const seasonal = series.length >= 4;
  const revenues: number[] = [];
  const growthShown: number[] = [];
  for (let i = 0; i < quartersCount; i++) {
    const all = [...series, ...revenues];
    const g = path[Math.min(Math.floor(i / 4), path.length - 1)], qg = Math.pow(1 + g, 0.25) - 1;
    const r = seasonal ? all[all.length - 4] * (1 + g) : all[all.length - 1] * (1 + qg);
    revenues.push(r);
    growthShown.push(seasonal ? g : qg);
  }
  const base = latestQuarter.date ? new Date(latestQuarter.date) : new Date();
  const dates = revenues.map((_, i) => {
    const d = new Date(base);
    d.setUTCMonth(d.getUTCMonth() + (i + 1) * 3);
    return d.toISOString();
  });
  return projectPath(latestQuarter, revenues, assumptions, {
    periodsToTarget: 20,
    annualize: 4,
    labels: dates.map((d, i) => `Q+${i + 1} ${quarterLabel(d)}E`),
    dates,
    periodType: "quarterly",
    growthShown,
  });
}

// ---------------------------------------------------------------------------
// DCF
// ---------------------------------------------------------------------------

export interface DCFExtras {
  marketEvEbitda?: number | null;
  historicalFcf?: number[]; // FCF históricos para detectar años negativos
  staleQuote?: boolean; // precio guardado: Yahoo no respondió
  equity?: EquityBase | null; // bancos y demás financieras: caja para el accionista (equityDcf.ts)
}

/** Rentabilidad de lo que se reinvierte a perpetuidad: a medio camino entre la de hoy (hasta el 40 %) y el WACC. */
function ronicOf(roic: number | null, wacc: number): number {
  return (wacc + Math.min(0.4, Math.max(wacc, (roic ?? 0) / 100))) / 2;
}

interface DcfCore { years: DcfYear[]; terminalFcf: number; terminalValue: number; pvTerminal: number; ev: number; terminalReinvestmentRate: number; ronic: number }

/**
 * Años 1-5: FCFF de los estados proyectados. Años 6-10: el crecimiento baja en línea recta hasta el terminal y la
 * parte del beneficio que se reinvierte, hasta g ÷ RONIC. Valor terminal: flujo del año 11 ÷ (WACC − g).
 * Todo se descuenta a mitad de año, porque el dinero entra a lo largo del año y no el 31 de diciembre.
 */
function discount(projected: StatementPeriod[], a: ModelAssumptions, wacc: number, gT: number, equity?: EquityBase | null): DcfCore {
  if (equity) return discountEquity(equity, { growth: a.revenueGrowthRate / 100, roeStart: a.operatingMarginStart / 100, roeTarget: a.operatingMarginTarget / 100, ke: wacc, gT });
  const tax = a.taxRateTarget / 100;
  const g5 = growthPath(a)[4];
  const ronic = ronicOf(a.roic, wacc);
  const rrT = clamp(gT / ronic, 0, 0.9);
  const df = (t: number) => 1 / Math.pow(1 + wacc, t - 0.5);
  const years: DcfYear[] = [];
  projected.slice(0, 5).forEach((p, i) => {
    const nopat = (p.operatingIncome + (p.revenue * a.acquiredAmortPct) / 100) * (1 - tax);
    const fcf = p.fcff ?? p.freeCashFlow;
    years.push({ year: i + 1, revenue: p.revenue, growth: p.revenueGrowth, nopat, reinvestment: nopat - fcf, fcf, discountFactor: df(i + 1), pv: fcf * df(i + 1) });
  });
  const y5 = years[4];
  const rr5 = y5 && y5.nopat > 0 ? y5.reinvestment / y5.nopat : rrT;
  for (let t = 6; t <= 10 && y5; t++) {
    const w = (t - 5) / 5;
    const g = g5 + (gT - g5) * w;
    const prev = years[years.length - 1];
    const nopat = prev.nopat * (1 + g);
    const reinvestment = nopat * (rr5 + (rrT - rr5) * w);
    const fcf = nopat - reinvestment;
    years.push({ year: t, revenue: prev.revenue * (1 + g), growth: g, nopat, reinvestment, fcf, discountFactor: df(t), pv: fcf * df(t) });
  }
  const nopat11 = (years[9]?.nopat ?? 0) * (1 + gT);
  const terminalFcf = nopat11 * (1 - rrT);
  const terminalValue = terminalFcf / (wacc - gT);
  const pvTerminal = terminalValue * df(10);
  return { years, terminalFcf, terminalValue, pvTerminal, ev: years.reduce((s, y) => s + y.pv, 0) + pvTerminal, terminalReinvestmentRate: rrT, ronic };
}

export function computeDCFValuation(
  anchor: StatementPeriod | undefined,
  projected: StatementPeriod[],
  a: ModelAssumptions,
  cal: ModelCalibration,
  currentPrice: number,
  extras: DCFExtras = {}
): DCFValuationResult {
  const flags: DCFFlag[] = [];
  const wacc = a.discountRateWacc / 100;
  let gT = a.terminalGrowthRate / 100;
  if (gT > wacc - 0.03 + 1e-9) {
    flags.push({ level: "warn", code: "terminal_growth_capped", v: { g: (wacc - 0.03) * 100 } });
    gT = wacc - 0.03;
  }
  const c = discount(projected, a, wacc, gT, extras.equity);
  const sumPvFcf = c.ev - c.pvTerminal;
  const pctTerminalValue = c.ev > 0 ? (c.pvTerminal / c.ev) * 100 : NaN;
  const { totalDebt, totalCash, minorityInterest } = cal;
  const netDebt = totalDebt - totalCash;
  const perShare = (ev: number) => (ev - netDebt - minorityInterest) / a.dilutedShares;
  const equityValue = c.ev - netDebt - minorityInterest;
  const fairValuePerShare = a.dilutedShares > 0 ? perShare(c.ev) : NaN;

  const ebitda0 = anchor ? anchor.operatingIncome + anchor.depreciationAmortization : 0;
  const p5 = projected[4];
  const ebitda10 = p5 && c.years[9] ? (p5.operatingIncome + p5.depreciationAmortization) * (c.years[9].revenue / p5.revenue) : 0;
  const impliedEvEbitda = ebitda0 > 0 ? c.ev / ebitda0 : null;
  const terminalExitMultiple = ebitda10 > 0 ? c.terminalValue / ebitda10 : null;
  const marketEvEbitda = extras.marketEvEbitda && extras.marketEvEbitda > 0 ? extras.marketEvEbitda : null;

  if (extras.staleQuote) flags.push({ level: "bad", code: "stale_quote" });
  const negatives = c.years.slice(0, 5).filter((y) => y.fcf <= 0).length;
  if (negatives) flags.push({ level: "bad", code: "negative_fcff", v: { n: negatives } });
  if (pctTerminalValue > 80) flags.push({ level: "warn", code: "terminal_heavy", v: { pct: pctTerminalValue } });
  if (!extras.equity && cal.opMarginTarget < 5) flags.push({ level: "warn", code: "low_margin", v: { m: cal.opMarginTarget } });
  if (cal.recentLosses && !extras.equity) flags.push({ level: "warn", code: "recent_losses", v: { now: cal.opMarginStart, target: cal.opMarginTarget, gain: cal.marginGain } });
  if (cal.opMarginStart !== cal.opMargin) flags.push({ level: "warn", code: "one_off", v: { reported: cal.opMargin, clean: cal.opMarginStart } });
  else if (a.scenario !== "custom" && !cal.marginGain && Math.abs(cal.opMarginTarget - cal.opMargin) >= Math.max(3, Math.abs(cal.opMargin) * 0.2))
    flags.push({ level: "warn", code: extras.equity ? "return_reset" : "margin_reset", v: { now: cal.opMargin, target: cal.opMarginTarget } });
  if (cal.growthRule === "acquisition") flags.push({ level: "warn", code: "acquisition" });
  if (equityValue > 0 && netDebt > c.ev * 0.4) flags.push({ level: "warn", code: "leverage", v: { x: c.ev / equityValue } });
  if (cal.waccRaw < cal.wacc - 0.06 || cal.waccRaw > cal.wacc + 0.06) flags.push({ level: "warn", code: extras.equity ? "ke_capped" : "wacc_capped", v: { raw: cal.waccRaw, used: cal.wacc } });
  if (cal.beta === null) flags.push({ level: "warn", code: "beta_missing" });
  else if (cal.beta < 0.3 || cal.beta > 2.5) flags.push({ level: "warn", code: "beta_odd", v: { b: cal.beta, a: cal.betaAdjusted } });
  for (const code of cal.notes) flags.push({ level: "warn", code });
  if (terminalExitMultiple !== null && terminalExitMultiple > 25) flags.push({ level: "warn", code: "terminal_multiple", v: { x: terminalExitMultiple } });
  if (extras.historicalFcf?.some((f) => f < 0)) flags.push({ level: "warn", code: "history_negative_fcf" });

  const sensitivityMatrix = [-1, -0.5, 0, 0.5, 1].map((dw) =>
    [-1, -0.5, 0, 0.5, 1].map((dg) => {
      const w = wacc + dw / 100, g = gT + dg / 100;
      const valid = w > 0.03 && g <= w - 0.03 + 1e-9 && g >= 0;
      const fv = valid ? perShare(discount(projected, a, w, g, extras.equity).ev) : NaN;
      return { wacc: round1(w * 100), terminalGrowth: round1(g * 100), fairValue: Number.isFinite(fv) ? Math.max(0, fv) : NaN, valid: valid && Number.isFinite(fv) };
    })
  );

  return {
    years: c.years, sumPvFcf, terminalFcf: c.terminalFcf, terminalReinvestmentRate: c.terminalReinvestmentRate, ronic: c.ronic,
    terminalValueGross: c.terminalValue, pvTerminalValue: c.pvTerminal, pctTerminalValue, enterpriseValue: c.ev,
    totalDebt, totalCash, netDebt, minorityInterest, equityValue, shares: a.dilutedShares, fairValuePerShare, currentPrice,
    upsideDownsidePct: currentPrice > 0 ? (fairValuePerShare / currentPrice - 1) * 100 : NaN,
    costOfEquity: cal.costOfEquity, costOfDebtNet: cal.costOfDebtNet, weightEquity: cal.weightEquity, weightDebt: cal.weightDebt,
    terminalGrowthUsed: gT * 100, impliedEvEbitda, marketEvEbitda, terminalExitMultiple, sensitivityMatrix, flags,
  };
}

// ---------------------------------------------------------------------------
// Escenarios
// ---------------------------------------------------------------------------

export type DcfScenarioId = ModelAssumptions["scenario"];

export interface ModelDrivers {
  revGrowth: number; // %
  opMargin: number; // % margen EBIT objetivo (año 5)
  taxRate: number; // %
  capexPct: number; // % capex/ventas objetivo (año 5)
  wacc: number; // %
  gTerminal: number; // %
}

/** Drivers del escenario base: salen de la calibración. */
export function baseDrivers(c: ModelCalibration): ModelDrivers {
  return { revGrowth: c.growthNormalized, opMargin: c.opMarginTarget, taxRate: c.taxRate, capexPct: c.capexTarget, wacc: c.wacc, gTerminal: c.terminalGrowth };
}

/**
 * Alcista y bajista cambian solo el negocio (crecimiento y margen), no el WACC: el riesgo no baja porque las
 * cosas vayan bien, y mover las dos cosas a la vez abría un abanico que no decía nada.
 *  - Alcista: crecimiento +25 % (al menos +2 puntos, tope 30 % o, si ya crece a más del 40 %, 37,5 %) y margen +10 % (al menos medio punto).
 *  - Bajista: crecimiento −40 % (al menos −2 puntos) y margen −15 % (al menos medio punto).
 */
export function scenarioDrivers(c: ModelCalibration, scenario: DcfScenarioId, custom?: ModelDrivers): ModelDrivers {
  const b = baseDrivers(c);
  if (scenario === "custom") return custom ?? b;
  if (scenario === "bull") return { ...b, revGrowth: round1(Math.min(c.growthRule === "cut" ? 37.5 : 30, b.revGrowth + Math.max(2, b.revGrowth * 0.25))), opMargin: round1(b.opMargin + Math.max(0.5, b.opMargin * 0.1)) };
  if (scenario === "bear") return { ...b, revGrowth: round1(b.revGrowth - Math.max(2, b.revGrowth * 0.4)), opMargin: round1(b.opMargin - Math.max(0.5, b.opMargin * 0.15)) };
  return b;
}

export function buildScenarioAssumptions(c: ModelCalibration, scenario: DcfScenarioId, custom?: ModelDrivers): ModelAssumptions {
  const d = scenarioDrivers(c, scenario, custom);
  return {
    scenario,
    revenueGrowthRate: d.revGrowth,
    growthShape: c.growthShape,
    operatingMarginStart: c.opMarginStart,
    operatingMarginTarget: d.opMargin,
    grossMarginTarget: round1(c.grossMargin + (d.opMargin - c.opMargin)),
    taxRateTarget: d.taxRate,
    capexPercentRevenue: d.capexPct,
    deprecPercentRevenue: Math.min(c.daTarget, round1(d.capexPct + c.acquiredAmortPct)), // en estado estable, la depreciación no supera al capex
    nwcPercentRevenue: c.nwcPct,
    nwcCashShare: c.nwcCashShare,
    costOfDebtInterestRate: c.interestRate || c.costOfDebt,
    dividendPayoutRatio: c.payoutRatio,
    discountRateWacc: d.wacc,
    terminalGrowthRate: d.gTerminal,
    dilutedShares: c.dilutedShares,
    riskFreeRate: c.riskFreeRate,
    equityRiskPremium: c.equityRiskPremium,
    beta: c.betaAdjusted,
    acquiredAmortPct: c.acquiredAmortPct,
    roic: c.roic,
  };
}

// ---------------------------------------------------------------------------
// Modelo completo
// ---------------------------------------------------------------------------

export interface DcfModel {
  block: DcfBlock | null; // por qué no se puede valorar; null = valor válido
  history: StatementPeriod[];
  ttm: StatementPeriod | null;
  anchor: StatementPeriod | null;
  calibration: ModelCalibration | null;
  assumptions: ModelAssumptions | null;
  projection: StatementPeriod[];
  valuation: DCFValuationResult | null;
  /** Solo en financieras: beneficio y capital de partida. Aquí el "margen" es la rentabilidad del capital y el WACC, la del accionista. */
  equity: EquityBase | null;
}

/** De los estados y la cotización al valor por acción. `block` dice por qué no hay valor, si no lo hay. */
export function runDcf(annual: any[] | undefined, quarterly: any[] | undefined, quote: any, scenario: DcfScenarioId = "base", custom?: ModelDrivers): DcfModel {
  const a = Array.isArray(annual) ? annual : [];
  const q = Array.isArray(quarterly) ? quarterly : [];
  const history = buildHistoricalStatements(a);
  const ttm = buildTTMStatementPeriod(q, a);
  const anchor = ttm || history[history.length - 1] || null;
  if (!anchor || !quote) return { block: "no_data", history, ttm, anchor, calibration: null, assumptions: null, projection: [], valuation: null, equity: null };
  let calibration = calibrateModel(a, q, quote, anchor);
  const eq = calibration.kind === "financial" ? calibrateEquity(cleanPeriods(a), cleanPeriods(q), calibration, /insurance/i.test(classificationOf(String(quote.symbol ?? ""))?.subsector ?? quote.profile?.industry ?? "")) : null;
  if (eq) calibration = eq.calibration;
  const equity = eq?.base ?? null;
  const assumptions = buildScenarioAssumptions(calibration, scenario, custom);
  const projection = calibration.kind === "financial" ? [] : projectStatements(anchor, assumptions, 5); // los estados de un banco no se proyectan así
  const valuation = computeDCFValuation(anchor, projection, assumptions, calibration, num(quote.price) ?? 0, {
    marketEvEbitda: num(quote.evEbitda) ?? num(quote.enterpriseToEbitda) ?? null,
    historicalFcf: equity ? undefined : history.map((h) => h.freeCashFlow),
    equity,
    staleQuote: quote.isFallback === true,
  });
  const block: DcfBlock | null =
    // Cuentas en otra moneda: solo si el servidor las ha pasado a dólares por ADR (worker/foreignUsd.ts)
    (LOCAL_CURRENCY_SCORE.has(String(quote.symbol ?? "")) || (quote.financialCurrency && quote.financialCurrency !== "USD")) && !a[0]?.fxFrom ? "foreign"
    : calibration.kind === "financial" && !equity ? "financial"
    : calibration.kind === "reit" ? "reit"
    : !(calibration.dilutedShares > 0) ? "no_shares"
    // Con supuestos propios sí: el usuario pone el margen o la inversión que la empresa no tiene o no publica
    : calibration.missing.includes("capex") && !(scenario === "custom" && assumptions.capexPercentRevenue > 0) ? "no_capex"
    : (scenario === "custom" ? assumptions.operatingMarginTarget : calibration.opMarginTarget) <= 0 ? (calibration.opMarginStart > 0 ? "past_losses" : "no_profit")
    : !(valuation.fairValuePerShare > 0) ? (equity ? "burns_capital" : "debt_exceeds")
    : null;
  return { block, history, ttm, anchor, calibration, assumptions, projection, valuation, equity };
}

/** Busca el valor de un supuesto que iguala el DCF al precio. null si ni los extremos lo explican. */
function solve(value: (x: number) => number, price: number, lo: number, hi: number): number | null {
  if (value(lo) > price || value(hi) < price) return null;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (value(mid) < price) lo = mid; else hi = mid;
  }
  return round1((lo + hi) / 2);
}

function valueWith(m: DcfModel, change: (v: number) => Partial<ModelAssumptions>) {
  const { anchor, assumptions: as, calibration: cal } = m;
  const wacc = as!.discountRateWacc / 100;
  const gT = Math.min(as!.terminalGrowthRate / 100, wacc - 0.03);
  return (v: number) => {
    const x = { ...as!, ...change(v) };
    return (discount(m.equity ? [] : projectStatements(anchor!, x, 5), x, wacc, gT, m.equity).ev - cal!.totalDebt + cal!.totalCash - cal!.minorityInterest) / as!.dilutedShares;
  };
}

/**
 * Crecimiento anual (años 1-5) que hace falta para justificar el precio, con el resto de supuestos igual. null si ni
 * un −20 % ni un 60 % anual lo explican.
 */
export function impliedGrowth(m: DcfModel, price: number): number | null {
  if (!m.anchor || !m.assumptions || !m.calibration || !(price > 0)) return null;
  return solve(valueWith(m, (g) => ({ revenueGrowthRate: g })), price, -20, 60);
}

/** Bancos: rentabilidad del capital en el año 5 que justifica el precio (entre 0 y 60 %). */
export function impliedReturn(m: DcfModel, price: number): number | null {
  if (!m.equity || !m.assumptions || !m.calibration || !(price > 0)) return null;
  return solve(valueWith(m, (x) => ({ operatingMarginTarget: x })), price, 0, 60);
}
