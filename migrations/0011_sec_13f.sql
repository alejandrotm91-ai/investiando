-- Carteras de los superinversores desde sus 13F-HR de la SEC (src/worker/sec/superinvestors13f.ts).
-- Una fila por gestor y trimestre con las posiciones tal como las declara el 13F (por CUSIP); el
-- ticker y la actividad frente al trimestre anterior se calculan al leer.
CREATE TABLE IF NOT EXISTS sec_13f (
  investor TEXT NOT NULL,           -- clave de src/data/superinvestors (buffett, ackman…)
  period TEXT NOT NULL,             -- cierre del trimestre (AAAA-MM-DD)
  cik INTEGER NOT NULL,
  filed TEXT NOT NULL,              -- fecha del último informe que entra (original o enmienda)
  accessions TEXT NOT NULL,         -- JSON: registros 13F-HR y 13F-HR/A de ese periodo
  data TEXT NOT NULL,               -- JSON: { positions: [{c, n, k, s, v}], optionsValue, excludedValue, thousands }
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (investor, period)
);

-- CUSIP → ticker de los emisores que no están en la semilla (cusipSeed.ts), traducidos con OpenFIGI.
-- ticker NULL = OpenFIGI no lo conoce (se vuelve a preguntar a los 30 días).
CREATE TABLE IF NOT EXISTS cusip_tickers (
  cusip TEXT PRIMARY KEY,
  ticker TEXT,
  name TEXT,
  source TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
