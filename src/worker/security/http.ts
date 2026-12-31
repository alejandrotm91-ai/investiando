import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppEnv } from "../env";
import { requireUser } from "../auth/session";
import { clientIp, tooMany } from "./rateLimit";

// Defensas comunes de la API: cabeceras, origen de las peticiones, tamaño del cuerpo, límite por IP y
// sesión obligatoria. Se aplican a /api/* en index.ts, antes de cualquier ruta. Las cabeceras de la app
// (dist/) van en public/_headers, con su Content-Security-Policy.

export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  const h = c.res.headers;
  const set = (k: string, v: string) => { if (!h.has(k)) h.set(k, v); };
  set("X-Content-Type-Options", "nosniff");
  set("X-Frame-Options", "DENY");
  set("Referrer-Policy", "strict-origin-when-cross-origin");
  set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  set("Cross-Origin-Resource-Policy", "same-origin");
  // Salvo que la ruta diga otra cosa, nada de la API se guarda en cachés compartidas
  set("Cache-Control", "private, no-store");
};

/**
 * Contra CSRF: una petición que cambia algo tiene que venir de la propia web. Los navegadores siempre
 * mandan Origin en los POST; sin él (scripts, webhook de Paddle) no hay cookie de una víctima que usar.
 */
export const sameOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method === "GET" || c.req.method === "HEAD") return next();
  const origin = c.req.header("Origin");
  if (origin) {
    let host = "";
    try { host = new URL(origin).host; } catch { /* "null" u origen no válido */ }
    if (!host || (host !== new URL(c.req.url).host && host !== c.req.header("Host"))) {
      return c.json({ error: "Origen no permitido.", code: "BAD_ORIGIN" }, 403);
    }
  } else if (c.req.header("Sec-Fetch-Site") === "cross-site") {
    return c.json({ error: "Origen no permitido.", code: "BAD_ORIGIN" }, 403);
  }
  return next();
};

const KB = 1024;
const BODY_LIMITS: Record<string, number> = {
  "/api/user/save-cloud-data": 1600 * KB,
  "/api/portfolio/extract-from-image": 7000 * KB, // imagen de ~5 MB en base64
  "/api/portfolio/ai-report": 300 * KB,
};
const tooLarge = (c: Context) => c.json({ error: "La petición es demasiado grande.", code: "TOO_LARGE" }, 413);
export const limitBody: MiddlewareHandler<AppEnv> = (c, next) =>
  bodyLimit({ maxSize: BODY_LIMITS[c.req.path] ?? 256 * KB, onError: tooLarge })(c, next);

// Límite por IP con el contador de Cloudflare (enlace "ratelimits" de wrangler.jsonc): por centro de
// datos, aproximado, sin gastar escrituras de D1. Los de registro, correos e IA siguen en D1 (exactos).
const COSTLY = /^\/api\/(portfolio\/(financials|chart)|valuation|estimates|stock|chart|etf|sec|dipfinder|search|earnings)(\/|$)/;
export const limitByIp: MiddlewareHandler<AppEnv> = async (c, next) => {
  const ip = clientIp(c);
  const costly = COSTLY.test(c.req.path);
  const [all, heavy] = await Promise.all([
    c.env.RL_API?.limit({ key: ip }).catch(() => null),
    costly ? c.env.RL_COSTLY?.limit({ key: ip }).catch(() => null) : null,
  ]);
  if (all?.success === false || heavy?.success === false) return tooMany(c, 60, "Demasiadas peticiones seguidas. Espera un minuto.");
  return next();
};

// Todo exige sesión salvo esto (la pantalla de entrada y el webhook de Paddle)
const PUBLIC = /^\/api\/(health$|auth\/|billing\/(config|webhook)$|superinvestors\/holdings$)/;
export const sessionGate: MiddlewareHandler<AppEnv> = async (c, next) => (PUBLIC.test(c.req.path) ? next() : requireUser(c, next));

// ---------------------------------------------------------------- caché de respuestas

/**
 * Caché de Cloudflare para datos de mercado iguales para todos: con muchos usuarios a la vez, Yahoo y D1
 * solo reciben una consulta por ventana. Va detrás de la sesión. No se guardan errores, listas vacías ni
 * respuestas de respaldo (stale / isFallback). En workers.dev la caché no existe y no hace nada.
 */
export const edgeCache = (seconds: number | ((c: Context<AppEnv>) => number)): MiddlewareHandler<AppEnv> => async (c, next) => {
  if (c.req.method !== "GET") return next();
  const ttl = typeof seconds === "number" ? seconds : seconds(c);
  const cache = (caches as any).default as Cache | undefined;
  if (!cache || ttl <= 0) return next();
  const url = new URL(c.req.url);
  url.searchParams.sort();
  url.hash = "";
  const key = new Request(`https://cache.investiando.app${url.pathname}?${url.searchParams}`);
  const hit = await cache.match(key).catch(() => undefined);
  if (hit) {
    const res = new Response(hit.body, hit);
    res.headers.delete("Cache-Control");
    res.headers.set("X-Cache", "HIT");
    return res;
  }
  await next();
  if (c.res.status !== 200 || !c.res.headers.get("Content-Type")?.includes("json")) return;
  const copy = c.res.clone();
  c.executionCtx.waitUntil(
    (async () => {
      const text = await copy.text();
      if (text.length < 40 || /"(stale|isFallback)":true/.test(text)) return;
      await cache.put(key, new Response(text, { headers: { "Content-Type": "application/json; charset=UTF-8", "Cache-Control": `public, max-age=${ttl}` } }));
    })().catch(() => {})
  );
};

// ---------------------------------------------------------------- tickers

/** Ticker con formato válido (BRK.B, ^GSPC, EURUSD=X, 0700.HK, BTC-USD…), en mayúsculas, o null. */
export function validTicker(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim().toUpperCase();
  return /^[A-Z0-9^][A-Z0-9.^=&_-]{0,19}$/.test(t) ? t : null;
}

/** Rutas con el ticker en la dirección: 400 si no tiene formato de ticker. */
export const checkTickerParam: MiddlewareHandler<AppEnv> = async (c, next) => {
  let last = c.req.path.split("/").pop() || "";
  try { last = decodeURIComponent(last); } catch { last = ""; }
  return validTicker(last) ? next() : c.json({ error: "Ticker no válido.", code: "BAD_TICKER" }, 400);
};
