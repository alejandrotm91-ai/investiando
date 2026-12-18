import type { Context } from "hono";
import type { AppEnv } from "../env";

// Límites de peticiones con contadores en D1 (tabla rate_limits, migración 0012). Ventana fija: el
// contador empieza con la primera petición y vuelve a cero cuando pasa `windowMs`. Un único UPSERT
// atómico, así dos peticiones simultáneas no se saltan el límite.

export interface HitResult {
  ok: boolean; // dentro del límite (incluida esta petición)
  count: number;
  retryAfter: number; // segundos hasta que se reinicia la ventana
}

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

/** Suma 1 al contador de `key` y dice si sigue dentro de `limit` en la ventana. */
export async function hit(db: D1Database, key: string, limit: number, windowMs: number): Promise<HitResult> {
  const now = Date.now();
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, count, reset_at) VALUES (?1, 1, ?2)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN reset_at <= ?3 THEN 1 ELSE count + 1 END,
         reset_at = CASE WHEN reset_at <= ?3 THEN ?2 ELSE reset_at END
       RETURNING count, reset_at`
    )
    .bind(key, now + windowMs, now)
    .first<{ count: number; reset_at: number }>();
  const count = row?.count ?? 1;
  const retryAfter = Math.max(1, Math.ceil(((row?.reset_at ?? now + windowMs) - now) / 1000));
  return { ok: count <= limit, count, retryAfter };
}

/** Valor actual del contador sin sumar (0 si no existe o ya venció). */
export async function peek(db: D1Database, key: string): Promise<{ count: number; retryAfter: number }> {
  const row = await db.prepare("SELECT count, reset_at FROM rate_limits WHERE key = ?").bind(key).first<{ count: number; reset_at: number }>();
  const now = Date.now();
  if (!row || row.reset_at <= now) return { count: 0, retryAfter: 0 };
  return { count: row.count, retryAfter: Math.ceil((row.reset_at - now) / 1000) };
}

export async function clear(db: D1Database, key: string): Promise<void> {
  await db.prepare("DELETE FROM rate_limits WHERE key = ?").bind(key).run();
}

/** Borra los contadores vencidos (tarea programada). */
export async function purgeExpired(db: D1Database): Promise<void> {
  await db.prepare("DELETE FROM rate_limits WHERE reset_at < ?").bind(Date.now()).run();
}

/** IP de quien llama (Cloudflare la pone en cf-connecting-ip). */
export function clientIp(c: Context<AppEnv>): string {
  return c.req.header("cf-connecting-ip") || c.req.header("x-real-ip") || "unknown";
}

/** Respuesta 429 con Retry-After. */
export function tooMany(c: Context<AppEnv>, retryAfter: number, message?: string) {
  const mins = Math.ceil(retryAfter / 60);
  c.header("Retry-After", String(retryAfter));
  return c.json(
    {
      error: message ?? `Demasiadas solicitudes. Inténtalo de nuevo en ${mins} minuto${mins === 1 ? "" : "s"}.`,
      code: "RATE_LIMITED",
      retryAfter,
    },
    429
  );
}

/**
 * Comprueba varios límites a la vez (se suman todos aunque uno ya falle, para que insistir no salga
 * gratis). Devuelve el primero superado o null.
 */
export async function hitAll(db: D1Database, rules: Array<[key: string, limit: number, windowMs: number]>): Promise<HitResult | null> {
  const results = await Promise.all(rules.map(([k, l, w]) => hit(db, k, l, w)));
  const over = results.filter((r) => !r.ok);
  if (!over.length) return null;
  return over.reduce((a, b) => (b.retryAfter > a.retryAfter ? b : a));
}
