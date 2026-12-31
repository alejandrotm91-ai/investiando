-- Previsiones de los analistas (src/worker/estimates.ts). Yahoo solo da las de hoy, así que cada foto se guarda con su
-- fecha: sin ellas no se podría comprobar más adelante si aciertan más que el crecimiento que supone el DCF.
CREATE TABLE IF NOT EXISTS analyst_estimates (
  ticker   TEXT NOT NULL,
  taken_on TEXT NOT NULL,            -- AAAA-MM-DD (UTC)
  data     TEXT NOT NULL,            -- JSON (Snapshot)
  PRIMARY KEY (ticker, taken_on)
) WITHOUT ROWID;
-- Último intento por empresa, también si falló: para no repetir la que no tiene previsiones
CREATE TABLE IF NOT EXISTS analyst_estimates_state (
  ticker     TEXT PRIMARY KEY,
  checked_at INTEGER NOT NULL,       -- ms
  error      TEXT
);
