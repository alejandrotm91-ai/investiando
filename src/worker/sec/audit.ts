// Auditor de las cuentas (AGENTS.md §18): reglas que toda cuenta debe cumplir, pasadas a cada empresa al recargarla.
// Cálculo puro: recibe lo que se va a guardar y las cifras originales de la SEC de las que sale. Devuelve códigos y
// cifras, nunca frases (los textos están en src/components/admin/auditText.ts).
//
// Una cifra rara no siempre es un error: un gasto puntual de verdad baja también el resultado operativo, unos intereses
// que se disparan siguen altos al trimestre siguiente y un ejercicio rehecho tras una separación no suma sus trimestres
// de antes. Esos casos no salen.

import { conceptTags, type CompanyFacts, type SecPeriod } from "./normalize";

export type AuditRule =
  | "sign" // cifra negativa en un gasto o un activo, o inversión en positivo
  | "sum" // los cuatro trimestres no suman el ejercicio
  | "q4" // cuarto trimestre disparatado frente a los otros tres
  | "parts" // la cifra es menor que las partes que la empresa publica por separado
  | "partial" // se usa una etiqueta que es solo una parte: otra del mismo concepto da mucho más
  | "balance" // activo ≠ pasivo + patrimonio
  | "debt" // la deuda pasa del pasivo total o da un salto que el pasivo no da
  | "gross" // ventas − coste ≠ beneficio bruto
  | "eps" // BPA × acciones ≠ beneficio
  | "cash" // los tres flujos de caja no dan la variación de caja
  | "hole" // falta en un periodo y está en el anterior y en el siguiente
  | "missing" // falta en el último trimestre una cifra básica
  | "quarter" // falta un trimestre entero
  | "stale" // el último trimestre es demasiado antiguo
  | "yahoo"; // las ventas de hace un año no coinciden con las que da Yahoo

export interface AuditIssue {
  rule: AuditRule;
  field: string;
  /** Periodos afectados, del más reciente al más antiguo ("2025" un ejercicio, "2025-09-30" un trimestre). */
  periods: string[];
  /** Cifra guardada y la que se esperaba, en el periodo más reciente. */
  got: number | null;
  want: number | null;
  /** 3 = cifra imposible en los dos últimos años; 2 = imposible, más antigua; 1 = dudosa. */
  level: 1 | 2 | 3;
}

/** Ventas publicadas hace un año según Yahoo (tabla analyst_estimates), con el cierre del periodo al que corresponden. */
export interface OutsideRevenue { kind: "annual" | "quarterly"; end: string; revenue: number }

/** Saca de una foto de previsiones de Yahoo (estimates.ts) las ventas publicadas hace un año: ejercicio en curso y dos trimestres. */
export function outsideRevenue(data: string): OutsideRevenue[] {
  let snap: any;
  try { snap = JSON.parse(data); } catch { return []; }
  const one = (kind: OutsideRevenue["kind"], row: any): OutsideRevenue[] => {
    const ago = row?.rev?.c === "USD" ? row.rev.v?.[4] : null;
    if (typeof ago !== "number" || !(ago > 0) || !/^\d{4}-\d\d-\d\d$/.test(row.end)) return [];
    return [{ kind, end: new Date((at(row.end) - 365) * DAY).toISOString().slice(0, 10), revenue: ago }];
  };
  // El segundo ejercicio no vale: su "hace un año" es la previsión del que está en curso
  return [...one("annual", snap?.y?.[0]), ...one("quarterly", snap?.q?.[0]), ...one("quarterly", snap?.q?.[1])];
}

export interface AuditInput {
  annual: SecPeriod[];
  quarterly: SecPeriod[];
  facts?: CompanyFacts["facts"];
  /** La inversión que publica es compras − ventas (Hertz): en positivo es un trimestre en que vendió más. */
  netCapex?: boolean;
  outside?: OutsideRevenue[];
  today: string;
}

// Lo que reciben los modelos: 6 ejercicios y 14 trimestres. Lo anterior solo se ve en las tablas
const YEARS = 6, QUARTERS = 14;
const DAY = 86400000;
const at = (d: string) => Date.parse(`${d}T00:00:00Z`) / DAY;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

