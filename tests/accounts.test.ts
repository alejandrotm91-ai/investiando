// Pruebas de las cuentas de la SEC (npm test): cada error corregido en normalize.ts queda aquí con la cifra buena, para
// que un cambio posterior no lo reviva. Las cuentas originales están en tests/fixtures (scripts/add-accounts-fixture.mjs).
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeCompanyFacts, type CompanyFacts } from "../src/worker/sec/normalize";
import { auditStatements, outsideRevenue } from "../src/worker/sec/audit";
import { alignPeriods, annualFactsFromForeign, factsFrom6K, fillYears, gaapSwitch, replacedBySwitch, statementsExcerpt, validateExtraction } from "../src/worker/sec/foreignCore";

const TODAY = "2026-12-31"; // fecha de las cuentas guardadas
const load = (t: string): CompanyFacts => JSON.parse(gunzipSync(readFileSync(`tests/fixtures/${t}.json.gz`)).toString());
const done = new Map<string, any>();
const statements = (t: string) => done.get(t) ?? done.set(t, normalizeCompanyFacts(load(t))).get(t);

// Empresa, partida, periodo (A 2025-12 = ejercicio cerrado ese mes; Q = trimestre) y cifra correcta en millones (o BPA tal cual)
const FIGURES: [ticker: string, field: string, period: string, value: number, why: string][] = [
  ["JNJ", "researchAndDevelopment", "A 2025-12", 14665, "etiqueta del año distinta de la de los trimestres"],
  ["JNJ", "researchAndDevelopment", "Q 2025-12", 4252, "T4 de I+D"],
  ["DIS", "interestExpense", "A 2026-10", 1906, "intereses publicados en negativo"],
  ["DIS", "interestExpense", "Q 2026-10", 527, "T4 de intereses"],
  ["MET", "interestExpense", "Q 2025-12", 263, "T4 de intereses"],
  ["ITW", "costOfRevenue", "A 2025-12", 8969, "coste sin una parte"],
  ["CNC", "costOfRevenue", "A 2025-12", 180568, "coste parcial, rehecho con el beneficio bruto"],
  ["AMAT", "sellingGeneralAndAdministration", "Q 2025-10", 455, "los 10-Q separan comercial y administración"],
  ["ABBV", "reconciledDepreciation", "A 2025-12", 8139, "faltaban los intangibles comprados"],
  ["SPGI", "reconciledDepreciation", "A 2025-12", 1179, "faltaban los intangibles comprados"],
  ["DHR", "reconciledDepreciation", "Q 2025-12", 623, "T4 con los intangibles de todo el año"],
  ["IBM", "reconciledDepreciation", "Q 2025-12", 1296, "T4 de amortizaciones"],
  ["CRM", "reconciledDepreciation", "A 2026-01", 3631, "etiqueta de una nota en lugar del total"],
  ["WAT", "reconciledDepreciation", "Q 2026-10", 300, "una compra grande multiplica las amortizaciones"],
  ["FERG", "reconciledDepreciation", "A 2025-12", 379, "año natural tras cambiar el cierre del ejercicio"],
  ["PM", "capitalExpenditure", "Q 2025-12", -444, "T4 de inversión"],
  ["TMUS", "capitalExpenditure", "A 2025-12", -12523, "software aparte en los 10-Q"],
  ["INTU", "capitalExpenditure", "Q 2026-07", -73, "software solo en el ejercicio"],
  ["GD", "totalAssets", "A 2025-12", 57249, "activo distinto de pasivo más patrimonio"],
  ["GOOGL", "dilutedEPS", "Q 2025-12", 2.8177, "el BPA del T4 no se publica"],
  ["AJG", "dilutedEPS", "Q 2023-12", -0.1466, "BPA del T4 con pérdidas"],
  ["TTWO", "dilutedEPS", "Q 2026-03", -0.3213, "BPA del T4 con pérdidas"],
  ["TEVA", "totalRevenue", "Q 2025-12", 4711, "el T4 restaba dos etiquetas distintas"],
  ["HON", "totalRevenue", "Q 2025-12", 5187, "trimestres rehechos tras separarse Aerospace"],
  ["SPGI", "totalRevenue", "Q 2025-12", 3469, "trimestres rehechos tras separarse Mobility"],
  ["MCD", "dilutedAverageShares", "Q 2025-12", 714, "acciones publicadas en miles"],
  ["BE", "dilutedEPS", "Q 2024-09", -0.06, "BPA publicado como −60"],
  ["FIX", "totalRevenue", "A 2025-12", 9102, "un 10-Q con las fechas del año entero"],
  ["ORCL", "totalDebt", "Q 2026-11", 134851, "se tomaba el importe de una sola emisión de bonos"],
  ["ORCL", "totalDebt", "A 2026-05", 129541, "deuda del ejercicio, igual que la que publica"],
  ["LITE", "totalDebt", "Q 2026-09", 1400, "la parte a corto, contada dos veces"],
  ["ONDS", "dilutedEPS", "Q 2025-12", -0.2719, "acciones del 10-K en miles, en una empresa que multiplica las suyas (salía −455)"],
  ["ONDS", "dilutedAverageShares", "A 2025-12", 221.769, "acciones del 10-K en miles"],
  ["LBTYA", "dilutedEPS", "Q 2026-06", -1.07, "con pérdidas solo publica el BPA básico"],
  ["EBAY", "reconciledDepreciation", "Q 2025-12", 115, "nueve meses rehechos después del 10-K"],
  ["LEN", "totalAssets", "Q 2026-08", 33378, "activo sin etiquetar: pasivo + patrimonio"],
  ["SHAZ", "dilutedAverageShares", "Q 2025-06", 9.703, "acciones corregidas en un 10-Q/A, iguales a las del T3"],
  ["SHAZ", "dilutedEPS", "Q 2025-03", -0.1474, "el 10-Q/A del semestre corrige también el T1"],
  ["COHR", "reconciledDepreciation", "A 2023-06", 682, "la misma cifra publicada también multiplicada por mil"],
  ["COHR", "reconciledDepreciation", "Q 2026-09", 147, "intangibles con otra etiqueta"],
  ["PSA", "operatingIncome", "A 2025-12", 1932, "el 10-K no etiqueta el resultado operativo"],
  ["MPLX", "reconciledDepreciation", "A 2025-12", 1351, "amortizaciones solo dentro de los costes"],
  ["HD", "reconciledDepreciation", "A 2026-02", 4059, "faltaba la depreciación que va en el coste de ventas"],
  ["HD", "reconciledDepreciation", "Q 2024-04", 827, "T1 que sale del semestre menos el T2"],
  ["URI", "reconciledDepreciation", "A 2025-12", 3108, "faltaba la depreciación de la flota de alquiler"],
  ["HTZ", "reconciledDepreciation", "A 2025-12", 2044, "faltaba la depreciación de los coches"],
  ["HTZ", "totalDebt", "A 2025-12", 17054, "deuda con una etiqueta que incluye arrendamientos"],
  ["KO", "totalRevenue", "A 2025-12", 47941, "control"],
  ["MSFT", "totalRevenue", "A 2026-06", 331839, "control"],
];
for (const [t, field, period, value, why] of FIGURES) test(`${t} ${field} ${period} = ${value} (${why})`, () => {
  const [kind, end] = period.split(" "), s = statements(t);
  const p = (kind === "A" ? s.annual : s.quarterly).find((x: any) => String(x.date).startsWith(end));
  assert.ok(p, `no hay ${period}`);
  const got = field === "dilutedEPS" ? p[field] : p[field] / 1e6;
  assert.ok(Math.abs(got - value) <= Math.max(Math.abs(value) * 0.001, field === "dilutedEPS" ? 0.0002 : 0.5), `sale ${got}`);
});

