// Partidas de los tres estados financieros (Finanzas → Estados financieros): qué se lee de cada periodo, cómo se llama y en
// qué orden va. Cálculo puro. Lo que resta va con signo menos, así cada bloque suma de arriba abajo.
import { comparableQuarters, comparableYears } from "../../utils/perimeter";

export type Period = any; // fila de /api/portfolio/financials
export interface Row {
  id: string;
  name: [en: string, es: string];
  get: (p: Period) => number | null;
  /** strong: subtotal; sub: ratio en gris; more: solo con "Todas las partidas" */
  look?: "strong" | "sub"; more?: boolean;
  as?: "pct" | "share" | "count"; // por defecto, dinero
  /** Más es mejor: su crecimiento va en verde o rojo, y una cifra negativa, en rojo */
  good?: boolean;
  /** Se mide de la empresa entera aunque se haya separado de una parte (beneficio y BPA) */
  whole?: boolean;
  /** Claves cuya cifra puede ser "≈" */
  keys: string[];
}
export interface Section { id: "income" | "balance" | "cash"; name: [string, string]; say: [string, string]; rows: Row[] }

const n = (p: Period, k: string): number | null => (typeof p?.[k] === "number" && Number.isFinite(p[k]) ? p[k] : null);
const first = (p: Period, ...ks: string[]) => { for (const k of ks) { const v = n(p, k); if (v !== null) return v; } return null; };
const out = (v: number | null) => (v === null ? null : v === 0 ? 0 : -Math.abs(v));
const ratio = (a: number | null, b: number | null) => (a !== null && b !== null && b > 0 ? (a / b) * 100 : null);
const plus = (...xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);

const revenue = (p: Period) => n(p, "totalRevenue");
const net = (p: Period) => first(p, "netIncome", "netIncomeCommonStockholders");
const capex = (p: Period) => out(n(p, "capitalExpenditure"));
const gross = (p: Period) => (n(p, "costOfRevenue") ? n(p, "grossProfit") : null); // sin coste de ventas, "bruto = ventas" no dice nada
const sga = (p: Period) => {
  const all = n(p, "sellingGeneralAndAdministration"), m = n(p, "sellingAndMarketingExpense"), g = n(p, "generalAndAdministrativeExpense");
  // Sin una cifra conjunta (Microsoft, Alphabet), ese campo trae solo la administración
  if (all !== null && !(m !== null && g !== null && all === g)) return all;
  return m === null && g === null ? null : plus(m, g);
};
const fcf = (p: Period) => { const v = n(p, "freeCashFlow"), o = n(p, "operatingCashFlow"), c = capex(p); return v ?? (o !== null && c !== null ? o + c : null); };
const liquid = (p: Period) => plus(n(p, "cashAndCashEquivalents"), n(p, "shortTermInvestments"));
const debt = (p: Period) => n(p, "totalDebt");
const intangibles = (p: Period) => n(p, "otherIntangibleAssets") ?? (n(p, "goodwill") === null ? n(p, "goodwillAndOtherIntangibleAssets") : null);

/** Lo que falta entre dos subtotales, para que cada bloque cuadre. */
const otherOperating = (p: Period) => { const g = gross(p), o = n(p, "operatingIncome"); return g === null || o === null ? null : o - (g - plus(n(p, "researchAndDevelopment"), sga(p))); };
const otherResult = (p: Period) => { const o = n(p, "operatingIncome"), t = n(p, "pretaxIncome"); return o === null || t === null ? null : t - o + Math.abs(n(p, "interestExpense") ?? 0); };
const minorities = (p: Period) => { const t = n(p, "pretaxIncome"), x = n(p, "taxProvision"), i = net(p); return t === null || x === null || i === null ? null : i - (t - x); };
const otherCash = (p: Period) => { const o = n(p, "operatingCashFlow"), i = net(p), d = n(p, "reconciledDepreciation"); return o === null || i === null || d === null ? null : o - i - d - (n(p, "stockBasedCompensation") ?? 0); };
const otherAssets = (p: Period) => {
  const t = n(p, "totalAssets"); if (t === null) return null;
  const current = n(p, "currentAssets") ?? plus(liquid(p), n(p, "accountsReceivable"), n(p, "inventory"));
  return t - current - plus(n(p, "netLoans"), n(p, "netPPE"), n(p, "goodwill"), intangibles(p));
};
const otherCurrent = (p: Period) => { const c = n(p, "currentAssets"); return c === null ? null : c - plus(liquid(p), n(p, "accountsReceivable"), n(p, "inventory")); };

