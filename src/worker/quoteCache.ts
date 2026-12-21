import { env } from "cloudflare:workers";

// Último precio real conocido por ticker (tabla quote_cache de D1).
// Sustituye a la tabla fija FALLBACK_QUOTES como respaldo cuando Yahoo no responde: un precio
// real de hace unos minutos u horas es mucho mejor que uno escrito a mano hace meses (p. ej.
// NFLX a 595 $ antes de su split 10:1).

export interface CachedQuote {
  data: any;
  updatedAt: string;
}

// Para no escribir en D1 en cada refresco: como mucho una escritura por ticker cada 10 minutos
// y aislamiento del Worker.
const WRITE_EVERY_MS = 10 * 60 * 1000;
const lastWrite = new Map<string, number>();

function db(): D1Database | null {
  return ((env as any)?.DB as D1Database) ?? null;
}

/** Guarda cotizaciones reales recién obtenidas. Pensado para ir dentro de bg(). */
export async function rememberQuotes(rows: { ticker: string; data: any }[]): Promise<void> {
  const d = db();
  if (!d) return;
  const now = Date.now();
  const fresh = rows.filter((r) => {
    const t = r.ticker.toUpperCase();
    const price = r.data?.regularMarketPrice;
    if (!(typeof price === "number" && price > 0)) return false;
    if (now - (lastWrite.get(t) ?? 0) < WRITE_EVERY_MS) return false;
    lastWrite.set(t, now);
    return true;
  });
  if (fresh.length === 0) return;
  const iso = new Date(now).toISOString();
  const stmt = d.prepare(
    "INSERT INTO quote_cache (ticker, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(ticker) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at"
  );
  await d.batch(fresh.map((r) => stmt.bind(r.ticker.toUpperCase(), JSON.stringify(r.data), iso)));
}

/** Últimas cotizaciones reales guardadas para esos tickers. */
export async function recallQuotes(tickers: string[]): Promise<Record<string, CachedQuote>> {
  const d = db();
  const out: Record<string, CachedQuote> = {};
  const list = Array.from(new Set(tickers.map((t) => t.toUpperCase()))).filter(Boolean);
  if (!d || list.length === 0) return out;
  try {
    // D1 admite como mucho 100 parámetros por consulta
    const chunks: string[][] = [];
    for (let i = 0; i < list.length; i += 90) chunks.push(list.slice(i, i + 90));
    const parts = await Promise.all(
      chunks.map((ch) =>
        d.prepare(`SELECT ticker, data, updated_at FROM quote_cache WHERE ticker IN (${ch.map(() => "?").join(",")})`)
          .bind(...ch)
          .all<{ ticker: string; data: string; updated_at: string }>()
      )
    );
    for (const r of parts.flatMap((p) => p.results)) {
      try {
        out[r.ticker] = { data: JSON.parse(r.data), updatedAt: r.updated_at };
      } catch {
        // fila corrupta: se ignora
      }
    }
  } catch (err: any) {
    console.error("[quote_cache] lectura fallida:", err?.message || err);
  }
  return out;
}

// --- Respuestas completas (por ejemplo /api/stock o los estados financieros) ---
// Misma tabla, con claves "STOCK:NVDA" o "FIN:NVDA". Si Yahoo falla, la ruta sirve la última
// respuesta buena indicando su fecha, en lugar de quedarse sin datos.

const lastPayloadWrite = new Map<string, number>();

/** Guarda una respuesta buena (como mucho una vez cada minIntervalMs por clave y aislamiento). */
export async function rememberPayload(key: string, data: unknown, minIntervalMs = 10 * 60 * 1000): Promise<void> {
  const d = db();
  if (!d) return;
  const now = Date.now();
  if (now - (lastPayloadWrite.get(key) ?? 0) < minIntervalMs) return;
  lastPayloadWrite.set(key, now);
  await d
    .prepare("INSERT INTO quote_cache (ticker, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(ticker) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
    .bind(key, JSON.stringify(data), new Date(now).toISOString())
    .run();
}

/** Última respuesta buena guardada para esa clave, o null. */
export async function recallPayload<T = any>(key: string): Promise<{ data: T; updatedAt: string } | null> {
  const d = db();
  if (!d) return null;
  try {
    const row = await d.prepare("SELECT data, updated_at FROM quote_cache WHERE ticker = ?").bind(key).first<{ data: string; updated_at: string }>();
    return row ? { data: JSON.parse(row.data), updatedAt: row.updated_at } : null;
  } catch (err: any) {
    console.error("[quote_cache] lectura fallida:", err?.message || err);
    return null;
  }
}

