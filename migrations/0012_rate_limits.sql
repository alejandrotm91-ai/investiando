-- Límites de peticiones (src/worker/security/rateLimit.ts): un contador por clave con ventana fija.
-- Claves: "signup-ip:<ip>", "mail:<correo>", "signin-fail:<correo>", "ai:<ruta>:<usuario>", "ai:global"…
-- La tarea programada borra las filas vencidas.
CREATE TABLE IF NOT EXISTS rate_limits (
  key      TEXT PRIMARY KEY,
  count    INTEGER NOT NULL,
  reset_at INTEGER NOT NULL   -- ms; al pasar esa hora el contador vuelve a empezar
);
CREATE INDEX IF NOT EXISTS rate_limits_reset ON rate_limits (reset_at);