const POSITIVE = ["costOfRevenue", "researchAndDevelopment", "sellingGeneralAndAdministration", "interestExpense", "reconciledDepreciation", "dilutedAverageShares", "totalAssets", "accountsReceivable", "inventory", "totalDebt"];
const FLOWS = ["totalRevenue", "costOfRevenue", "operatingIncome", "netIncome", "operatingCashFlow", "capitalExpenditure", "reconciledDepreciation", "stockBasedCompensation", "researchAndDevelopment", "sellingGeneralAndAdministration", "interestExpense", "taxProvision"];
// Partidas que no dan saltos: ventas y gastos corrientes
const STEADY = ["totalRevenue", "costOfRevenue", "reconciledDepreciation", "stockBasedCompensation", "researchAndDevelopment", "sellingGeneralAndAdministration", "interestExpense"];
// Gastos e inversiones: su acumulado solo puede crecer durante el ejercicio
const GROWING = new Set(["costOfRevenue", "capitalExpenditure", "reconciledDepreciation", "stockBasedCompensation", "researchAndDevelopment", "sellingGeneralAndAdministration", "interestExpense"]);
const HOLES = ["totalRevenue", "netIncome", "operatingCashFlow", "capitalExpenditure", "reconciledDepreciation", "dilutedEPS", "dilutedAverageShares", "totalAssets", "stockholdersEquity", "totalDebt", "cashAndCashEquivalents", "operatingIncome"];
const BASIC = ["reconciledDepreciation", "costOfRevenue", "netIncome", "operatingCashFlow", "dilutedEPS", "totalAssets", "stockholdersEquity"];

