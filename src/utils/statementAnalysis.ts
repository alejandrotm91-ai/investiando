/**
 * Lectura de las cuentas de una empresa sin IA: qué crece más deprisa que las ventas, en qué se va cada 100 $ y las
 * señales que se miran según el tipo de empresa. Cálculo puro sobre los estados de la SEC (o de Yahoo). No lleva textos:
 * devuelve códigos y cifras, y components/financials/analysisText.ts los escribe en español e inglés (un código nuevo
 * necesita allí su entrada). Reglas y umbrales en AGENTS.md §15.
 */
import { classificationOf } from "../data/tickerClassification";
import { recurringTtm } from "./bogleEngine";
import { comparableQuarters, comparableYears } from "./perimeter";
import { gicsSector } from "./scoreMetrics";
import { companyKind } from "./threeStatementModel";

export type Template = "general" | "software" | "cyclical" | "utility" | "reit" | "bank" | "insurer" | "manager" | "early";
/** Con qué se compara: 12 meses con los 12 anteriores, el trimestre con el de hace un año, el ejercicio con el de hace unos años. */
export type Lens = "ttm" | "quarter" | "years";
export type LineId = "cogs" | "claims" | "rd" | "sm" | "ga" | "sga" | "opex" | "provision" | "da" | "charges" | "other" | "costs" | "finance" | "tax" | "partners" | "op" | "pretax" | "net";
export type Tone = "good" | "watch" | "bad" | "info";
export type SignalId =
  | "pace" | "oneoff" | "cash" | "burn" | "capex" | "receivables" | "inventory" | "advances" | "debt" | "coverage" | "shares" | "sbc" | "payout" | "roic"
  | "split" | "cycle" | "bought" | "funding" | "ffo" | "efficiency" | "provisions" | "roe" | "capital" | "deposits" | "claims";

export type Unit = "money" | "pct" | "times" | "days" | "index" | "usd";
export interface Chart { unit: Unit; kind: "line" | "bar"; labels: string[]; /** Periodo que vale 100. */ base?: string; series: { id: string; values: (number | null)[] }[] }

/** Una línea de la cuenta: cuánto se lleva de cada 100 $ de ingresos y cuánto crece. */
export interface Line {
  id: LineId;
  role: "cost" | "profit";
  now: number; before: number; // dinero
  share: number; shareBefore: number; // de cada 100 $
  growth: number | null; // % (anual en "years"); null si cambia de signo o parte de casi nada
  chart: Chart;
}
export interface Signal {
  id: SignalId;
  tone: Tone;
  /** Variante del texto. */
  state: string;
  value: number; unit: Unit;
  before?: number;
  vars: Record<string, number>;
  chart: Chart | null;
}
export interface StatementAnalysis {
  template: Template;
  lens: Lens;
  /** Vistas con datos comparables. */
  lenses: Lens[];
  /** Comparación con ejercicios completos por falta de trimestres (empresas extranjeras). */
  yearly: boolean;
  from: string; to: string; // cierres comparados
  years: number; // años entre los dos
  revenue: { now: number; before: number; growth: number; chart: Chart };
  margin: { id: "op" | "pretax"; now: number; before: number; chart: Chart } | null;
  net: { now: number; before: number; growth: number | null; chart: Chart };
  fcf: { now: number; before: number | null; growth: number | null; chart: Chart } | null;
  headline: { sales: "up" | "flat" | "down"; margin: "up" | "flat" | "down"; loss: null | "narrower" | "wider" | "same" | "new" | "ended" };
  /** Línea que más explica el cambio del margen. */
  driver: { id: LineId; points: number; growth: number | null } | null;
  /** Si el neto sube y el operativo baja, o al revés: la línea que lo explica y cuánto cambió. */
  below: { id: LineId; change: number; up: boolean } | null;
  lines: Line[];
  signals: Signal[];
  /** Señales revisadas sin nada que contar. */
  calm: SignalId[];
}

type Row = Record<string, number | null> & { date: any };
const num = (v: any): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const DAY = 86400000;
const time = (r: any) => new Date(r?.date).getTime();
const gap = (a: any, b: any) => (time(a) - time(b)) / DAY;
const has = (...v: (number | null | undefined)[]) => v.every((x) => typeof x === "number" && Number.isFinite(x));

const FLOWS = [
  "totalRevenue", "costOfRevenue", "grossProfit", "researchAndDevelopment", "sellingAndMarketingExpense", "generalAndAdministrativeExpense",
  "sellingGeneralAndAdministration", "operatingIncome", "pretaxIncome", "taxProvision", "netIncome", "netInterestIncome", "nonInterestIncome",
  "nonInterestExpense", "creditLossProvision", "policyBenefits", "premiumsEarned", "reconciledDepreciation", "stockBasedCompensation",
  "operatingCashFlow", "capitalExpenditure", "freeCashFlow", "cashDividendsPaid", "repurchaseOfCapitalStock", "dilutedEPS",
];
/** Si un trimestre no la trae es que no la hubo. */
const SPORADIC = ["goodwillImpairment", "restructuringCharges", "cashDividendsPaid", "repurchaseOfCapitalStock"];
const STOCKS = [
  "accountsReceivable", "inventory", "deferredRevenue", "cashAndCashEquivalents", "shortTermInvestments", "totalAssets", "stockholdersEquity",
  "minorityInterest", "goodwill", "deposits", "netLoans",
];

