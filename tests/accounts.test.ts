// Pruebas de las cuentas de la SEC (npm test): cada error corregido en normalize.ts queda aquí con la cifra buena, para
// que un cambio posterior no lo reviva. Las cuentas originales están en tests/fixtures (scripts/add-accounts-fixture.mjs).
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeCompanyFacts, type CompanyFacts } from "../src/worker/sec/normalize";
import { auditStatements, outsideRevenue } from "../src/worker/sec/audit";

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
for (const t of ["JNJ", "DIS", "ABBV", "DHR", "MSFT", "ITW", "CNC", "IBM", "CRM", "KO", "AAPL", "NVDA", "GD", "TMUS", "GOOGL", "MET", "NFLX", "JPM", "HON", "SPGI", "ORCL", "LITE"]) test(`${t}: el auditor no encuentra nada imposible`, () => {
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
