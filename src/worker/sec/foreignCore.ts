// Empresas extranjeras (20-F + 6-K): cálculo puro, sin red ni base de datos (se prueba con informes reales).
//
// Las extranjeras no presentan 10-K/10-Q. Su informe anual es el 20-F (o 40-F), con XBRL en la taxonomía
// IFRS (ifrs-full) o us-gaap; los trimestres van en 6-K, documentos HTML sin XBRL (NU: "nufs3q26_6k.htm",
// estados financieros intermedios completos). Para reutilizar normalize.ts tal cual, todo se traduce a
// cifras us-gaap con los formularios que normalize entiende: el 20-F como "10-K" y los 6-K como "10-Q"
// (o "10-K" en las columnas de 12 meses del 6-K del cuarto trimestre, que el 20-F sustituye al llegar).
// Después, foreign.ts devuelve a cada periodo su formulario real (20-F / 6-K).
//
// Solo cifras en dólares: los precios son de la acción o el ADR en EE. UU. y sin conversión de moneda ni
// ratio del ADR el P/E saldría mal (TSMC en TWD con 5 acciones por ADR, ASML en EUR…).

import type { CompanyFacts, SecFact, SecPeriod } from "./normalize";
import { appearsInText } from "./earnings";

// ---------------------------------------------------------------- 20-F: IFRS → us-gaap

/** Etiqueta IFRS → etiqueta us-gaap que normalize.ts ya lee. */
export const IFRS_TO_GAAP: Record<string, string> = {
  Revenue: "Revenues",
  RevenueFromContractsWithCustomers: "RevenueFromContractWithCustomerExcludingAssessedTax",
  CostOfSales: "CostOfRevenue",
  GrossProfit: "GrossProfit",
  ProfitLossFromOperatingActivities: "OperatingIncomeLoss",
  ProfitLossBeforeTax: "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
  IncomeTaxExpenseContinuingOperations: "IncomeTaxExpenseBenefit",
  ProfitLoss: "ProfitLoss",
  ProfitLossAttributableToOwnersOfParent: "NetIncomeLoss",
  BasicEarningsLossPerShare: "EarningsPerShareBasic",
  DilutedEarningsLossPerShare: "EarningsPerShareDiluted",
  WeightedAverageShares: "WeightedAverageNumberOfSharesOutstandingBasic",
  AdjustedWeightedAverageShares: "WeightedAverageNumberOfDilutedSharesOutstanding",
  DepreciationAndAmortisationExpense: "DepreciationDepletionAndAmortization",
  AdjustmentsForDepreciationAndAmortisationExpense: "DepreciationAndAmortization",
  AdjustmentsForSharebasedPayments: "ShareBasedCompensation",
  CashFlowsFromUsedInOperatingActivities: "NetCashProvidedByUsedInOperatingActivities",
  CashFlowsFromUsedInInvestingActivities: "NetCashProvidedByUsedInInvestingActivities",
  CashFlowsFromUsedInFinancingActivities: "NetCashProvidedByUsedInFinancingActivities",
  PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities: "PaymentsToAcquirePropertyPlantAndEquipment",
  PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities: "PaymentsToAcquireIntangibleAssets",
  DividendsPaidClassifiedAsFinancingActivities: "PaymentsOfDividends",
  PaymentsToAcquireOrRedeemEntitysShares: "PaymentsForRepurchaseOfCommonStock",
  CashAndCashEquivalents: "CashAndCashEquivalentsAtCarryingValue",
  CurrentAssets: "AssetsCurrent",
  Assets: "Assets",
  CurrentLiabilities: "LiabilitiesCurrent",
  Liabilities: "Liabilities",
  Inventories: "InventoryNet",
  TradeAndOtherCurrentReceivables: "AccountsReceivableNetCurrent",
  TradeAndOtherCurrentPayables: "AccountsPayableCurrent",
  PropertyPlantAndEquipment: "PropertyPlantAndEquipmentNet",
  Goodwill: "Goodwill",
  IntangibleAssetsOtherThanGoodwill: "IntangibleAssetsNetExcludingGoodwill",
  EquityAttributableToOwnersOfParent: "StockholdersEquity",
  Equity: "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
  NoncontrollingInterests: "MinorityInterest",
  NumberOfSharesOutstanding: "CommonStockSharesOutstanding",
  Borrowings: "LongTermDebt",
};

