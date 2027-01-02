// Normaliza los datos XBRL de la SEC (API "companyfacts") en estados financieros por periodo.
//
// Fuente: 10-K (anual, auditado) y 10-Q (trimestral, revisado) de EDGAR. Los 8-K no entran aquí.
// La salida usa los mismos nombres de campo que Yahoo (totalRevenue, operatingIncome…) para que
// los modelos (src/utils/threeStatementModel.ts, bogleEngine.ts) funcionen sin cambios.
//
// Reglas:
//  - Para cada dato y periodo se toma el valor del informe más reciente (recoge reexpresiones).
//  - Trimestres: el 10-Q da 3 meses en la cuenta de resultados, pero el flujo de caja es acumulado
//    del año (6 y 9 meses). El trimestre se obtiene como acumulado − acumulado anterior.
//  - No hay 10-Q del 4º trimestre: se calcula como ejercicio − 9 meses (flujos). El balance es una
//    foto a fecha de cierre y se toma tal cual. El BPA del T4 = beneficio T4 / acciones medias T4.
//  - Cada concepto tiene una lista de etiquetas alternativas (las empresas no etiquetan igual).

export interface SecFact {
  start?: string;
  end: string;
  val: number;
  accn: string;
  fy?: number;
  fp?: string;
  form: string;
  filed: string;
  frame?: string;
  /** Cifra calculada aquí, no publicada (withAmendedShares). */
  made?: boolean;
}

export interface CompanyFacts {
  cik: number;
  entityName: string;
  facts: Record<string, Record<string, { units: Record<string, SecFact[]> }>>;
}

export interface SecPeriod {
  [key: string]: any;
  date: string; // fin del periodo (YYYY-MM-DD)
  startDate: string;
  periodType: "annual" | "quarterly";
  fiscalYear: number;
  fiscalQuarter: number | null; // 1–4 en trimestres
  form: string; // informe del que sale (10-K / 10-Q)
  filed: string;
  accn: string;
  source: "sec";
  derived: string[]; // campos calculados (T4 o trimestre desde acumulados)
  estimated?: string[]; // campos llevados al perímetro de hoy tras una separación (samePerimeter)
  /**
   * Fecha del informe del que sale cada BPA y número de acciones. adjustForSplits (merge.ts) ajusta
   * cada cifra por los splits posteriores a su propio informe: Apple rehízo el BPA del T3 2019 tras el
   * split 4:1 (10-K de octubre de 2020) pero sus acciones medias solo están en informes anteriores.
   */
  keyFiled?: Record<string, string>;
}

/** Anota de qué informe sale una cifra por acción o de acciones. */
function setFiled(p: SecPeriod, key: string, filed: string): void {
  (p.keyFiled ??= {})[key] = filed;
}

type Kind = "duration" | "instant" | "perShare" | "shares";

interface ConceptDef {
  key: string; // nombre de campo de salida (estilo Yahoo)
  tags: string[]; // etiquetas us-gaap por prioridad
  kind: Kind;
  sign?: 1 | -1; // -1: Yahoo los guarda en negativo (pagos)
  // "max": el mayor valor entre las etiquetas (ingresos: hay empresas que usan "Revenues" para un
  // subtotal, p. ej. BlackRock, o para ingresos sin intereses, p. ej. American Express)
  pick?: "max";
  maxExclude?: string[]; // etiquetas que solo valen si no hay otra
}

// Capex con etiqueta propia de la empresa (nvda:, cop:…): companyfacts no la trae y capex.ts la
// lee de cada informe y la guarda bajo este nombre
export const EXT_CAPEX_TAG = "ExtensionCapitalExpenditure";

// La de las empresas que nunca lo dan con una etiqueta estándar (NextEra, Phillips 66, Cigna…; OWN_CAPEX en capex.ts)
export const OWN_CAPEX_TAG = "OwnCapitalExpenditure";
// Inversión de la nota de segmentos: solo donde coincide con la del flujo de caja en otros periodos (Valero, Freeport y
// Delta dejaron de etiquetar la suya con una estándar)
const SEGMENT_CAPEX_TAG = "SegmentExpenditureAdditionToLongLivedAssets";

// Compras menos ventas de activos: si es negativa (ConocoPhillips 2022, McDonald's) son ventas, no inversión
const NET_CAPEX_TAG = "PaymentsForProceedsFromProductiveAssets";