const m = (id: string, en: string, es: string, get: Row["get"], keys: string[], o: Partial<Row> = {}): Row => ({ id, name: [en, es], get, keys, ...o });

const SECTIONS: Section[] = [
  {
    id: "income", name: ["Income statement", "Cuenta de resultados"], say: ["What it sells and what it keeps", "Lo que vende y lo que le queda"],
    rows: [
      m("revenue", "Revenue", "Ventas", revenue, ["totalRevenue"], { look: "strong", good: true }),
      m("growth", "Growth on a year earlier", "Crecimiento en un año", () => null, ["totalRevenue"], { look: "sub", as: "pct" }),
      m("nii", "Net interest income", "Margen de intereses", (p) => n(p, "netInterestIncome"), ["netInterestIncome"], { good: true }),
      m("fees", "Fees and other income", "Comisiones y otros ingresos", (p) => n(p, "nonInterestIncome"), ["nonInterestIncome"], { good: true }),
      m("premiums", "Premiums earned", "Primas cobradas", (p) => n(p, "premiumsEarned"), ["premiumsEarned"], { good: true }),
      m("cost", "Cost of sales", "Coste de ventas", (p) => (n(p, "costOfRevenue") ? out(n(p, "costOfRevenue")) : null), ["costOfRevenue"]),
      m("gross", "Gross profit", "Beneficio bruto", gross, ["grossProfit", "costOfRevenue"], { look: "strong", good: true }),
      m("grossMargin", "Gross margin", "Margen bruto", (p) => ratio(gross(p), revenue(p)), ["costOfRevenue"], { look: "sub", as: "pct" }),
      m("claims", "Claims and benefits", "Siniestros y prestaciones", (p) => out(n(p, "policyBenefits")), ["policyBenefits"]),
      m("provisions", "Credit loss provisions", "Provisiones por impagos", (p) => (n(p, "deposits") ? out(n(p, "creditLossProvision")) : null), ["creditLossProvision"]),
      m("bankCosts", "Operating costs", "Gastos de explotación", (p) => out(n(p, "nonInterestExpense")), ["nonInterestExpense"]),
      m("rd", "Research and development", "Investigación y desarrollo", (p) => out(n(p, "researchAndDevelopment")), ["researchAndDevelopment"]),
      m("sga", "Selling and administration", "Comerciales y administración", (p) => out(sga(p)), ["sellingGeneralAndAdministration", "sellingAndMarketingExpense", "generalAndAdministrativeExpense"]),
      m("marketing", "of which, sales and marketing", "de ellos, ventas y marketing", (p) => out(n(p, "sellingAndMarketingExpense")), ["sellingAndMarketingExpense"], { look: "sub", more: true }),
      m("admin", "of which, administration", "de ellos, administración", (p) => out(n(p, "generalAndAdministrativeExpense")), ["generalAndAdministrativeExpense"], { look: "sub", more: true }),
      m("otherOp", "Other operating items", "Otros resultados operativos", otherOperating, ["operatingIncome", "costOfRevenue"]),
      m("impairment", "Goodwill impairment (included)", "Deterioro del fondo de comercio (incluido)", (p) => out(n(p, "goodwillImpairment") || null), ["goodwillImpairment"], { more: true, look: "sub" }),
      m("restructuring", "Restructuring (included)", "Reestructuración (incluida)", (p) => out(n(p, "restructuringCharges") || null), ["restructuringCharges"], { more: true, look: "sub" }),
      m("operating", "Operating income (EBIT)", "Beneficio operativo (EBIT)", (p) => n(p, "operatingIncome"), ["operatingIncome"], { look: "strong", good: true }),
      m("operatingMargin", "Operating margin", "Margen operativo", (p) => ratio(n(p, "operatingIncome"), revenue(p)), ["operatingIncome"], { look: "sub", as: "pct" }),
      m("interest", "Interest", "Intereses", (p) => (n(p, "deposits") ? null : out(n(p, "interestExpense"))), ["interestExpense"]),
      m("otherResult", "Other income and expenses", "Otros ingresos y gastos", otherResult, ["pretaxIncome", "operatingIncome"]),
      m("pretax", "Income before tax", "Beneficio antes de impuestos", (p) => n(p, "pretaxIncome"), ["pretaxIncome"], { good: true }),
      m("tax", "Taxes", "Impuestos", (p) => { const v = n(p, "taxProvision"); return v === null ? null : v === 0 ? 0 : -v; }, ["taxProvision"]),
      m("taxRate", "Tax rate", "Tipo que paga", (p) => { const t = n(p, "pretaxIncome"); return t !== null && t > 0 ? ratio(n(p, "taxProvision"), t) : null; }, ["taxProvision"], { look: "sub", as: "pct", more: true }),
      m("minorities", "Minority interests and other", "Minoritarios y otros", minorities, ["pretaxIncome", "taxProvision"]),
      m("net", "Net income", "Beneficio neto", net, ["netIncome"], { look: "strong", good: true, whole: true }),
      m("netMargin", "Net margin", "Margen neto", (p) => ratio(net(p), revenue(p)), ["totalRevenue"], { look: "sub", as: "pct" }),
      m("eps", "Earnings per share", "Beneficio por acción", (p) => first(p, "dilutedEPS", "basicEPS"), ["dilutedEPS"], { look: "strong", as: "share", good: true, whole: true }),
      m("basicEps", "Basic earnings per share", "Beneficio por acción básico", (p) => n(p, "basicEPS"), ["basicEPS"], { as: "share", good: true, whole: true, more: true }),
      m("shares", "Diluted shares", "Acciones (diluidas)", (p) => first(p, "dilutedAverageShares", "basicAverageShares"), ["dilutedAverageShares"], { as: "count", whole: true }),
      m("ebitda", "EBITDA", "EBITDA", (p) => n(p, "EBITDA"), ["operatingIncome", "reconciledDepreciation"], { good: true, more: true }),
    ],
  },
  {
    id: "balance", name: ["Balance sheet", "Balance"], say: ["What it owns and what it owes", "Lo que tiene y lo que debe"],
    rows: [
      m("cash", "Cash", "Caja", (p) => n(p, "cashAndCashEquivalents"), ["cashAndCashEquivalents"], { good: true }),
      m("sti", "Short-term investments", "Inversiones a corto plazo", (p) => n(p, "shortTermInvestments"), ["shortTermInvestments"], { good: true }),
      m("receivables", "Owed by customers", "Pendiente de cobro a clientes", (p) => n(p, "accountsReceivable"), ["accountsReceivable"]),
      m("inventory", "Inventory", "Existencias", (p) => n(p, "inventory"), ["inventory"]),
      m("otherCurrent", "Other current assets", "Otros activos corrientes", otherCurrent, ["currentAssets"], { more: true }),
      m("currentAssets", "Current assets", "Activo corriente", (p) => n(p, "currentAssets"), ["currentAssets"], { look: "strong" }),
      m("loans", "Loans to customers", "Préstamos a clientes", (p) => (n(p, "deposits") ? n(p, "netLoans") : null), ["netLoans"]),
      m("ppe", "Property and equipment", "Inmovilizado", (p) => n(p, "netPPE"), ["netPPE"]),
      m("goodwill", "Goodwill", "Fondo de comercio", (p) => n(p, "goodwill"), ["goodwill"]),
      m("intangibles", "Other intangibles", "Otros intangibles", intangibles, ["otherIntangibleAssets"]),
      m("otherAssets", "Other assets", "Otros activos", otherAssets, ["totalAssets"]),
      m("assets", "Total assets", "Activo total", (p) => n(p, "totalAssets"), ["totalAssets"], { look: "strong" }),
      m("deposits", "Customer deposits", "Depósitos de clientes", (p) => n(p, "deposits"), ["deposits"]),
      m("payables", "Owed to suppliers", "Pendiente de pago a proveedores", (p) => n(p, "accountsPayable"), ["accountsPayable"]),
      m("deferred", "Collected in advance", "Cobrado por adelantado", (p) => n(p, "deferredRevenue"), ["deferredRevenue"]),
      m("currentDebt", "Short-term debt", "Deuda a corto plazo", (p) => n(p, "currentDebt"), ["currentDebt"]),
      m("currentLiabilities", "Current liabilities", "Pasivo corriente", (p) => n(p, "currentLiabilities"), ["currentLiabilities"], { look: "strong" }),
      m("longDebt", "Long-term debt", "Deuda a largo plazo", (p) => n(p, "longTermDebt"), ["longTermDebt"]),
      m("liabilities", "Total liabilities", "Pasivo total", (p) => n(p, "totalLiabilitiesNetMinorityInterest"), ["totalLiabilitiesNetMinorityInterest"], { look: "strong" }),
      m("minority", "Minority interests", "Minoritarios", (p) => n(p, "minorityInterest") || null, ["minorityInterest"], { more: true }),
      m("equity", "Shareholders' equity", "Patrimonio neto", (p) => n(p, "stockholdersEquity"), ["stockholdersEquity"], { look: "strong", good: true }),
      m("totalDebt", "Total debt", "Deuda total", debt, ["totalDebt"], { more: true }),
      m("netDebt", "Net debt (debt − cash)", "Deuda neta (deuda − caja)", (p) => { const d = debt(p); return d === null || n(p, "deposits") ? null : d - liquid(p); }, ["totalDebt"], {}),
      m("working", "Working capital", "Fondo de maniobra", (p) => { const a = n(p, "currentAssets"), l = n(p, "currentLiabilities"); return a === null || l === null ? null : a - l; }, ["currentAssets"], { more: true }),
    ],
  },
  {
    id: "cash", name: ["Cash flow", "Flujo de caja"], say: ["The money that actually comes in and where it goes", "El dinero que entra de verdad y adónde va"],
    rows: [
      m("cfNet", "Net income", "Beneficio neto", net, ["netIncome"], { good: true, whole: true }),
      m("da", "Depreciation (no cash leaves)", "Amortizaciones (no salen de caja)", (p) => n(p, "reconciledDepreciation"), ["reconciledDepreciation"]),
      m("sbc", "Pay in shares (no cash leaves)", "Pagos en acciones (no salen de caja)", (p) => n(p, "stockBasedCompensation"), ["stockBasedCompensation"]),
      m("otherCash", "Working capital and other", "Circulante y otros", otherCash, ["operatingCashFlow", "reconciledDepreciation", "stockBasedCompensation"]),
      m("ocf", "Operating cash flow", "Caja de las operaciones", (p) => n(p, "operatingCashFlow"), ["operatingCashFlow"], { look: "strong", good: true }),
      m("capex", "Capital spending (capex)", "Inversión (capex)", capex, ["capitalExpenditure"]),
      m("fcf", "Free cash flow", "Caja libre", fcf, ["operatingCashFlow", "capitalExpenditure"], { look: "strong", good: true }),
      m("fcfMargin", "Free cash flow margin", "Margen de caja libre", (p) => ratio(fcf(p), revenue(p)), ["operatingCashFlow", "capitalExpenditure"], { look: "sub", as: "pct" }),
      m("dividends", "Dividends", "Dividendos", (p) => out(n(p, "cashDividendsPaid")), ["cashDividendsPaid"], { whole: true }),
      m("buybacks", "Buybacks", "Recompra de acciones", (p) => out(n(p, "repurchaseOfCapitalStock")), ["repurchaseOfCapitalStock"], { whole: true }),
      m("investing", "All investing cash flow", "Total de inversión", (p) => n(p, "investingCashFlow"), ["investingCashFlow"], { more: true }),
      m("financing", "All financing cash flow", "Total de financiación", (p) => n(p, "financingCashFlow"), ["financingCashFlow"], { more: true }),
      m("change", "Change in cash", "Cambio en la caja", (p) => n(p, "changesInCash"), ["changesInCash"], { look: "strong" }),
    ],
  },
];

