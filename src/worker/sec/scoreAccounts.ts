// Cuentas anuales, solo para el score de salud, de las extranjeras de LOCAL_CURRENCY_SCORE (TSMC en
// dólares taiwaneses, ASML en euros…). Cálculo puro, sin red ni base de datos.
//
// Casi todo el score son porcentajes y cocientes, que no dependen de la moneda. Las cifras se quedan en la
// moneda de la empresa y se guardan aparte (sec_meta `score:TICKER`): scores.ts es el único que las lee.
// Los modelos (DCF, Bogle, múltiplos, Dip Finder) comparan cifras por acción con el precio en dólares y no
// deben recibirlas nunca.

import { normalizeCompanyFacts, type CompanyFacts, type SecFact, type SecPeriod } from "./normalize";
import { annualFactsFromForeign } from "./foreignCore";

export interface ScoreAccounts {
  currency: string;
  /** Cierre del último ejercicio. */
  period: string;
  /** Solo ejercicios: sus trimestres van en 6-K sin XBRL (los que hay son sueltos y antiguos). */
  annual: Record<string, unknown>[];
}

type Facts = CompanyFacts["facts"];

/** Cifra más reciente presentada de una etiqueta en un periodo (o fecha), en la moneda de las cuentas. */
function lookup(facts: Facts, currency: string) {
  return (tag: string, p: SecPeriod, instant: boolean): number | null => {
    let best: SecFact | null = null;
    for (const ns of ["ifrs-full", "us-gaap"])
      for (const f of facts[ns]?.[tag]?.units?.[currency] ?? [])
        if (f.end === p.date && (instant ? !f.start : f.start === p.startDate) && (!best || f.filed > best.filed)) best = f;
    return best ? best.val : null;
  };
}

const sum = (xs: (number | null)[]): number | null => (xs.some((x) => x !== null) ? xs.reduce<number>((a, x) => a + (x ?? 0), 0) : null);

/** Deuda financiera (sin arrendamientos) por sus líneas de balance; null si no hay ninguna. */
function debtLines(v: (tag: string) => number | null): number | null {
  // IFRS: corriente + no corriente
  const ifrs = sum([
    v("LongtermBorrowings"), v("NoncurrentPortionOfNoncurrentBondsIssued"), v("NotesAndDebenturesIssued"),
    v("CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings") ??
      sum([v("CurrentPortionOfLongtermBorrowings") ?? v("CurrentBondsIssuedAndCurrentPortionOfNoncurrentBondsIssued"), v("ShorttermBorrowings")]),
    v("CurrentNotesAndDebenturesIssuedAndCurrentPortionOfNoncurrentNotesAndDebenturesIssued"),
  ]);
  // us-gaap de Baidu y Alibaba: préstamos bancarios, bonos y convertibles, cada uno con su línea
  const gaap = sum([
    v("ShortTermBorrowings"), v("LoansPayableToBankCurrent"), v("SeniorNotesCurrent"), v("ConvertibleDebtCurrent"),
    v("LongTermLoansFromBank"), v("SeniorLongTermNotes"), v("ConvertibleDebtNoncurrent"),
  ]);
  const all = [ifrs, gaap].filter((x): x is number => x !== null);
  return all.length ? Math.max(...all) : null;
}

// Lo que lee scoreMetrics.ts
const KEEP = [
  "date", "totalRevenue", "grossProfit", "operatingIncome", "netIncome", "netIncomeCommonStockholders", "dilutedEPS", "basicEPS",
  "freeCashFlow", "operatingCashFlow", "capitalExpenditure", "EBITDA", "reconciledDepreciation", "interestExpense", "taxProvision",
  "pretaxIncome", "stockholdersEquity", "totalDebt", "cashAndCashEquivalents", "shortTermInvestments",
  "totalAssets", "totalLiabilitiesNetMinorityInterest", "dilutedAverageShares", "basicAverageShares",
];