/** Suma de periodos (los flujos) con el balance del más reciente. */
function rowOf(ps: any[]): Row {
  const r: any = { date: ps[0].date };
  for (const k of FLOWS) {
    let s: number | null = 0;
    for (const p of ps) { const v = num(p[k]); s = v === null || s === null ? null : s + v; }
    r[k] = s;
  }
  for (const k of SPORADIC) r[k] = ps.some((p) => num(p[k]) !== null) ? ps.reduce((s, p) => s + (num(p[k]) ?? 0), 0) : null;
  for (const k of STOCKS) r[k] = num(ps[0][k]);
  r.asFiled = ps.reduce((s, p) => s + (num(p.totalRevenueAsFiled) ?? num(p.totalRevenue) ?? 0), 0);
  r.debt = num(ps[0].totalDebt) ?? num(ps[0].debtOther);
  const interest = (p: any) => { const v = num(p.interestExpense) ?? num(p.interestExpenseOther); return v === null ? null : Math.abs(v); };
  r.interest = ps.every((p) => interest(p) !== null) ? ps.reduce((s, p) => s + interest(p)!, 0) : null;
  // Acciones básicas: las diluidas saltan al pasar de pérdidas a beneficios
  r.shares = num(ps[0].basicAverageShares) ?? num(ps[0].dilutedAverageShares);
  r.capex = r.capitalExpenditure === null ? null : Math.abs(r.capitalExpenditure);
  r.liquid = r.cashAndCashEquivalents === null ? null : r.cashAndCashEquivalents + (r.shortTermInvestments ?? 0);
  r.netDebt = r.debt === null || r.liquid === null ? null : r.debt - r.liquid;
  r.cogs = r.costOfRevenue ?? (has(r.grossProfit, r.totalRevenue) ? r.totalRevenue - r.grossProfit : null);
  r.charges = r.goodwillImpairment === null && r.restructuringCharges === null ? null : (r.goodwillImpairment ?? 0) + (r.restructuringCharges ?? 0);
  r.ebitda = has(r.operatingIncome, r.reconciledDepreciation) ? r.operatingIncome + r.reconciledDepreciation : null;
  // Inmobiliarias: las amortizaciones no son un gasto de caja y sus edificios no se gastan a ese ritmo
  r.ffo = has(r.netIncome, r.reconciledDepreciation) ? r.netIncome + r.reconciledDepreciation : null;
  return r;
}

const growthOf = (now: number | null, before: number | null, years = 1): number | null => {
  if (!has(now, before) || before! <= 0 || now! <= 0) return null;
  return ((now! / before!) ** (1 / years) - 1) * 100;
};
const per = (a: number | null, b: number | null, k = 100): number | null => (has(a, b) && b! > 0 ? (a! / b!) * k : null);

function templateOf(ticker: string, quote: any, annual: any[], quarterly: any[]): Template {
  const c = classificationOf(ticker), sub = c?.subsector ?? quote?.profile?.industry ?? "", sector = gicsSector(c?.sector ?? quote?.profile?.sector) ?? "";
  const last = quarterly[0] ?? annual[0];
  // Las pérdidas de 2020 no hacen cíclica a una empresa (Airbnb, Booking, Boston Scientific)
  const kind = companyKind({ ...(quote ?? {}), symbol: ticker }, annual.filter((p) => String(p.date).slice(0, 4) !== "2020"), quarterly);
  if (kind === "financial") {
    if (/insurance/i.test(sub) || (num(last?.premiumsEarned) !== null && num(last?.deposits) === null)) return "insurer";
    if (/bank(?!.*brokerage)|consumer finance|mortgage/i.test(sub) && !/asset management/i.test(sub)) return "bank";
    return num(last?.deposits) !== null && num(last?.netInterestIncome) !== null ? "bank" : "manager";
  }
  if (kind === "reit") return "reit";
  if (sector === "Utilities") return "utility";
  // Aún sin beneficio: pierde en lo que hace en los 12 últimos meses y en dos de los tres últimos ejercicios
  const lossYears = annual.slice(0, 3).filter((p) => (num(p.operatingIncome) ?? num(p.pretaxIncome) ?? 0) < 0).length;
  const now = quarterly.length >= 4 ? rowOf(quarterly.slice(0, 4)) : annual[0] ? rowOf([annual[0]]) : null;
  if (lossYears >= 2 && now && (now.operatingIncome ?? now.pretaxIncome ?? 0) < 0) return "early";
  if (/software|internet services/i.test(sub)) return "software";
  return kind === "cyclical" ? "cyclical" : "general";
}