/** Diferencias que solo aparecen si pesan: por debajo del 0,5 % de las ventas (o del activo) son redondeo. */
/** De un resto o de una partida que cambia de signo, un % de crecimiento (+895 %) no se puede leer. */
export const readable = (r: Row) => !RESIDUAL.has(r.id) && !["otherCash", "change", "investing", "financing", "working"].includes(r.id);
const RESIDUAL = new Set(["otherOp", "otherResult", "minorities", "otherAssets", "otherCurrent"]);

/** Cambian de signo o de tamaño de un año a otro: un ritmo anual no dice nada. */
const UNSTEADY = new Set(["otherCash", "change", "sti", "investing", "financing", "currentDebt", "working"]);

/** Las partidas que publica esta empresa, y cuántas quedan plegadas. */
export function statementSections(all: Period[], every: boolean): { sections: Section[]; hidden: number } {
  let hidden = 0;
  const has = (r: Row, s: Section) => r.id === "growth" ? all.length > 1 && all.some((p) => revenue(p) !== null) : all.some((p) => {
    const v = r.get(p); if (v === null) return false;
    if (r.id === "nii" && Math.abs(v) < 0.05 * (revenue(p) ?? 0)) return false; // intereses de la caja (TSMC, S&P Global): ya van más abajo
    return !RESIDUAL.has(r.id) || Math.abs(v) > 0.005 * ((s.id === "balance" ? n(p, "totalAssets") : revenue(p)) ?? 0);
  });
  const sections = SECTIONS.map((s) => ({ ...s, rows: s.rows.filter((r) => { if (!has(r, s)) return false; if (r.more && !every) { hidden++; return false; } return true; }) })).filter((s) => s.rows.length);
  return { sections, hidden };
}