/** Completa cada periodo con las partidas que las extranjeras etiquetan de otra forma. */
function complete(p: SecPeriod, facts: Facts, currency: string): Record<string, any> {
  const get = lookup(facts, currency);
  const flow = (tag: string) => get(tag, p, false);
  const at = (tag: string) => get(tag, p, true);
  const out: Record<string, any> = { ...p };

  // Intereses: el gasto o, si no se etiqueta, lo pagado. FinanceCosts no: mezcla cambios de valor (Spotify)
  const interest =
    out.interestExpense ?? flow("InterestExpense") ?? flow("AdjustmentsForInterestExpense") ??
    flow("InterestPaidClassifiedAsFinancingActivities") ?? flow("InterestPaidClassifiedAsOperatingActivities") ?? out.interestPaid ?? null;
  if (interest !== null) out.interestExpense = Math.abs(interest);

  // Deuda: el total IFRS si se publica (las líneas de Aeroméxico incluyen arrendamientos) o la mayor entre lo
  // que ya reúne normalize.ts y la suma de sus líneas (en Baidu solo cogía una parte)
  const total = at("Borrowings");
  const debts = (total !== null ? [total] : [out.totalDebt, out.debtOther, debtLines(at)]).filter((x): x is number => typeof x === "number");
  // Sin ninguna línea de deuda ni intereses que no sean de arrendamientos: no tiene (On, Lakefront)
  const bank = Math.abs(interest ?? 0) - (flow("InterestExpenseOnLeaseLiabilities") ?? 0);
  if (debts.length) out.totalDebt = Math.max(...debts);
  else if (interest !== null && out.totalAssets && bank < out.totalAssets * 0.001) out.totalDebt = 0;

  if (typeof out.reconciledDepreciation !== "number") {
    const d = sum([flow("AdjustmentsForDepreciationExpense") ?? flow("DepreciationExpense"), flow("AdjustmentsForAmortisationExpense") ?? flow("AmortisationExpense")]);
    if (d !== null) out.reconciledDepreciation = d;
  }
  if (typeof out.EBITDA !== "number" && typeof out.operatingIncome === "number" && typeof out.reconciledDepreciation === "number")
    out.EBITDA = out.operatingIncome + out.reconciledDepreciation;
  // Resultado antes de impuestos con el signo cambiado en el XBRL (Coca-Cola FEMSA hasta 2019)
  if (out.pretaxIncome < 0 && out.netIncome > 0 && -out.pretaxIncome > out.netIncome) out.pretaxIncome = -out.pretaxIncome;
  // BPA sin etiquetar pero con acciones medias (Tencent Music lo publica por ADS)
  const ni = out.netIncomeCommonStockholders ?? out.netIncome;
  if (typeof out.dilutedEPS !== "number" && typeof out.basicEPS !== "number" && typeof ni === "number" && out.dilutedAverageShares > 0)
    out.dilutedEPS = ni / out.dilutedAverageShares;
  return Object.fromEntries(KEEP.filter((k) => out[k] !== undefined && out[k] !== null).map((k) => [k, out[k]]));
}

/**
 * Una partida que ya no aparece en el último ejercicio se quita de todos: el crecimiento a 3 años saldría de
 * años antiguos (el flujo libre de Alibaba) y el margen mezclaría dos definiciones (Ferrovial).
 */
function dropStale(annual: Record<string, any>[]) {
  const last = annual[0];
  if (!last) return;
  for (const k of ["operatingIncome", "grossProfit", "freeCashFlow", "dilutedEPS", "basicEPS", "EBITDA"])
    if (typeof last[k] !== "number") for (const p of annual) delete p[k];
}

/** Cifras us-gaap (con la unidad "USD" que espera normalize.ts) de unas cuentas en `currency`. */
export function localGaap(facts: Facts, currency: string): Facts {
  return { "us-gaap": annualFactsFromForeign(facts, currency, true).gaap };
}

/** Subirla al cambiar el cálculo: las guardadas se rehacen en la siguiente sincronización. */
export const SCORE_ACCOUNTS_VERSION = 1;

/** Cuentas para el score, o null si no hay ejercicios. `gaap`: localGaap(facts), quizá con el capex propio ya añadido. */
export function scoreAccounts(facts: Facts, gaap: Facts, currency: string): ScoreAccounts | null {
  const n = normalizeCompanyFacts({ cik: 0, entityName: "", facts: gaap });
  const annual = n.annual.filter((p) => typeof p.totalRevenue === "number").map((p) => complete(p, facts, currency));
  if (!annual.length) return null;
  dropStale(annual);
  return { currency, period: String(annual[0].date), annual };
}
