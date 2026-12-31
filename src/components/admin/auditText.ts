// Textos del auditor de las cuentas (reglas en src/worker/sec/audit.ts, AGENTS.md §18). Una regla nueva necesita su entrada.

export type Lang = "EN" | "ES";
type Two = [en: string, es: string];

/** Nombre corto de la regla y qué significa. */
export const RULES: Record<string, { name: Two; what: Two }> = {
  sign: { name: ["Wrong sign", "Signo al revés"], what: ["An expense or an asset that comes out negative.", "Un gasto o un activo que sale en negativo."] },
  sum: { name: ["Doesn't add up", "No suma el año"], what: ["The four quarters don't add up to the year.", "Los cuatro trimestres no suman el ejercicio."] },
  q4: { name: ["Odd fourth quarter", "Cuarto trimestre raro"], what: ["Q4 is worked out as the year minus nine months, and it's far from the other three.", "El T4 se calcula como el año menos nueve meses y se aleja mucho de los otros tres."] },
  parts: { name: ["Smaller than its parts", "Menor que sus partes"], what: ["The company reports the parts separately and they add up to more.", "La empresa publica las partes por separado y suman más."] },
  partial: { name: ["Only part of it", "Solo una parte"], what: ["The company reports a much larger figure for the same item.", "La empresa publica una cifra mucho mayor de la misma partida."] },
  balance: { name: ["Balance doesn't match", "El balance no cuadra"], what: ["Assets don't equal liabilities plus equity.", "El activo no es igual a pasivo más patrimonio."] },
  debt: { name: ["Debt", "Deuda"], what: ["Debt is larger than all liabilities, or jumps while liabilities don't.", "La deuda es mayor que todo el pasivo o da un salto que el pasivo no da."] },
  gross: { name: ["Gross profit", "Beneficio bruto"], what: ["Sales minus cost of sales isn't the gross profit.", "Ventas menos coste no da el beneficio bruto."] },
  eps: { name: ["EPS", "BPA"], what: ["EPS times shares isn't the profit.", "El BPA por las acciones no da el beneficio."] },
  cash: { name: ["Cash flow", "Flujo de caja"], what: ["The three cash flows don't explain the change in cash.", "Los tres flujos no explican la variación de caja."] },
  hole: { name: ["Gap", "Hueco"], what: ["Missing here, but present before and after.", "Falta aquí y está en el periodo anterior y en el siguiente."] },
  missing: { name: ["Missing", "Falta"], what: ["Missing in the latest quarter.", "Falta en el último trimestre."] },
  quarter: { name: ["Quarter missing", "Falta un trimestre"], what: ["Days since the previous quarter.", "Días desde el trimestre anterior."] },
  stale: { name: ["Out of date", "Sin actualizar"], what: ["Days since the latest quarter closed.", "Días desde que cerró el último trimestre."] },
  yahoo: { name: ["Differs from Yahoo", "Distinto de Yahoo"], what: ["Yahoo shows different sales for the same period.", "Yahoo da otras ventas para el mismo periodo."] },
};

const FIELDS: Record<string, Two> = {
  totalRevenue: ["Revenue", "Ventas"], costOfRevenue: ["Cost of sales", "Coste de ventas"], grossProfit: ["Gross profit", "Beneficio bruto"],
  researchAndDevelopment: ["R&D", "I+D"], sellingGeneralAndAdministration: ["SG&A", "Gastos comerciales y de administración"],
  operatingIncome: ["Operating income", "Beneficio operativo"], interestExpense: ["Interest", "Intereses"], taxProvision: ["Taxes", "Impuestos"],
  netIncome: ["Net income", "Beneficio neto"], dilutedEPS: ["Diluted EPS", "BPA diluido"], dilutedAverageShares: ["Diluted shares", "Acciones diluidas"],
  reconciledDepreciation: ["Depreciation and amortization", "Amortizaciones"], stockBasedCompensation: ["Stock compensation", "Acciones a empleados"],
  operatingCashFlow: ["Operating cash flow", "Flujo operativo"], capitalExpenditure: ["Capex", "Inversión (capex)"], changesInCash: ["Change in cash", "Variación de caja"],
  totalAssets: ["Total assets", "Activo total"], stockholdersEquity: ["Equity", "Patrimonio"], totalDebt: ["Total debt", "Deuda total"],
  cashAndCashEquivalents: ["Cash", "Caja"], accountsReceivable: ["Receivables", "Clientes"], inventory: ["Inventory", "Existencias"], period: ["Quarters", "Trimestres"],
};

export const pick = (t: Two, lang: Lang) => t[lang === "ES" ? 1 : 0];
export const ruleName = (rule: string, lang: Lang) => (RULES[rule] ? pick(RULES[rule].name, lang) : rule);
export const ruleWhat = (rule: string, lang: Lang) => (RULES[rule] ? pick(RULES[rule].what, lang) : "");
export const fieldName = (field: string, lang: Lang) => (FIELDS[field] ? pick(FIELDS[field], lang) : field);

const SPLIT = new Set(["dilutedEPS"]);
/** Cifra de un aviso: millones, BPA, acciones o días. */
export function figure(field: string, v: number | null, lang: Lang): string {
  if (v === null) return lang === "ES" ? "sin dato" : "no data";
  const num = (x: number, d: number) => x.toLocaleString(lang === "ES" ? "es-ES" : "en-US", { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: true });
  if (field === "period") return `${num(v, 0)} ${lang === "ES" ? "días" : "days"}`;
  if (SPLIT.has(field)) return lang === "ES" ? `${num(v, 2)} $` : `${v < 0 ? "−" : ""}$${num(Math.abs(v), 2)}`;
  const m = v / 1e6, d = Math.abs(m) < 10 ? 1 : 0;
  if (field === "dilutedAverageShares") return `${num(m, d)} M`;
  return lang === "ES" ? `${num(m, d)} M$` : `${m < 0 ? "−" : ""}$${num(Math.abs(m), d)}M`;
}

/** "2025-09-30" → "T3 2025" no vale para ejercicios desplazados: se deja el mes de cierre. */
export function periodName(p: string, lang: Lang): string {
  if (p.length === 4) return p;
  return new Date(`${p}T00:00:00Z`).toLocaleDateString(lang === "ES" ? "es-ES" : "en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}
