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
  { key: "reconciledDepreciation", kind: "duration", tags: ["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAndAmortization", "Depreciation"] },
  { key: "stockBasedCompensation", kind: "duration", tags: ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"] },

  // Flujo de caja
  { key: "operatingCashFlow", kind: "duration", tags: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"] },
  { key: "capitalExpenditure", kind: "duration", sign: -1, tags: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PaymentsForCapitalImprovements", "PaymentsToAcquireOtherPropertyPlantAndEquipment", "PaymentsToAcquireOtherProductiveAssets", EXT_CAPEX_TAG, "PaymentsForProceedsFromProductiveAssets"] },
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
  { key: "longTermDebtCurrent", kind: "instant", tags: ["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent"] },
  // DebtCurrent ya incluye préstamos a corto y papel comercial: no se suma a ellos
  { key: "debtCurrent", kind: "instant", tags: ["DebtCurrent"] },
  { key: "shortTermBorrowings", kind: "instant", tags: ["ShortTermBorrowings", "CommercialPaper"] },
  { key: "longTermDebtNoncurrent", kind: "instant", tags: ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations", "LongTermNotesPayable"] },
  { key: "longTermDebtTotal", kind: "instant", tags: ["LongTermDebt", "DebtInstrumentCarryingAmount"] },
  // Deuda de quien no usa las etiquetas anteriores (Realty Income, D.R. Horton, Travelers, DoorDash…):
  // un total o sus líneas, que finish() suma en debtOther
  { key: "debtCombined", kind: "instant", tags: ["DebtLongtermAndShorttermCombinedAmount"] },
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

const DAY = 86400000;
const t = (d: string) => Date.parse(d + "T00:00:00Z");
const days = (a: string, b: string) => Math.round((t(b) - t(a)) / DAY);
const nextDay = (d: string) => new Date(t(d) + DAY).toISOString().slice(0, 10);
const ALLOWED = new Set(["10-K", "10-K/A", "10-Q", "10-Q/A", "10-KT", "10-KT/A"]);

interface Picked { val: number; filed: string; form: string; accn: string; tag?: string; alts?: number[] }

/** Último valor presentado para cada (inicio, fin) o (fin) de una etiqueta. */
function indexTag(facts: SecFact[] | undefined, instant: boolean): Map<string, Picked> {
  const m = new Map<string, Picked>();
  const wrong = instant ? undefined : quarterAsYear(facts);
  for (const f of facts || []) {
    if (wrong?.has(f)) continue;
    if (!ALLOWED.has(f.form) || typeof f.val !== "number") continue;
    if (instant ? f.start : !f.start) continue;
    const k = instant ? f.end : `${f.start}|${f.end}`;
    const prev = m.get(k);
    // todas las cifras distintas publicadas para el periodo (fixPerShareScale elige entre ellas)
    const alts = prev?.alts ?? [];
    if (!alts.includes(f.val)) alts.push(f.val);
    if (!prev || f.filed > prev.filed) m.set(k, { val: f.val, filed: f.filed, form: f.form, accn: f.accn, alts });
    else prev.alts = alts;
  }
  return m;
}

/**
 * Cifras de un trimestre que un 10-Q etiqueta por error con las fechas del ejercicio entero: Comfort Systems puso en
 * el del T1 2026 los 1.831 M$ del T1 2025 como ventas de todo 2025 (9.102 M$ en su 10-K), y mandaba por ser posterior.
 * Son las que repiten la cifra de un trimestre del mismo informe y contradicen al 10-K de ese ejercicio.
 */
function quarterAsYear(facts: SecFact[] | undefined): Set<SecFact> | undefined {
  const len = (f: SecFact) => (f.start ? days(f.start, f.end) : 0);
  const years = (facts || []).filter((f) => f.val && f.form?.startsWith("10-Q") && len(f) >= 340 && len(f) <= 380);
  if (!years.length) return undefined;
  return new Set(years.filter((y) =>
    facts!.some((f) => f.accn === y.accn && f.val === y.val && len(f) > 0 && len(f) <= 100)
    && facts!.some((f) => f.form?.startsWith("10-K") && f.start === y.start && f.end === y.end && f.val !== y.val)));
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

/** Ejercicios fiscales (duración ~1 año en 10-K) y cierres de trimestre (10-Q) de cada uno. */
function detectFiscalYears(cf: CompanyFacts): FiscalYear[] {
  const years = new Map<string, FiscalYear>();
  const anchorTags = ["NetIncomeLoss", "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "NetCashProvidedByUsedInOperatingActivities", "ProfitLoss"];
  const qEnds = new Set<string>();
  for (const tag of anchorTags) {
    for (const f of unitFacts(cf, tag, "duration") || []) {
      if (!f.start || !ALLOWED.has(f.form)) continue;
      const d = days(f.start, f.end);
      if (d >= 350 && d <= 380 && f.form.startsWith("10-K")) years.set(f.end, { start: f.start, end: f.end, quarterEnds: [] });
      if (f.form.startsWith("10-Q") && d >= 80) qEnds.add(f.end);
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
  for (const fy of list) {
    fy.quarterEnds = [...qEnds]
      .filter((e) => t(e) > t(fy.start) + 60 * DAY && t(e) < t(fy.end) - 30 * DAY)
      .sort()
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

export function normalizeCompanyFacts(cf: CompanyFacts, opts: NormalizeOptions = {}): { annual: SecPeriod[]; quarterly: SecPeriod[] } {
  const netRevenue = NET_REVENUE_CIKS.has(Number((cf as any).cik));
  const contractRevenue = CONTRACT_REVENUE_CIKS.has(Number((cf as any).cik));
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
      if (!idx.has(key)) idx.set(key, indexTag(unitFacts(cf, tag, c.kind), c.kind === "instant"));
    }
  }
  // `preferTag`: en los conceptos con pick "max" (ingresos), la etiqueta que usó el ejercicio. Los
  // trimestres usan la misma si la tienen, para que el T4 (año − 9 meses) cuadre: Mastercard da los
  // ingresos netos en Revenues y los brutos antes de incentivos en RevenueFromContract…, y el máximo
  // tomaba los brutos en los trimestres de 2022 (T4 negativo).
  const getDur = (c: ConceptDef, start: string, end: string, preferTag?: string): Picked | undefined => {
    if (c.pick === "max" && netRevenue) preferTag = c.tags[0];
    if (c.pick === "max" && contractRevenue) preferTag = "RevenueFromContractWithCustomerExcludingAssessedTax";
    if (c.pick === "max" && preferTag) {
      const v = idx.get(`${c.kind}:${preferTag}`)?.get(`${start}|${end}`);
      if (v) return { ...v, tag: preferTag };
    }
    if (c.pick === "max") {
      let best: Picked | undefined;
      for (const tag of c.tags) {
        if (c.maxExclude?.includes(tag)) continue;
        const v = idx.get(`${c.kind}:${tag}`)!.get(`${start}|${end}`);
        if (v && (!best || v.val > best.val)) best = { ...v, tag };
      }
      if (best) return best;
    }
    for (const tag of c.tags) {
      const v = idx.get(`${c.kind}:${tag}`)!.get(`${start}|${end}`);
      if (v) return v;
    }
    return undefined;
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
      else if (best === undefined || v.val > best.val) best = v;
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
  // Conceptos "max" (ingresos): si el máximo da algún trimestre imposible (≤ 0 o menos de un tercio de
  // la media de los demás), los trimestres usan la etiqueta del ejercicio (o la del último completo)
  let lastFyTag = new Map<string, string>();
  for (const fy of fys) {
    const fiscalYear = Number(fy.end.slice(0, 4));
    const fyTag = new Map<string, string>();
    {
      const complete = fys.indexOf(fy) < fys.length - 1 || getDur(CONCEPTS[0], fy.start, fy.end) !== undefined;
      const ends = [...fy.quarterEnds, ...(complete ? [fy.end] : [])];
      for (const c of CONCEPTS) {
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
        const v = c.kind === "instant" ? getInst(c, fy.end) : getDur(c, fy.start, fy.end);
        if (!v) continue;
        p[c.key] = c.sign === -1 ? -Math.abs(v.val) : v.val;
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
    ends.forEach((qEnd, qi) => {
      const qStart = prevEnd ? nextDay(prevEnd) : fy.start;
      const isQ4 = qEnd === fy.end;
      const p: SecPeriod = { date: qEnd, startDate: qStart, periodType: "quarterly", fiscalYear, fiscalQuarter: qi + 1, form: "", filed: "", accn: "", source: "sec", derived: [] };
      for (const c of CONCEPTS) {
        if (c.kind === "instant") {
          const v = getInst(c, qEnd);
          if (v) { p[c.key] = v.val; track(p, v); if (c.key === "ordinarySharesNumber") setFiled(p, c.key, v.filed); }
          continue;
        }
        // Valor directo de 3 meses
        const pref = fyTag.get(c.key);
        let direct = c.kind !== "perShare" || !isQ4 ? getDur(c, qStart, qEnd, pref) : undefined;
        if (direct && c.kind === "duration" && direct.alts && direct.alts.length > 1) direct = additiveCheck(c, direct, qi, qEnd, pref);
        if (direct) {
          p[c.key] = c.sign === -1 ? -Math.abs(direct.val) : direct.val;
          if (c.kind === "perShare") keepAlts(p, c.key, direct);
          track(p, direct);
          if (c.kind === "perShare" || c.kind === "shares") setFiled(p, c.key, direct.filed);
          if ((c.kind === "perShare" || c.kind === "shares") && direct.filed > (p.perShareFiled ?? "")) p.perShareFiled = direct.filed;
          continue;
        }
        if (c.kind === "perShare") continue; // el BPA del T4 se calcula en finishQuarter
        if (c.kind === "shares") {
          // Acciones medias del T4: 4 × anual − (T1 + T2 + T3), si están los tres.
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
          p[c.key] = c.sign === -1 ? -Math.abs(cum.val) : cum.val;
          track(p, cum);
          continue;
        }
        const cumPrev = getDur(c, fy.start, prevEnd, pref);
        if (cumPrev) {
          const v = cum.val - cumPrev.val;
          p[c.key] = c.sign === -1 ? -Math.abs(v) : v;
          p.derived.push(c.key);
          track(p, cum);
        } else if (qVals.length === qi) {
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
        p.dilutedEPS = round4(niCommon / p.dilutedAverageShares);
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
          if (p.totalRevenue > mean3 * 2.5 && rest >= mean3 * 0.5 && rest <= mean3 * 2) {
            const yr = annual.find((a) => a.date === fy.end);
            if (yr && yr.totalRevenue === undefined) yr.totalRevenue = p.totalRevenue;
            p.totalRevenue = rest;
            p.derived.push("totalRevenue");
          }
        }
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

  annual.sort((a, b) => b.date.localeCompare(a.date));
  quarterly.sort((a, b) => b.date.localeCompare(a.date));
  fixShareScale(quarterly, annual);
  return { annual: annual.slice(0, annualYears), quarterly: quarterly.slice(0, nQuarters) };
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
      const ni = niOf(q4);
      if (q4.derived.includes(epsKey) && ni !== undefined && q4[shKey] > 0) q4[epsKey] = round4(ni / q4[shKey]);
    }
  }
}

const OTHER_DEBT = ["debtNotes", "debtUnsecured", "debtLoans", "debtCredit", "debtSecured", "debtConvertible", "debtConvertibleCurrent"];

function finish(p: SecPeriod): SecPeriod {
  fixPerShareScale(p);
  const n = (k: string) => (typeof p[k] === "number" ? (p[k] as number) : undefined);
  if (p.grossProfit === undefined && n("totalRevenue") !== undefined && n("costOfRevenue") !== undefined) {
    p.grossProfit = n("totalRevenue")! - n("costOfRevenue")!;
    p.derived.push("grossProfit");
  }
  // Deuda: corriente (vencimientos a corto + préstamos a corto) y no corriente
  // Lo habitual son dos líneas (vencimientos a corto de la deuda + préstamos a corto). DebtCurrent
  // (que ya suma ambas) solo si la empresa no publica ninguna de las dos (Lilly).
  const hasLines = n("longTermDebtCurrent") !== undefined || n("shortTermBorrowings") !== undefined;
  const cur = hasLines ? (n("longTermDebtCurrent") ?? 0) + (n("shortTermBorrowings") ?? 0) : n("debtCurrent") ?? 0;
  const hasCur = n("debtCurrent") !== undefined || n("longTermDebtCurrent") !== undefined || n("shortTermBorrowings") !== undefined;
  if (hasCur) p.currentDebt = cur;
  if (n("longTermDebtNoncurrent") !== undefined) {
    p.longTermDebt = n("longTermDebtNoncurrent");
    p.totalDebt = (p.longTermDebt as number) + cur;
  } else if (n("longTermDebtTotal") !== undefined) {
    // LongTermDebt incluye su parte corriente; se suman los préstamos a corto
    p.totalDebt = n("longTermDebtTotal")! + (n("shortTermBorrowings") ?? (n("debtCurrent") !== undefined ? Math.max(0, n("debtCurrent")! - (n("longTermDebtCurrent") ?? 0)) : 0));
    p.longTermDebt = Math.max(0, n("longTermDebtTotal")! - (n("longTermDebtCurrent") ?? 0));
  }
  if (p.totalDebt !== undefined) p.derived.push("totalDebt");
  // Sin esas etiquetas: solo para el score de salud (los modelos completan la deuda con Yahoo)
  else {
    const lines = OTHER_DEBT.map(n).filter((v): v is number => v !== undefined);
    // Solo la deuda garantizada es una parte (Deere): sin las demás líneas, desconocida
    const other = n("debtCombined") ?? (lines.length && OTHER_DEBT.some((k) => k !== "debtSecured" && n(k) !== undefined) ? lines.reduce((a, b) => a + b, 0) + (n("shortTermBorrowings") ?? 0) : undefined);
    if (other !== undefined) p.debtOther = other;
  }
  for (const k of ["debtCombined", ...OTHER_DEBT]) delete p[k];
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
  if (n("capitalExpenditure") !== undefined && (n("capitalizedSoftware") !== undefined || n("intangiblePurchases") !== undefined)) {
    // Una compra de intangibles muy por encima de lo que invierte la empresa es una adquisición con otro
    // nombre (Synopsys 2025: Ansys, 16.681 M$; Estée Lauder 2023: Tom Ford; Verizon 2021: espectro 5G)
    const own = n("capitalExpenditure")! + (n("capitalizedSoftware") ?? 0), bought = n("intangiblePurchases") ?? 0; // en negativo
    const acquired = Math.abs(bought) > 2 * Math.abs(own) && Math.abs(bought) > 0.1 * (n("totalRevenue") ?? Infinity);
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