const ANNUAL_FORMS: Record<string, string> = { "20-F": "10-K", "20-F/A": "10-K/A", "40-F": "10-K", "40-F/A": "10-K/A" };

/**
 * Extranjeras muy seguidas con cuentas en otra moneda que sí llevan score de salud (casi todo son
 * porcentajes, que no dependen de la moneda). Lista cerrada: el resto sigue sin nota. Sus cifras van
 * aparte (sec_meta `score:TICKER`, saveScoreAccounts en foreign.ts); al valor intrínseco y los múltiplos
 * llegan pasadas a dólares por ADR (foreignUsd.ts).
 */
export { LOCAL_CURRENCY_SCORE } from "../../data/localCurrency";

const REVENUE_TAGS = new Set(["Revenue", "RevenueFromContractsWithCustomers", "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "ProfitLoss", "NetIncomeLoss", "ProfitLossAttributableToOwnersOfParent"]);

/**
 * Moneda de las cuentas anuales: la que tiene más ejercicios distintos con ingresos o beneficio (la conversión de
 * cortesía a dólares de TSMC o Baidu es solo del último año de cada informe; en empate, la que no es el dólar).
 */
export function reportingCurrency(facts: CompanyFacts["facts"]): string | null {
  const n = new Map<string, Set<string>>();
  const annual = (f: SecFact) => !!ANNUAL_FORMS[f.form] || (f.form.startsWith("6-K") && !!f.start && ts(f.end) - ts(f.start) > 340 * DAY);
  for (const ns of ["ifrs-full", "us-gaap"])
    for (const [tag, node] of Object.entries(facts[ns] ?? {})) {
      if (!REVENUE_TAGS.has(tag)) continue;
      for (const [unit, list] of Object.entries(node.units || {})) {
        if (!/^[A-Z]{3}$/.test(unit)) continue;
        for (const f of list) if (annual(f)) n.set(unit, (n.get(unit) ?? new Set()).add(`${tag}|${f.start}|${f.end}`));
      }
    }
  return [...n].sort((a, b) => b[1].size - a[1].size || Number(a[0] === "USD") - Number(b[0] === "USD"))[0]?.[0] ?? null;
}

/**
 * Cifras del 20-F/40-F (companyfacts o XBRL del propio informe) como cifras us-gaap de un "10-K".
 * Solo las de `currency` (por defecto, dólares), que normalize.ts recibe con la unidad "USD": con otra
 * moneda, el resultado es para saveScoreAccounts y nada más. Devuelve además accn → formulario real.
 * `with6K`: también las cifras de los 6-K que traen XBRL (Canadian National: su 40-F no lo trae).
 */
export function annualFactsFromForeign(facts: CompanyFacts["facts"], currency = "USD", with6K = false): { gaap: CompanyFacts["facts"]["us-gaap"]; forms: Map<string, string> } {
  const gaap: CompanyFacts["facts"]["us-gaap"] = {};
  const forms = new Map<string, string>();
  const add = (tag: string, unit: string, f: SecFact) => {
    const form = ANNUAL_FORMS[f.form] ?? (with6K && f.form.startsWith("6-K") ? (f.start && ts(f.end) - ts(f.start) > 340 * DAY ? "10-K" : "10-Q") : undefined);
    if (!form || typeof f.val !== "number") return;
    // Cifras por acción imposibles (NU 2020: el número de acciones etiquetado como BPA diluido)
    if (unit === "USD/shares" && Math.abs(f.val) > 10000) return;
    // Acciones en miles o de antes de la salida a bolsa (NU 2019-2020: 405.394): menos de un millón no es real
    if (unit === "shares" && Math.abs(f.val) < 1e6) return;
    forms.set(f.accn, f.form);
    const list = ((gaap[tag] ||= { units: {} }).units[unit] ||= []);
    if (!list.some((x) => x.start === f.start && x.end === f.end && x.accn === f.accn)) list.push({ ...f, form });
  };
  const sw = gaapSwitch(facts);
  const unitOf = (u: string) => (u === currency ? "USD" : u === `${currency}/shares` ? "USD/shares" : u === "shares" ? u : null);
  for (const [tag, node] of Object.entries(facts["ifrs-full"] ?? {})) {
    const to = IFRS_TO_GAAP[tag];
    if (!to) continue;
    for (const [u, list] of Object.entries(node.units || {})) {
      const unit = unitOf(u);
      if (unit) for (const f of list) if (!replacedBySwitch(sw, f, f.filed)) add(to, unit, f);
    }
  }
  // 20-F en us-gaap (algunas extranjeras): mismas etiquetas, solo cambia el formulario
  for (const [tag, node] of Object.entries(facts["us-gaap"] ?? {}))
    for (const [u, list] of Object.entries(node.units || {})) {
      const unit = unitOf(u);
      if (unit) for (const f of list) add(tag, unit, f);
    }
  // Ingresos de clientes más otros (Bitdeer): el total va en una etiqueta que normalize.ts no mira porque en las eléctricas es una
  // nota. Y las amortizaciones, en la misma que usan los 6-K leídos con IA, para poder restar un trimestre del semestre
  if (sw) for (const [from, to] of [["RevenueFromContractWithCustomerIncludingAssessedTax", "RevenueFromContractWithCustomerExcludingAssessedTax"], ["DepreciationAndAmortization", "DepreciationDepletionAndAmortization"]])
    for (const f of [...(gaap[from]?.units.USD ?? [])]) ((gaap[to] ||= { units: {} }).units.USD ||= []).push(f);
  return { gaap, forms };
}

/**
 * Paso de IFRS a us-gaap con años rehechos (Bitdeer, diciembre de 2026: 2023-2025). Lo presentado hasta `until` (100 días
 * después del último año rehecho: todavía IFRS) sobre periodos posteriores a `from` sobra: mezclado con lo nuevo, los
 * trimestres no suman el ejercicio. `balances`: fechas con balance ya en us-gaap; en las demás vale el IFRS.
 */
export interface GaapSwitch { from: string; until: string; balances: Set<string> }
export const replacedBySwitch = (sw: GaapSwitch | null, f: { start?: string | null; end: string }, filed: string) =>
  !!sw && filed <= sw.until && (f.start ? f.end > sw.from : sw.balances.has(f.end));
export function gaapSwitch(facts: CompanyFacts["facts"]): GaapSwitch | null {
  const list = (ns: string, tag: string) => Object.values(facts[ns]?.[tag]?.units ?? {}).flat().filter((f) => f.start && ts(f.end) - ts(f.start) > 340 * DAY);
  const old = list("ifrs-full", "ProfitLoss");
  const redone = list("us-gaap", "NetIncomeLoss").filter((g) => old.some((f) => g.start === f.start && g.end === f.end && g.filed > f.filed));
  if (!redone.length) return null;
  const filed = redone.reduce((m, f) => (f.filed < m ? f.filed : m), "9");
  const last = list("us-gaap", "NetIncomeLoss").filter((f) => f.filed === filed).reduce((m, f) => (f.end > m ? f.end : m), "");
  return {
    from: redone.reduce((m, f) => (f.start! < m ? f.start! : m), "9"),
    until: new Date(ts(last) + 100 * DAY).toISOString().slice(0, 10),
    balances: new Set(Object.values(facts["us-gaap"]?.Assets?.units ?? {}).flat().map((f) => f.end)),
  };
}

/**
 * ¿Presenta sus cuentas anuales en dólares? Ingresos o beneficio del 20-F/40-F en USD y en ninguna otra
 * moneda: Baidu da sus cuentas en yuanes con una conversión de cortesía a dólares en el mismo XBRL.
 */
export function reportsInUsd(facts: CompanyFacts["facts"]): boolean {
  const tags = new Set(["Revenue", "ProfitLoss", "ProfitLossAttributableToOwnersOfParent", "Revenues", "NetIncomeLoss", "RevenueFromContractWithCustomerExcludingAssessedTax"]);
  let usd = false;
  for (const ns of ["ifrs-full", "us-gaap"])
    for (const [tag, node] of Object.entries(facts[ns] ?? {})) {
      if (!tags.has(tag)) continue;
      for (const [unit, list] of Object.entries(node.units || {})) {
        if (!list.some((f) => ANNUAL_FORMS[f.form])) continue;
        if (unit === "USD") usd = true;
        else if (/^[A-Z]{3}$/.test(unit)) return false;
      }
    }
  return usd;
}

/** ¿Presenta la empresa 20-F/40-F con XBRL (y ningún 10-K/10-Q)? */
export function isForeignFiler(facts: CompanyFacts["facts"]): boolean {
  let foreign = false;
  for (const ns of Object.values(facts))
    for (const node of Object.values(ns))
      for (const list of Object.values(node.units || {}))
        for (const f of list) {
          if (/^10-[KQ]/.test(f.form)) return false;
          if (ANNUAL_FORMS[f.form]) foreign = true;
        }
  return foreign;
}

// ---------------------------------------------------------------- 6-K: qué informe es

const DAY = 86400000;
const ts = (d: string) => Date.parse(d + "T00:00:00Z");

/** Cierre de trimestre natural al que corresponde un 6-K presentado en `filed` (entre 10 y 80 días antes). */
export function quarterEndFor(filed: string): string | null {
  const f = ts(filed);
  for (let back = 0; back < 4; back++) {
    const d = new Date(f);
    const m = d.getUTCMonth() - (d.getUTCMonth() % 3) - 3 * back; // inicio del trimestre de presentación − back
    const end = new Date(Date.UTC(d.getUTCFullYear(), m, 0)); // último día del trimestre anterior
    const gap = (f - end.getTime()) / DAY;
    if (gap >= 10 && gap <= 80) return end.toISOString().slice(0, 10);
    if (gap > 80) break;
  }
  return null;
}

/** Prioridad por el nombre del documento: estados financieros > comunicado > otros. */
export function docPriority(doc: string): number {
  const d = doc.toLowerCase();
  if (/(^|[^a-z])(fs|ifs|financ|statement|interim|condensed)|fs\dq|fs_?q\d/.test(d)) return 3;
  if (/(^|[^a-z])(pr|press|result|earn|release)|pr\dq|q\dresult/.test(d)) return 2;
  return 0;
}

const INCOME_RE = /statements?\s+of\s+(?:consolidated\s+)?(?:income|operations|profit\s+or\s+loss|comprehensive\s+income|earnings)|income\s+statements?|profit\s+and\s+loss/i;
const BALANCE_RE = /statements?\s+of\s+(?:consolidated\s+)?financial\s+position|balance\s+sheets?/i;
const CASH_RE = /statements?\s+of\s+(?:consolidated\s+)?cash\s+flows?/i;

/** ¿Tiene el texto una cuenta de resultados con BPA? (y cuánto de completo es: +1 balance, +1 flujos) */
export function statementsScore(text: string): number {
  // El título debe ir seguido de una tabla de cifras: estatutos o circulares de junta nombran la cuenta de
  // resultados y el BPA sin traerlos (Baidu)
  if (tableAt(text, INCOME_RE) < 0 || !/per\s+(?:ordinary\s+|common\s+)?share|per\s+ADS/i.test(text)) return 0;
  return 1 + (tableAt(text, BALANCE_RE) >= 0 ? 1 : 0) + (tableAt(text, CASH_RE) >= 0 ? 1 : 0);
}

/** Todas las posiciones de un título seguido de una tabla (celdas con cifras: las de Alcon, en millones, no llevan miles). */
function tablesAt(text: string, re: RegExp): number[] {
  return [...text.matchAll(new RegExp(re.source, "gi"))].map((m) => m.index).filter((i) => (text.slice(i, i + 2500).match(/\|\s*\(?\d[\d,.]*\)?/g)?.length ?? 0) >= 25);
}

/** Posición del primer título `re` seguido de una tabla de cifras (≥ 25 importes con separador de miles en 3.000 caracteres). */
function tableAt(text: string, re: RegExp, from = 0): number {
  const g = new RegExp(re.source, "gi");
  g.lastIndex = from;
  for (let m = g.exec(text); m; m = g.exec(text)) {
    const after = text.slice(m.index, m.index + 3000);
    if ((after.match(/\(?\d{1,3}(?:,\d{3})+\)?/g)?.length ?? 0) >= 25) return m.index;
  }
  return -1;
}

/**
 * Fragmento con los estados financieros principales (los informes completos traen después decenas de
 * páginas de notas): desde el primer estado hasta el final del de flujos de caja. Como mucho 60.000 caracteres.
 */
export function statementsExcerpt(text: string, max = 60000): string {
  // Los tres estados juntos, con las acciones medias en el de resultados: el análisis de la dirección, que va antes en los
  // informes de Alcon, también lleva tablas con esos títulos, y el recorte se acababa antes de los estados de verdad
  const income = tablesAt(text, INCOME_RE).filter((i) => /weighted[\s-]+average/i.test(text.slice(i, i + 7000)));
  const balance = tablesAt(text, BALANCE_RE);
  for (const c of tablesAt(text, CASH_RE)) {
    const i = income.filter((x) => x < c && c - x < 35000).pop(), b = balance.filter((x) => Math.abs(c - x) < 35000).sort((x, y) => Math.abs(c - x) - Math.abs(c - y))[0];
    if (i === undefined || b === undefined) continue;
    const from = Math.max(0, Math.min(i, b) - 600);
    return text.slice(from, Math.min(Math.max(b, c) + 20000, from + max));
  }
  // Primer título seguido de una tabla de cifras (el índice del principio también los nombra)
  const firsts = [INCOME_RE, BALANCE_RE].map((re) => tableAt(text, re)).filter((i) => i >= 0);
  if (!firsts.length) return text.slice(0, max);
  const start = Math.max(0, Math.min(...firsts) - 600);
  const cash = tableAt(text, CASH_RE, start);
  const end = cash >= 0 ? cash + 20000 : start + max;
  return text.slice(start, Math.min(end, start + max));
}

// ---------------------------------------------------------------- 6-K: extracción con Claude

// Cifras de cada columna. Opcionales (la API admite como mucho 16 campos "valor o null").
export const FIELD_TAGS: Record<string, { tag: string; unit: "USD" | "USD/shares" | "shares"; instant?: boolean }> = {
  revenue: { tag: "Revenues", unit: "USD" },
  cost_of_revenue: { tag: "CostOfRevenue", unit: "USD" },
  gross_profit: { tag: "GrossProfit", unit: "USD" },
  operating_income: { tag: "OperatingIncomeLoss", unit: "USD" },
  pretax_income: { tag: "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", unit: "USD" },
  income_tax: { tag: "IncomeTaxExpenseBenefit", unit: "USD" },
  net_income: { tag: "ProfitLoss", unit: "USD" },
  net_income_parent: { tag: "NetIncomeLoss", unit: "USD" },
  eps_basic: { tag: "EarningsPerShareBasic", unit: "USD/shares" },
  eps_diluted: { tag: "EarningsPerShareDiluted", unit: "USD/shares" },
  shares_basic: { tag: "WeightedAverageNumberOfSharesOutstandingBasic", unit: "shares" },
  shares_diluted: { tag: "WeightedAverageNumberOfDilutedSharesOutstanding", unit: "shares" },
  depreciation: { tag: "DepreciationDepletionAndAmortization", unit: "USD" },
  stock_compensation: { tag: "ShareBasedCompensation", unit: "USD" },
  operating_cash_flow: { tag: "NetCashProvidedByUsedInOperatingActivities", unit: "USD" },
  investing_cash_flow: { tag: "NetCashProvidedByUsedInInvestingActivities", unit: "USD" },
  financing_cash_flow: { tag: "NetCashProvidedByUsedInFinancingActivities", unit: "USD" },
  capex: { tag: "PaymentsToAcquirePropertyPlantAndEquipment", unit: "USD" },
  capex_other: { tag: "PaymentsToAcquirePropertyPlantAndEquipment", unit: "USD" }, // se suma a capex (factsFrom6K)
  intangible_purchases: { tag: "PaymentsToAcquireIntangibleAssets", unit: "USD" },
  dividends_paid: { tag: "PaymentsOfDividends", unit: "USD" },
  buybacks: { tag: "PaymentsForRepurchaseOfCommonStock", unit: "USD" },
  cash: { tag: "CashAndCashEquivalentsAtCarryingValue", unit: "USD", instant: true },
  current_assets: { tag: "AssetsCurrent", unit: "USD", instant: true },
  total_assets: { tag: "Assets", unit: "USD", instant: true },
  current_liabilities: { tag: "LiabilitiesCurrent", unit: "USD", instant: true },
  total_liabilities: { tag: "Liabilities", unit: "USD", instant: true },
  borrowings: { tag: "LongTermDebt", unit: "USD", instant: true },
  equity_parent: { tag: "StockholdersEquity", unit: "USD", instant: true },
  total_equity: { tag: "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", unit: "USD", instant: true },
  minority_interest: { tag: "MinorityInterest", unit: "USD", instant: true },
  shares_outstanding: { tag: "CommonStockSharesOutstanding", unit: "shares", instant: true },
};
const BALANCE_KEYS = Object.keys(FIELD_TAGS).filter((k) => FIELD_TAGS[k].instant);
const FLOW_KEYS = Object.keys(FIELD_TAGS).filter((k) => !FIELD_TAGS[k].instant);

export const EXTRACT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["is_financial_statements", "currency", "periods", "notes"],
  properties: {
    is_financial_statements: { type: "boolean" },
    currency: { type: ["string", "null"] },
    periods: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["start", "end", "values"],
        properties: {
          start: { type: ["string", "null"] },
          end: { type: "string" },
          // Lista campo → cifra (y no un campo opcional por cifra: la API limita los campos opcionales)
          values: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["field", "value"],
              properties: { field: { type: "string", enum: Object.keys(FIELD_TAGS) }, value: { type: "number" } },
            },
          },
        },
      },
    },
    notes: { type: ["string", "null"] },
  },
};

