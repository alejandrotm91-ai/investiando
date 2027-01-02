// Auditor de las cuentas (AGENTS.md §18): lo pasa syncCompany al recargar cada empresa y el panel de administración
// enseña sus avisos. Las reglas son cálculo puro y están en audit.ts.

import { isNetCapex } from "./capex";
import type { CompanyFacts, SecPeriod } from "./normalize";
import { auditStatements, outsideRevenue, type AuditIssue } from "./audit";
import { SEC_UNIVERSE } from "./universe";

/** Revisa lo que se acaba de guardar. Un fallo aquí no debe estropear la recarga: quien llama lo ignora. */
export async function auditCompany(db: D1Database, ticker: string, annual: SecPeriod[], quarterly: SecPeriod[], facts?: CompanyFacts["facts"]): Promise<void> {
  const est = await db.prepare("SELECT data FROM analyst_estimates WHERE ticker = ? ORDER BY taken_on DESC LIMIT 1").bind(ticker).first<{ data: string }>();
  const issues = auditStatements({ annual, quarterly, facts, netCapex: isNetCapex(ticker), outside: est ? outsideRevenue(est.data) : [], today: new Date().toISOString().slice(0, 10) });
  await db.prepare("INSERT INTO sec_audit (ticker, level, issues, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT(ticker) DO UPDATE SET level = excluded.level, issues = excluded.issues, checked_at = excluded.checked_at")
    .bind(ticker, issues[0]?.level ?? 0, JSON.stringify(issues), Date.now()).run();
}

export interface AuditRow extends AuditIssue { ticker: string; name: string; rank: number | null; ok: boolean; note: string | null; checkedAt: number }

const RANK = new Map(SEC_UNIVERSE.map((u, i) => [u.ticker, i + 1]));

/** Avisos de todas las empresas: los graves primero y, a igual gravedad, las empresas más grandes. */
export async function listAudit(db: D1Database): Promise<{ checked: number; total: number; clean: number; issues: AuditRow[]; errors: { ticker: string; error: string }[] }> {
  const [rows, oks, totals, errors] = await db.batch<any>([
    db.prepare("SELECT a.ticker, a.issues, a.checked_at, c.name FROM sec_audit a LEFT JOIN sec_companies c ON c.ticker = a.ticker WHERE a.level > 0"),
    db.prepare("SELECT ticker, rule, field, periods, note FROM sec_audit_ok"),
    db.prepare("SELECT (SELECT COUNT(*) FROM sec_audit) AS checked, (SELECT COUNT(*) FROM sec_companies WHERE last_period IS NOT NULL AND error IS NULL) AS total"),
    db.prepare("SELECT ticker, error FROM sec_companies WHERE error IS NOT NULL AND in_universe = 1 ORDER BY ticker"),
  ]);
  const ok = new Map(oks.results.map((o) => [`${o.ticker}|${o.rule}|${o.field}`, o] as const));
  const issues: AuditRow[] = rows.results.flatMap((r) => (JSON.parse(r.issues) as AuditIssue[]).map((i) => {
    const o = ok.get(`${r.ticker}|${i.rule}|${i.field}`);
    // Revisado, si no ha salido ningún periodo que no se viera entonces
    const seen = !!o && i.periods.every((p) => (JSON.parse(o.periods) as string[]).includes(p));
    return { ...i, ticker: r.ticker, name: r.name ?? r.ticker, rank: RANK.get(r.ticker) ?? null, ok: seen, note: seen ? o!.note : null, checkedAt: r.checked_at };
  }));
  issues.sort((a, b) => b.level - a.level || (a.rank ?? 999) - (b.rank ?? 999) || a.ticker.localeCompare(b.ticker));
  const { checked, total } = totals.results[0];
  return { checked, total, clean: checked - new Set(issues.filter((i) => !i.ok).map((i) => i.ticker)).size, issues, errors: errors.results };
}

/** Marca un aviso como revisado (o deshace la marca). */
export async function setAuditOk(db: D1Database, x: { ticker: string; rule: string; field: string; periods: string[]; note?: string; undo?: boolean }): Promise<void> {
  if (x.undo) { await db.prepare("DELETE FROM sec_audit_ok WHERE ticker = ? AND rule = ? AND field = ?").bind(x.ticker, x.rule, x.field).run(); return; }
  await db.prepare("INSERT INTO sec_audit_ok (ticker, rule, field, periods, note, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(ticker, rule, field) DO UPDATE SET periods = excluded.periods, note = excluded.note, created_at = excluded.created_at")
    .bind(x.ticker, x.rule, x.field, JSON.stringify(x.periods), x.note?.slice(0, 300) || null, Date.now()).run();
}
