-- Dip Finder (src/worker/dipFinder.ts): base precalculada por empresa con los estados de la SEC y los
-- cierres mensuales de Yahoo de 10 años (múltiplos históricos mes a mes, cifras por acción TTM y
-- fundamentales). La tarea programada la renueva una vez al día o cuando la empresa presenta un informe;
-- el precio actual se añade al consultar.
CREATE TABLE IF NOT EXISTS dip_base (
  ticker        TEXT PRIMARY KEY,
  computed_at   INTEGER NOT NULL,   -- ms
  sec_synced_at INTEGER,            -- synced_at de sec_companies con el que se calculó
  data          TEXT,               -- JSON (DipBase)
  error         TEXT
);