export const EXTRACT_SYSTEM = `Extraes cifras de los estados financieros de empresas extranjeras que cotizan en EE. UU. (informes 6-K a la SEC: estados financieros intermedios o comunicado de resultados con sus tablas).
Reglas:
- "periods": una entrada por cada columna distinta de los estados (cuenta de resultados, flujos de caja y balance). Une en la misma entrada las cifras de la misma columna de periodo aunque estén en estados distintos.
  - Columnas de duración (cuenta de resultados, flujos): start y end (YYYY-MM-DD), p. ej. tres meses 2026-07-01 → 2026-09-30, nueve meses 2026-01-01 → 2026-09-30, y las mismas del año anterior.
  - Columnas del balance: start = null y end = fecha del balance (también la del cierre del ejercicio anterior si aparece).
- "values": las cifras de esa columna como pares {field, value}, sin repetir campo.
- Solo cifras tal como aparecen en los estados (IFRS o US GAAP). Nunca cifras ajustadas, "non-GAAP" o "adjusted". No calcules cifras que no estén escritas: si una línea no aparece, omite el campo.
- Convierte a unidades: si la tabla dice "in thousands", 1,234 = 1234000; "in millions", 1,234 = 1234000000. El BPA queda en moneda por acción, tal cual. Las acciones medias ponderadas en número de acciones (aplica "in thousands of shares" si lo dice).
- Cifras entre paréntesis son negativas, salvo income_tax, que va como gasto en positivo (negativo solo si es un ingreso por impuestos). capex (compras de inmovilizado material; en una naviera, la inversión en buques), capex_other (segunda línea de esa misma inversión, si la hay: buques en construcción, anticipos; nunca participaciones en otras empresas), intangible_purchases, dividends_paid y buybacks en positivo.
- revenue: ingresos totales (en bancos y fintech, "Total revenue" o ingresos por intereses + comisiones si es la línea total). net_income: beneficio del periodo; net_income_parent: atribuible a los accionistas de la sociedad dominante.
- borrowings: deuda financiera total (préstamos y bonos), solo si aparece como línea; no incluyas depósitos de clientes.
- currency: código ISO de la moneda de los estados (USD, EUR, BRL…).
- is_financial_statements = false si el documento no trae una cuenta de resultados con cifras del periodo.`;