// Empresas que el auditor debe dejar pasar: un aviso aquí es un error nuevo en normalize.ts o una regla demasiado estricta
for (const t of ["JNJ", "DIS", "ABBV", "DHR", "MSFT", "ITW", "CNC", "IBM", "CRM", "KO", "AAPL", "NVDA", "GD", "TMUS", "GOOGL", "MET", "NFLX", "JPM", "HON", "SPGI", "ORCL", "LITE", "LBTYA", "EBAY", "COHR", "PSA", "HD", "SHAZ", "OKTA", "ADP", "FDX"]) test(`${t}: el auditor no encuentra nada imposible`, () => {
  const issues = auditStatements({ ...statements(t), facts: load(t).facts, today: TODAY }).filter((i) => i.level === 3);
  assert.deepEqual(issues, []);
});

// Y al revés: si se estropea una cifra buena, el auditor tiene que verlo
const spoil: [name: string, rule: string, change: (s: any) => void][] = [
  ["un gasto en negativo", "sign", (s) => { s.annual[0].researchAndDevelopment *= -1; }],
  ["un T4 disparado", "q4", (s) => { const q = s.quarterly.find((x: any) => x.date.slice(5, 7) === "12"); q.reconciledDepreciation *= 6; }],
  ["trimestres que no suman el año", "sum", (s) => { s.annual[0].totalRevenue *= 1.4; }],
  ["un balance que no cuadra", "balance", (s) => { s.quarterly[0].totalAssets *= 1.3; }],
  ["una deuda que es solo una parte", "debt", (s) => { s.quarterly[0].totalDebt *= 0.1; }],
  ["un BPA diez veces mayor", "eps", (s) => { s.annual[0].dilutedEPS *= 10; }],
  ["un hueco", "hole", (s) => { delete s.quarterly[1].totalAssets; }],
  ["una partida que falta al final", "missing", (s) => { delete s.quarterly[0].reconciledDepreciation; }],
];
for (const [name, rule, change] of spoil) test(`el auditor ve ${name}`, () => {
  const s = structuredClone(statements("JNJ"));
  change(s);
  assert.ok(auditStatements({ ...s, facts: load("JNJ").facts, today: TODAY }).some((i) => i.rule === rule));
});