/* ---------- periodos ---------- */
const DAY = 86400000;
const time = (p: Period) => Date.parse(String(p?.date).slice(0, 10));
const FLOWS = ["totalRevenue", "netInterestIncome", "nonInterestIncome", "premiumsEarned", "costOfRevenue", "grossProfit", "policyBenefits", "creditLossProvision", "nonInterestExpense", "researchAndDevelopment", "sellingGeneralAndAdministration", "sellingAndMarketingExpense", "generalAndAdministrativeExpense", "goodwillImpairment", "restructuringCharges", "operatingIncome", "interestExpense", "pretaxIncome", "taxProvision", "netIncome", "netIncomeCommonStockholders", "dilutedEPS", "basicEPS", "EBITDA", "reconciledDepreciation", "stockBasedCompensation", "operatingCashFlow", "capitalExpenditure", "freeCashFlow", "cashDividendsPaid", "repurchaseOfCapitalStock", "investingCashFlow", "financingCashFlow", "changesInCash"];

/** Los 12 meses que acaban en el trimestre `at`: flujos sumados, balance y acciones de ese trimestre. */
function twelveMonths(q: Period[], at: number): Period | undefined {
  const four = q.slice(at, at + 4); if (four.length < 4) return undefined;
  const span = (time(four[0]) - time(four[3])) / DAY; if (span < 250 || span > 310) return undefined;
  const year: Period = { ...four[0], ttm: true, estimated: [...new Set(four.flatMap((p, i) => (p.estimated ?? []).filter((k: string) => !i || FLOWS.includes(k))))] };
  for (const k of FLOWS) { const xs = four.map((p) => n(p, k)); year[k] = xs.some((x) => x === null) ? undefined : plus(...xs); }
  return year;
}