/** Líneas entre los ingresos y el beneficio neto que cuadran en los dos periodos, en el orden de la cuenta de resultados. */
function linesOf(template: Template, a: Row, b: Row): { costs: LineId[]; profit: "op" | "pretax" | null; get: (r: Row, id: LineId) => number | null } {
  const fin = template === "bank" || template === "insurer" || template === "manager";
  const profit = !fin && has(a.operatingIncome, b.operatingIncome) ? "op" : has(a.pretaxIncome, b.pretaxIncome) ? "pretax" : null;
  const P = (r: Row) => (profit === "op" ? r.operatingIncome : r.pretaxIncome);
  const both = (k: string) => has(a[k], b[k]) && a[k]! >= 0 && b[k]! >= 0;
  const key: Partial<Record<LineId, string>> = { cogs: "cogs", claims: "policyBenefits", rd: "researchAndDevelopment", sm: "sellingAndMarketingExpense", ga: "generalAndAdministrativeExpense", sga: "sellingGeneralAndAdministration", opex: "nonInterestExpense", provision: "creditLossProvision", da: "reconciledDepreciation", charges: "charges" };
  const raw = (r: Row, id: LineId): number => r[key[id]!] ?? 0;
  const rest = (r: Row, ids: LineId[]) => r.totalRevenue! - P(r)! - ids.reduce((s, id) => s + raw(r, id), 0);
  const fits = (ids: LineId[]) => [a, b].every((r) => rest(r, ids) >= -0.015 * r.totalRevenue!);
  let ids: LineId[] = [];
  if (profit) {
    // Cada línea entra solo si con las anteriores no se pasa del total de gastos: algunas empresas publican una como parte de otra
    const add = (...x: LineId[]) => { if (x.every((id) => both(key[id]!)) && fits([...ids, ...x])) ids = [...ids, ...x]; };
    if (template === "bank") { add("opex"); add("provision"); }
    else if (template === "insurer") { add("claims"); add("opex"); }
    else {
      add("cogs");
      add("rd");
      const split = both("sellingAndMarketingExpense") && both("generalAndAdministrativeExpense");
      if (split) add("sm", "ga");
      if (!ids.includes("sm")) {
        // Solo administración, sin gasto comercial publicado: se llama por su nombre
        add(both("generalAndAdministrativeExpense") && a.generalAndAdministrativeExpense === a.sellingGeneralAndAdministration ? "ga" : "sga");
        if (!ids.includes("sga") && !ids.includes("ga") && both("sellingAndMarketingExpense")) add("sm");
      }
      // Sin coste de ventas publicado (eléctricas, inmobiliarias, petroleras), las amortizaciones van aparte
      if (!ids.includes("cogs")) add("da");
      const big = (r: Row) => (r.charges ?? 0) >= 0.01 * r.totalRevenue!;
      if ((big(a) || big(b)) && (a.charges ?? 0) >= 0 && (b.charges ?? 0) >= 0 && fits([...ids, "charges"])) ids = [...ids, "charges"];
    }
  }
  const got = [...ids];
  const small = (id: LineId) => [a, b].every((r) => raw(r, id) < 0.005 * r.totalRevenue!);
  ids = ids.filter((id) => !small(id));
  const otherBig = profit && [a, b].some((r) => Math.abs(rest(r, got)) >= 0.01 * r.totalRevenue!);
  const costs: LineId[] = !got.length ? (profit ? ["costs"] : []) : [...ids, ...(otherBig ? (["other"] as LineId[]) : [])];
  const get = (r: Row, id: LineId): number | null => {
    if (!has(r.totalRevenue)) return null;
    if (id === "op" || id === "pretax") return P(r);
    if (id === "net") return r.netIncome;
    if (id === "tax") return r.taxProvision;
    if (id === "finance") return has(r.operatingIncome, r.pretaxIncome) ? r.operatingIncome! - r.pretaxIncome! : null;
    if (id === "partners") return has(r.pretaxIncome, r.taxProvision, r.netIncome) ? r.pretaxIncome! - r.taxProvision! - r.netIncome! : null;
    if (id === "costs") return has(P(r)) ? r.totalRevenue! - P(r)! : null;
    if (id === "other") return has(P(r)) && got.every((x) => x === "charges" || has(r[key[x]!])) ? rest(r, got) : null;
    if (id === "charges") return r.charges ?? 0;
    return r[key[id]!];
  };
  return { costs, profit, get };
}