test("contraste con las ventas de hace un año de Yahoo", () => {
  const s = statements("KO"), year = s.annual[0];
  const snap = (rev: number) => JSON.stringify({ y: [{ end: "2026-12-31", rev: { c: "USD", v: [5e10, 5e10, 5e10, 20, rev, null] } }], q: [] });
  const run = (rev: number) => auditStatements({ ...s, outside: outsideRevenue(snap(rev)), today: TODAY }).filter((i) => i.rule === "yahoo");
  assert.equal(run(year.totalRevenue).length, 0);
  assert.equal(run(year.totalRevenue * 1.5).length, 1);
  assert.deepEqual(outsideRevenue("{mal"), []);
});

// Sea: los 6-K del T2 y del T3 solo dan el acumulado del año; el trimestre sale de restar
test("un 6-K que solo da el acumulado vale, y su trimestre sale de restar", () => {
  const col = (start: string, end: string, revenue: number, net: number, shares: number) => ({ start, end, values: [
    { field: "revenue", value: revenue }, { field: "net_income_parent", value: net }, { field: "eps_diluted", value: Math.round((net / shares) * 100) / 100 }, { field: "shares_diluted", value: shares },
  ] });
  const reports = [
    { filed: "2026-05-12", end: "2026-03-31", col: col("2026-01-01", "2026-03-31", 7097489000, 427937000, 636172778) },
    { filed: "2026-08-11", end: "2026-06-30", col: col("2026-01-01", "2026-06-30", 14885268000, 868725000, 634487453) },
    { filed: "2026-11-10", end: "2026-09-30", col: col("2026-01-01", "2026-09-30", 23467552000, 1359516000, 633066000) },
  ];
  const gaap: any = {};
  for (const r of reports) {
    const text = r.col.values.map((v) => (v.value / 1000).toLocaleString("en-US")).join(" ");
    const v = validateExtraction({ is_financial_statements: true, currency: "USD", periods: [r.col] } as any, text, r.end);
    assert.equal(v.ok, true, v.reason);
    for (const [tag, node] of Object.entries(factsFrom6K(v.periods, { accn: r.filed, filed: r.filed }))) for (const [u, l] of Object.entries(node.units)) ((gaap[tag] ??= { units: {} }).units[u] ??= []).push(...l);
  }
  const q = normalizeCompanyFacts({ cik: 1, entityName: "", facts: { "us-gaap": gaap } } as any).quarterly;
  assert.deepEqual(q.map((p) => [p.date, p.totalRevenue, p.netIncome ?? p.netIncomeCommonStockholders]), [["2026-09-30", 8582284000, 490791000], ["2026-06-30", 7787779000, 440788000], ["2026-03-31", 7097489000, 427937000]]);
  assert.ok(Math.abs(q[0].dilutedEPS - 0.7785) < 0.001 && Math.abs(q[1].dilutedEPS - 0.6966) < 0.001, `${q[0].dilutedEPS} ${q[1].dilutedEPS}`);
});