export interface Column { p: Period; /** El mismo periodo un año antes */ before?: Period; /** Un negocio distinto (separación de una parte): no se compara */ apart: boolean }

/** Columnas de la más antigua a la más reciente; en años, las últimas son los 12 meses si ya hay trimestres posteriores. */
export function statementColumns(annualDesc: Period[], quarterlyDesc: Period[], by: "annual" | "quarterly"): Column[] {
  const rows = by === "annual" ? annualDesc : quarterlyDesc;
  const same = (by === "annual" ? comparableYears(annualDesc, quarterlyDesc) : comparableQuarters(quarterlyDesc)) ?? Infinity;
  const cols = rows.map((p, i): Column => {
    const j = rows.findIndex((x, k) => k > i && Math.abs(time(p) - time(x) - 365 * DAY) < 20 * DAY);
    return { p, before: j < 0 ? undefined : rows[j], apart: j >= 0 && i < same && j >= same };
  });
  if (by === "annual" && quarterlyDesc.length && (!annualDesc.length || time(quarterlyDesc[0]) > time(annualDesc[0]) + 20 * DAY)) {
    const cut = comparableQuarters(quarterlyDesc) ?? Infinity, now = twelveMonths(quarterlyDesc, 0);
    if (now && cut >= 4) cols.unshift({ p: now, before: twelveMonths(quarterlyDesc, 4), apart: cut < 8 });
  }
  return cols.reverse();
}

