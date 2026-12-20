-- Empresas extranjeras (src/worker/sec/foreign.ts): estados financieros trimestrales leídos de los 6-K
-- (documentos HTML sin XBRL) con Claude. Una fila por 6-K candidato (presentado de 10 a 80 días después
-- del cierre de un trimestre); `data` guarda los periodos validados (cifras en dólares).
CREATE TABLE IF NOT EXISTS sec_foreign (
  accn        TEXT PRIMARY KEY,
  ticker      TEXT NOT NULL,
  cik         INTEGER NOT NULL,
  filed       TEXT NOT NULL,
  doc         TEXT,
  quarter_end TEXT NOT NULL,          -- cierre de trimestre natural al que corresponde
  priority    INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'pending', -- pending | done | rejected | skip | error
  data        TEXT,                   -- JSON: periodos validados
  info        TEXT,                   -- JSON: motivo, cifras descartadas, tokens
  updated_at  INTEGER
);
CREATE INDEX IF NOT EXISTS sec_foreign_ticker ON sec_foreign (ticker, status);