export interface ExtractedPeriod { start: string | null; end: string; [k: string]: number | string | null }
export interface Extraction {
  is_financial_statements: boolean;
  currency: string | null;
  periods: (ExtractedPeriod & { values?: { field: string; value: number }[] })[];
  notes: string | null;
}

/** Periodo de la respuesta ({start, end, values: [{field, value}]}) como objeto plano. */
function flatten(p: Extraction["periods"][number]): ExtractedPeriod {
  const out: ExtractedPeriod = { ...p };
  delete (out as any).values;
  for (const v of p.values ?? []) if (FIELD_TAGS[v.field] && out[v.field] === undefined) out[v.field] = v.value;
  return out;
}

/** Impuesto como gasto en positivo (Haiku a veces lo copia entre paréntesis): antes de impuestos − neto. */
function fixTaxSign(q: ExtractedPeriod): void {
  const tax = q.income_tax as number | undefined, pre = q.pretax_income as number | undefined, net = q.net_income as number | undefined;
  if (tax !== undefined && pre !== undefined && net !== undefined && tax !== 0 && Math.abs(-tax - (pre - net)) <= Math.abs(tax) * 0.01) q.income_tax = -tax;
}

const DUR_OK = (d: number) => (d >= 80 && d <= 100) || (d >= 170 && d <= 190) || (d >= 260 && d <= 280) || (d >= 350 && d <= 380);
const isoOk = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(ts(s));

