-- Informe de cartera con IA (Your Portfolio → Informe IA, src/worker/aiReport.ts).
-- Último informe de cada cartera de cada usuario; se vuelve a generar cuando cambian las posiciones
-- (signature) o el usuario pulsa "Actualizar".
CREATE TABLE IF NOT EXISTS ai_reports (
  user_id      TEXT NOT NULL,
  portfolio_id TEXT NOT NULL,
  signature    TEXT NOT NULL,   -- posiciones y acciones con las que se generó
  language     TEXT NOT NULL,   -- ES | EN
  report       TEXT NOT NULL,   -- JSON del informe (lo que escribe Claude)
  facts        TEXT NOT NULL,   -- JSON de las cifras calculadas que se le pasaron
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (user_id, portfolio_id)
);

-- Registro de generaciones: límite diario por usuario y coste (tokens).
CREATE TABLE IF NOT EXISTS ai_report_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  ok            INTEGER NOT NULL,
  input_tokens  INTEGER,
  output_tokens INTEGER,
  ms            INTEGER,
  error         TEXT
);
CREATE INDEX IF NOT EXISTS idx_ai_report_log_user ON ai_report_log(user_id, created_at);