export function analyzeStatements(ticker: string, fin: any, quote?: any, want: Lens = "ttm"): StatementAnalysis | null {
  const desc = (x: any[]) => (Array.isArray(x) ? x : []).filter((p) => p?.date && (num(p.totalRevenue) ?? 0) > 0).sort((p, q) => time(q) - time(p));
  const allQ = desc(fin?.quarterlyAll?.length ? fin.quarterlyAll : fin?.quarterly), allA = desc(fin?.annualAll?.length ? fin.annualAll : fin?.annual);
  if (!allA.length && !allQ.length) return null;
  // Tras separarse de parte del negocio solo se comparan los periodos del negocio de hoy
  const Q = allQ.slice(0, comparableQuarters(allQ) ?? allQ.length), A = allA.slice(0, comparableYears(allA, allQ) ?? allA.length);
  const template = templateOf(ticker, quote, allA, allQ);

  // Filas de cada vista, de la más reciente a la más antigua, y la posición de la que se compara
  const ttm: Row[] = [];
  for (let i = 0; i + 4 <= Q.length; i++) { const d = gap(Q[i], Q[i + 3]); if (d < 250 || d > 310) break; ttm.push(rowOf(Q.slice(i, i + 4))); }
  const annual = A.map((p) => rowOf([p]));
  const at = (rows: Row[], days: number, tol: number) => rows.findIndex((r) => Math.abs(gap(rows[0], r) - days) <= tol);
  const recent = !annual.length || !Q.length || gap(Q[0], A[0]) >= -20;
  const quarterRows: Row[] = [];
  for (const p of Q) { if (quarterRows.length && gap({ date: quarterRows[quarterRows.length - 1].date }, p) > 125) break; quarterRows.push(rowOf([p])); }
  const views: Partial<Record<Lens, { rows: Row[]; i: number; years: number; yearly: boolean; step: number }>> = {};
  const it = recent && ttm.length ? at(ttm, 365, 20) : -1, iy = annual.length ? at(annual, 365, 25) : -1;
  if (it > 0) views.ttm = { rows: ttm, i: it, years: 1, yearly: false, step: 4 };
  else if (iy > 0) views.ttm = { rows: annual, i: iy, years: 1, yearly: true, step: 1 };
  const iq = quarterRows.length ? at(quarterRows, 365, 20) : -1;
  if (recent && iq > 0) views.quarter = { rows: quarterRows, i: iq, years: 1, yearly: false, step: iq };
  for (const n of [3, 2]) if (!views.years) { const i = annual.length ? at(annual, 365.25 * n, 30) : -1; if (i > 0) views.years = { rows: annual, i, years: n, yearly: true, step: 1 }; }
  const lenses = (["ttm", "quarter", "years"] as const).filter((l) => views[l]);
  const lens = views[want] ? want : lenses[0];
  if (!lens) return null;
  const { rows, i, years, yearly } = views[lens]!, now = rows[0], before = rows[i];
  const R = now.totalRevenue, R0 = before.totalRevenue, ni = now.netIncome, fcf = now.freeCashFlow;
  if (!has(R, R0) || R! <= 0 || R0! <= 0) return null;
  const span = lens === "quarter" ? 4 : 1; // para llevar un trimestre a ritmo de año

  // Historia de los gráficos: hasta 13 puntos de la misma vista, del más antiguo al más reciente
  const past = rows.slice(0, lens === "years" ? 8 : 13).reverse(), labels = past.map((r) => String(r.date).slice(0, 10));
  const chart = (unit: Unit, kind: Chart["kind"], ...series: [string, (r: Row) => number | null][]): Chart => {
    const x = series.map(([id, f]) => ({ id, values: past.map((r) => { const v = f(r); return has(v) ? v : null; }) }));
    const first = past.findIndex((_, k) => x.some((s) => s.values[k] !== null));
    return { unit, kind, labels: labels.slice(Math.max(0, first)), series: x.map((s) => ({ ...s, values: s.values.slice(Math.max(0, first)) })) };
  };
  /** Dos cifras llevadas a 100 en el periodo con el que se compara: se ve cuál ha crecido más desde entonces. */
  const race = (a: [string, (r: Row) => number | null], b: [string, (r: Row) => number | null]): Chart => {
    const a0 = a[1](before) ?? 0, b0 = b[1](before) ?? 0;
    if (a0 <= 0 || b0 <= 0) return chart("money", "line", a, b);
    return { ...chart("index", "line", [a[0], (r) => per(a[1](r), a0)], [b[0], (r) => per(b[1](r), b0)]), base: labels[past.indexOf(before)] };
  };

  const g = growthOf(R, R0, years)!;
  const { costs, profit, get } = linesOf(template, now, before);
  // Margen de lo que hace: sin impuestos ni intereses, o antes de impuestos en financieras
  const P = (r: Row) => (profit ? get(r, profit) : r.netIncome), marginOf = (r: Row) => per(P(r), r.totalRevenue);
  const m = marginOf(now), m0 = marginOf(before);
  const sales: [string, (r: Row) => number | null] = ["revenue", (r) => r.totalRevenue];
  const lines: Line[] = [];
  const push = (id: LineId, role: Line["role"]) => {
    const x = get(now, id), y = get(before, id);
    if (!has(x, y)) return;
    const share = (x! / R!) * 100, shareBefore = (y! / R0!) * 100;
    // Pequeña, salvo que el margen también lo sea (en Walmart, un 0,6 % de las ventas es la octava parte de lo que gana)
    const tiny = Math.max(Math.abs(share), Math.abs(shareBefore)) < Math.min(1, Math.max(0.1, Math.abs(m ?? 10) * 0.1));
    if (tiny && role === "cost" && id !== "tax") return;
    lines.push({
      id, role, now: x!, before: y!, share, shareBefore,
      growth: Math.abs(shareBefore) < 0.3 ? null : growthOf(x, y, years),
      chart: role === "cost" && x! > 0 && y! > 0 ? race(sales, [id, (r) => get(r, id)]) : chart("money", "bar", [id, (r) => get(r, id)]),
    });
  };
  costs.forEach((id) => push(id, "cost"));
  if (profit) push(profit, "profit");
  if (profit === "op") push("finance", "cost");
  push("tax", "cost");
  push("partners", "cost");
  push("net", "profit");

  // Titular: ventas y margen
  const flatG = lens === "years" ? 1.5 : 2;
  const dm = has(m, m0) ? m! - m0! : 0, material = Math.max(0.5, Math.abs(m0 ?? 0) * 0.04);
  const headline: StatementAnalysis["headline"] = {
    sales: g > flatG ? "up" : g < -flatG ? "down" : "flat",
    margin: dm > material ? "up" : dm < -material ? "down" : "flat",
    loss: !has(m, m0) ? null : m! < 0 ? (m0! >= 0 ? "new" : dm > material ? "narrower" : dm < -material ? "wider" : "same") : m0! < 0 ? "ended" : null,
  };
  const between = lines.filter((l) => l.role === "cost" && costs.includes(l.id));
  const pull = headline.margin === "flat" ? 0 : Math.sign(dm);
  const top = [...between].sort((x, y) => pull * (y.shareBefore - y.share) - pull * (x.shareBefore - x.share))[0];
  const driver = pull && top && pull * (top.shareBefore - top.share) > 0 ? { id: top.id, points: top.share - top.shareBefore, growth: top.growth } : null;
  // El beneficio neto va en contra del operativo: qué línea de en medio lo explica
  let below: StatementAnalysis["below"] = null;
  if (profit === "op" && has(ni, before.netIncome)) {
    const dOp = P(now)! - P(before)!, dNet = now.netIncome! - before.netIncome!;
    if (Math.sign(dOp) !== Math.sign(dNet) && Math.abs(dNet) > 0.03 * Math.abs(before.netIncome!) && Math.abs(dOp) > 0.01 * Math.abs(P(before)!)) {
      const x = lines.filter((l) => l.id === "finance" || l.id === "tax" || l.id === "partners").sort((p, q) => Math.sign(dNet) * (p.now - p.before) - Math.sign(dNet) * (q.now - q.before))[0];
      if (x) below = { id: x.id, change: x.now - x.before, up: dNet > 0 };
    }
  }

  // ---------------------------------------------------------------- señales
  const signals: Signal[] = [], calm: SignalId[] = [];
  const fin3 = template === "bank" || template === "insurer" || template === "manager";
  const heavy = template === "utility" || template === "reit";
  const say = (id: SignalId, tone: Tone, state: string, value: number, unit: Unit, vars: Record<string, number>, c: Chart | null, prev?: number | null) =>
    signals.push({ id, tone, state, value, unit, vars, chart: c, ...(has(prev) ? { before: prev! } : {}) });
  const ann = (v: number | null) => (v === null ? null : v * span);

  // Ritmo: lo que crece frente a lo que crecía
  {
    const y = views[lens]!.step, prev = lens === "years" ? null : rows[i + y];
    const g0 = lens === "years" ? growthOf(rows[0].totalRevenue, rows[1]?.totalRevenue ?? null) : prev ? growthOf(R0, prev.totalRevenue) : null;
    const yoy = (r: Row) => { const k = rows.indexOf(r); return growthOf(r.totalRevenue, rows[k + y]?.totalRevenue ?? null); };
    if (g0 !== null) {
      // En "years" se compara el último año con la media de los tres; en las demás, este año con el anterior
      const [cur, ref] = lens === "years" ? [g0, g] : [g, g0], d = cur - ref, big = Math.max(4, Math.abs(ref) * 0.25);
      const c = chart("pct", "bar", ["growth", yoy]);
      if (d > big) say("pace", cur > 0 ? "good" : "info", cur > 0 ? "faster" : "less_fall", cur, "pct", { ref }, c, ref);
      else if (d < -big) say("pace", cur < 0 || cur < ref / 2 ? "watch" : "info", cur < 0 ? "falls" : "slower", cur, "pct", { ref }, c, ref);
      else calm.push("pace");
    }
  }
  // Se separó de parte del negocio: los flujos de antes están rehechos, pero el balance de entonces es de la empresa entera
  const redone = before.asFiled! / R0! > 1.06;
  if (redone && (now.totalAssets ?? 0) < (before.totalAssets ?? 0)) say("split", "info", "yes", (before.asFiled! - R0!) / before.asFiled! * 100, "pct", {}, null);
  // Compras de empresas: parte del crecimiento no es propio
  if (!fin3 && has(now.goodwill, before.goodwill) && now.goodwill! - before.goodwill! > 0.08 * R0! * span) {
    say("bought", "info", "yes", now.goodwill! - before.goodwill!, "money", { pct: ((now.goodwill! - before.goodwill!) / (R0! * span)) * 100 }, chart("money", "bar", ["goodwill", (r) => r.goodwill]));
  }
  // Partidas que no se repiten (la misma regla que usan los motores de retorno)
  if (!fin3 && template !== "reit" && lens === "ttm" && !yearly && (ni ?? 0) > 0) {
    const s = recurringTtm(Q.slice(0, 4), allA, template === "utility");
    // La misma cuenta un año antes: si entonces hubo un ingreso puntual, la comparación de hoy engaña (Uber y su crédito fiscal)
    const y = allA.findIndex((p) => Math.abs(gap(Q[0], p) - 365) < 200), s0 = (before.netIncome ?? 0) > 0 && y >= 0 ? recurringTtm(Q.slice(4, 8), allA.slice(y), template === "utility") : 1;
    const c = chart("money", "bar", ["net", (r) => r.netIncome]);
    if (s !== 1) say("oneoff", s < 1 ? "watch" : "info", s < 1 ? (s === 0 ? "all" : "gain") : "loss", Math.abs(ni! * (1 - s)), "money", { net: ni!, own: ni! * s }, c);
    else if (s0 < 1) say("oneoff", "info", "before", before.netIncome! * (1 - s0), "money", { net: before.netIncome!, own: before.netIncome! * s0 }, c);
    else calm.push("oneoff");
  }
  // Gana en su negocio y pierde en total por lo de fuera (inversiones, intereses, impuestos)
  if (!fin3 && template !== "reit" && (now.operatingIncome ?? 0) > 0 && (ni ?? 0) < 0 && (now.pretaxIncome ?? 0) < 0)
    say("oneoff", "watch", "outside", now.operatingIncome! - now.pretaxIncome!, "money", { op: now.operatingIncome!, net: ni!, interest: now.interest ?? 0 }, chart("money", "bar", ["op", (r) => r.operatingIncome], ["net", (r) => r.netIncome]));
  if (template === "cyclical" && annual.length >= 6 && profit && lens !== "quarter") {
    const hist = annual.map(marginOf).filter((v): v is number => v !== null), cur = m;
    if (hist.length >= 6 && cur !== null) {
      const s = [...hist].sort((x, y) => x - y), lo = s[0], hi = s[s.length - 1], mid = s[Math.floor(s.length / 2)], pos = s.filter((v) => v < cur).length / s.length;
      const c: Chart = { unit: "pct", kind: "bar", labels: annual.map((r) => String(r.date).slice(0, 10)).reverse(), series: [{ id: "margin", values: annual.map(marginOf).reverse() }] };
      say("cycle", pos >= 0.8 ? "watch" : "info", pos >= 0.8 ? "high" : pos <= 0.2 ? "low" : "mid", cur, "pct", { mid, lo, hi, n: hist.length }, c, mid);
    }
  }

  if (!fin3) {
    // Caja
    const cashChart = chart("money", "bar", ["net", (r) => r.netIncome], ["fcf", (r) => r.freeCashFlow]);
    const out = fcf === null ? null : ann(fcf);
    if (template === "utility" && has(now.operatingCashFlow, now.capex) && now.capex! > 0) {
      const f = (r: Row) => per(r.operatingCashFlow, r.capex), v = f(now)!;
      say("funding", v >= 100 ? "good" : v >= 60 ? "info" : "watch", v >= 100 ? "full" : "part", v, "pct", { ocf: now.operatingCashFlow!, capex: now.capex! }, chart("money", "bar", ["ocf", (r) => r.operatingCashFlow], ["capex", (r) => r.capex]), f(before));
    } else if (template === "reit") {
      const f = (r: Row) => (has(r.ffo, r.shares) && r.shares! > 0 ? r.ffo! / r.shares! : null), v = f(now), v0 = f(before), gr = growthOf(v, v0, years);
      if (gr !== null) say("ffo", gr >= 3 ? "good" : gr < -3 ? "watch" : "info", gr >= 3 ? "up" : gr < -3 ? "down" : "flat", v!, "usd", { growth: gr, shares: growthOf(now.shares, before.shares, years) ?? 0 }, chart("usd", "bar", ["ffo", f]), v0);
    } else if (has(fcf, ni)) {
      if (fcf! < 0 && now.liquid !== null && (ni! < 0 || template === "early")) {
        const y = now.liquid / -out!;
        if (y > 8 && -fcf! < 0.03 * R!) say("cash", "info", "even", fcf!, "money", { fcf: fcf!, net: ni!, ratio: 0, capex: now.capex ?? 0, da: now.reconciledDepreciation ?? 0, ocf: now.operatingCashFlow ?? 0 }, cashChart);
        else say("burn", y >= 3 ? "info" : y >= 1.5 ? "watch" : "bad", y >= 3 ? "long" : y >= 1.5 ? "mid" : "short", -fcf!, "money", { cash: now.liquid, years: y }, chart("money", "bar", ["fcf", (r) => r.freeCashFlow]), before.freeCashFlow === null ? null : -before.freeCashFlow);
      } else if (ni! > 0) {
        // Invierte más de lo que se desgasta, y eso explica al menos la mitad de lo que falta (en Nvidia no: son cobros pendientes)
        const r = (fcf! / ni!) * 100, extra = has(now.capex, now.reconciledDepreciation) ? now.capex! - now.reconciledDepreciation! : 0, invests = extra > 0 && extra >= 0.5 * (ni! - fcf!);
        const why = invests ? "invest" : (now.operatingCashFlow ?? 0) < ni! ? "working" : "plain";
        const vars = { fcf: fcf!, net: ni!, ratio: r, capex: now.capex ?? 0, da: now.reconciledDepreciation ?? 0, ocf: now.operatingCashFlow ?? 0 };
        if (fcf! < 0) say("cash", "bad", `neg_${why}`, fcf!, "money", vars, cashChart);
        else say("cash", r >= 80 ? "good" : r >= 50 ? "info" : "watch", r >= 160 ? "above" : r >= 80 ? "strong" : `low_${why}`, r, "pct", vars, cashChart, before.netIncome! > 0 && has(before.freeCashFlow) ? (before.freeCashFlow! / before.netIncome!) * 100 : null);
      } else if (fcf! > 0) say("cash", "info", "loss_but_cash", fcf!, "money", { fcf: fcf!, net: ni!, ratio: 0, capex: now.capex ?? 0, da: now.reconciledDepreciation ?? 0, ocf: now.operatingCashFlow ?? 0 }, cashChart);
    }
    // Inversión: solo si pesa y se mueve
    const cx = per(now.capex, R), cx0 = per(before.capex, R0);
    if (template !== "utility" && template !== "reit" && has(cx, cx0) && Math.max(cx!, cx0!) >= 3) {
      const d = cx! - cx0!, c = chart("pct", "bar", ["capex", (r) => per(r.capex, r.totalRevenue)]), times = has(now.reconciledDepreciation) && now.reconciledDepreciation! > 0 ? now.capex! / now.reconciledDepreciation! : 0;
      const move = Math.max(1, cx0! * 0.2);
      if (d > move) say("capex", (now.operatingCashFlow ?? 0) < now.capex! ? "watch" : "info", "up", cx!, "pct", { times, money: now.capex! }, c, cx0);
      else if (d < -move) say("capex", "info", "down", cx!, "pct", { times, money: now.capex! }, c, cx0);
      else calm.push("capex");
    }
    // Circulante, en días
    const days = (r: Row, k: string, base: number | null) => (has(r[k], base) && base! > 0 ? (r[k]! / (base! * span)) * 365 : null);
    const stock = (id: "receivables" | "inventory", k: string, base: (r: Row) => number | null, min: number) => {
      const v = days(now, k, base(now)), v0 = days(before, k, base(before));
      if (!has(v, v0) || (now[k]! < min * R! * span && before[k]! < min * R0! * span)) return;
      if (redone) return;
      const d = v! - v0!, gk = growthOf(now[k], before[k], years), c = race(sales, [id, (r) => r[k]]);
      if (d > Math.max(4, v0! * 0.12)) say(id, "watch", "up", v!, "days", { growth: gk ?? 0, sales: g }, c, v0);
      else if (d < -Math.max(4, v0! * 0.12)) say(id, "good", "down", v!, "days", { growth: gk ?? 0, sales: g }, c, v0);
      else calm.push(id);
    };
    if (template !== "reit" && template !== "utility") {
      stock("receivables", "accountsReceivable", (r) => r.totalRevenue, 0.03);
      stock("inventory", "inventory", (r) => r.cogs, 0.03);
      const adv = per(now.deferredRevenue, R! * span);
      if (!redone && adv !== null && adv >= 6 && (before.deferredRevenue ?? 0) > 0) {
        const ga = growthOf(now.deferredRevenue, before.deferredRevenue, years)!, c = race(sales, ["advances", (r) => r.deferredRevenue]);
        if (ga > g + 5) say("advances", "good", "faster", ga, "pct", { sales: g, money: now.deferredRevenue! }, c);
        else if (ga < g - 8) say("advances", ga < 2 ? "watch" : "info", "slower", ga, "pct", { sales: g, money: now.deferredRevenue! }, c);
        else calm.push("advances");
      }
    }
    // Deuda
    const lev = (r: Row) => (has(r.netDebt, r.ebitda) && r.ebitda! > 0 ? r.netDebt! / (r.ebitda! * span) : null), v = lev(now), v0 = lev(before);
    const netCashChart = chart("money", "bar", ["netCash", (r) => (r.netDebt === null ? null : -r.netDebt)]);
    const [ok, high, over] = template === "reit" ? [5.5, 7.5, 9.5] : template === "utility" ? [4.5, 6, 7.5] : [2, 3.5, 5];
    if (now.netDebt !== null && now.netDebt <= 0) say("debt", "good", "net_cash", -now.netDebt, "money", { debt: now.debt!, cash: now.liquid! }, netCashChart);
    else if (v !== null) {
      const up = v0 !== null && v - v0 > 0.5;
      say("debt", v > over ? "bad" : v > high || (up && v > ok) ? "watch" : v <= ok ? "good" : "info", v > high ? "high" : v <= ok ? "low" : up ? "rising" : "mid", v, "times", { money: now.netDebt! }, chart("times", "line", ["leverage", lev]), v0);
    } else if (now.netDebt !== null && has(now.ebitda) && now.ebitda! <= 0) say("debt", "bad", "no_ebitda", now.netDebt, "money", { money: now.netDebt }, netCashChart);
    const cov = (r: Row) => { const e = template === "reit" ? r.ebitda : r.operatingIncome; return has(e, r.interest) && r.interest! > 0 ? e! / r.interest! : null; }, cv = cov(now);
    if (cv !== null && now.interest! > 0.005 * R! && template !== "early") {
      const [bad, low, fine] = heavy ? [1.5, 2.2, 3] : [1.5, 3, 6];
      if (cv < fine) say("coverage", cv < bad ? "bad" : cv < low ? "watch" : "info", cv < 1 ? "none" : cv < low ? "low" : "mid", cv, "times", { interest: now.interest! }, chart("times", "line", ["coverage", cov]), cov(before));
      else calm.push("coverage");
    }
    // Rentabilidad de lo invertido
    if (!heavy && template !== "early" && lens !== "quarter") {
      const f = (r: Row) => {
        if (!has(r.operatingIncome, r.stockholdersEquity) || r.stockholdersEquity! <= 0) return null;
        const cap = r.stockholdersEquity! + (r.minorityInterest ?? 0) + Math.max(0, r.netDebt ?? 0), t = has(r.taxProvision, r.pretaxIncome) && r.pretaxIncome! > 0 ? Math.min(0.3, Math.max(0.1, r.taxProvision! / r.pretaxIncome!)) : 0.21;
        return cap > 0.05 * r.totalRevenue! ? (r.operatingIncome! * (1 - t)) / cap * 100 : null;
      };
      const x = f(now), x0 = f(before);
      if (x !== null && x < 150) say("roic", x >= 15 ? "good" : x >= 8 ? "info" : "watch", x >= 15 ? "high" : x >= 8 ? "mid" : x > 0 ? "low" : "neg", x, "pct", {}, chart("pct", "line", ["roic", f]), x0);
    }
  } else {
    // Financieras
    const equity = (r: Row) => (r.stockholdersEquity ?? 0) > 0 ? r.stockholdersEquity : null;
    const roe = (r: Row) => { const v = per(r.netIncome, equity(r)); return v === null ? null : v * span; }, v = roe(now);
    if (v !== null) say("roe", v >= 12 ? "good" : v >= 8 ? "info" : "watch", v >= 12 ? "high" : v >= 8 ? "mid" : v > 0 ? "low" : "neg", v, "pct", {}, chart("pct", "line", ["roe", roe]), roe(before));
    if (template === "bank") {
      const eff = (r: Row) => per(r.nonInterestExpense, r.totalRevenue), e = eff(now), e0 = eff(before);
      if (has(e, e0)) say("efficiency", e! - e0! > 2 ? "watch" : e! <= 57 || e! - e0! < -2 ? "good" : e! > 68 ? "watch" : "info", e! - e0! > 1 ? "worse" : e! - e0! < -1 ? "better" : "same", e!, "pct", {}, chart("pct", "line", ["efficiency", eff]), e0);
      const pv = (r: Row) => per(r.creditLossProvision, r.totalRevenue), p = pv(now), p0 = pv(before);
      if (has(p, p0) && Math.max(p!, p0!) >= 2) {
        const d = p! - p0!, st = d > Math.max(1, p0! * 0.2) ? "up" : d < -Math.max(1, p0! * 0.2) ? "down" : "same";
        if (st === "same") calm.push("provisions");
        else say("provisions", st === "up" ? "watch" : "good", st, now.creditLossProvision!, "money", { share: p!, shareBefore: p0! }, chart("money", "bar", ["provision", (r) => r.creditLossProvision]), before.creditLossProvision);
      }
      if (has(now.deposits, before.deposits) && now.deposits! > 0) {
        const gd = growthOf(now.deposits, before.deposits, years)!, gl = growthOf(now.netLoans, before.netLoans, years), ld = per(now.netLoans, now.deposits);
        if (gl !== null && ld !== null) say("deposits", ld > 100 && gl > gd + 3 ? "watch" : gd < -2 ? "watch" : gl > 3 && gd > 0 ? "good" : "info", gd < -2 ? "falling" : gl > gd + 3 ? "loans_faster" : gl > 1 ? "growing" : "flat", gd, "pct", { loans: gl, ld }, race(["loans", (r) => r.netLoans], ["deposits", (r) => r.deposits]));
      }
    }
    if (template === "insurer" && has(now.policyBenefits, before.policyBenefits)) {
      const base = has(now.premiumsEarned, before.premiumsEarned) && now.premiumsEarned! > 0.3 * R! ? "premiumsEarned" : "totalRevenue";
      const f = (r: Row) => per(r.policyBenefits, r[base]), c = f(now), c0 = f(before);
      if (has(c, c0)) { const d = c! - c0!; say("claims", d > 2 ? "watch" : d < -2 ? "good" : "info", d > 2 ? "up" : d < -2 ? "down" : "same", c!, "pct", { base: base === "premiumsEarned" ? 1 : 0 }, chart("pct", "line", ["claims", f]), c0); }
    }
    const cap = (r: Row) => per(equity(r), r.totalAssets), k = cap(now), k0 = cap(before);
    if (has(k, k0) && template !== "manager") {
      const d = k! - k0!, big = Math.max(0.7, k0! * 0.1);
      if (Math.abs(d) > big) say("capital", d > 0 ? "good" : "watch", d > 0 ? "up" : "down", k!, "pct", {}, chart("pct", "line", ["capital", cap]), k0);
      else calm.push("capital");
    }
  }

  // Accionistas
  {
    const ds = growthOf(now.shares, before.shares, years);
    if (ds !== null && Math.abs(ds) < 60) {
      const c = chart("index", "line", ["shares", (r) => { const b = past.find((p) => (p.shares ?? 0) > 0)?.shares; return has(r.shares, b) ? (r.shares! / b!) * 100 : null; }]);
      if (ds <= -0.8) say("shares", "good", "fewer", ds, "pct", {}, c);
      else if (ds >= 1.5) say("shares", template === "reit" ? "info" : ds >= 3 ? "watch" : "info", "more", ds, "pct", {}, c);
      else calm.push("shares");
    }
    const sb = per(now.stockBasedCompensation, R);
    if (!fin3 && template !== "reit" && sb !== null && sb >= 4) {
      say("sbc", sb >= 10 ? "watch" : "info", (fcf ?? 0) > 0 ? "cash" : "plain", sb, "pct", { money: now.stockBasedCompensation!, ofFcf: (fcf ?? 0) > 0 ? (now.stockBasedCompensation! / fcf!) * 100 : 0 }, chart("pct", "bar", ["sbc", (r) => per(r.stockBasedCompensation, r.totalRevenue)]), per(before.stockBasedCompensation, R0));
    }
    const div = Math.abs(now.cashDividendsPaid ?? 0), buy = Math.abs(now.repurchaseOfCapitalStock ?? 0), given = template === "reit" ? div : div + buy;
    const source = fin3 ? ni : template === "reit" ? now.ffo : fcf;
    if (lens !== "quarter" && given > 0.005 * R! && source !== null) {
      const used = source > 0 ? (given / source) * 100 : 0, vars = { div, buy, given, source };
      const c = chart("money", "bar", ["given", (r) => { const d = Math.abs(r.cashDividendsPaid ?? 0) + (template === "reit" ? 0 : Math.abs(r.repurchaseOfCapitalStock ?? 0)); return d || null; }], [fin3 ? "net" : template === "reit" ? "ffo" : "fcf", (r) => (fin3 ? r.netIncome : template === "reit" ? r.ffo : r.freeCashFlow)]);
      if (source <= 0) say("payout", template === "utility" ? "info" : "watch", template === "utility" ? "utility" : "no_source", given, "money", vars, c);
      else say("payout", used > 110 ? (template === "utility" ? "info" : "watch") : "good", used > 110 ? "more" : "covered", used, "pct", vars, c);
    }
  }

  const money = (f: (r: Row) => number | null, id: string) => chart("money", "bar", [id, f]);
  return {
    template, lens, lenses, yearly, from: String(before.date).slice(0, 10), to: String(now.date).slice(0, 10), years,
    revenue: { now: R!, before: R0!, growth: g, chart: money((r) => r.totalRevenue, "revenue") },
    margin: profit && has(m, m0) ? { id: profit, now: m!, before: m0!, chart: chart("pct", "line", ["margin", marginOf]) } : null,
    net: { now: ni ?? 0, before: before.netIncome ?? 0, growth: growthOf(ni, before.netIncome, years), chart: money((r) => r.netIncome, "net") },
    fcf: !fin3 && fcf !== null ? { now: fcf, before: before.freeCashFlow, growth: growthOf(fcf, before.freeCashFlow, years), chart: money((r) => r.freeCashFlow, "fcf") } : null,
    headline, driver, below, lines, signals, calm,
  };
}