export function auditStatements({ annual, quarterly, facts, netCapex, outside, today }: AuditInput): AuditIssue[] {
  const byDate = (a: SecPeriod, b: SecPeriod) => (a.date < b.date ? -1 : 1);
  const A = [...annual].sort(byDate), Q = [...quarterly].sort(byDate);
  const found = new Map<string, AuditIssue & { when: string }>();
  const fromA = A[Math.max(0, A.length - YEARS)]?.date ?? "9", fromQ = Q[Math.max(0, Q.length - QUARTERS)]?.date ?? "9";
  const recent = new Date((at(today) - 730) * DAY).toISOString().slice(0, 10);

  const firstFiled = [...A, ...Q].reduce((m, p) => (p.filed && p.filed < m ? p.filed : m), "9999-12-31");

  const add = (rule: AuditRule, p: SecPeriod, field: string, got: number | null, want: number | null, sure = true) => {
    if (p.date < (p.periodType === "annual" ? fromA : fromQ)) return;
    const name = p.periodType === "annual" ? String(p.fiscalYear) : p.date, k = `${rule}|${field}`;
    const level: 1 | 2 | 3 = !sure ? 1 : p.date >= recent ? 3 : 2, old = found.get(k);
    if (!old) { found.set(k, { rule, field, periods: [name], got, want, level, when: p.date }); return; }
    if (!old.periods.includes(name)) old.periods.push(name);
    if (level > old.level) old.level = level;
    if (p.date > old.when) Object.assign(old, { got, want, when: p.date });
  };

  // ---- cifras originales de la SEC
  const gaap = facts?.["us-gaap"];
  /** Todas las cifras publicadas de una etiqueta para un periodo. */
  const published = (tag: string, p: SecPeriod): number[] =>
    (gaap?.[tag]?.units?.USD ?? []).filter((f) => f.start === p.startDate && f.end === p.date && f.form.startsWith("10-")).map((f) => f.val);
  const latest = (tag: string, p: SecPeriod): number | null => {
    let best: { val: number; filed: string } | undefined;
    for (const f of gaap?.[tag]?.units?.USD ?? []) if (f.start === p.startDate && f.end === p.date && f.form.startsWith("10-") && (!best || f.filed >= best.filed)) best = f;
    return best ? best.val : null;
  };
  /** ¿Rehízo la empresa esta partida del ejercicio en un informe posterior? (separación de un negocio, cambio contable) */
  const restated = (p: SecPeriod, field: string) =>
    conceptTags(field).some((tag) => { const v = published(tag, p); return v.length > 1 && Math.max(...v) - Math.min(...v) > 0.03 * Math.max(...v.map(Math.abs)); });

  // ---- rarezas que están así en los informes de la empresa (revisadas una a una en enero de 2027)
  const filings = (field: string) => conceptTags(field).flatMap((tag) => (gaap?.[tag]?.units?.USD ?? []).filter((f) => f.start && f.form.startsWith("10-")).map((f) => ({ ...f, tag })));
  /** El acumulado de la propia empresa baja de un trimestre al siguiente (Roivant: inversión de 11,9 M$ en seis meses y 7 en nueve). */
  const backwards = (field: string, a: SecPeriod) => {
    const byTag = new Map<string, Map<string, { val: number; filed: string }>>();
    for (const f of filings(field)) if (f.start === a.startDate && f.end < a.date) {
      const m = byTag.get(f.tag) ?? new Map(); byTag.set(f.tag, m);
      if (!m.has(f.end) || m.get(f.end)!.filed <= f.filed) m.set(f.end, f);
    }
    return [...byTag.values()].some((m) => { const v = [...m].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map((x) => Math.abs(x[1].val)); return v.some((x, i) => i > 0 && x < 0.95 * v[i - 1]); });
  };
  /** Cuarto trimestre negativo de verdad: nueve meses que la empresa repitió igual un año después y que pasan del ejercicio (MPT). */
  const confirmed = (field: string, a: SecPeriod, before: SecPeriod, q4: number) => {
    const all = filings(field).filter((f) => f.start === a.startDate), year = all.filter((f) => f.end === a.date);
    return all.some((f) => f.end === before.date && year.some((y) => y.tag === f.tag && f.filed > y.filed && Math.abs(y.val - f.val - q4) <= 0.02 * Math.abs(q4))
      && all.some((g) => g.tag === f.tag && g.end === f.end && g.accn !== f.accn && g.val === f.val));
  };
  /** Solo lo publica en un acumulado de más de un trimestre que no se puede partir (FedEx: junio a septiembre de 2026), o el año lleva un cambio de ejercicio (Ferguson: el 10-KT no da el flujo de caja de agosto a diciembre de 2024). */
  const unpublished = (field: string, p: SecPeriod) => {
    const all = filings(field);
    return !all.some((f) => f.end === p.date && at(f.end) - at(f.start!) < 105) && (all.some((f) => f.end === p.date && at(f.end) - at(f.start!) < 130) || all.some((f) => f.form === "10-KT" && at(f.end) >= at(p.date) - 5 && at(f.end) - at(p.date) < 370));
  };
  /** Extranjera que no dio ese trimestre en su momento: solo se conoce como comparativo de un año después (Bitdeer, 2025). */
  const lateOnly = (p: SecPeriod) => p.form.startsWith("6-K") && !filings("netIncome").some((f) => f.end === p.date && at(f.filed) - at(p.date) < 130);
  /** Papel comercial emitido o devuelto entre los dos balances (ADP, 4.770 M$ a cierre de junio de 2025). */
  const paper = (p: SecPeriod) => { let best: { val: number; filed: string } | undefined; for (const f of gaap?.CommercialPaper?.units?.USD ?? []) if (f.end === p.date && (!best || f.filed >= best.filed)) best = f; return best?.val ?? null; };

  // ---- ejercicio frente a sus cuatro trimestres
  A.forEach((a) => {
    const q = Q.filter((x) => at(x.date) <= at(a.date) + 6 && at(x.date) > at(a.date) - 330);
    if (q.length !== 4) return;
    const rev = Math.abs(num(a.totalRevenue) ?? 0);
    const moved = (f: string) => q.some((x) => x.estimated?.includes(f)) || restated(a, f) || restated(a, "totalRevenue");
    for (const f of FLOWS) {
      const y = num(a[f]), v = q.map((x) => num(x[f]));
      if (y === null || v.some((x) => x === null)) continue;
      const total = (v as number[]).reduce((s, x) => s + x, 0);
      if (Math.abs(total - y) > 0.05 * Math.max(Math.abs(y), rev * 0.01) && !moved(f)) add("sum", a, f, total, y, Math.abs(total - y) > rev * 0.002 && !(GROWING.has(f) && backwards(f, a))); // 2 M$ de amortizaciones en Palantir no cambian nada
    }
    const last = q[3], op = q.map((x) => num(x.operatingIncome) ?? num(x.pretaxIncome));
    for (const f of STEADY) {
      const v = q.map((x) => num(x[f]));
      if (v.some((x) => x === null)) continue;
      const n = v as number[], mid = median(n.slice(0, 3).map(Math.abs)), q4 = n[3];
      if (!(mid > 0) || Math.max(mid, Math.abs(q4)) < rev * 0.01) continue;
      if (q4 <= 0) { if (confirmed(f, a, q[2], q4)) continue; if (f === "totalRevenue" || mid > rev * 0.0025) add("q4", last, f, q4, mid); continue; }
      if (q4 < 2.5 * mid) continue;
      // Un salto de verdad: sigue alto después o ya venía subiendo; o un gasto puntual, que se lleva el resultado operativo
      const sbc = q.map((x) => num(x.stockBasedCompensation));
      // Un paquete de acciones a directivos (Welltower, T4 2025: 1.500 M$) sube a la vez los gastos generales
      if (f !== "stockBasedCompensation" && sbc.every((x) => x !== null) && sbc[3]! - median(sbc.slice(0, 3) as number[]) > 0.6 * (q4 - mid)) continue;
      const next = num(Q[Q.indexOf(last) + 1]?.[f]);
      if ((next !== null && next > 0.6 * q4) || n[2] > 0.55 * q4) continue;
      const opMid = op.slice(0, 3).every((x) => x !== null) ? median(op.slice(0, 3) as number[]) : null;
      if (f !== "totalRevenue" && f !== "interestExpense" && opMid !== null && op[3] !== null && opMid - op[3] > 0.4 * (q4 - mid)) continue;
      add("q4", last, f, q4, mid, last.derived?.includes(f) && f !== "stockBasedCompensation");
    }
  });

  // ---- cada periodo por separado
  for (const list of [A, Q]) list.forEach((p, i) => {
    const v = (k: string) => num(p[k]);
    const rev = v("totalRevenue"), assets = v("totalAssets");
    const small = (rev ?? assets ?? 0) * 0.002; // por debajo no cambia nada
    for (const f of POSITIVE) if (v(f) !== null && v(f)! < 0 && Math.abs(v(f)!) > small) add("sign", p, f, v(f), Math.abs(v(f)!));
    if (!netCapex && v("capitalExpenditure") !== null && v("capitalExpenditure")! > small) add("sign", p, "capitalExpenditure", v("capitalExpenditure"), -v("capitalExpenditure")!);
    const le = v("liabilitiesAndEquity");
    if (assets && le !== null && Math.abs(assets - le) > 0.01 * assets) add("balance", p, "totalAssets", assets, le);
    // Deuda: es parte del pasivo, así que no puede ser mayor ni caer a la mitad sin que el pasivo se mueva (Oracle, noviembre de
    // 2026: 10.000 M$ de una emisión en lugar de 134.900). En bancos el pasivo son los depósitos y no dice nada
    const debt = v("totalDebt"), owed = v("totalLiabilitiesNetMinorityInterest"), before = i > 0 ? list[i - 1] : null;
    if (debt !== null && owed && debt > owed * 1.02) add("debt", p, "totalDebt", debt, owed);
    else if (debt !== null && owed && assets && before && v("deposits") === null) {
      const was = num(before.totalDebt), wasOwed = num(before.totalLiabilitiesNetMinorityInterest), jump = was === null ? 0 : Math.abs(debt - was);
      if (was !== null && wasOwed !== null && jump > 0.05 * assets && Math.min(debt, was) < 0.6 * Math.max(debt, was) && Math.abs(owed - wasOwed) < 0.5 * jump && !(Math.abs((paper(p) ?? 0) - (paper(before) ?? 0)) > 0.7 * jump)) add("debt", p, "totalDebt", debt, was, jump > 0.1 * assets);
    }
    const gross = v("grossProfit"), cost = v("costOfRevenue");
    // Impuestos especiales (tabaco) y amortizaciones van entre medias en algunas cuentas: solo si el bruto no es creíble
    if (rev && rev > 0 && gross !== null && cost !== null && Math.abs(rev - cost - gross) > 0.03 * rev) add("gross", p, "grossProfit", gross, rev - cost, cost < 0 || gross > rev || Math.abs(rev - cost - gross) > 0.3 * rev);
    const ni = v("netIncomeCommonStockholders") ?? v("netIncome"), eps = v("dilutedEPS"), sh = v("dilutedAverageShares");
    if (ni !== null && eps !== null && sh && sh > 0) {
      const made = eps * sh, gap = Math.abs(made - ni);
      // Con participaciones canjeables (Restaurant Brands) el BPA diluido va sobre el beneficio con minoritarios
      const all = latest("ProfitLoss", p), diluted = latest("NetIncomeLossAvailableToCommonStockholdersDiluted", p);
      const fits = (x: number | null) => x !== null && Math.abs(made - x) <= Math.max(Math.abs(x) * 0.05, sh * 0.01);
      // Convertibles que solo diluyen el beneficio (Okta, ejercicio 2025: 0,16 básico y 0,06 diluido): el básico cuadra
      const basic = v("basicEPS"), bsh = v("basicAverageShares");
      const convertible = basic !== null && bsh !== null && basic > 0 && eps > 0 && eps < basic && eps > 0.25 * basic && Math.abs(basic * bsh - ni) <= Math.max(Math.abs(ni) * 0.05, bsh * 0.006);
      if (!convertible && gap > Math.max(Math.abs(ni) * 0.12, sh * 0.02, (rev ?? 0) * 0.005) && !fits(all) && !fits(diluted) && !fits(v("netIncome"))) add("eps", p, "dilutedEPS", eps, ni / sh, Math.abs(made) > 2 * Math.abs(ni) || Math.abs(ni) > 2 * Math.abs(made));
    }
    const [o, inv, fin, d] = ["operatingCashFlow", "investingCashFlow", "financingCashFlow", "changesInCash"].map(v);
    if (o !== null && inv !== null && fin !== null && d !== null) {
      const s = o + inv + fin;
      if (Math.abs(s - d) > Math.max((rev ?? 0) * 0.05, (assets ?? 0) * 0.02)) add("cash", p, "changesInCash", d, s, false);
    }
    // Antes de su primer informe, una empresa recién llegada a la bolsa solo tiene lo que dio de comparativo
    if (i > 0 && i < list.length - 1 && p.date > firstFiled) for (const f of HOLES) if (v(f) === null && num(list[i - 1][f]) !== null && num(list[i + 1][f]) !== null && Math.max(Math.abs(num(list[i - 1][f])!), Math.abs(num(list[i + 1][f])!)) > (f === "dilutedEPS" ? 0 : small * 0.5)) add("hole", p, f, null, num(list[i - 1][f]), f !== "totalDebt" && !unpublished(f, p) && !lateOnly(p) && !(f === "capitalExpenditure" && v("deposits") !== null) && !(f === "dilutedAverageShares" && v("dilutedEPS") !== null));

    // ---- frente a lo que publicó la empresa
    if (!gaap) return;
    const da = v("reconciledDepreciation"), dep = latest("Depreciation", p), amort = latest("AmortizationOfIntangibleAssets", p);
    if (da !== null && !p.estimated?.includes("reconciledDepreciation") && dep !== null && amort !== null && dep > 0 && amort > 0 && da < 0.97 * (dep + amort) && dep + amort - da > small) add("parts", p, "reconciledDepreciation", da, dep + amort);
    if (p.periodType === "annual") for (const f of ["researchAndDevelopment", "sellingGeneralAndAdministration", "costOfRevenue"]) {
      const cur = v(f);
      if (cur === null) continue;
      const top = Math.max(...conceptTags(f).map((tag) => latest(tag, p) ?? 0));
      if (top > 2 * Math.abs(cur) && top - Math.abs(cur) > (rev ?? 0) * 0.01) add("partial", p, f, cur, top);
    }
  });

  // ---- serie completa
  const last = Q[Q.length - 1];
  if (last) {
    for (const f of BASIC) if (num(last[f]) === null && Q.length > 1 && num(Q[Q.length - 2][f]) !== null) add("missing", last, f, null, num(Q[Q.length - 2][f]), !unpublished(f, last));
    for (let i = Math.max(1, Q.length - 12); i < Q.length; i++) {
      const gap = at(Q[i].date) - at(Q[i - 1].date);
      if (gap > 130 && at(Q[i].date) - 60 > at(firstFiled)) add("quarter", Q[i], "period", gap, 91, i >= Q.length - 6);
    }
    const age = at(today) - at(last.date);
    if (age > 150) add("stale", last, "period", age, 135);
  }

  // ---- ventas de hace un año según Yahoo
  for (const x of outside ?? []) {
    const p = (x.kind === "annual" ? A : Q).find((z) => Math.abs(at(z.date) - at(x.end)) <= 12), r = p ? num(p.totalRevenue) : null;
    if (!p || r === null || !(x.revenue > 0) || Math.abs(r / x.revenue - 1) <= 0.05) continue;
    // Yahoo da lo que se publicó entonces: si aquí está llevado al negocio de hoy, la diferencia es la parte que se separó
    const asFiled = num(p.totalRevenueAsFiled);
    if (p.estimated?.includes("totalRevenue") || (asFiled !== null && Math.abs(asFiled / x.revenue - 1) <= 0.05) || published("Revenues", p).some((y) => Math.abs(y / x.revenue - 1) <= 0.03)) continue;
    add("yahoo", p, "totalRevenue", r, x.revenue, false);
  }

  // Lo mismo contado dos veces: una partida cuyo trimestre es imposible tampoco suma ni cuadra
  const out = [...found.values()].filter((x) => !(x.rule === "q4" && (found.has(`parts|${x.field}`) || found.has(`partial|${x.field}`) || found.has(`sign|${x.field}`))));
  return out.sort((a, b) => b.level - a.level || (a.when < b.when ? 1 : -1)).map(({ when: _, ...x }) => ({ ...x, periods: x.periods.sort().reverse() }));
}