// Conceptos y etiquetas alternativas, por prioridad.
const CONCEPTS: ConceptDef[] = [
  // Cuenta de resultados
  // Ingresos con impuestos especiales incluidos (tabaco) solo si no hay cifra neta.
  // Eléctricas (NextEra): el total es RegulatedAndUnregulatedOperatingRevenue; RevenueFromContract… es la nota, redondeada y sin todo
  { key: "totalRevenue", kind: "duration", pick: "max", maxExclude: ["RevenueFromContractWithCustomerIncludingAssessedTax"], tags: ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenuesNetOfInterestExpense", "SalesRevenueNet", "RegulatedAndUnregulatedOperatingRevenue", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueGoodsNet", "SalesRevenueServicesNet"] },
  // Bancos sin etiqueta de ingresos totales (Fifth Third, BNY), o con una parcial (Fifth Third 2022-2023,
  // menos de la mitad): ingresos = margen de intereses + otros ingresos
  { key: "netInterestIncome", kind: "duration", tags: ["InterestIncomeExpenseNet"] },
  { key: "nonInterestIncome", kind: "duration", tags: ["NoninterestIncome"] },
  { key: "costOfRevenue", kind: "duration", tags: ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold", "CostOfServices", "CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization"] },
  { key: "grossProfit", kind: "duration", tags: ["GrossProfit"] },
  { key: "researchAndDevelopment", kind: "duration", tags: ["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"] },
  { key: "sellingGeneralAndAdministration", kind: "duration", tags: ["SellingGeneralAndAdministrativeExpense", "GeneralAndAdministrativeExpense"] },
  { key: "operatingExpense", kind: "duration", tags: ["OperatingExpenses"] },
  // Solo para la lectura de las cuentas (utils/statementAnalysis.ts): gastos por separado, bancos y aseguradoras
  { key: "sellingAndMarketingExpense", kind: "duration", tags: ["SellingAndMarketingExpense", "MarketingExpense"] },
  { key: "generalAndAdministrativeExpense", kind: "duration", tags: ["GeneralAndAdministrativeExpense"] },
  { key: "goodwillImpairment", kind: "duration", tags: ["GoodwillImpairmentLoss", "GoodwillAndIntangibleAssetImpairment"] },
  { key: "restructuringCharges", kind: "duration", tags: ["RestructuringCharges", "RestructuringCosts"] },
  { key: "nonInterestExpense", kind: "duration", tags: ["NoninterestExpense"] },
  { key: "creditLossProvision", kind: "duration", tags: ["ProvisionForLoanLeaseAndOtherLosses", "ProvisionForLoanAndLeaseLosses", "FinancingReceivableExcludingAccruedInterestCreditLossExpenseReversal", "ProvisionForLoanLossesExpensed"] },
  { key: "policyBenefits", kind: "duration", tags: ["PolicyholderBenefitsAndClaimsIncurredNet"] },
  { key: "premiumsEarned", kind: "duration", tags: ["PremiumsEarnedNet"] },
  { key: "operatingIncome", kind: "duration", tags: ["OperatingIncomeLoss"] },
  { key: "nonOperatingIncome", kind: "duration", tags: ["NonoperatingIncomeExpense"] },
  { key: "interestExpense", kind: "duration", tags: ["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt", "InterestAndDebtExpense"] },
  // Solo para el score de salud (scoreMetrics.ts) cuando falta interestExpense: gasto por tipo de deuda,
  // intereses pagados o neto de ingresos (Lowe's, Kroger, T-Mobile, Realty Income…). Aparte para no
  // cambiar el gasto financiero que usan los modelos.
  { key: "interestExpenseOther", kind: "duration", tags: ["InterestExpenseOperating", "InterestExpenseBorrowings", "InterestExpenseLongTermDebt", "InterestCostsIncurred"] },
  { key: "interestPaid", kind: "duration", tags: ["InterestPaidNet", "InterestPaid"] },
  { key: "interestIncomeNet", kind: "duration", tags: ["InterestIncomeExpenseNonoperatingNet", "InterestIncomeExpenseNet"] },
  { key: "pretaxIncome", kind: "duration", tags: ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic"] },
  { key: "taxProvision", kind: "duration", tags: ["IncomeTaxExpenseBenefit", "IncomeTaxExpenseBenefitContinuingOperations"] },
  { key: "netIncome", kind: "duration", tags: ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"] },
  { key: "netIncomeCommonStockholders", kind: "duration", tags: ["NetIncomeLossAvailableToCommonStockholdersBasic", "NetIncomeLoss"] },
  { key: "dilutedEPS", kind: "perShare", tags: ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"] },
  { key: "basicEPS", kind: "perShare", tags: ["EarningsPerShareBasic", "EarningsPerShareBasicAndDiluted"] },
  { key: "dilutedAverageShares", kind: "shares", tags: ["WeightedAverageNumberOfDilutedSharesOutstanding"] },
  { key: "basicAverageShares", kind: "shares", tags: ["WeightedAverageNumberOfSharesOutstandingBasic"] },
  { key: "reconciledDepreciation", kind: "duration", tags: ["FullDepreciationAndAmortization"] }, // la forma withFullAmortization,
  { key: "stockBasedCompensation", kind: "duration", tags: ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"] },

  // Flujo de caja
  { key: "operatingCashFlow", kind: "duration", tags: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"] },
  { key: "capitalExpenditure", kind: "duration", sign: -1, tags: [OWN_CAPEX_TAG, "PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PaymentsForCapitalImprovements", "PaymentsToAcquireOtherPropertyPlantAndEquipment", "PaymentsToAcquireOtherProductiveAssets", EXT_CAPEX_TAG, SEGMENT_CAPEX_TAG, "PaymentsForConstructionInProcess", "PaymentsToAcquireMachineryAndEquipment", NET_CAPEX_TAG] },
  // Pozos de petróleo y gas (EOG, Diamondback, Antero): su inversión va aquí y la etiqueta normal solo trae el resto; finish() los suma
  { key: "oilGasCapex", kind: "duration", sign: -1, tags: ["PaymentsToAcquireOilAndGasPropertyAndEquipment", "PaymentsToExploreAndDevelopOilAndGasProperties"] },
  // Software desarrollado o comprado (Mastercard…) y compras de intangibles (software de ADP,
  // activos de programas de RTX, espectro de T-Mobile): inversión recurrente, entra en capex como
  // hace Yahoo. No entran las adquisiciones de empresas ni los equipos para arrendar (CAT, DE).
  { key: "capitalizedSoftware", kind: "duration", sign: -1, tags: ["PaymentsToDevelopSoftware", "PaymentsForSoftware", "PaymentsToAcquireSoftware"] },
  { key: "intangiblePurchases", kind: "duration", sign: -1, tags: ["PaymentsToAcquireIntangibleAssets"] },
  { key: "investingCashFlow", kind: "duration", tags: ["NetCashProvidedByUsedInInvestingActivities", "NetCashProvidedByUsedInInvestingActivitiesContinuingOperations"] },
  { key: "financingCashFlow", kind: "duration", tags: ["NetCashProvidedByUsedInFinancingActivities", "NetCashProvidedByUsedInFinancingActivitiesContinuingOperations"] },
  { key: "cashDividendsPaid", kind: "duration", sign: -1, tags: ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends", "PaymentsOfOrdinaryDividends"] },
  { key: "repurchaseOfCapitalStock", kind: "duration", sign: -1, tags: ["PaymentsForRepurchaseOfCommonStock", "PaymentsForRepurchaseOfEquity"] },
  { key: "changesInCash", kind: "duration", tags: ["CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseExcludingExchangeRateEffect", "CashAndCashEquivalentsPeriodIncreaseDecrease"] },

  // Balance (a fecha de cierre)
  { key: "cashAndCashEquivalents", kind: "instant", tags: ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "Cash", "CashAndDueFromBanks"] },
  { key: "shortTermInvestments", kind: "instant", tags: ["ShortTermInvestments", "MarketableSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent"] },
  { key: "accountsReceivable", kind: "instant", tags: ["AccountsReceivableNetCurrent", "ReceivablesNetCurrent", "AccountsNotesAndLoansReceivableNetCurrent"] },
  { key: "inventory", kind: "instant", tags: ["InventoryNet", "InventoryFinishedGoodsNetOfReserves"] },
  { key: "currentAssets", kind: "instant", tags: ["AssetsCurrent"] },
  { key: "netPPE", kind: "instant", tags: ["PropertyPlantAndEquipmentNet", "PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization"] },
  { key: "goodwill", kind: "instant", tags: ["Goodwill"] },
  { key: "otherIntangibleAssets", kind: "instant", tags: ["IntangibleAssetsNetExcludingGoodwill", "FiniteLivedIntangibleAssetsNet"] },
  { key: "totalAssets", kind: "instant", tags: ["Assets"] },
  { key: "accountsPayable", kind: "instant", tags: ["AccountsPayableCurrent", "AccountsPayableAndAccruedLiabilitiesCurrent", "AccountsPayableTradeCurrent"] },
  { key: "currentLiabilities", kind: "instant", tags: ["LiabilitiesCurrent"] },
  { key: "deferredRevenue", kind: "instant", tags: ["ContractWithCustomerLiability", "ContractWithCustomerLiabilityCurrent"] },
  { key: "deposits", kind: "instant", tags: ["Deposits"] },
  { key: "netLoans", kind: "instant", tags: ["FinancingReceivableExcludingAccruedInterestAfterAllowanceForCreditLoss", "NotesReceivableNet"] },
  { key: "longTermDebtCurrent", kind: "instant", tags: ["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent"] },
  // DebtCurrent ya incluye préstamos a corto y papel comercial: no se suma a ellos
  { key: "debtCurrent", kind: "instant", tags: ["DebtCurrent"] },
  { key: "shortTermBorrowings", kind: "instant", tags: ["ShortTermBorrowings", "CommercialPaper"] },
  { key: "longTermDebtNoncurrent", kind: "instant", tags: ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations", "LongTermNotesPayable"] },
  // Oracle: las dos líneas de deuda de sus 10-Q
  { key: "notesAndLoans", kind: "instant", tags: ["LongTermNotesAndLoans"] },
  { key: "notesCurrent", kind: "instant", tags: ["NotesPayableCurrent"] },
  { key: "longTermDebtTotal", kind: "instant", tags: ["LongTermDebt", "DebtInstrumentCarryingAmount"] },
  // Deuda de quien no usa las etiquetas anteriores (Realty Income, D.R. Horton, Travelers, DoorDash…):
  // un total o sus líneas, que finish() suma en debtOther
  { key: "debtCombined", kind: "instant", tags: ["DebtLongtermAndShorttermCombinedAmount"] },
  // Toda la deuda con los arrendamientos financieros, en quien no da sus partes (Hertz, CNH, LKQ)
  { key: "debtWithLeases", kind: "instant", tags: ["DebtAndCapitalLeaseObligations"] },
  { key: "debtNotes", kind: "instant", tags: ["NotesPayable", "SeniorNotes"] },
  { key: "debtUnsecured", kind: "instant", tags: ["UnsecuredLongTermDebt", "UnsecuredDebt"] },
  { key: "debtLoans", kind: "instant", tags: ["LoansPayable", "OtherNotesPayable"] },
  { key: "debtCredit", kind: "instant", tags: ["LineOfCredit"] },
  { key: "debtSecured", kind: "instant", tags: ["SecuredDebt"] },
  { key: "debtConvertible", kind: "instant", tags: ["ConvertibleLongTermNotesPayable", "ConvertibleDebtNoncurrent"] },
  { key: "debtConvertibleCurrent", kind: "instant", tags: ["ConvertibleDebtCurrent", "ConvertibleNotesPayableCurrent"] },
  { key: "totalLiabilitiesNetMinorityInterest", kind: "instant", tags: ["Liabilities"] },
  { key: "liabilitiesAndEquity", kind: "instant", tags: ["LiabilitiesAndStockholdersEquity"] },
  { key: "stockholdersEquity", kind: "instant", tags: ["StockholdersEquity"] },
  { key: "totalEquityWithMinority", kind: "instant", tags: ["StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"] },
  { key: "minorityInterest", kind: "instant", tags: ["MinorityInterest"] },
  { key: "temporaryEquity", kind: "instant", tags: ["RedeemableNoncontrollingInterestEquityCarryingAmount", "TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests", "TemporaryEquityCarryingAmountAttributableToParent"] },
  { key: "ordinarySharesNumber", kind: "instant", tags: ["CommonStockSharesOutstanding"] },
];

/** Etiquetas de un campo (audit.ts). */
export const conceptTags = (key: string): string[] => CONCEPTS.find((c) => c.key === key)?.tags ?? [];

const DAY = 86400000;
// Las mismas ~300 fechas se leen miles de veces por empresa: se guardan (CPU de Cloudflare)
const times = new Map<string, number>(), nextDays = new Map<string, string>();
const t = (d: string): number => {
  let v = times.get(d);
  if (v === undefined) {
    if (times.size > 5000) times.clear();
    times.set(d, (v = Date.parse(d + "T00:00:00Z")));
  }
  return v;
};
const days = (a: string, b: string) => Math.round((t(b) - t(a)) / DAY);
const nextDay = (d: string): string => {
  let v = nextDays.get(d);
  if (v === undefined) {
    if (nextDays.size > 5000) nextDays.clear();
    nextDays.set(d, (v = new Date(t(d) + DAY).toISOString().slice(0, 10)));
  }
  return v;
};
const ALLOWED = new Set(["10-K", "10-K/A", "10-Q", "10-Q/A", "10-KT", "10-KT/A"]);

interface Pub { val: number; filed: string; accn: string }
interface Picked extends Pub { form: string; tag?: string; alts?: number[]; pubs?: Pub[] /* todas las veces que se publicó, por fecha */ }

/** Último valor presentado para cada (inicio, fin) o (fin) de una etiqueta. */
function indexTag(facts: SecFact[] | undefined, instant: boolean, tag: string): Map<string, Picked> {
  const m = new Map<string, Picked>();
  const wrong = instant ? undefined : wrongPeriod(facts);
  for (const f of facts || []) {
    if (wrong?.has(f)) continue;
    if (!ALLOWED.has(f.form) || typeof f.val !== "number") continue;
    if (instant ? f.start : !f.start) continue;
    const k = instant ? f.end : `${f.start}|${f.end}`;
    const prev = m.get(k);
    // todas las cifras distintas publicadas para el periodo (fixPerShareScale elige entre ellas)
    const alts = prev?.alts ?? [];
    if (!alts.includes(f.val)) alts.push(f.val);
    const pubs = prev?.pubs ?? [];
    if (!instant) pubs.push({ val: f.val, filed: f.filed, accn: f.accn });
    if (!prev || f.filed > prev.filed) m.set(k, { val: f.val, filed: f.filed, form: f.form, accn: f.accn, tag, alts, pubs });
    else prev.alts = alts;
  }
  return m;
}

/**
 * Cifras con las fechas equivocadas en el propio informe. En los dos casos el mismo informe da la misma cifra para un
 * trimestre y para un ejercicio, y otra cifra publicada lo desmiente:
 *  - La de un trimestre como si fuera del ejercicio: Comfort Systems, en su 10-Q del T1 2026, los 1.831 M$ del T1 2025
 *    como ventas de todo 2025 (9.102 M$ en su 10-K).
 *  - La del ejercicio como si fuera de un trimestre: L3Harris 2025, 2.110 M$ de beneficio operativo de todo el año en el
 *    T4; Henry Schein, las ventas de 2019 en su T3. Se desmiente si los demás trimestres del ejercicio no son casi cero.
 */
function wrongPeriod(facts: SecFact[] | undefined): Set<SecFact> | undefined {
  const len = (f: SecFact) => days(f.start!, f.end);
  const years: SecFact[] = [], quarters: SecFact[] = [];
  const out = new Set<SecFact>();
  for (const f of facts || []) {
    if (!f.start || !f.val || !f.form?.startsWith("10-")) continue;
    const d = len(f);
    if (d >= 340 && d <= 380) years.push(f);
    else if (d >= 80 && d <= 100) quarters.push(f);
  }
  // La cifra de un trimestre con las fechas de otro: Eagle Materials repitió en su 10-Q de julio de 2024 el beneficio de
  // ese trimestre (133,8 M$) con las fechas de dos años antes (105,0 M$); Equinix, las ventas del T1 2025 en el T1 2023.
  // Señal: una reexpresión que es, dólar a dólar, la cifra de otro trimestre ya publicado. Si el otro se publica después, es
  // que coinciden (SHAZ rehízo en un 10-Q/A sus acciones del T2 2025, 9,70 M, las mismas que dio luego en el T3)
  const periods = new Map<string, SecFact[]>(), valued = new Map<number, Map<string, string>>();
  for (const q of quarters) {
    const k = `${q.start}|${q.end}`, l = periods.get(k), ends = valued.get(q.val) ?? new Map<string, string>();
    if (l) l.push(q); else periods.set(k, [q]);
    if (q.made) continue;
    if (!(ends.get(q.end)! <= q.filed)) ends.set(q.end, q.filed);
    valued.set(q.val, ends);
  }
  wrongScale([...years, ...quarters], out);
  for (const l of periods.values()) {
    if (l.length < 2) continue;
    const first = l.reduce((a, b) => (b.filed < a.filed ? b : a));
    for (const f of l) if (!f.made && f.filed > first.filed && differs(f.val, first.val) && [...(valued.get(f.val) ?? [])].some(([end, filed]) => end !== f.end && filed <= f.filed) && String(Math.abs(f.val)).replace(/0+$/, "").length >= 5) out.add(f);
  }
  if (!years.length || !quarters.length) return out.size ? out : undefined;
  const byKey = new Map<string, SecFact[]>();
  for (const q of quarters) {
    const k = `${q.accn}|${q.val}`, l = byKey.get(k);
    if (l) l.push(q); else byKey.set(k, [q]);
  }
  for (const y of years) {
    const same = byKey.get(`${y.accn}|${y.val}`);
    if (!same) continue;
    if (y.form.startsWith("10-Q") && years.some((f) => f.form.startsWith("10-K") && f.start === y.start && f.end === y.end && f.val !== y.val)) { out.add(y); continue; }
    for (const q of same) {
      if (q.start! < y.start! || q.end > y.end) continue;
      const others = new Map<string, number>();
      for (const f of quarters) if (f.start! >= y.start! && f.end <= y.end && f.end !== q.end) others.set(f.end, Math.abs(f.val));
      if ([...others.values()].reduce((a, b) => a + b, 0) > Math.abs(y.val) * 0.1) out.add(q);
    }
  }
  return out.size ? out : undefined;
}

/**
 * El mismo periodo publicado en dólares y en miles de dólares (Coherent, amortizaciones de 2023: 681,7 M$ en un informe y
 * 681.687 M$ en el siguiente): fuera la que se aleja de los demás periodos de esa partida.
 */
function wrongScale(list: SecFact[], out: Set<SecFact>): void {
  const by = new Map<string, SecFact[]>();
  for (const f of list) { const k = `${f.start}|${f.end}`, l = by.get(k); if (l) l.push(f); else by.set(k, [f]); }
  for (const [k, l] of by) {
    const top = Math.max(...l.map((f) => Math.abs(f.val))), low = Math.min(...l.map((f) => Math.abs(f.val))), x = top / low;
    if (Math.abs(x / 1000 - 1) > 0.01 && Math.abs(x / 1e6 - 1) > 0.01) continue;
    const rate = (f: SecFact) => Math.log(Math.abs(f.val) / days(f.start!, f.end));
    const others = list.filter((f) => `${f.start}|${f.end}` !== k).map(rate).sort((a, b) => a - b);
    if (others.length < 3) continue;
    const mid = others[others.length >> 1], good = l.reduce((a, b) => (Math.abs(rate(b) - mid) < Math.abs(rate(a) - mid) ? b : a));
    for (const f of l) if (Math.abs(rate(f) - rate(good)) > 3) out.add(f);
  }
}

/** Guarda en el periodo (sin enumerar) las cifras publicadas de un BPA, para fixPerShareScale. */
function keepAlts(p: SecPeriod, key: string, v: Picked): void {
  if (v.alts && v.alts.length > 1) Object.defineProperty(p, `__alts_${key}`, { value: v.alts, enumerable: false, configurable: true });
}

/** Primer valor presentado para cada (inicio, fin) de una etiqueta: la cifra del informe original, antes de reexpresiones. */
function indexTagFirst(facts: SecFact[] | undefined): Map<string, { val: number; filed: string }> {
  const m = new Map<string, { val: number; filed: string }>();
  for (const f of facts || []) {
    if (!ALLOWED.has(f.form) || typeof f.val !== "number" || !f.start) continue;
    const k = `${f.start}|${f.end}`;
    const prev = m.get(k);
    if (!prev || f.filed < prev.filed) m.set(k, { val: f.val, filed: f.filed });
  }
  return m;
}

function unitFacts(cf: CompanyFacts, tag: string, kind: Kind): SecFact[] | undefined {
  const node = cf.facts["us-gaap"]?.[tag];
  if (!node) return undefined;
  const units = node.units || {};
  if (kind === "perShare") return units["USD/shares"];
  if (kind === "shares") return units["shares"];
  return units["USD"];
}

interface FiscalYear { start: string; end: string; quarterEnds: string[] }

/**
 * Cambio de ejercicio con un 10-KT (Ferguson, de julio a diciembre en 2025): el año natural anterior al nuevo ejercicio
 * no se publica, pero sale exacto de lo publicado: último ejercicio − los meses del periodo de transición un año antes
 * + el periodo de transición. Se añade como un 10-K, y con él encajan los trimestres nuevos y sus comparativos.
 */
function withTransitionYear(cf: CompanyFacts): CompanyFacts {
  const gaap = cf.facts["us-gaap"];
  const kt = (gaap?.NetIncomeLoss?.units?.USD ?? gaap?.ProfitLoss?.units?.USD ?? []).filter((f) => f.start && f.form === "10-KT" && days(f.start, f.end) < 340)
    .sort((a, b) => b.end.localeCompare(a.end))[0];
  if (!kt?.start) return cf;
  const len = days(kt.start, kt.end), near = (a: string, b: number) => Math.abs(t(a) - b) <= 8 * DAY;
  const next = nextDay(kt.end), start = `${Number(next.slice(0, 4)) - 1}${next.slice(4)}`;
  const out: Record<string, any> = { ...gaap };
  let added = false;
  for (const c of CONCEPTS) for (const tag of c.kind === "instant" ? [] : c.tags) {
    const unit = c.kind === "perShare" ? "USD/shares" : c.kind === "shares" ? "shares" : "USD";
    const list = gaap[tag]?.units?.[unit];
    if (!list || out[tag] !== gaap[tag]) continue;
    if (list.some((f) => f.start && days(f.start, f.end) >= 350 && f.end === kt.end)) return cf; // lo publica la empresa
    const last = (from: number, to: number) => list.filter((f) => f.start && ALLOWED.has(f.form) && near(f.start, from) && near(f.end, to)).sort((x, y) => y.filed.localeCompare(x.filed))[0];
    const now = last(t(kt.start), t(kt.end)), before = last(t(kt.start) - 365 * DAY, t(kt.end) - 365 * DAY), year = last(t(kt.start) - 365 * DAY, t(kt.start) - DAY);
    if (!now || !before || !year) continue;
    let val = year.val - before.val + now.val;
    if (c.kind === "shares") {
      // Acciones medias: la media de sus tres primeros trimestres y el periodo de transición
      const q = [0, 91, 182].map((n) => last(t(start) + n * DAY, t(start) + (n + 90) * DAY)?.val);
      val = q.every((v) => v !== undefined) ? (q as number[]).reduce((x, y) => x + y, now.val) / 4 : now.val;
    }
    out[tag] = { ...gaap[tag], units: { ...gaap[tag].units, [unit]: [...list, { ...now, start, val, form: "10-K" }] } };
    added = true;
  }
  return added ? { ...cf, facts: { ...cf.facts, "us-gaap": out } } : cf;
}

/**
 * Gastos comerciales y de administración que el 10-K da juntos y los 10-Q por separado (Applied Materials en 2023 y 2024):
 * donde la suma de las dos partes da el total del año, también es la de sus trimestres.
 */
function withFullSga(cf: CompanyFacts): CompanyFacts {
  const gaap = cf.facts["us-gaap"], TOTAL = "SellingGeneralAndAdministrativeExpense";
  const total = gaap?.[TOTAL]?.units?.USD, admin = gaap?.GeneralAndAdministrativeExpense?.units?.USD;
  const sales = (gaap?.SellingAndMarketingExpense ?? gaap?.SellingExpense)?.units?.USD;
  if (!total || !admin || !sales) return cf;
  const map = (list: SecFact[]) => new Map(list.filter((f) => f.start && ALLOWED.has(f.form)).map((f) => [`${f.start}|${f.end}`, f] as const));
  const t0 = map(total), a = map(admin), b = map(sales);
  const years = [...t0].filter(([k, f]) => days(f.start!, f.end) >= 340 && a.has(k) && b.has(k) && Math.abs(a.get(k)!.val + b.get(k)!.val - f.val) <= 0.02 * f.val).map(([, f]) => f);
  const add = [...a].filter(([k, f]) => !t0.has(k) && b.has(k) && years.some((y) => f.start! >= y.start! && f.end <= y.end)).map(([k, f]) => ({ ...f, val: f.val + b.get(k)!.val }));
  return add.length ? { ...cf, facts: { ...cf.facts, "us-gaap": { ...gaap, [TOTAL]: { units: { USD: [...total, ...add] } } } } } : cf;
}

/**
 * Acciones corregidas en un 10-Q/A del semestre (SHAZ, agosto de 2026: de 1,07 a 9,70 M): el primer trimestre se queda con
 * las de antes, porque ningún informe lo repite. Se corrigen en la misma proporción, y el BPA al revés.
 */
function withAmendedShares(cf: CompanyFacts): CompanyFacts {
  const gaap = cf.facts["us-gaap"];
  let out: typeof gaap | undefined;
  for (const [shares, eps] of [["WeightedAverageNumberOfDilutedSharesOutstanding", "EarningsPerShareDiluted"], ["WeightedAverageNumberOfSharesOutstandingBasic", "EarningsPerShareBasic"]]) {
    const list = gaap?.[shares]?.units?.shares, per = gaap?.[eps]?.units?.["USD/shares"];
    const before = (x: SecFact) => list!.find((f) => f.start === x.start && f.end === x.end && f.form === "10-Q" && f.filed < x.filed && f.val > 0);
    for (const half of list ?? []) {
      if (half.form !== "10-Q/A" || !half.start || days(half.start, half.end) < 170 || days(half.start, half.end) > 190) continue;
      const old = before(half), second = list!.find((f) => f.accn === half.accn && f.end === half.end && f.start && f.start > half.start!), was = second && before(second);
      if (!old || !was) continue;
      const r = half.val / old.val, newest = (l: SecFact[] | undefined) => l?.filter((f) => f.start === half.start && days(f.start!, f.end) < 100 && ALLOWED.has(f.form)).reduce<SecFact | undefined>((m, f) => (m && m.filed >= f.filed ? m : f), undefined);
      const first = newest(list), paid = newest(per);
      if ((r < 1.3 && r > 0.77) || Math.abs(second.val / was.val / r - 1) > 0.05 || !first || !paid || first.filed >= half.filed || Math.abs(first.val / old.val - 1) > 0.3) continue;
      const meta = { accn: half.accn, form: half.form, filed: half.filed, made: true };
      out ??= { ...gaap };
      out[shares] = { units: { ...out[shares].units, shares: [...out[shares].units.shares, { ...first, ...meta, val: first.val * r }] } };
      out[eps] = { units: { ...out[eps].units, "USD/shares": [...out[eps].units["USD/shares"], { ...paid, ...meta, val: round4(paid.val / r) }] } };
    }
  }
  return out ? { ...cf, facts: { ...cf.facts, "us-gaap": out } } : cf;
}

/**
 * Resultado operativo que el 10-K no etiqueta y los 10-Q sí (Public Storage): si en los dos últimos años es ventas −
 * gastos en todos los periodos en que se publica, y son la mayoría, también en los que falta (cinco años).
 */
function withOperatingIncome(cf: CompanyFacts): CompanyFacts {
  const gaap = cf.facts["us-gaap"], TAG = "OperatingIncomeLoss";
  const have = gaap?.[TAG]?.units?.USD, costs = gaap?.CostsAndExpenses?.units?.USD, sales = gaap?.Revenues?.units?.USD;
  if (!have || !costs || !sales) return cf;
  const map = (list: SecFact[]) => { const m = new Map<string, SecFact>(); for (const f of list) if (f.start && ALLOWED.has(f.form)) { const k = `${f.start}|${f.end}`, p = m.get(k); if (!p || f.filed >= p.filed) m.set(k, f); } return m; };
  const oi = map(have), c = map(costs), s = map(sales);
  const made = [...c].flatMap(([k, f]) => (s.has(k) && s.get(k)!.accn === f.accn ? [[k, { ...f, val: s.get(k)!.val - f.val }] as const] : []));
  const newest = made.reduce((m, [, f]) => (f.end > m ? f.end : m), ""), since = (years: number) => made.filter(([, f]) => t(newest) - t(f.end) < years * 366 * DAY);
  const both = since(2).filter(([k]) => oi.has(k));
  if (both.length < 4 || both.length * 2 < since(2).length || !both.every(([k, f]) => Math.abs(f.val - oi.get(k)!.val) <= 0.002 * Math.abs(s.get(k)!.val))) return cf;
  const add = since(5).filter(([k]) => !oi.has(k)).map(([, f]) => f);
  return add.length ? { ...cf, facts: { ...cf.facts, "us-gaap": { ...gaap, [TAG]: { units: { USD: [...have, ...add] } } } } } : cf;
}

/**
 * Depreciación y amortización completas. Las empresas la publican de tres formas: un total (flujo de caja), la depreciación
 * y la amortización de intangibles por separado (AbbVie, IBM, Abbott, Oracle…: sin sumar los intangibles, el EBITDA de
 * AbbVie salía en 15.837 M$ en vez de 23.214), o el total en el 10-K y las partes en los 10-Q (S&P Global, Danaher). Aquí
 * se decide por ejercicio cuál es el total y con qué etiquetas se forma, y los trimestres usan la misma receta. El
 * resultado va en una etiqueta propia (FULL_DA), que manda sobre las demás.
 *  - Un "total" que es solo una de las partes no lo es (MSCI, Marsh: igual que la depreciación; CME: menor que los intangibles).
 *  - Entre varios totales, el que va también en los 10-Q, que es el del flujo de caja (Salesforce), y de esos el mayor.
 *  - OtherDepreciationAndAmortization mayor que la depreciación la sustituye (AMD, Marvell: equipos y otras amortizaciones).
 *  - Trimestre sin las cifras de la receta ni de otra que dé lo mismo en el año: sin dato, no una parte.
 */
export const FULL_DA = "FullDepreciationAndAmortization";
const TOTAL_DA = ["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAndAmortization"];
const BASE_DA = ["Depreciation", "OtherDepreciationAndAmortization"];
const INTANGIBLES_DA = ["AdjustmentForAmortization", "AmortizationOfIntangibleAssets", "AmortizationOfAcquiredIntangibleAssets"];
// Amortizaciones que van en el coste de ventas: el total en quien no publica otro (MPLX, PSEG) o lo publica menor (Home
// Depot: 4.059 M$, con 3.514 en gastos). En el alquiler de vehículos y maquinaria es la flota, aparte del resto
const COST_DA = "CostOfGoodsAndServicesSoldDepreciationAndAmortization";
const FLEET_DA: Record<number, string> = { 1067701: COST_DA /* United Rentals */, 1657853: "CostOfGoodsAndServicesSoldDepreciation" /* Hertz */ };
// Coherent deja de etiquetar los intangibles en sus 10-Q y los da solo con esta, que en los demás periodos es la misma cifra
const ALIAS_DA = "OtherAmortizationOfDeferredCharges";
function withFullAmortization(cf: CompanyFacts): CompanyFacts {
  const gaap = cf.facts["us-gaap"];
  if (!gaap) return cf;
  const key = (f: SecFact) => `${f.start}|${f.end}`, isYear = (k: string) => { const [a, b] = k.split("|"); return days(a, b) >= 340 && days(a, b) <= 380; };
  // Por etiqueta: periodo → cifras publicadas (una por informe). Lo negativo es otra cosa (primas de bonos de Ameriprise y KKR)
  const at = new Map<string, Map<string, SecFact[]>>();
  const fleet = FLEET_DA[Number(cf.cik)];
  for (const tag of [...TOTAL_DA, ...BASE_DA, ...INTANGIBLES_DA, COST_DA, ALIAS_DA, ...(fleet && fleet !== COST_DA ? [fleet] : [])]) {
    const list = gaap[tag]?.units?.USD, m = new Map<string, SecFact[]>();
    const wrong = wrongPeriod(list);
    for (const f of list ?? []) {
      if (!f.start || !ALLOWED.has(f.form) || !(f.val > 0) || wrong?.has(f)) continue;
      const l = m.get(key(f));
      if (l) l.push(f); else m.set(key(f), [f]);
    }
    at.set(tag, m);
  }
  const alias = at.get(ALIAS_DA)!, intangibles = at.get("AmortizationOfIntangibleAssets")!;
  if (alias.size) {
    const both = [...alias].filter(([k]) => intangibles.has(k));
    if (both.length >= 3 && both.every(([k, l]) => l.some((a) => intangibles.get(k)!.some((b) => Math.abs(a.val - b.val) <= 0.01 * b.val)))) for (const [k, l] of alias) if (!intangibles.has(k)) intangibles.set(k, l);
  }
  // Quien dejó de publicarlas hace años no cuenta (CrowdStrike, hasta 2022)
  const ends = (ms: Iterable<Map<string, unknown>>) => [...ms].reduce((m, x) => [...x.keys()].reduce((n, k) => (k.split("|")[1] > n ? k.split("|")[1] : n), m), "");
  const costEnd = ends([at.get(COST_DA)!]);
  if (costEnd && days(costEnd, ends(at.values())) > 400) at.get(COST_DA)!.clear();
  // Primer trimestre que solo se deduce del semestre (Home Depot empezó a etiquetarla en 2025, con el T2 2024 y su semestre de comparativo)
  const costs = at.get(COST_DA)!;
  for (const [k, l] of [...costs]) {
    const [start, end] = k.split("|");
    if (days(start, end) < 165 || days(start, end) > 200) continue;
    for (const f of l) for (const [k2, l2] of [...costs]) {
      const q = l2.find((x) => x.accn === f.accn), [s2, e2] = k2.split("|"), first = `${start}|${new Date(Date.parse(s2) - 86400000).toISOString().slice(0, 10)}`;
      if (q && e2 === end && s2 > start && days(s2, e2) < 105 && !costs.has(first) && f.val > q.val) costs.set(first, [{ ...f, end: first.split("|")[1], val: f.val - q.val }]);
    }
  }
  const last = (tag: string, k: string): SecFact | undefined => at.get(tag)!.get(k)?.reduce((a, b) => (b.filed >= a.filed ? b : a));
  const value = (recipe: string[], k: string): number | undefined => {
    let sum = 0;
    for (const tag of recipe) { const f = last(tag, k); if (!f) return undefined; sum += f.val; }
    return sum;
  };
  const periods = [...new Set([...at.values()].flatMap((m) => [...m.keys()]))];
  const close = (a: number, b: number, tol = 0.03) => Math.abs(a - b) <= tol * Math.max(a, b);

  /** Receta del total en un periodo. `inside`: periodos del mismo ejercicio, para saber qué etiquetas van en los 10-Q. */
  const choose = (k: string, inside: string[]): string[] | undefined => {
    if (fleet) return last(fleet, k) && last("DepreciationAndAmortization", k) ? ["DepreciationAndAmortization", fleet] : undefined;
    const r = chooseBase(k, inside), cost = last(COST_DA, k)?.val ?? 0;
    // Sin otro total y con los intangibles aparte, es solo la depreciación (CrowdStrike hasta 2022)
    if (!r && (last("AmortizationOfIntangibleAssets", k)?.val ?? 0) > cost * 0.05) return undefined;
    return cost && cost > (r ? value(r, k)! * 1.02 : 0) ? [COST_DA] : r;
  };
  const chooseBase = (k: string, inside: string[]): string[] | undefined => {
    const totals = TOTAL_DA.filter((tag) => last(tag, k));
    const quarterlyToo = totals.filter((tag) => inside.some((x) => last(tag, x)));
    // Rehecho tras una separación (Exelon 2020-2021 sin Constellation): su flujo de caja sigue siendo el de antes
    const first = totals[0], pubs = first ? at.get(first)!.get(k)!.map((f) => f.val) : [];
    const redone = pubs.length > 1 && !close(Math.max(...pubs), Math.min(...pubs), 0.05);
    const total = redone ? first : (quarterlyToo.length ? quarterlyToo : totals).reduce<string | undefined>((m, tag) => (m && last(m, k)!.val >= last(tag, k)!.val ? m : tag), undefined);
    const dep = last("Depreciation", k)?.val ?? 0, other = last("OtherDepreciationAndAmortization", k)?.val ?? 0, whole = total ? last(total, k)!.val : 0;
    const amortTags = INTANGIBLES_DA.filter((tag) => last(tag, k));
    const amortTag = amortTags.find((tag) => inside.some((x) => last(tag, x))) ?? amortTags[0], amort = amortTag ? last(amortTag, k)!.val : 0;
    if (total && !(amort && whole < (Math.max(dep, 0) + amort) * 0.87 && (close(whole, dep, 0.02) || close(whole, amort, 0.02) || whole < amort || whole < dep))) return [total];
    // Sin total de verdad: la parte que no son intangibles (la mayor de las que haya) más los intangibles
    if (other && dep + amort > 0 && close(other, dep + amort)) return ["OtherDepreciationAndAmortization"];
    const base = other > dep && other > whole ? "OtherDepreciationAndAmortization" : total && whole > dep * 1.02 && !close(whole, amort, 0.02) ? total : dep ? "Depreciation" : undefined;
    if (!base) return undefined; // solo los intangibles: una parte
    return amortTag ? [base, amortTag] : [base];
  };

  const recipes: string[][] = [...TOTAL_DA.map((x) => [x]), ["OtherDepreciationAndAmortization"], ...BASE_DA.flatMap((x) => INTANGIBLES_DA.map((y) => [x, y])), ["Depreciation"]];
  const years = periods.filter(isYear).sort((a, b) => b.split("|")[1].localeCompare(a.split("|")[1]));
  const made: SecFact[] = [];
  /** Cifras de una receta en un periodo, una por informe (samePerimeter compara las versiones de un periodo rehecho). */
  const emit = (k: string, recipe: string[]) => {
    const lists = recipe.map((tag) => at.get(tag)!.get(k)!);
    let any = false;
    for (const f of lists[0]) {
      const rest = lists.slice(1).map((l) => l.find((x) => x.accn === f.accn));
      if (rest.some((x) => !x)) continue;
      made.push({ ...f, val: rest.reduce((s, x) => s + x!.val, f.val) });
      any = true;
    }
    if (any) return;
    const parts = recipe.map((tag) => last(tag, k)!), newest = parts.reduce((a, b) => (b.filed > a.filed ? b : a));
    made.push({ ...newest, val: parts.reduce((s, x) => s + x.val, 0) });
  };
  const length = (k: string) => { const [a, b] = k.split("|"); return days(a, b); };
  /**
   * Trimestres y acumulados de un ejercicio con la receta del total o con otra que dé lo mismo en el año. Si no hay (la
   * empresa cambia de etiqueta entre el 10-Q y el 10-K: Energy Transfer, Western Digital), la que más se acerque a la
   * parte del año que le toca, siempre la misma en todo el ejercicio.
   */
  const fill = (inside: string[], recipe: string[], y: string, whole: number, open = false) => {
    const same = [recipe, ...recipes.filter((r) => { const v = value(r, y); return v !== undefined && close(v, whole, 0.05); })];
    // Tope: el año tal como se publicó antes de una separación (Crown Castle 2023: 1.754 M$, hoy 787 sin su fibra)
    const top = recipe.reduce((s, tag) => s + Math.max(...(at.get(tag)!.get(y) ?? []).map((f) => f.val)), 0);
    const left = inside.filter((k) => {
      const r = same.find((x) => { const v = value(x, k); 
        // Año en curso: una compra grande lo multiplica (Waters con la división de Becton: de 53 a 300 M$ por trimestre)
        return v !== undefined && ((open && x === recipe) || v <= Math.max(whole, top) * Math.max(1.03, (1.6 * length(k)) / 365));
      });
      if (r) emit(k, r);
      return !r;
    });
    if (!left.length) return;
    const other = recipes.filter((r) => value(r, y) === undefined).map((r) => {
      const off = left.map((k) => value(r, k)).flatMap((v, i) => (v === undefined ? [] : [Math.abs(v / ((whole * length(left[i])) / 365) - 1)]));
      return { r, n: off.length, off: off.length ? Math.max(...off) : 9 };
    }).filter((x) => x.off <= 0.3).sort((a, b) => b.n - a.n || a.off - b.off)[0];
    if (other) for (const k of left) if (value(other.r, k) !== undefined) emit(k, other.r);
  };
  let latest: { k: string; recipe: string[]; whole: number } | undefined;
  for (const y of years) {
    const [from, to] = y.split("|");
    const inside = periods.filter((k) => { const [a, b] = k.split("|"); return k !== y && a >= from && b <= to && length(k) < 340; });
    const recipe = choose(y, inside);
    if (!recipe) continue;
    const whole = value(recipe, y)!;
    latest ??= { k: y, recipe, whole };
    emit(y, recipe);
    fill(inside, recipe, y, whole);
  }
  // Ejercicio en curso: la receta del último cerrado. Empresa aún sin 10-K: la de cada periodo
  // (y los periodos a caballo de dos ejercicios, de quien ha cambiado de calendario: Ferguson)
  const open = periods.filter((k) => !isYear(k) && (!latest || k.split("|")[1] > latest.k.split("|")[1] || !years.some((y) => { const [a, b] = y.split("|"), [c, d] = k.split("|"); return c >= a && d <= b; })) && (!latest || k.split("|")[0] >= latest.k.split("|")[0]));
  if (latest) fill(open, latest.recipe, latest.k, latest.whole, true);
  else for (const k of open) { const r = choose(k, []); if (r) emit(k, r); }
  if (!made.length) return cf;
  return { ...cf, facts: { ...cf.facts, "us-gaap": { ...gaap, [FULL_DA]: { units: { USD: made } } } } };
}

/** Ejercicios fiscales (duración ~1 año en 10-K) y cierres de trimestre (10-Q) de cada uno. */
function detectFiscalYears(cf: CompanyFacts): FiscalYear[] {
  const years = new Map<string, FiscalYear>();
  const anchorTags = ["NetIncomeLoss", "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "NetCashProvidedByUsedInOperatingActivities", "ProfitLoss"];
  const qEnds = new Set<string>();
  const cumStart = new Map<string, string>(); // primer día del acumulado de cada 10-Q
  for (const tag of anchorTags) {
    for (const f of unitFacts(cf, tag, "duration") || []) {
      if (!f.start || !ALLOWED.has(f.form)) continue;
      const d = days(f.start, f.end);
      if (d >= 350 && d <= 380 && f.form.startsWith("10-K")) years.set(f.end, { start: f.start, end: f.end, quarterEnds: [] });
      if (f.form.startsWith("10-Q") && d >= 80) {
        qEnds.add(f.end);
        if (d <= 290 && f.start < (cumStart.get(f.end) ?? "9")) cumStart.set(f.end, f.start);
      }
    }
  }
  const list = [...years.values()].sort((a, b) => a.end.localeCompare(b.end));
  // Ejercicio en curso (aún sin 10-K): se infiere a partir del último cierre conocido.
  const last = list[list.length - 1];
  if (last) {
    const nextEnd = new Date(t(last.end) + 364 * DAY).toISOString().slice(0, 10);
    const pending = [...qEnds].some((e) => e > last.end);
    if (pending && !years.has(nextEnd)) list.push({ start: nextDay(last.end), end: nextEnd, quarterEnds: [] });
  }
  // Recién salida a bolsa, aún sin 10-K (SpaceX, Honeywell Aerospace): el ejercicio en curso y el anterior, que los
  // 10-Q traen como comparativo
  const newest = [...qEnds].sort().pop();
  if (!last && newest) {
    const start = cumStart.get(newest) ?? newest, plus = (d: string, n: number) => new Date(t(d) + n * DAY).toISOString().slice(0, 10);
    list.push({ start: plus(start, -365), end: plus(start, -1), quarterEnds: [] }, { start, end: plus(start, 364), quarterEnds: [] });
  }
  for (const [i, fy] of list.entries()) {
    // Dos ejercicios que se pisan (cambio de cierre): cada uno, solo con los trimestres de su calendario
    const clash = [list[i - 1], list[i + 1]].some((x) => x && Math.abs(days(x.end, fy.end)) >= 15 && x.start < fy.end && x.end > nextDay(fy.start));
    fy.quarterEnds = [...qEnds]
      .filter((e) => t(e) > t(fy.start) + 60 * DAY && t(e) < t(fy.end) - 30 * DAY)
      .filter((e) => !clash || [91, 182, 273].some((n) => Math.abs(days(fy.start, e) - n) <= 14))
      .sort()
      // El mismo trimestre con dos cierres a un día o dos (Ciena, 31-1 y 1-2-2020): el que cuenta desde el inicio de este ejercicio
      .filter((e, _, arr) => cumStart.get(e) === fy.start || !arr.some((x) => x !== e && Math.abs(days(x, e)) < 15 && cumStart.get(x) === fy.start))
      // un único cierre por trimestre (descarta cierres a pocos días de otro)
      .filter((e, i, arr) => i === 0 || days(arr[i - 1], e) > 60)
      .slice(0, 3);
  }
  return list;
}

export interface NormalizeOptions {
  annualYears?: number; // ejercicios a devolver (por defecto 11: unos 10 años para los segmentos anuales)
  quarters?: number; // trimestres a devolver (por defecto 14)
}

/** Pagos en negativo, sea cual sea el signo con que los publica la empresa (salvo una cifra neta de ventas, que puede ser entrada). */
const signed = (c: ConceptDef, val: number, tag?: string) => (c.sign !== -1 ? val : tag === OWN_CAPEX_TAG ? -val : -Math.abs(val));
/** Trimestre más largo: 17 semanas (Kroger, Costco). */
const MAX_QUARTER = 125;
/** Diferencia que cuenta como cambio de perímetro o reclasificación, y no como redondeo o ajuste menor. */
const RESTATED = 0.03;
const differs = (a: number, b: number) => Math.abs(a - b) > RESTATED * Math.max(Math.abs(a), Math.abs(b));
const lastBefore = (x: Picked | undefined, date: string): Pub | undefined =>
  x?.pubs?.reduce<Pub | undefined>((m, k) => (k.filed < date && (!m || k.filed >= m.filed) ? k : m), undefined);
const firstFrom = (x: Picked | undefined, date: string): Pub | undefined =>
  x?.pubs?.reduce<Pub | undefined>((m, k) => (k.filed >= date && (!m || k.filed < m.filed) ? k : m), undefined);
/** Reparte `total` entre unos trimestres con sus proporciones; si el cambio es enorme o de signo, por igual. */
function spread(vals: number[], total: number): number[] {
  const sum = vals.reduce((a, b) => a + b, 0), k = total / sum;
  return k > 0.05 && k < 4 ? vals.map((v) => v * k) : vals.map((v) => v + (total - sum) / vals.length);
}

/**
 * Trimestres de un ejercicio con el mismo perímetro. Al separarse de parte del negocio, la empresa solo rehace en cada
 * informe el último trimestre y el acumulado; los trimestres anteriores siguen con el negocio que ya no tiene y el T4
 * (año − 9 meses) resta cifras de dos empresas distintas: S&P Global (Mobility) daba 5.219 M$ en el T4 2025, con
 * 3.916 M$ publicados; Honeywell sumaba en 12 meses dos trimestres con Aerospace y otros sin ella.
 *  - T1-T2: lo que queda del acumulado rehecho al quitar su último trimestre (cifra exacta), repartido entre los
 *    anteriores en proporción a lo que publicaron. Sin dato del trimestre (flujo de caja), con la proporción en que el
 *    mismo informe rehízo el acumulado del año anterior (`ratios`).
 *  - T4: el ejercicio y los nueve meses del mismo momento. Si los 9 meses se rehicieron después, ese T4 se lleva al
 *    perímetro nuevo con la proporción de los 9 meses (estimación hasta que el 10-K siguiente lo publique).
 * Devuelve solo los trimestres que cambian.
 */
function samePerimeter(
  get: (start: string, end: string) => Picked | undefined, fyStart: string, ends: string[], hasQ4: boolean,
  ratios: Map<string, number>, key: string,
): (number | undefined)[] | undefined {
  const n = Math.min(3, hasQ4 ? ends.length - 1 : ends.length);
  if (n < 2) return undefined;
  const cum = ends.slice(0, n).map((e) => get(fyStart, e));
  const q = ends.slice(0, n).map((e, i) => (i ? get(nextDay(ends[i - 1]), e) : cum[0]));
  const v = q.map((x, i) => x?.val ?? (i && cum[i] && cum[i - 1] ? cum[i]!.val - cum[i - 1]!.val : cum[i]?.val));
  if (v.some((x) => x === undefined)) return undefined;
  const now = v as number[], before = [...now];
  const total = (upTo: number) => now.slice(0, upTo).reduce((a, b) => a + b, 0);
  for (let j = 1; j < n; j++) {
    const c = cum[j], prev = cum[j - 1], d = q[j];
    if (!c) continue;
    // En qué proporción rehízo este informe el acumulado, descontando lo que ya estaba rehecho en el acumulado
    // anterior (para el año siguiente y para lo que no trae cifra del trimestre)
    const old = lastBefore(c, c.filed), prevOld = lastBefore(prev, prev?.filed ?? "");
    if (old && old.val && differs(old.val, c.val)) {
      const k = c.val / old.val / (prev && prevOld && prevOld.val && prev.val ? prev.val / prevOld.val : 1);
      if (differs(k, 1)) ratios.set(`${key}|${j}|${c.accn}`, k);
    }
    if (d) {
      const rest = c.val - d.val;
      if (d.tag === c.tag && d.accn === c.accn && q.slice(0, j).every((x) => x && x.tag === c.tag && x.filed < c.filed) && differs(rest, total(j)))
        // Una cifra positiva que se multiplica por más de 4 es un error de etiquetado (intereses de Bloom Energy 2023)
        if (!(total(j) > 0 && rest > 4 * total(j) && now.slice(0, j).every((x) => x > 0))) spread(now.slice(0, j), rest).forEach((x, i) => { now[i] = x; });
    } else if (prev && prev.filed < c.filed && ratios.has(`totalRevenue|${j}|${c.accn}`)) {
      const k = ratios.get(`${key}|${j}|${c.accn}`);
      if (k !== undefined && k > 0.05 && k < 4) {
        const rest = prev.val * k;
        spread(now.slice(0, j), rest).forEach((x, i) => { now[i] = x; });
        now[j] = c.val - rest;
      }
    }
  }
  let q4: number | undefined;
  const c3 = cum[2], fy = hasQ4 && n === 3 ? get(fyStart, ends[3]) : undefined;
  if (c3 && fy && fy.tag === c3.tag) {
    const direct = get(nextDay(ends[2]), ends[3]);
    const then = firstFrom(fy, c3.filed); // el ejercicio publicado a la vez que esos 9 meses, o justo después
    if (then) {
      if (!direct && then.val * fy.val > 0 && differs(then.val, fy.val)) q4 = then.val - c3.val;
    } else {
      // Los 9 meses son posteriores al último 10-K: se resta lo que valían en el perímetro de ese 10-K. Es lo
      // publicado antes de él, llevado con la proporción en que se rehicieron los trimestres (o acumulados) que
      // siguieron: Honeywell separó Solstice justo antes del 10-K de 2025 y Aerospace después
      const upTo = c3.pubs!.reduce<Pub | undefined>((m, k) => (k.filed <= fy.filed && (!m || k.filed >= m.filed) ? k : m), undefined);
      const amended = lastBefore(fy, fy.filed); // 10-K/A con el año ya rehecho: vale con los 9 meses de hoy (BKV)
      if (upTo && differs(upTo.val, c3.val) && !(amended && differs(amended.val, fy.val))) {
        const parts = q.every((x) => x) ? q : cum.slice(0, 3);
        const known = parts.map((x) => ({ a: x!.pubs!.reduce<Pub | undefined>((m, k) => (k.filed > fy.filed && k.filed < c3.filed && (!m || k.filed >= m.filed) ? k : m), undefined)?.val, b: lastBefore(x, fy.filed)?.val })).filter((x) => x.a !== undefined && x.b);
        let kA = known.length ? known.reduce((m, x) => m + x.a!, 0) / known.reduce((m, x) => m + x.b!, 0) : 1;
        if (!(kA > 0.05 && kA < 4) || !differs(kA, 1)) kA = 1;
        // ¿Lo rehízo ya el 10-K o solo los 10-Q de después? La que dé un T4 más parecido a los otros tres (eBay 2025,
        // amortizaciones: 115 M$; restando los nueve meses rehechos después del 10-K salían 205)
        const odd = (x: number) => { const r = (fy.val - x) / (x / 3); return r > 0 ? Math.abs(Math.log(r)) : 99; };
        if (kA !== 1 && odd(upTo.val) < odd(upTo.val * kA)) kA = 1;
        const nine = upTo.val * kA;
        // Solo se escala si cambió el negocio (ventas rehechas); una simple reclasificación no toca el T4
        const own = direct ? direct.val : fy.val - nine, k = c3.val / nine;
        if (key === "totalRevenue" && differs(k, 1)) ratios.set(`perimeter|${fyStart}`, k);
        q4 = k > 0.05 && k < 4 && ratios.has(`perimeter|${fyStart}`) ? own * k : own;
      }
    }
  }
  const out: (number | undefined)[] = now.map((x, i) => (differs(x, before[i]) ? x : undefined));
  out[3] = q4;
  return out.some((x) => x !== undefined) ? out : undefined;
}

/**
 * Empresas cuyo total de ingresos es la etiqueta general (Revenues) aunque otra sea mayor: Mastercard
 * etiqueta en RevenueFromContract… los ingresos brutos antes de incentivos a clientes (2018-2022) y en
 * Revenues los netos, que son los de su cuenta de resultados. No vale como regla general: en BlackRock,
 * GE o ConocoPhillips Revenues es una cifra parcial y el máximo es el total correcto.
 */
// Williams (107263): RevenueFromContract… no resta las pérdidas de derivados de materias primas
// (17.773 M$ en 2022 frente a los 10.965 M$ de "Total revenues")
const NET_REVENUE_CIKS = new Set([1141391, 107263]);
/**
 * Empresas cuyo total de ingresos es RevenueFromContract… aunque Revenues sea mayor: Republic Services
 * etiqueta en Revenues los ingresos brutos antes de eliminar los internos (19.027 M$ en 2025 frente a
 * los 16.591 M$ de su cuenta de resultados).
 */
const CONTRACT_REVENUE_CIKS = new Set([1060391]);

/** Conceptos en los que otra etiqueta es un sustituto razonable: mejor esa cifra que ninguna. */
const LOOSE = new Set(["netIncome", "netIncomeCommonStockholders", "capitalExpenditure", "changesInCash"]);
/** Gastos cuya etiqueta se elige mirando que el año y sus trimestres cuadren (coherentTag). */
const COHERENT = new Set(["costOfRevenue", "researchAndDevelopment", "interestExpense", "stockBasedCompensation"]);
/** Gastos que algunas empresas publican en negativo (Disney, los intereses del año; las extranjeras, el coste de ventas). */
const EXPENSES = new Set(["costOfRevenue", "researchAndDevelopment", "sellingGeneralAndAdministration", "interestExpense", "interestExpenseOther", "sellingAndMarketingExpense", "generalAndAdministrativeExpense", "nonInterestExpense"]);

const COST = CONCEPTS.find((c) => c.key === "costOfRevenue")!;
/**
 * Un "coste de ventas" cuyo acumulado del año baja de un trimestre al siguiente, en dos ejercicios, no lo es: en Medical
 * Properties es el ajuste de valor de una nota (101 M$ a junio de 2025 y 79 a septiembre).
 */
function notCumulative(list: SecFact[] | undefined): boolean {
  const by = new Map<string, Map<string, { val: number; filed: string }>>();
  for (const [k, v] of indexTagFirst(list)) { const [a, b] = k.split("|"); (by.get(a) ?? by.set(a, new Map()).get(a)!).set(b, v); }
  // Los tres últimos ejercicios: un cambio de definición a mitad de año no cuenta (Occidental, 2018 y 2019)
  const newest = [...by.keys()].sort().pop();
  let years = 0;
  for (const [start, m] of by) {
    if (days(start, newest!) > 750) continue;
    const l = [...m].sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v.val);
    if (l.some((v, i) => i > 0 && l[i - 1] > 0 && v >= 0 && v < l[i - 1] * 0.9)) years++;
  }
  return years >= 2;
}

export function normalizeCompanyFacts(cf: CompanyFacts, opts: NormalizeOptions = {}): { annual: SecPeriod[]; quarterly: SecPeriod[] } {
  const netRevenue = NET_REVENUE_CIKS.has(Number((cf as any).cik));
  const contractRevenue = CONTRACT_REVENUE_CIKS.has(Number((cf as any).cik));
  cf = withTransitionYear(withAmendedShares(withOperatingIncome(withFullSga(withFullAmortization(cf)))));
  const fys = detectFiscalYears(cf);
  const annualYears = opts.annualYears ?? 11;
  // ~11 años de trimestres (los modelos reciben 14, MODEL_QUARTERS en legacy/routes.ts; la pestaña
  // Valoración y la tabla de Estados financieros, todos)
  const nQuarters = opts.quarters ?? 44;

  // Índices por etiqueta
  const idx = new Map<string, Map<string, Picked>>();
  for (const c of CONCEPTS) {
    for (const tag of c.tags) {
      const key = `${c.kind}:${tag}`;
      if (idx.has(key)) continue;
      const list = unitFacts(cf, tag, c.kind);
      idx.set(key, indexTag(EXPENSES.has(c.key) && list?.some((f) => f.val < 0) ? list.map((f) => (f.val < 0 ? { ...f, val: -f.val } : f)) : list, c.kind === "instant", tag));
    }
  }
  for (const tag of COST.tags) if (notCumulative(unitFacts(cf, tag, "duration"))) idx.get(`duration:${tag}`)!.clear();
  // `preferTag`: en los conceptos con pick "max" (ingresos), la etiqueta que usó el ejercicio. Los
  // trimestres usan la misma si la tienen, para que el T4 (año − 9 meses) cuadre: Mastercard da los
  // ingresos netos en Revenues y los brutos antes de incentivos en RevenueFromContract…, y el máximo
  // tomaba los brutos en los trimestres de 2022 (T4 negativo).
  const published = new Map(CONCEPTS.map((c) => [c.key, c.tags.map((tag) => ({ tag, at: idx.get(`${c.kind}:${tag}`)! })).filter((x) => x.at.size)] as const));
  const getDur = (c: ConceptDef, start: string, end: string, preferTag?: string): Picked | undefined => {
    if (c.pick === "max" && netRevenue) preferTag = c.tags[0];
    if (c.pick === "max" && contractRevenue) preferTag = "RevenueFromContractWithCustomerExcludingAssessedTax";
    const tags = published.get(c.key)!, k = `${start}|${end}`;
    if (preferTag) {
      for (const x of tags) if (x.tag === preferTag) { const v = x.at.get(k); if (v) return v; }
    }
    if (c.pick === "max") {
      let best: Picked | undefined;
      for (const { tag, at } of tags) {
        if (c.maxExclude?.includes(tag)) continue;
        const v = at.get(k);
        if (v && (!best || v.val > best.val)) best = v;
      }
      if (best) return best;
    }
    for (const { tag, at } of tags) {
      const v = at.get(k);
      if (v && (c.key !== "capitalExpenditure" || !partialCapex(tag, v.val))) return v;
    }
    return undefined;
  };
  // Etiquetas que en el ejercicio anterior eran solo una parte del capex. Si la empresa deja de usar la principal (Delta,
  // en el T2 2026), esa parte no la sustituye: el dato falta y capex.ts lo lee del informe
  let grossFromCost = false; // último ejercicio completo: beneficio bruto calculado, no publicado
  let capexParts = new Set<string>();
  // Con capex propio, las demás etiquetas son solo una parte: no se mezclan (Hertz)
  const ownCapex = idx.get(`duration:${OWN_CAPEX_TAG}`)!.size > 0;
  const partialCapex = (tag: string, val: number) =>
    (tag === NET_CAPEX_TAG && val < 0) || tag === SEGMENT_CAPEX_TAG || capexParts.has(tag) || (ownCapex && tag !== OWN_CAPEX_TAG);
  const segmentCapexOk = (() => {
    const seg = idx.get(`duration:${SEGMENT_CAPEX_TAG}`)!;
    let same = 0, other = 0;
    for (const [k, v] of seg) for (const tag of ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"]) {
      const x = idx.get(`duration:${tag}`)!.get(k);
      if (x) { if (Math.abs(x.val - v.val) <= 0.02 * Math.abs(x.val)) same++; else other++; }
    }
    return same >= 4 && other <= same / 4;
  })();
  /**
   * Etiqueta de capex de un ejercicio: la primera de la lista, salvo que sea una parte pequeña y otra etiqueta traiga la
   * inversión de verdad (AEP: 399 M$ en la primera y 7.631 M$ en obras en curso; EOG: 479 M$ frente a 6.115 M$ en pozos).
   */
  const capexTag = (c: ConceptDef, start: string, end: string): string | undefined => {
    const k = `${start}|${end}`;
    const all = published.get(c.key)!.filter(({ tag }) => tag !== NET_CAPEX_TAG && !capexParts.has(tag)).map(({ tag, at }) => ({ tag, v: Math.abs(at.get(k)?.val ?? 0) })).filter((x) => x.v > 0);
    if (all.length > 1 && all.some((x) => x.tag === SEGMENT_CAPEX_TAG)) all.splice(all.findIndex((x) => x.tag === SEGMENT_CAPEX_TAG), 1);
    if (!all.length || (all[0].tag === SEGMENT_CAPEX_TAG && !segmentCapexOk)) return undefined;
    if (ownCapex) return all[0].tag === OWN_CAPEX_TAG ? OWN_CAPEX_TAG : undefined;
    const top = all.reduce((a, b) => (b.v > a.v ? b : a));
    return top.v > all[0].v * (all[0].tag === "PaymentsToAcquirePropertyPlantAndEquipment" ? 20 : top.tag === "PaymentsForConstructionInProcess" && all[0].tag !== "PaymentsForCapitalImprovements" ? 1 : 4) ? top.tag : all[0].tag;
  };
  const getInst = (c: ConceptDef, end: string): Picked | undefined => {
    for (const tag of c.tags) {
      const v = idx.get(`instant:${tag}`)!.get(end);
      if (v) return v;
    }
    return undefined;
  };

  // Ingresos tal como se publicaron en el informe original de cada trimestre (antes de escisiones o
  // reclasificaciones). Los comunicados de resultados (capa 5) se validan con esta cifra o con la actual.
  const revConcept = CONCEPTS.find((c) => c.key === "totalRevenue")!;
  const firstIdx = revConcept.tags.map((tag) => ({ tag, m: indexTagFirst(unitFacts(cf, tag, "duration")) }));
  const firstRev = (start: string, end: string): { val: number; filed: string } | undefined => {
    let best: { val: number; filed: string } | undefined, fallback: { val: number; filed: string } | undefined;
    for (const { tag, m } of firstIdx) {
      const v = m.get(`${start}|${end}`);
      if (v === undefined) continue;
      if (revConcept.maxExclude?.includes(tag)) fallback ??= v;
      else if (best === undefined || v.filed < best.filed || (v.filed === best.filed && v.val > best.val)) best = v;
    }
    return best ?? fallback;
  };
  // La cifra directa del trimestre puede aparecer por primera vez ya rehecha (Danaher: el 10-K de 2023
  // trae los trimestres de 2022 sin Veralto); entonces vale la diferencia de acumulados, presentada antes
  const asFiledRevenue = (fyStart: string, qStart: string, qEnd: string, prevEnd: string | null): number | undefined => {
    const d = firstRev(qStart, qEnd);
    const cum = firstRev(fyStart, qEnd);
    let viaCum: { val: number; filed: string } | undefined;
    if (cum && !prevEnd) viaCum = cum;
    else if (cum && prevEnd) {
      const cp = firstRev(fyStart, prevEnd);
      if (cp) viaCum = { val: cum.val - cp.val, filed: cum.filed > cp.filed ? cum.filed : cp.filed };
    }
    if (d && viaCum) return (viaCum.filed < d.filed ? viaCum : d).val;
    return (d ?? viaCum)?.val;
  };

  const annual: SecPeriod[] = [];
  const quarterly: SecPeriod[] = [];
  const ratios = new Map<string, number>();

  /** Trimestres de un concepto en un ejercicio (directo o diferencia de acumulados), con o sin etiqueta preferida. */
  const quarterVals = (c: ConceptDef, fy: FiscalYear, ends: string[], pref?: string): (number | undefined)[] => {
    let prev: string | null = null;
    return ends.map((qEnd) => {
      const qStart = prev ? nextDay(prev) : fy.start;
      const before = prev;
      prev = qEnd;
      const d = getDur(c, qStart, qEnd, pref);
      if (d) return d.val;
      const cum = getDur(c, fy.start, qEnd, pref);
      if (!cum) return undefined;
      if (!before) return cum.val;
      const cp = getDur(c, fy.start, before, pref);
      return cp ? cum.val - cp.val : undefined;
    });
  };
  /**
   * Etiqueta de un gasto en un ejercicio: la primera de la lista cuyos trimestres salen del mismo sitio que el año (hay 9
   * meses y el T4 es creíble). La primera a secas daba a veces una partida suelta del 10-K: 109 M$ de I+D de Johnson &
   * Johnson en 2025 (solo proyectos comprados; su I+D son 14.665 M$) o 724 M$ de intereses de MetLife (1.061). En el
   * coste de ventas, la mayor: la otra es la de la nota de segmentos (Illinois Tool Works, sin los gastos generales).
   */
  const coherentTag = (c: ConceptDef, fy: FiscalYear, ends: string[]): string | undefined => {
    const all = published.get(c.key)!.flatMap(({ tag, at }) => { const y = at.get(`${fy.start}|${fy.end}`); return y && y.val > 0 ? [{ tag, at, y: y.val }] : []; });
    if (all.length < 2) return all[0]?.tag; // con una sola, también: la otra puede venir a cero (Johnson & Johnson 2022)
    const sales = getDur(CONCEPTS[0], fy.start, fy.end)?.val;
    const good = all.filter(({ at, y }) => {
      const nine = ends.length === 4 ? at.get(`${fy.start}|${ends[2]}`)?.val : undefined;
      if (!nine || nine <= 0) return false;
      const q4 = y - nine, mean = nine / 3;
      // Acciones a empleados: la segunda etiqueta es más estrecha y un T4 alto puede ser de verdad (CleanSpark 2025)
      if (c.key === "stockBasedCompensation") return q4 > 0;
      return q4 > mean * 0.3 && q4 < mean * 2.5;
    });
    if (!good.length) return undefined;
    if (c.key !== "costOfRevenue") return good[0].tag;
    const top = good.reduce((a, b) => (b.y > a.y * 1.02 && (!sales || b.y < sales) ? b : a));
    return top.tag;
  };
  /** ¿Dan dos etiquetas de un concepto cifras distintas en el mismo ejercicio (o en el anterior, si el año sigue abierto)? */
  const otherMeaning = (c: ConceptDef, tag: string, pref: string, fy: FiscalYear): boolean => {
    for (const y of [fy, fys[fys.indexOf(fy) - 1]]) {
      const a = y && idx.get(`${c.kind}:${tag}`)?.get(`${y.start}|${y.end}`), b = y && idx.get(`${c.kind}:${pref}`)?.get(`${y.start}|${y.end}`);
      if (a && b) return Math.abs(Math.abs(a.val) - Math.abs(b.val)) > 0.1 * Math.max(Math.abs(a.val), Math.abs(b.val));
    }
    return false;
  };
  // Conceptos "max" (ingresos): si el máximo da algún trimestre imposible (≤ 0 o menos de un tercio de
  // la media de los demás), los trimestres usan la etiqueta del ejercicio (o la del último completo)
  let lastFyTag = new Map<string, string>();
  for (const fy of fys) {
    // Un ejercicio de 52-53 semanas que acaba el 1-7 de enero es el del año anterior (Johnson & Johnson 2022, hasta el 1-1-2023)
    const fiscalYear = Number(new Date(t(fy.end) - 7 * DAY).toISOString().slice(0, 4));
    const fyTag = new Map<string, string>();
    {
      const complete = fys.indexOf(fy) < fys.length - 1 || getDur(CONCEPTS[0], fy.start, fy.end) !== undefined;
      const ends = [...fy.quarterEnds, ...(complete ? [fy.end] : [])];
      for (const c of CONCEPTS) {
        if (c.kind === "duration" && c.pick !== "max" && c.tags.length > 1) {
          // Los trimestres, con la misma etiqueta que el ejercicio: si no, el T4 (año − 9 meses) resta cosas distintas
          if (c.key === "capitalExpenditure") {
            capexParts = new Set();
            const before = fys[fys.indexOf(fy) - 1], main = lastFyTag.get(c.key);
            const at = (tag: string, k: string) => Math.abs(idx.get(`${c.kind}:${tag}`)?.get(k)?.val ?? 0);
            if (before && main && !at(main, `${fy.start}|${ends[ends.length - 1]}`)) {
              // Los trimestres de este año con la principal dicen si la otra sigue siendo una parte (en GE, 2023, no: cambió de etiqueta)
              const both = published.get("oilGasCapex")!.length ? [] : ends.map((e) => `${fy.start}|${e}`).filter((k) => at(main, k));
              for (const tag of c.tags) {
                const y = at(tag, `${before.start}|${before.end}`);
                if (tag !== main && y > 0 && y < at(main, `${before.start}|${before.end}`) / 2 && both.every((k) => at(tag, k) < at(main, k) / 2) && (both.length || !ends.some((e) => at(main, `${fy.start}|${e}`)))) capexParts.add(tag);
              }
            }
          }
          const tag = (c.key === "capitalExpenditure" ? ends.map((e) => capexTag(c, fy.start, e)).filter(Boolean).pop() : (COHERENT.has(c.key) ? coherentTag(c, fy, ends) : undefined) ?? getDur(c, fy.start, fy.end)?.tag)
            ?? (c.key === "netIncomeCommonStockholders" ? undefined : lastFyTag.get(c.key)); // dividendos preferentes nuevos: Keurig Dr Pepper 2026
          if (tag) { lastFyTag.set(c.key, tag); fyTag.set(c.key, tag); }
          continue;
        }
        if (c.pick !== "max") continue;
        const tag = getDur(c, fy.start, fy.end)?.tag ?? lastFyTag.get(c.key);
        if (!tag) continue;
        lastFyTag.set(c.key, tag);
        const vals = quarterVals(c, fy, ends).filter((v): v is number => typeof v === "number");
        const bad = vals.some((v, i) => {
          if (v <= 0) return true;
          const others = vals.filter((_, j) => j !== i);
          const mean = others.length ? others.reduce((a, b) => a + b, 0) / others.length : v;
          return v < mean / 3;
        });
        if (bad) fyTag.set(c.key, tag);
      }
    }
    const isComplete = fys.indexOf(fy) < fys.length - 1 || getDur(CONCEPTS[0], fy.start, fy.end) !== undefined || getDur(CONCEPTS.find((c) => c.key === "netIncome")!, fy.start, fy.end) !== undefined;

    // --- Ejercicio completo ---
    if (isComplete) {
      const p: SecPeriod = { date: fy.end, startDate: fy.start, periodType: "annual", fiscalYear, fiscalQuarter: null, form: "", filed: "", accn: "", source: "sec", derived: [] };
      for (const c of CONCEPTS) {
        const v = c.kind === "instant" ? getInst(c, fy.end) : getDur(c, fy.start, fy.end, c.pick === "max" ? undefined : fyTag.get(c.key));
        if (!v) continue;
        p[c.key] = signed(c, v.val, v.tag);
        if (c.kind === "perShare") keepAlts(p, c.key, v);
        if (v.filed > p.filed && v.form.startsWith("10-K")) Object.assign(p, { filed: v.filed, form: v.form, accn: v.accn });
        if (c.kind === "perShare" || c.kind === "shares" || c.key === "ordinarySharesNumber") setFiled(p, c.key, v.filed);
        if ((c.kind === "perShare" || c.kind === "shares") && v.filed > (p.perShareFiled ?? "")) p.perShareFiled = v.filed;
      }
      if (typeof p.netInterestIncome === "number" && typeof p.nonInterestIncome === "number" && (p.totalRevenue === undefined || p.totalRevenue < (p.netInterestIncome + p.nonInterestIncome) * 0.5)) {
        p.totalRevenue = p.netInterestIncome + p.nonInterestIncome;
        p.derived.push("totalRevenue");
      }
      if (p.totalRevenue !== undefined || p.netIncome !== undefined) annual.push(finish(p));
    }

    // --- Trimestres ---
    const ends = [...fy.quarterEnds, ...(isComplete ? [fy.end] : [])];
    let prevEnd: string | null = null;
    const qVals: Record<string, number>[] = [];
    /**
     * Cifra trimestral etiquetada con las fechas de otro trimestre: Duolingo, en su 10-Q de agosto de
     * 2022, dio la pérdida del T2 2021 (−0,18 M$) con las fechas del T1 (−13,47 M$ en el 10-Q de mayo).
     * Firma del error: la última cifra publicada es idéntica a la del trimestre vecino y otra publicada
     * para el mismo periodo cuadra con los acumulados (T1 = semestre − T2; resto = acumulado − el
     * anterior). Sin esa firma no se toca: una reexpresión (escisiones de Danaher o AT&T) cambia el
     * trimestre sin cuadrar con acumulados antiguos y es la cifra buena.
     */
    const additiveCheck = (c: ConceptDef, direct: Picked, qi: number, qEnd: string, pref?: string): Picked => {
      const prevQ = qi > 0 ? getDur(c, qi > 1 ? nextDay(ends[qi - 2]) : fy.start, ends[qi - 1], pref) : undefined;
      const nextQ = ends[qi + 1] ? getDur(c, nextDay(qEnd), ends[qi + 1], pref) : undefined;
      if (direct.val !== prevQ?.val && direct.val !== nextQ?.val) return direct;
      let expected: number | undefined;
      if (qi > 0) {
        const cum = getDur(c, fy.start, qEnd, pref), cp = getDur(c, fy.start, ends[qi - 1], pref);
        if (cum && cp) expected = cum.val - cp.val;
      } else if (nextQ && ends[1]) {
        const cumN = getDur(c, fy.start, ends[1], pref);
        if (cumN && !(nextQ.alts && nextQ.alts.length > 1)) expected = cumN.val - nextQ.val;
      }
      if (expected === undefined) return direct;
      const tol = Math.max(1000, Math.abs(expected) * 0.002);
      if (Math.abs(direct.val - expected) <= tol) return direct;
      const alt = direct.alts!.find((v) => Math.abs(v - expected!) <= tol);
      return alt === undefined ? direct : { ...direct, val: alt };
    };
    if (isComplete) {
      const y = annual.find((a) => a.date === fy.end);
      grossFromCost = !!y?.derived.includes("grossProfit");
    }
    const quarterStart = (qEnd: string): string | undefined => {
      for (const key of ["totalRevenue", "netIncome"]) for (const { at } of published.get(key)!) for (const k of at.keys()) {
        const [a, b] = k.split("|"), d = b === qEnd ? days(a, b) : 0;
        if (d >= 80 && d <= 100) return a;
      }
      return undefined;
    };
    const aligned = new Map<string, (number | undefined)[]>();
    for (const c of CONCEPTS) {
      if (c.kind !== "duration") continue;
      const v = samePerimeter((a, b) => getDur(c, a, b, fyTag.get(c.key)), fy.start, ends, isComplete && ends.length === 4, ratios, c.key);
      if (v) aligned.set(c.key, v);
    }
    let gap = false; // falta algún trimestre del ejercicio
    ends.forEach((qEnd, qi) => {
      let qStart = prevEnd ? nextDay(prevEnd) : fy.start;
      // Falta algún trimestre anterior (el primer año en bolsa, un informe sin cargar en la SEC): lo que va del último
      // cierre a este no es un trimestre. Se usan los 3 meses que publica la empresa (el comparativo del año siguiente);
      // sin ellos no hay trimestre (Shopify: las ventas de todo 2023 salían como su T4)
      if (days(qStart, qEnd) > 105) {
        // Más de 15 semanas: un hueco, el cambio de ejercicio de FedEx (4 meses) o un trimestre de 16-17 semanas (Costco)
        const s = quarterStart(qEnd);
        if (s) { qStart = s; prevEnd = new Date(t(s) - DAY).toISOString().slice(0, 10); gap = true; }
        else if (days(qStart, qEnd) > MAX_QUARTER) { qVals.push({}); prevEnd = qEnd; gap = true; return; }
      }
      const isQ4 = qEnd === fy.end;
      const directs = new Map<string, Picked>(); // cifras publicadas del trimestre (no calculadas)
      const p: SecPeriod = { date: qEnd, startDate: qStart, periodType: "quarterly", fiscalYear, fiscalQuarter: isQ4 ? 4 : Math.min(3, Math.max(qi + 1, Math.round(days(fy.start, qEnd) / 91))), form: "", filed: "", accn: "", source: "sec", derived: [] };
      for (const c of CONCEPTS) {
        if (c.kind === "instant") {
          const v = getInst(c, qEnd);
          if (v) { p[c.key] = v.val; track(p, v); if (c.key === "ordinarySharesNumber") setFiled(p, c.key, v.filed); }
          continue;
        }
        const same = aligned.get(c.key)?.[qi];
        if (same !== undefined) {
          p[c.key] = signed(c, same, fyTag.get(c.key));
          p.derived.push(c.key);
          (p.estimated ??= []).push(c.key);
          const src = getDur(c, qStart, qEnd, fyTag.get(c.key)) ?? getDur(c, fy.start, qEnd, fyTag.get(c.key));
          if (src) track(p, src);
          continue;
        }
        // Valor directo de 3 meses
        const pref = fyTag.get(c.key);
        let direct = c.kind !== "perShare" || !isQ4 ? getDur(c, qStart, qEnd, pref) : undefined;
        // La cifra de tres meses va con otra etiqueta y los acumulados con la del ejercicio: manda la diferencia (Bristol
        // Myers, amortizaciones; Johnson & Johnson, intereses). Y si esa otra etiqueta da en el año algo distinto, es otra
        // partida: mejor sin dato (Applied Materials: los gastos de administración como todo el SG&A)
        if (direct && pref && direct.tag !== pref && c.kind === "duration" && c.pick !== "max" && !LOOSE.has(c.key)) {
          const has = (e: string | null) => e === null || getDur(c, fy.start, e, pref)?.tag === pref;
          if (has(qEnd) && has(prevEnd)) direct = undefined;
          else if (c.key !== "pretaxIncome" && otherMeaning(c, direct.tag!, pref, fy)) continue;
        }
        if (direct && c.kind === "duration" && direct.alts && direct.alts.length > 1) direct = additiveCheck(c, direct, qi, qEnd, pref);
        // T4 con otra etiqueta que el ejercicio y que no lo completa (Teva 2025: 1.500 M$ en Revenues, solo una parte)
        if (direct && isQ4 && c.pick === "max" && qi === 3) {
          const y = getDur(c, fy.start, fy.end, pref), nine = y && getDur(c, fy.start, ends[2], y.tag);
          if (y && nine && nine.tag === y.tag && direct.tag !== y.tag) {
            const rest = y.val - nine.val, mean = nine.val / 3;
            if (differs(rest, direct.val) && Math.abs(Math.log(rest / mean)) < Math.abs(Math.log(direct.val / mean)) && rest > mean * 0.5) direct = undefined;
          }
        }
        if (direct) {
          directs.set(c.key, direct);
          p[c.key] = signed(c, direct.val, direct.tag);
          if (c.kind === "perShare") keepAlts(p, c.key, direct);
          track(p, direct);
          if (c.kind === "perShare" || c.kind === "shares") setFiled(p, c.key, direct.filed);
          if ((c.kind === "perShare" || c.kind === "shares") && direct.filed > (p.perShareFiled ?? "")) p.perShareFiled = direct.filed;
          continue;
        }
        if (c.kind === "perShare") continue; // el BPA del T4 se calcula en finishQuarter
        if (c.kind === "shares") {
          // Acciones medias del T4: 4 × anual − (T1 + T2 + T3), si están los tres.
          if (!isQ4 && (qi === 1 || qi === 2) && !gap && qVals.length === qi) {
            // Informe que solo da el acumulado (6-K de Sea): la media del semestre o de los nueve meses menos la de antes
            const cum = getDur(c, fy.start, qEnd), prev = qVals.map((q) => q[c.key]);
            if (cum && prev.every((x) => typeof x === "number" && x > cum.val * 0.67 && x < cum.val * 1.5)) {
              const own = (qi + 1) * cum.val - prev.reduce((s, x) => s + x, 0);
              if (own > cum.val * 0.67 && own < cum.val * 1.5) {
                p[c.key] = own;
                p.derived.push(c.key);
                setFiled(p, c.key, cum.filed);
                if (cum.filed > (p.perShareFiled ?? "")) p.perShareFiled = cum.filed;
              }
            }
          }
          if (isQ4 && qi === 3) {
            const fyV = getDur(c, fy.start, fy.end);
            const prev = qVals.map((q) => q[c.key]);
            if (fyV && prev.length === 3 && prev.every((x) => typeof x === "number")) {
              // Con un split por medio, los trimestres pueden venir en unidades distintas que el año
              // (Nvidia FY2024: unos antes y otros después del 10:1); entonces, la media anual
              const sameUnits = prev.every((x) => x > fyV.val * 0.67 && x < fyV.val * 1.5);
              const q4 = 4 * fyV.val - prev.reduce((s, x) => s + x, 0);
              // Año de salida a bolsa o de una gran ampliación (Duolingo 2021: 12,9 M de acciones en el
              // T1 y 29,5 M en el T3): los trimestres no se parecen a la media anual, pero el T4 calculado
              // vale si cuadra con el T3 (con un split, en cambio, no: Nvidia FY2025 daría 1,9× el T3)
              // Un split deja rastro: el mismo periodo publicado con dos cifras de acciones (antes y
              // después; Amphenol 2023, Fastenal 2018, Palo Alto FY2024) y entonces no se usa
              const picks = [fyV, ...ends.slice(0, 3).map((e, i) => getDur(c, i ? nextDay(ends[i - 1]) : fy.start, e))];
              const splitTrace = picks.some((pk) => {
                const a = (pk?.alts ?? []).filter((x) => x > 0);
                return a.length > 1 && Math.max(...a) / Math.min(...a) >= 1.3;
              });
              const last = prev[2];
              // y, si el T4 se aleja más de un 15 % del T3, las acciones deben venir creciendo en el año
              // (Blackstone 2018, estable en 1.206 M, daba 1.729 M en el T4)
              const growing = prev[2] >= prev[0] * 1.1;
              const nearQ3 = !splitTrace && q4 > last * 0.67 && q4 < last * 1.5 && q4 > fyV.val * 0.5 && q4 < fyV.val * 2 && (growing || (q4 > last * 0.85 && q4 < last * 1.15));
              p[c.key] = (sameUnits && q4 > fyV.val * 0.67 && q4 < fyV.val * 1.5) || nearQ3 ? q4 : fyV.val;
              p.derived.push(c.key);
              // en las unidades del año (y de los T1-T3, que se exigen iguales): fecha del informe anual
              setFiled(p, c.key, fyV.filed);
              if (fyV.filed > (p.perShareFiled ?? "")) p.perShareFiled = fyV.filed;
            }
          }
          continue;
        }
        // Acumulado del ejercicio hasta este cierre − acumulado hasta el cierre anterior
        const cum = getDur(c, fy.start, qEnd, pref);
        if (!cum) continue;
        if (!prevEnd) {
          p[c.key] = signed(c, cum.val, cum.tag);
          track(p, cum);
          continue;
        }
        const cumPrev = getDur(c, fy.start, prevEnd, pref);
        if (cumPrev) {
          const v = c.sign === -1 && cum.tag !== cumPrev.tag ? Math.abs(cum.val) - Math.abs(cumPrev.val) : cum.val - cumPrev.val;
          p[c.key] = signed(c, v, cum.tag);
          p.derived.push(c.key);
          track(p, cum);
        } else if (!gap && qVals.length === qi) {
          // sin acumulado previo: suma de los trimestres anteriores ya calculados
          const prevSum = qVals.reduce((s, q) => s + (typeof q[c.key] === "number" ? (c.sign === -1 ? Math.abs(q[c.key]) : q[c.key]) : NaN), 0);
          if (Number.isFinite(prevSum)) {
            const v = (c.sign === -1 ? Math.abs(cum.val) : cum.val) - prevSum;
            p[c.key] = c.sign === -1 ? -Math.abs(v) : v;
            p.derived.push(c.key);
            track(p, cum);
          }
        }
      }
      // BPA del trimestre calculado (T4): beneficio / acciones medias del trimestre
      // Sin "beneficio para accionistas comunes" trimestral (Broadcom), el beneficio neto
      const niCommon = typeof p.netIncomeCommonStockholders === "number" ? p.netIncomeCommonStockholders : typeof p.netIncome === "number" ? p.netIncome : undefined;
      if (p.dilutedEPS === undefined && niCommon !== undefined && p.dilutedAverageShares > 0) {
        // Con participaciones canjeables (Restaurant Brands, Carvana en 2025) el diluido del año va sobre el beneficio con
        // minoritarios: el del T4 también
        const y = isQ4 && qi === 3 ? annual.find((a) => a.date === fy.end) : undefined, whole = idx.get("duration:ProfitLoss");
        const all = whole?.get(`${fy.start}|${fy.end}`)?.val, nine = whole?.get(`${fy.start}|${ends[2]}`)?.val;
        const made = y ? y.dilutedEPS * y.dilutedAverageShares : NaN;
        const converted = y && all !== undefined && nine !== undefined && all - nine > niCommon && Math.abs(made / all - 1) < 0.02 && Math.abs(made / (y.netIncomeCommonStockholders ?? y.netIncome) - 1) > 0.05;
        p.dilutedEPS = round4((converted ? all - nine : niCommon) / p.dilutedAverageShares);
        p.derived.push("dilutedEPS");
        if (p.keyFiled?.dilutedAverageShares) setFiled(p, "dilutedEPS", p.keyFiled.dilutedAverageShares); // mismas unidades
      }
      if (p.basicEPS === undefined && niCommon !== undefined && p.basicAverageShares > 0) {
        p.basicEPS = round4(niCommon / p.basicAverageShares);
        p.derived.push("basicEPS");
        if (p.keyFiled?.basicAverageShares) setFiled(p, "basicEPS", p.keyFiled.basicAverageShares);
      }
      if (typeof p.netInterestIncome === "number" && typeof p.nonInterestIncome === "number" && (p.totalRevenue === undefined || p.totalRevenue < (p.netInterestIncome + p.nonInterestIncome) * 0.5)) {
        p.totalRevenue = p.netInterestIncome + p.nonInterestIncome;
        p.derived.push("totalRevenue");
      }
      // Ingresos del ejercicio etiquetados en el 10-K con un periodo de 3 meses (L3Harris 2025:
      // 21.865 M$ "del 4 de octubre al 2 de enero"): T4 = esa cifra − los tres trimestres, y es la del año
      if (isQ4 && typeof p.totalRevenue === "number" && qVals.length === 3) {
        const prior = qVals.map((q) => q.totalRevenue);
        if (prior.every((x) => typeof x === "number" && x > 0)) {
          const sum3 = prior.reduce((a, b) => a + b, 0);
          const mean3 = sum3 / 3;
          const rest = p.totalRevenue - sum3;
          const known = getDur(CONCEPTS[0], fy.start, fy.end);
          if ((!known || (known.alts ?? [known.val]).some((v) => !differs(v, p.totalRevenue))) && p.totalRevenue > mean3 * 2.5 && rest >= mean3 * 0.5 && rest <= mean3 * 2) {
            const yr = annual.find((a) => a.date === fy.end);
            if (yr && yr.totalRevenue === undefined) yr.totalRevenue = p.totalRevenue;
            p.totalRevenue = rest;
            p.derived.push("totalRevenue");
          }
        }
      }
      // Lo mismo con el coste de ventas (L3Harris 2025: 16.240 M$ "del cuarto trimestre")
      if (isQ4 && typeof p.costOfRevenue === "number" && qVals.length === 3 && !getDur(COST, fy.start, fy.end)) {
        const prior = qVals.map((q) => q.costOfRevenue);
        const sum3 = prior.reduce((a, b) => a + (typeof b === "number" && b > 0 ? b : NaN), 0), rest = p.costOfRevenue - sum3;
        if (p.costOfRevenue > (sum3 / 3) * 2.5 && rest >= sum3 / 6 && rest <= (sum3 / 3) * 2) {
          const yr = annual.find((a) => a.date === fy.end);
          if (yr && yr.costOfRevenue === undefined) { yr.costOfRevenue = p.costOfRevenue; if (yr.grossProfit === undefined && typeof yr.totalRevenue === "number") { yr.grossProfit = yr.totalRevenue - yr.costOfRevenue; yr.derived.push("grossProfit"); } }
          p.costOfRevenue = rest;
          p.derived.push("costOfRevenue");
        }
      }
      // Beneficio bruto de otra definición: si el año no lo publica y sale de ventas − coste, los trimestres igual
      // (IQVIA: 915 M$ publicados en el trimestre, después de amortizaciones, y 1.378 M$ en el T4)
      // Salvo que el beneficio bruto venga con las ventas en un informe posterior al del coste, que se queda en el
      // perímetro anterior (trimestres de 2024 de Honeywell, rehechos en su 10-K de 2025): manda y el coste sale de él
      if (typeof p.grossProfit === "number" && typeof p.costOfRevenue === "number" && typeof p.totalRevenue === "number") {
        const g = directs.get("grossProfit"), k = directs.get("costOfRevenue"), rev = directs.get("totalRevenue");
        const fresh = g && rev && g.accn === rev.accn && !p.estimated?.includes("costOfRevenue") && (!k || k.filed < g.filed) && g.val < rev.val && differs(lastBefore(rev, g.filed)?.val ?? rev.val, rev.val);
        if (fresh && differs(rev.val - g.val, p.costOfRevenue)) { p.costOfRevenue = rev.val - g.val; p.derived.push("costOfRevenue"); }
        else if (grossFromCost && !fresh) delete p.grossProfit;
      }
      if (typeof p.totalRevenue === "number") {
        const af = asFiledRevenue(fy.start, qStart, qEnd, prevEnd);
        // T4 calculado ≤ 0 cuando el informe original daba ingresos positivos: año rehecho tras una
        // escisión − 9 meses sin rehacer (Western Digital FY2023 sin Sandisk). No es un dato: se quita.
        // (Unos ingresos negativos reales, como los de Blackstone en 2022, coinciden con el original.)
        // T4 calculado imposible (menos de la mitad o más del doble de la media de los otros trimestres
        // del ejercicio) con el original dentro de ese rango: año rehecho − 9 meses sin rehacer con un
        // resultado positivo (Danaher y J&J 2021). Se usa el original, coherente con los otros trimestres.
        const others = qVals.map((q) => q.totalRevenue).filter((x): x is number => typeof x === "number" && x > 0);
        const mean = others.length >= 2 ? others.reduce((a, b) => a + b, 0) / others.length : 0;
        const plausible = (x: number) => mean > 0 && x >= mean * 0.5 && x <= mean * 2;
        if (p.derived.includes("totalRevenue") && af !== undefined && af > 0 && mean > 0 && !plausible(p.totalRevenue) && plausible(af)) {
          p.totalRevenue = af;
        } else if (p.totalRevenue <= 0 && p.derived.includes("totalRevenue") && af !== undefined && af > 0) {
          delete p.totalRevenue;
          p.derived = p.derived.filter((k: string) => k !== "totalRevenue");
        } else if (af !== undefined && af > 0 && Math.abs(af - p.totalRevenue) > Math.abs(p.totalRevenue) * 0.003) p.totalRevenueAsFiled = af;
      }
      qVals.push({ ...p });
      // Coste de ventas parcial en el año (finish lo saca del bruto): también en el T4, que es año − 9 meses
      if (isQ4 && annual.find((a) => a.date === fy.end)?.derived.includes("costOfRevenue") && typeof p.totalRevenue === "number" && typeof p.grossProfit === "number" && typeof p.costOfRevenue === "number" && p.totalRevenue - p.grossProfit > 3 * p.costOfRevenue) p.costOfRevenue = p.totalRevenue - p.grossProfit;
      if (p.totalRevenue !== undefined || p.netIncome !== undefined) quarterly.push(finish(p));
      prevEnd = qEnd;
    });
  }

  // Informe de origen de cada periodo: el primero que lo publicó (10-Q del trimestre, o el 10-K
  // para el ejercicio y su T4). Los informes posteriores lo repiten como comparativo; si cambian
  // alguna cifra (reexpresión), esa cifra manda y su fecha queda en lastFiled.
  const origin = originalFilings(cf);
  for (const p of [...annual, ...quarterly]) {
    p.lastFiled = p.filed;
    const o = origin.get(p.date);
    if (o) Object.assign(p, o);
  }

  // Con pérdidas, el BPA diluido es el básico: si solo publica ese (Liberty Global, T2 2026), vale para los dos
  for (const p of [...annual, ...quarterly]) {
    if (p.dilutedEPS !== undefined || !(p.basicEPS < 0) || p.derived.includes("basicEPS")) continue;
    for (const [to, from] of [["dilutedEPS", "basicEPS"], ["dilutedAverageShares", "basicAverageShares"]] as const) {
      if (p[to] !== undefined || p[from] === undefined) continue;
      p[to] = p[from];
      p.derived.push(to);
      if (p.keyFiled?.[from]) setFiled(p, to, p.keyFiled[from]);
    }
  }

  dropOverlaps(annual, quarterly);
  annual.sort((a, b) => b.date.localeCompare(a.date));
  quarterly.sort((a, b) => b.date.localeCompare(a.date));
  fixShareScale(quarterly, annual);
  addBackInterest([...annual, ...quarterly]);
  alignCapex(annual, quarterly);
  fillFourthEps(annual, quarterly);
  return { annual: annual.slice(0, annualYears), quarterly: quarterly.slice(0, nQuarters) };
}

/**
 * Periodos que se pisan al cambiar el cierre del ejercicio: queda el del calendario nuevo (Ferguson: el año natural 2025
 * y no el ejercicio a julio, y sus trimestres naturales). Dos ejercicios con unos días de diferencia son el mismo con
 * dos fechas (CleanSpark): queda el último, salvo que no traiga ventas ni beneficio (Yum: 2015 rehecho sin China).
 */
function dropOverlaps(...lists: SecPeriod[][]) {
  for (const list of lists) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = list.length - 2; i >= 0; i--) {
      const a = list[i], b = list[i + 1];
      if (days(b.startDate, a.date) <= (a.periodType === "annual" ? 120 : 20)) continue;
      const same = days(a.date, b.date) < 15 && (b.totalRevenue === undefined || b.netIncome === undefined) && a.totalRevenue !== undefined;
      list.splice(same ? i + 1 : i, 1);
    }
  }
}

/**
 * Software e intangibles que se suman al capex: en el año, lo mismo que en sus trimestres. El 10-K trae a veces una
 * cifra que los 10-Q no dan porque ya está dentro (Intuit) o es una adquisición (Philip Morris, 1.775 M$ a Altria por
 * IQOS), y una compra grande de un solo trimestre se diluía en el año (T-Mobile 2021: 8.900 M$ de espectro en el T1).
 */
function alignCapex(annual: SecPeriod[], quarterly: SecPeriod[]) {
  for (const y of annual) {
    const qs = quarterly.filter((q) => q.startDate >= y.startDate && q.date <= y.date && typeof q.capitalExpenditure === "number");
    if (typeof y.capexExtra !== "number" || qs.length !== 4) continue;
    const extra = qs.reduce((s, q) => s + (q.capexExtra ?? 0), 0), base = y.capitalExpenditure - y.capexExtra;
    if (!base || Math.abs(extra - y.capexExtra) <= Math.abs(y.capitalExpenditure) * 0.01) continue;
    // El 10-Q lo da todo junto y el 10-K separado: al T4 (año − 9 meses) le falta esa parte (Intuit: 27 M$ frente a 49 de media)
    const q4 = qs.find((q) => q.date === y.date), rest = qs.filter((q) => q !== q4), mean = rest.reduce((s, q) => s + q.capitalExpenditure, 0) / 3;
    const whole = y.capitalExpenditure - mean * 3;
    if (q4 && mean < 0 && q4.capitalExpenditure > mean * 0.75 && whole < q4.capitalExpenditure && whole >= mean * 2) {
      q4.capitalExpenditure = whole;
      if (typeof q4.operatingCashFlow === "number") q4.freeCashFlow = q4.operatingCashFlow + whole;
      continue;
    }
    y.capitalExpenditure = base + extra;
    if (typeof y.operatingCashFlow === "number") y.freeCashFlow = y.operatingCashFlow + y.capitalExpenditure;
  }
  for (const p of [...annual, ...quarterly]) delete p.capexExtra;
}

/**
 * BPA del T4 que faltaba porque la empresa no publica las acciones diluidas del año o de algún trimestre (Arthur J.
 * Gallagher, Take-Two, Alphabet en 2023): beneficio del trimestre ÷ acciones. Con pérdidas, las básicas (las diluidas son
 * las mismas); si no, las del trimestre anterior (publicadas o beneficio ÷ BPA), que deben parecerse a las del siguiente.
 */
function fillFourthEps(annual: SecPeriod[], quarterly: SecPeriod[]) {
  const income = (p: SecPeriod): number | undefined => p.netIncomeCommonStockholders ?? p.netIncome;
  const shares = (p: SecPeriod | undefined, loss: boolean): { n: number; filed?: string } | undefined => {
    if (!p) return undefined;
    // Con pérdidas no hay dilución: las básicas del trimestre anterior (Carvana, T4 2023: 206 M diluidas en el T3, 105 básicas)
    if (loss && p.basicAverageShares > 0) return { n: p.basicAverageShares, filed: p.keyFiled?.basicAverageShares };
    if (loss && Math.abs(p.basicEPS) >= 0.25 && income(p)! / p.basicEPS > 0) return { n: income(p)! / p.basicEPS, filed: p.keyFiled?.basicEPS };
    if (p.dilutedAverageShares > 0) return { n: p.dilutedAverageShares, filed: p.keyFiled?.dilutedAverageShares };
    const ni = income(p);
    if (typeof ni !== "number" || typeof p.dilutedEPS !== "number") return undefined;
    if (ni < 0 && p.basicAverageShares > 0) return { n: p.basicAverageShares, filed: p.keyFiled?.basicAverageShares };
    return Math.abs(p.dilutedEPS) >= 0.25 && ni / p.dilutedEPS > 0 ? { n: ni / p.dilutedEPS, filed: p.keyFiled?.dilutedEPS } : undefined;
  };
  quarterly.forEach((q, i) => {
    const ni = income(q);
    if (q.dilutedEPS !== undefined || typeof ni !== "number" || q.fiscalQuarter !== 4 || !annual.some((y) => y.date === q.date)) return;
    let from: { n: number; filed?: string } | undefined = ni < 0 && q.basicAverageShares > 0 ? { n: q.basicAverageShares as number, filed: q.keyFiled?.basicAverageShares } : undefined;
    if (!from) {
      const before = quarterly[i + 1], after = quarterly[i - 1]; // de más reciente a más antiguo
      if (!before || days(before.date, q.date) > 105) return;
      const a = shares(before, ni < 0), b = shares(after, ni < 0);
      if (!a || (b && Math.abs(a.n / b.n - 1) > 0.2)) return;
      from = b && a.filed === b.filed ? { n: (a.n + b.n) / 2, filed: a.filed } : a;
    }
    q.dilutedEPS = round4(ni / from.n);
    q.derived.push("dilutedEPS");
    if (from.filed) setFiled(q, "dilutedEPS", from.filed);
  });
}

/**
 * Resultado operativo calculado como antes de impuestos − no operativo: si la empresa publica los intereses en otra
 * línea, hay que sumarlos. Se sabe por los periodos en que sí publica el operativo (MasTec, desde 2026: 512 M$ en 2025
 * sin sumar 173 M$ de intereses).
 */
function addBackInterest(periods: SecPeriod[]) {
  const interest = (p: SecPeriod) => (p.interestExpense ?? p.interestExpenseOther) as number | undefined;
  const calc = periods.filter((p) => p.operatingFromPretax);
  if (calc.length) {
    const gaps = periods.filter((p) => !p.operatingFromPretax && [p.operatingIncome, p.pretaxIncome, p.nonOperatingIncome].every((x) => typeof x === "number") && (interest(p) ?? 0) > 0)
      .map((p) => ((p.operatingIncome as number) - (p.pretaxIncome as number) + (p.nonOperatingIncome as number)) / interest(p)!);
    if (gaps.length >= 3 && gaps.filter((g) => g > 0.6 && g < 1.4).length >= gaps.length * 0.75) {
      for (const p of calc) {
        const i = interest(p);
        if (!i) continue;
        p.operatingIncome = (p.operatingIncome as number) + i;
        p.EBIT = p.operatingIncome;
        if (typeof p.EBITDA === "number") p.EBITDA += i;
      }
    }
  }
  for (const p of calc) delete p.operatingFromPretax;
}

function originalFilings(cf: CompanyFacts): Map<string, { form: string; filed: string; accn: string }> {
  const out = new Map<string, { form: string; filed: string; accn: string }>();
  for (const tag of ["NetIncomeLoss", "ProfitLoss", "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "Assets"]) {
    for (const f of cf.facts["us-gaap"]?.[tag]?.units?.USD ?? []) {
      if (!ALLOWED.has(f.form)) continue;
      const cur = out.get(f.end);
      if (!cur || f.filed < cur.filed) out.set(f.end, { form: f.form, filed: f.filed, accn: f.accn });
    }
  }
  return out;
}

function track(p: SecPeriod, v: Picked) {
  if (v.filed > p.filed) Object.assign(p, { filed: v.filed, form: v.form, accn: v.accn });
}

const round4 = (x: number) => Math.round(x * 10000) / 10000;

/** Campos derivados comunes (deuda total, márgenes de Yahoo…). */
/**
 * BPA con la escala equivocada en el XBRL: Bloom Energy, en su 10-Q de octubre de 2025, etiquetó el
 * BPA ×1000 (−60 en vez de −0,06 en el T3 2024) y ningún informe posterior lo corrige. Si la última
 * cifra es 100×, 1000×… el beneficio ÷ acciones medias y otro informe del mismo periodo publicó una
 * que sí cuadra (±2×), se usa esa. Sin otra cifra publicada no se toca: lo equivocado puede ser el
 * beneficio (Duolingo 2021) o las acciones medias (Waters 2025-2026, ×1000) y no el BPA.
 */
function fixPerShareScale(p: SecPeriod): void {
  // "Beneficio para accionistas" de otra entidad (Rocket Lab 2021: +4.863 $ de la SPAC Vector con el
  // mismo CIK, frente a −16,7 M$ de beneficio neto): si no cuadra con BPA × acciones y el neto sí, el neto
  if (typeof p.netIncomeCommonStockholders === "number" && typeof p.netIncome === "number" && typeof p.dilutedEPS === "number" && Math.abs(p.dilutedEPS) >= 0.05 && p.dilutedAverageShares > 0) {
    const fits = (x: number) => { const r = p.dilutedEPS / (x / p.dilutedAverageShares); return r > 0.5 && r < 2; };
    if (!fits(p.netIncomeCommonStockholders) && fits(p.netIncome)) {
      p.netIncomeCommonStockholders = p.netIncome;
      p.derived.push("netIncomeCommonStockholders");
    }
  }
  const ni = typeof p.netIncomeCommonStockholders === "number" ? p.netIncomeCommonStockholders : typeof p.netIncome === "number" ? p.netIncome : undefined;
  if (ni === undefined || ni === 0) return;
  for (const [epsKey, shKey] of [["dilutedEPS", "dilutedAverageShares"], ["basicEPS", "basicAverageShares"]] as const) {
    const eps = p[epsKey], sh = p[shKey];
    // BPA publicado como 0 con beneficio (Okta T3 FY2025, Plug Power T3 2026): beneficio ÷ acciones
    if (eps === 0 && typeof sh === "number" && sh > 0 && Math.abs(ni / sh) >= 0.01) {
      p[epsKey] = round4(ni / sh);
      p.derived.push(epsKey);
      if (p.keyFiled?.[shKey]) setFiled(p, epsKey, p.keyFiled[shKey]);
      continue;
    }
    const alts: number[] | undefined = (p as any)[`__alts_${epsKey}`];
    if (!alts || typeof eps !== "number" || eps === 0 || typeof sh !== "number" || sh <= 0) continue;
    const implied = ni / sh;
    const ratio = eps / implied;
    if (!(ratio > 50)) continue; // mismo signo y al menos 50× (el redondeo de un BPA pequeño incluido)
    const pow = Math.round(Math.log10(ratio));
    if (pow < 2 || Math.abs(Math.log10(ratio) - pow) > 0.15) continue;
    const ok = alts.filter((v) => v !== eps && v / implied >= 0.5 && v / implied <= 2);
    if (!ok.length) continue;
    p[epsKey] = ok.sort((a, b) => Math.abs(Math.log(a / implied)) - Math.abs(Math.log(b / implied)))[0];
    p.derived.push(epsKey);
  }
}

/**
 * Acciones medias con la escala equivocada en el XBRL (en miles o millones, o ×1000): Waters 2025-2026
 * (59.656.000.000), McDonald's 2021-2026 (708,3), Coca-Cola 2017 (4.334), ConocoPhillips y Garmin
 * (miles)… Daban P/S, P/B o EV/EBITDA absurdos en Valoración. Si beneficio ÷ BPA publicado da las
 * acciones × una potencia de 10 (≥ 100), se corrigen cuando con ella cuadran con el periodo coherente
 * más cercano (±0,5-2×) o, si la empresa no tiene ninguno, con BPA × acciones = beneficio dentro del
 * redondeo del BPA. Sin eso no se tocan: lo equivocado puede ser el beneficio (Duolingo T1 2021).
 */
function fixShareScale(quarterly: SecPeriod[], annual: SecPeriod[]): void {
  const all = [...quarterly, ...annual];
  const niOf = (p: SecPeriod) => (typeof p.netIncomeCommonStockholders === "number" ? p.netIncomeCommonStockholders : typeof p.netIncome === "number" ? p.netIncome : undefined);
  for (const [shKey, epsKey] of [["dilutedAverageShares", "dilutedEPS"], ["basicAverageShares", "basicEPS"]] as const) {
    const ratioOf = (p: SecPeriod): number | undefined => {
      const sh = p[shKey], eps = p[epsKey], ni = niOf(p);
      if (typeof sh !== "number" || sh <= 0 || typeof eps !== "number" || Math.abs(eps) < 0.05 || !ni) return undefined;
      return sh / (ni / eps);
    };
    // referencias: periodos coherentes con cifras publicadas (no el T4 calculado con las acciones del año)
    const published = (p: SecPeriod) => !p.derived.includes(shKey) && !p.derived.includes(epsKey);
    const refs = all.filter((p) => { const r = ratioOf(p); return published(p) && r !== undefined && r > 0.5 && r < 2; }).map((p) => ({ t: t(p.date), sh: p[shKey] as number }));
    const fixes: [SecPeriod, number][] = [];
    for (const p of all) {
      if (!published(p)) continue;
      const r = ratioOf(p);
      if (r === undefined || r <= 0) continue;
      const pow = Math.round(Math.log10(r));
      if (Math.abs(pow) < 2 || Math.abs(Math.log10(r) - pow) > 0.15) continue;
      const fixed = (p[shKey] as number) / 10 ** pow;
      const near = refs.length ? refs.reduce((a, b) => (Math.abs(b.t - t(p.date)) < Math.abs(a.t - t(p.date)) ? b : a)) : undefined;
      let ok: boolean;
      if (near && Math.abs(near.t - t(p.date)) < 5 * 365 * DAY) ok = fixed / near.sh >= 0.5 && fixed / near.sh <= 2;
      else {
        const eps = p[epsKey] as number, implied = niOf(p)! / eps;
        ok = Math.abs(fixed / implied - 1) <= 0.006 / Math.abs(eps) + 0.01;
      }
      // Muchas acciones nuevas en poco tiempo: entre las del periodo coherente anterior y las del siguiente
      // (Ondas 2025: 221,8 M, de 69,9 en 2024 a 503,6 en el T2 2026)
      if (!ok) {
        const around = refs.filter((x) => Math.abs(x.t - t(p.date)) < 400 * DAY);
        const a = around.filter((x) => x.t < t(p.date)).sort((x, y) => y.t - x.t)[0], b = around.filter((x) => x.t > t(p.date)).sort((x, y) => x.t - y.t)[0];
        ok = !!a && !!b && b.sh > a.sh && fixed > a.sh && fixed < b.sh;
      }
      if (ok) fixes.push([p, 10 ** pow]);
    }
    for (const [p, f] of fixes) { p[shKey] = Math.round((p[shKey] as number) / f); p.derived.push(shKey); }
    // El T4 calculado (4 × año − T1-T3, o la media del año) hereda la escala del año: mismo factor y
    // su BPA, que es beneficio ÷ esas acciones, se rehace
    // BPA demasiado pequeño para comprobarlo (Nuvation Bio T1 2026: 0,01 $): acciones a 300× o más
    // (potencia de 10 exacta) de las de un periodo coherente o corregido de menos de un año
    const trusted = [...refs, ...fixes.map(([p]) => ({ t: t(p.date), sh: p[shKey] as number }))];
    for (const p of all) {
      const sh = p[shKey];
      if (!published(p) || typeof sh !== "number" || sh <= 0 || fixes.some(([x]) => x === p) || !trusted.length) continue;
      const near = trusted.reduce((a, b) => (Math.abs(b.t - t(p.date)) < Math.abs(a.t - t(p.date)) ? b : a));
      if (Math.abs(near.t - t(p.date)) > 365 * DAY) continue;
      const lr = Math.log10(sh / near.sh), pow = Math.round(lr);
      if (Math.abs(lr) < 2.5 || Math.abs(lr - pow) > 0.1) continue;
      p[shKey] = Math.round(sh / 10 ** pow);
      p.derived.push(shKey);
      fixes.push([p, 10 ** pow]);
    }
    for (const [a, f] of fixes) {
      if (a.periodType !== "annual") continue;
      const q4 = quarterly.find((q) => q.date === a.date && q.derived.includes(shKey) && typeof q[shKey] === "number");
      if (!q4 || fixes.some(([p]) => p === q4)) continue;
      q4[shKey] = Math.round((q4[shKey] as number) / f);
      // Con el año ya en su escala: 4 × año − T1-T3, si las acciones crecen y cuadra con el T3 (Ondas: 367 M y no los 222 del año)
      const three = quarterly.filter((q) => q.startDate >= a.startDate && q.date < a.date).sort((x, y) => x.date.localeCompare(y.date)).map((q) => q[shKey]);
      if (three.length === 3 && three.every((x) => typeof x === "number" && x > 0)) {
        const rest = 4 * (a[shKey] as number) - three.reduce((x, y) => x + y, 0);
        if (three[2] >= three[0] * 1.1 && rest > three[2] * 0.67 && rest < three[2] * 1.5) q4[shKey] = rest;
      }
      const ni = niOf(q4);
      if (q4.derived.includes(epsKey) && ni !== undefined && q4[shKey] > 0) q4[epsKey] = round4(ni / q4[shKey]);
    }
  }
}

const OTHER_DEBT = ["debtNotes", "debtUnsecured", "debtLoans", "debtCredit", "debtSecured", "debtConvertible", "debtConvertibleCurrent"];

function finish(p: SecPeriod): SecPeriod {
  fixPerShareScale(p);
  // Un gasto calculado por diferencia (T4 = año − 9 meses) que sale negativo mezcla dos versiones del año: no es un dato
  for (const k of [...EXPENSES, "reconciledDepreciation"]) if (typeof p[k] === "number" && (p[k] as number) < 0 && p.derived.includes(k)) delete p[k];
  const n = (k: string) => (typeof p[k] === "number" ? (p[k] as number) : undefined);
  if (p.grossProfit === undefined && n("totalRevenue") !== undefined && n("costOfRevenue") !== undefined) {
    p.grossProfit = n("totalRevenue")! - n("costOfRevenue")!;
    p.derived.push("grossProfit");
  }
  // Coste de ventas que es solo una parte (Centene: el de sus servicios, 702 M$, sin los 38.303 de siniestros): sale del bruto
  if (n("totalRevenue")! > 0 && n("costOfRevenue")! > 0 && n("grossProfit")! > 0 && !p.derived.includes("grossProfit") && !p.derived.includes("costOfRevenue")) {
    const rest = n("totalRevenue")! - n("grossProfit")!;
    if (rest > 3 * n("costOfRevenue")!) { p.costOfRevenue = rest; p.derived.push("costOfRevenue"); }
  }
  // Activo de otra fecha (General Dynamics y Duke etiquetan el de cierre de año con la del trimestre): el balance cuadra
  // o sin etiquetar (Lennar, agosto de 2026)
  if (n("liabilitiesAndEquity") && n("totalAssets") === undefined) { p.totalAssets = n("liabilitiesAndEquity"); p.derived.push("totalAssets"); }
  if (n("totalAssets") && n("liabilitiesAndEquity") && Math.abs(n("totalAssets")! / n("liabilitiesAndEquity")! - 1) > 0.002) p.totalAssets = n("liabilitiesAndEquity");
  // Un beneficio bruto mayor que las ventas mezcla dos definiciones de ventas (DHT: navieras, ventas netas de costes de viaje)
  if (n("totalRevenue")! > 0 && n("grossProfit")! > n("totalRevenue")! * 1.001) delete p.grossProfit;
  // Deuda: corriente (vencimientos a corto + préstamos a corto) y no corriente
  // Lo habitual son dos líneas (vencimientos a corto de la deuda + préstamos a corto). DebtCurrent
  // (que ya suma ambas) solo si la empresa no publica ninguna de las dos (Lilly).
  const hasLines = n("longTermDebtCurrent") !== undefined || n("shortTermBorrowings") !== undefined;
  // Lumentum pone la misma cifra en las dos líneas
  const twice = n("longTermDebtCurrent") !== undefined && n("longTermDebtCurrent") === n("shortTermBorrowings");
  const cur = hasLines ? (n("longTermDebtCurrent") ?? 0) + (twice ? 0 : n("shortTermBorrowings") ?? 0) : n("debtCurrent") ?? n("notesCurrent") ?? 0;
  const hasCur = hasLines || n("debtCurrent") !== undefined || (n("notesCurrent") !== undefined && (n("longTermDebtNoncurrent") ?? n("notesAndLoans")) !== undefined);
  if (hasCur) p.currentDebt = cur;
  // En Equinix es un préstamo suelto: solo si pasa de la deuda total que publica (en los 10-Q de Oracle, la de una emisión)
  if (n("longTermDebtNoncurrent") === undefined && n("notesAndLoans")! > (n("longTermDebtTotal") ?? 0)) p.longTermDebtNoncurrent = n("notesAndLoans");
  if (n("longTermDebtNoncurrent") !== undefined) {
    p.longTermDebt = n("longTermDebtNoncurrent");
    p.totalDebt = (p.longTermDebt as number) + cur;
  } else if (n("longTermDebtTotal") !== undefined) {
    // LongTermDebt incluye su parte corriente; se suman los préstamos a corto. Si toda vence a corto, las dos cifras son la misma (Fermi)
    const total = n("longTermDebtTotal")!, short = n("shortTermBorrowings") ?? (n("debtCurrent") !== undefined ? Math.max(0, n("debtCurrent")! - (n("longTermDebtCurrent") ?? 0)) : 0);
    p.totalDebt = Math.abs(short - total) <= total * 0.01 ? total : total + short;
    p.longTermDebt = Math.max(0, n("longTermDebtTotal")! - (n("longTermDebtCurrent") ?? 0));
  }
  if (p.totalDebt !== undefined) p.derived.push("totalDebt");
  else if (n("debtWithLeases")! > (n("debtOther") ?? 0)) p.totalDebt = n("debtWithLeases");
  // Sin esas etiquetas: solo para el score de salud (los modelos completan la deuda con Yahoo)
  else {
    const lines = OTHER_DEBT.map(n).filter((v): v is number => v !== undefined);
    // Solo la deuda garantizada es una parte (Deere): sin las demás líneas, desconocida
    const other = n("debtCombined") ?? (lines.length && OTHER_DEBT.some((k) => k !== "debtSecured" && n(k) !== undefined) ? lines.reduce((a, b) => a + b, 0) + (n("shortTermBorrowings") ?? 0) : undefined);
    if (other !== undefined) p.debtOther = other;
  }
  for (const k of ["debtCombined", "debtWithLeases", "notesCurrent", "notesAndLoans", ...OTHER_DEBT]) delete p[k];
  // Pasivo total si la empresa no lo publica: pasivo + patrimonio − patrimonio (con minoritarios)
  if (p.totalLiabilitiesNetMinorityInterest === undefined && n("liabilitiesAndEquity") !== undefined) {
    const eq = n("totalEquityWithMinority") ?? ((n("stockholdersEquity") ?? NaN) + (n("minorityInterest") ?? 0));
    if (Number.isFinite(eq)) {
      p.totalLiabilitiesNetMinorityInterest = n("liabilitiesAndEquity")! - eq;
      p.derived.push("totalLiabilitiesNetMinorityInterest");
    }
  }
  if (n("goodwill") !== undefined || n("otherIntangibleAssets") !== undefined) {
    p.goodwillAndOtherIntangibleAssets = (n("goodwill") ?? 0) + (n("otherIntangibleAssets") ?? 0);
  }
  if (n("oilGasCapex") && Math.abs(n("oilGasCapex")!) > Math.abs(n("capitalExpenditure") ?? 0)) {
    p.capitalExpenditure = (n("capitalExpenditure") ?? 0) + n("oilGasCapex")!;
    p.derived.push("capitalExpenditure");
  }
  delete p.oilGasCapex;
  if (n("capitalExpenditure") !== undefined && (n("capitalizedSoftware") !== undefined || n("intangiblePurchases") !== undefined)) {
    // Una compra de intangibles muy por encima de lo que invierte la empresa es una adquisición con otro
    // nombre (Synopsys 2025: Ansys, 16.681 M$; Estée Lauder 2023: Tom Ford; Verizon 2021: espectro 5G)
    const own = n("capitalExpenditure")! + (n("capitalizedSoftware") ?? 0), bought = n("intangiblePurchases") ?? 0; // en negativo
    const acquired = Math.abs(bought) > 2 * Math.abs(own) && Math.abs(bought) > 0.1 * (n("totalRevenue") ?? Infinity);
    p.capexExtra = (n("capitalizedSoftware") ?? 0) + (acquired ? 0 : bought); // lo revisa alignCapex
    p.capitalExpenditure = own + (acquired ? 0 : bought);
    p.derived.push("capitalExpenditure");
  }
  if (n("operatingCashFlow") !== undefined && n("capitalExpenditure") !== undefined) {
    p.freeCashFlow = n("operatingCashFlow")! + n("capitalExpenditure")!; // capex en negativo
    p.derived.push("freeCashFlow");
  }
  if (n("pretaxIncome") && n("taxProvision") !== undefined && n("pretaxIncome")! > 0) {
    p.taxRateForCalcs = round4(n("taxProvision")! / n("pretaxIncome")!);
  }
  // Patrimonio de la dominante si solo se publica con minoritarios incluidos (P&G, Visa, UnitedHealth)
  if (p.stockholdersEquity === undefined && n("totalEquityWithMinority") !== undefined) {
    p.stockholdersEquity = n("totalEquityWithMinority")! - (n("minorityInterest") ?? 0);
    p.derived.push("stockholdersEquity");
  }
  // Capital "temporal" (minoritarios rescatables, UnitedHealth): ni pasivo ni patrimonio en el
  // balance. Se suma a minoritarios, que el DCF resta del valor de empresa como los demás.
  if (n("temporaryEquity") && !p.derived.includes("totalLiabilitiesNetMinorityInterest")) {
    p.minorityInterest = (n("minorityInterest") ?? 0) + n("temporaryEquity")!;
    p.derived.push("minorityInterest");
  }
  // Beneficio operativo si no se publica (Lilly): antes de impuestos − resultado no operativo
  if (p.operatingIncome === undefined && n("pretaxIncome") !== undefined && n("nonOperatingIncome") !== undefined) {
    p.operatingIncome = n("pretaxIncome")! - n("nonOperatingIncome")!;
    p.derived.push("operatingIncome");
    p.operatingFromPretax = true; // lo revisa addBackInterest
  }
  if (n("operatingIncome") !== undefined) p.EBIT = n("operatingIncome");
  if (n("operatingIncome") !== undefined && n("reconciledDepreciation") !== undefined) {
    p.EBITDA = n("operatingIncome")! + n("reconciledDepreciation")!;
  }
  return p;
}

/**
 * Une los datos de varios CIK de una misma empresa (p. ej. ExxonMobil: holding nueva + sociedad
 * anterior). Las cifras se juntan por etiqueta y unidad; al normalizar manda el informe más
 * reciente de cada periodo, así que los solapes se resuelven solos.
 */
export function mergeCompanyFacts(list: CompanyFacts[]): CompanyFacts {
  if (list.length === 1) return list[0];
  const out: CompanyFacts = { cik: list[0].cik, entityName: list[0].entityName, facts: {} };
  for (const cf of list) {
    for (const [ns, tags] of Object.entries(cf.facts || {})) {
      const dst = (out.facts[ns] ||= {});
      for (const [tag, node] of Object.entries(tags)) {
        const d = (dst[tag] ||= { units: {} });
        for (const [unit, facts] of Object.entries(node.units || {})) {
          d.units[unit] = (d.units[unit] || []).concat(facts);
        }
      }
    }
  }
  return out;
}