/**
 * Valida lo extraído contra el texto del informe:
 *  - moneda en dólares;
 *  - periodos con fechas válidas y duraciones de 3, 6, 9 o 12 meses;
 *  - cifras en importe (no BPA ni acciones) escritas en el texto (en unidades, miles o millones);
 *  - BPA × acciones medias ≈ beneficio atribuible (±3 %): si no, fuera BPA y acciones de ese periodo;
 *  - al menos una columna que termine en `quarterEnd` (±20 días) con beneficio.
 */
export function validateExtraction(x: Extraction, text: string, quarterEnd: string): { ok: boolean; reason?: string; periods: ExtractedPeriod[]; dropped: string[] } {
  const dropped: string[] = [];
  if (!x?.is_financial_statements) return { ok: false, reason: "no son estados financieros", periods: [], dropped };
  if ((x.currency || "").toUpperCase() !== "USD") return { ok: false, reason: `moneda ${x.currency ?? "?"} (solo dólares)`, periods: [], dropped };
  const out: ExtractedPeriod[] = [];
  for (const raw of x.periods || []) {
    const p = flatten(raw);
    if (!isoOk(p.end) || (p.start !== null && !isoOk(p.start))) continue;
    if (p.start && !DUR_OK(Math.round((ts(p.end) - ts(p.start)) / DAY) + 1)) continue;
    const q: ExtractedPeriod = { start: p.start, end: p.end };
    const keys = p.start ? FLOW_KEYS : BALANCE_KEYS;
    for (const k of keys) {
      const v = p[k];
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      const unit = FIELD_TAGS[k].unit;
      if (unit === "USD" && v !== 0 && !appearsInText(v, text)) {
        dropped.push(`${p.end}:${k}`);
        continue;
      }
      q[k] = v;
    }
    fixTaxSign(q);
    // BPA frente a beneficio ÷ acciones
    const ni = (q.net_income_parent ?? q.net_income) as number | undefined;
    for (const [eps, sh] of [["eps_diluted", "shares_diluted"], ["eps_basic", "shares_basic"]] as const) {
      const e = q[eps] as number | undefined;
      const s = q[sh] as number | undefined;
      if (e === undefined) continue;
      const okPair = s !== undefined && ni !== undefined && ni !== 0 && Math.abs((e * s - ni) / ni) <= 0.03;
      // BPA casi nulo con beneficio pequeño: el redondeo a 4 decimales no deja comprobar el 3 %
      const tiny = s !== undefined && ni !== undefined && Math.abs(e) < 0.02 && Math.abs(e * s - ni) <= 0.0001 * s;
      if (!okPair && !tiny) {
        delete q[eps];
        delete q[sh];
        dropped.push(`${p.end}:${eps}`);
      }
    }
    if (Object.keys(q).length > 2) out.push(q);
  }
  // Trimestre del informe (cierres de 52-53 semanas: hasta 20 días de diferencia con el natural). El 6-K
  // del cuarto trimestre puede traer solo las cuentas anuales (NU): vale la columna de 12 meses y el T4
  // sale de año − nueve meses en normalize; lo mismo con los de Sea, que en el T2 y el T3 solo dan el acumulado
  const main = out.find((p) => {
    if (!p.start || Math.abs(ts(p.end) - ts(quarterEnd)) > 20 * DAY) return false;
    const d = Math.round((ts(p.end) - ts(p.start)) / DAY) + 1;
    return d >= 80 && (p.net_income_parent !== undefined || p.net_income !== undefined);
  });
  if (!main) return { ok: false, reason: `sin cuenta de resultados a ${quarterEnd}`, periods: out, dropped };
  return { ok: true, periods: out, dropped };
}