// Rarezas que están así en los informes de la empresa: sin aviso, pero con la cifra estropeada sí
test("el auditor no avisa de Okta, ADP ni MPT, y sí si la cifra está mal", () => {
  const run = (t: string, change?: (s: any) => void) => { const s = structuredClone(statements(t)); change?.(s); return auditStatements({ ...s, facts: load(t).facts, today: TODAY }); };
  const q4 = (i: any) => i.rule === "q4" && i.field === "totalRevenue"; // ventas negativas de verdad en el T4 2023
  assert.ok(!run("MPT").some(q4));
  assert.ok(run("MPT", (s) => { s.quarterly.find((x: any) => x.date === "2023-12-31").totalRevenue *= 3; }).some(q4));
  const year = (s: any) => s.annual.find((x: any) => x.date === "2025-01-31");
  assert.ok(run("OKTA", (s) => { year(s).dilutedEPS = 0.9; }).some((i) => i.rule === "eps"));
  assert.ok(run("ADP", (s) => { s.annual.find((x: any) => x.date === "2025-06-30").totalDebt *= 1.8; }).some((i) => i.rule === "debt"));
});

test("Hertz: vender más coches de los que compra no es un error", () => {
  const s = structuredClone(statements("JNJ"));
  s.quarterly[0].capitalExpenditure = 5e8;
  const sign = (netCapex: boolean) => auditStatements({ ...s, netCapex, today: TODAY }).some((i) => i.rule === "sign");
  assert.deepEqual([sign(false), sign(true)], [true, false]);
});

// STMicro cierra en sábado y la IA pone el trimestre natural: los balances mandan
test("los periodos de un 6-K se ajustan a la fecha del balance", () => {
  const rows: any[][] = [[{ start: "2026-07-01", end: "2026-09-30", net_income: 1 }, { start: null, end: "2026-09-26" }, { start: null, end: "2026-06-27" }]];
  alignPeriods(rows);
  assert.deepEqual([rows[0][0].start, rows[0][0].end], ["2026-06-28", "2026-09-26"]);
});

// Bitdeer: de IFRS a us-gaap con los años anteriores rehechos
test("paso de IFRS a us-gaap: lo antiguo no se mezcla con lo rehecho", () => {
  const f = (start: string, end: string, val: number, filed: string, form: string) => ({ start, end, val, filed, form, accn: filed });
  const facts: any = {
    "ifrs-full": { ProfitLoss: { units: { USD: [f("2023-01-01", "2023-12-31", -57, "2024-03-28", "20-F"), f("2024-01-01", "2024-12-31", -599, "2025-04-21", "20-F")] } } },
    "us-gaap": { NetIncomeLoss: { units: { USD: [f("2024-01-01", "2024-12-31", -345, "2026-12-23", "6-K"), f("2025-01-01", "2025-12-31", -179, "2026-12-23", "6-K")] } } },
  };
  const sw = gaapSwitch(facts)!;
  assert.deepEqual([sw.from, sw.until], ["2024-01-01", "2026-04-10"]);
  assert.equal(replacedBySwitch(sw, { start: "2025-10-01", end: "2025-12-31" }, "2026-02-12"), true);
  assert.equal(replacedBySwitch(sw, { start: "2026-01-01", end: "2026-03-31" }, "2026-05-14"), false);
  const { gaap } = annualFactsFromForeign(facts, "USD", true);
  assert.deepEqual(Object.values(gaap).flatMap((x) => x.units.USD).filter((x) => x.end === "2024-12-31").map((x) => x.val), [-345]);
  assert.ok(Object.values(gaap).flatMap((x) => x.units.USD).some((x) => x.end === "2023-12-31"));
});

// Alcon: el análisis de la dirección lleva tablas con los mismos títulos que los estados y va antes
test("el recorte de un 6-K empieza en los estados de verdad", () => {
  const table = (rows: string[]) => rows.map((r) => `${r} | 1,622 | 1,458 | 4,822 | 4,229 |`).join("\n"), filler = "Texto del análisis de la dirección. ".repeat(1500);
  const text = `Income statement\n${table(Array(12).fill("Sales"))}\n${filler}\nConsolidated Income Statement\n${table([...Array(10).fill("Sales"), "Weighted average number of shares"])}\nConsolidated Balance Sheet\n${table(Array(20).fill("Assets"))}\nConsolidated Statement of Cash Flows\n${table(Array(20).fill("Net cash"))}`;
  const cut = statementsExcerpt(text);
  assert.ok(text.indexOf(cut) > 50000 && /Weighted average/.test(cut) && /Cash Flows/.test(cut));
});

test("coste de ventas en dos líneas: ventas menos beneficio bruto (Alcon, T3 2026)", () => {
  const q: any = { totalRevenue: 2737e6, grossProfit: 1622e6, derived: [] };
  fillYears([], [q]);
  assert.equal(q.costOfRevenue, 1115e6);
});
