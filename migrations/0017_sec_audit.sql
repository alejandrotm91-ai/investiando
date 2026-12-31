-- Auditor de las cuentas (src/worker/sec/audit.ts): avisos de la última recarga de cada empresa.
CREATE TABLE IF NOT EXISTS sec_audit (
  ticker     TEXT PRIMARY KEY,
  level      INTEGER NOT NULL,       -- el del aviso más grave (0 = cuentas limpias)
  issues     TEXT NOT NULL,          -- JSON (AuditIssue[])
  checked_at INTEGER NOT NULL        -- ms
);
-- Avisos revisados que no son un error: no vuelven a salir salvo que aparezca un periodo nuevo
CREATE TABLE IF NOT EXISTS sec_audit_ok (
  ticker     TEXT NOT NULL,
  rule       TEXT NOT NULL,
  field      TEXT NOT NULL,
  periods    TEXT NOT NULL,          -- JSON (string[])
  note       TEXT,
  created_at INTEGER NOT NULL,       -- ms
  PRIMARY KEY (ticker, rule, field)
) WITHOUT ROWID;