/**
 * Fechas de los periodos leídos con IA según los cierres de verdad: en una empresa que cierra en sábado (STMicro, 26 de
 * septiembre de 2026), el comunicado solo dice "tres meses" y la IA pone el trimestre natural; los balances sí llevan la
 * fecha. Sin esto, resultados y balance quedaban en periodos distintos. Modifica los periodos.
 */
export function alignPeriods(rows: ExtractedPeriod[][]): void {
  const ends = [...new Set(rows.flat().filter((p) => !p.start).map((p) => p.end))];
  const near = (d: string) => (ends.includes(d) ? d : ends.find((e) => Math.abs(ts(e) - ts(d)) <= 6 * DAY));
  for (const p of rows.flat()) {
    if (!p.start) continue;
    p.end = near(p.end) ?? p.end;
    const before = near(new Date(ts(p.start) - DAY).toISOString().slice(0, 10));
    if (before) p.start = new Date(ts(before) + DAY).toISOString().slice(0, 10);
  }
}

/** Partidas del flujo de caja que faltan en un ejercicio y están en sus cuatro trimestres (inversión de STMicro en 2025): la suma. */
export function fillYears(annual: SecPeriod[], quarterly: SecPeriod[]): void {
  // Coste de ventas en dos líneas que la IA no suma (Alcon, T3 2026): ventas − beneficio bruto
  for (const p of [...annual, ...quarterly])
    if (p.costOfRevenue === undefined && typeof p.totalRevenue === "number" && typeof p.grossProfit === "number" && p.grossProfit < p.totalRevenue) { p.costOfRevenue = p.totalRevenue - p.grossProfit; p.derived.push("costOfRevenue"); }
  for (const y of annual) {
    const q = quarterly.filter((x) => x.date <= y.date && x.startDate >= y.startDate);
    if (q.length !== 4) continue;
    for (const k of ["operatingCashFlow", "capitalExpenditure", "reconciledDepreciation", "stockBasedCompensation"]) {
      if (y[k] !== undefined || q.some((x) => typeof x[k] !== "number")) continue;
      y[k] = q.reduce((s, x) => s + x[k], 0);
      y.derived.push(k);
    }
    if (y.freeCashFlow === undefined && typeof y.operatingCashFlow === "number" && typeof y.capitalExpenditure === "number") { y.freeCashFlow = y.operatingCashFlow + y.capitalExpenditure; y.derived.push("freeCashFlow"); }
    if (y.EBITDA === undefined && typeof y.operatingIncome === "number" && typeof y.reconciledDepreciation === "number") y.EBITDA = y.operatingIncome + y.reconciledDepreciation;
  }
}

