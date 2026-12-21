/**
 * Borra una cuenta y sus datos (la propia persona o un administrador). Las suscripciones de Paddle se
 * quedan sin el correo, solo con sus identificadores: son el registro de lo cobrado.
 */
export async function deleteAccount(db: D1Database, user: { id: string; email: string }): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM ai_reports WHERE user_id = ?").bind(user.id),
    db.prepare("DELETE FROM ai_report_log WHERE user_id = ?").bind(user.id),
    db.prepare("UPDATE subscriptions SET email = NULL WHERE user_id = ?").bind(user.id),
    db.prepare("DELETE FROM rate_limits WHERE key IN (?, ?, ?)").bind(`mail:${user.email}`, `mail-day:${user.email}`, `signin-fail:${user.email}`),
    db.prepare("DELETE FROM users WHERE id = ?").bind(user.id),
  ]);
}