/** Crecimiento de una partida; null si no se puede leer (sin dato, cambio de signo u otro perímetro). */
export function growth(r: Row, c: Column): number | null {
  if (!c.before || (c.apart && !r.whole)) return null;
  const a = r.get(c.p), b = r.get(c.before);
  if (a === null || b === null || !b || (a > 0) !== (b > 0) || (r.good && b < 0)) return null;
  return (Math.abs(a / b) - 1) * 100;
}
/** Peso sobre las ventas o, en el balance, sobre el activo. */
export const weight = (r: Row, s: Section, p: Period) => (r.as ? null : ratio(r.get(p), s.id === "balance" ? n(p, "totalAssets") : revenue(p)));

export const approx = (r: Row, p: Period) => !r.whole && Array.isArray(p?.estimated) && r.keys.some((k) => p.estimated.includes(k));
export const salesGrowth = (c: Column) => growth(SECTIONS[0].rows[0], c);

/** Crecimiento anual compuesto entre el primer y el último ejercicio cerrado que se ven, si es el mismo negocio. */
export function perYear(r: Row, cols: Column[]): number | null {
  const full = cols.filter((c) => !c.p.ttm); if (full.length < 3 || r.as === "pct" || RESIDUAL.has(r.id) || UNSTEADY.has(r.id)) return null;
  if (!r.whole && full.slice(1).some((c) => c.apart)) return null;
  const a = r.get(full[0].p), b = r.get(full.at(-1)!.p), years = (time(full.at(-1)!.p) - time(full[0].p)) / (365.25 * DAY);
  return a === null || b === null || !a || (a > 0) !== (b > 0) || (r.good && a < 0) ? null : (Math.pow(Math.abs(b / a), 1 / years) - 1) * 100;
}