/** Cifras de un 6-K validado como hechos us-gaap ("10-Q"; las columnas de 12 meses como "10-K"). */
export function factsFrom6K(periods: ExtractedPeriod[], meta: { accn: string; filed: string }): CompanyFacts["facts"]["us-gaap"] {
  const gaap: CompanyFacts["facts"]["us-gaap"] = {};
  for (const p0 of periods) {
    const p = { ...p0 };
    fixTaxSign(p); // también en lo guardado antes de esta comprobación
    // Inversión en dos líneas (DHT: buques y buques en construcción)
    if (typeof p.capex_other === "number") { p.capex = Math.abs(Number(p.capex ?? 0)) + Math.abs(p.capex_other); delete p.capex_other; }
    const dur = p.start ? Math.round((ts(p.end) - ts(p.start)) / DAY) + 1 : 0;
    const form = dur >= 350 ? "10-K" : "10-Q";
    for (const [k, def] of Object.entries(FIELD_TAGS)) {
      const v = p[k];
      if (typeof v !== "number") continue;
      const f: SecFact = { end: p.end, val: v, accn: meta.accn, form, filed: meta.filed };
      if (p.start) f.start = p.start;
      ((gaap[def.tag] ||= { units: {} }).units[def.unit] ||= []).push(f);
    }
  }
  return gaap;
}

/** Añade a las cifras etiquetadas por la empresa las leídas con IA que falten: misma partida y periodo sin XBRL. */
export function addUntagged(gaap: CompanyFacts["facts"]["us-gaap"], read: CompanyFacts["facts"]["us-gaap"], tagged: Set<string>) {
  for (const [tag, node] of Object.entries(read))
    for (const [unit, list] of Object.entries(node.units))
      for (const f of list) if (!tagged.has(factKey(tag, f))) ((gaap[tag] ||= { units: {} }).units[unit] ||= []).push(f);
}
const factKey = (tag: string, f: SecFact) => `${tag}|${f.start ?? ""}|${f.end}`;
/** Partida y periodo de cada cifra ya etiquetada (para addUntagged). */
export const factKeys = (gaap: CompanyFacts["facts"]["us-gaap"]) =>
  new Set(Object.entries(gaap).flatMap(([tag, node]) => Object.values(node.units).flatMap((l) => l.map((f) => factKey(tag, f)))));
