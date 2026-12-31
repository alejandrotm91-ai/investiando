// Previsiones de ventas y BPA de los analistas (Yahoo): este ejercicio y el siguiente, este trimestre y el siguiente.
//
// - Fuente: módulos earningsTrendGaap y earningsTrendNonGaap de Yahoo. El BPA GAAP es el contable, comparable con las
//   cuentas de la SEC; el ajustado (sin partidas puntuales) es el que citan las noticias. Hace falta la sesión de Yahoo
//   ("crumb"), que a veces niega a Cloudflare: entonces se lee la página de análisis, que trae los mismos datos.
// - Cada foto se guarda con su fecha (tabla analyst_estimates, migración 0016) y dura 7 días, o hasta que la empresa
//   presenta un informe. La tarea programada (runEstimatesCron, con la del Dip Finder) la renueva en todas las
//   empresas con cuentas en la SEC; el resto, al pedirlo. Las fotos antiguas no se borran: sirven para medir cuánto aciertan (AGENTS.md §11.11).
// - GET /api/estimates/:ticker: en dólares por ADR (Yahoo indica la moneda de cada cifra). Ningún cálculo las usa.
import { Hono } from "hono";
import type { AppEnv } from "./env";
import { fxRate } from "./fx";
import { normTicker } from "./sec/sync";
import type { EstimatePeriod, Estimates, Figure } from "../utils/forecast";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const DAY = 86400000;
const MODULES = "earningsTrendGaap,earningsTrendNonGaap";

/** [media, más baja, más alta, analistas, hace un año, media de hace 90 días] en la moneda `c`. */
interface Raw { c: string; v: (number | null)[] }
interface RawPeriod { end: string; rev: Raw | null; gaap: Raw | null; adj: Raw | null }
export interface Snapshot { y: RawPeriod[]; q: RawPeriod[] }

const num = (x: any): number | null => { const v = x && typeof x === "object" ? x.raw : x; return typeof v === "number" && Number.isFinite(v) ? v : null; };

/** Lee los dos módulos de Yahoo. null si no trae ninguna previsión (fondos, empresas sin analistas). */
export function parseTrend(result: any): Snapshot | null {
  const read = (g: any, a: any): RawPeriod | null => {
    const end = String(g?.endDate ?? a?.endDate ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;
    const eps = (t: any): Raw | null => {
      const e = t?.earningsEstimate, avg = num(e?.avg), n = num(e?.numberOfAnalysts);
      return avg === null || !n ? null : { c: e.earningsCurrency ?? "USD", v: [avg, num(e.low), num(e.high), n, num(e.yearAgoEps), num(t.epsTrend?.["90daysAgo"])] };
    };
    const r = (g ?? a)?.revenueEstimate, avg = num(r?.avg), n = num(r?.numberOfAnalysts);
    const p: RawPeriod = { end, rev: avg === null || avg <= 0 || !n ? null : { c: r.revenueCurrency ?? "USD", v: [avg, num(r.low), num(r.high), n, num(r.yearAgoRevenue), null] }, gaap: eps(g), adj: eps(a) };
    return p.rev || p.gaap || p.adj ? p : null;
  };
  const at = (m: string, period: string) => (result?.[m]?.trend ?? []).find((t: any) => t?.period === period);
  const list = (ps: string[]) => ps.map((p) => read(at("earningsTrendGaap", p), at("earningsTrendNonGaap", p))).filter((p): p is RawPeriod => !!p);
  const s = { y: list(["0y", "+1y"]), q: list(["0q", "+1q"]) };
  return s.y.length || s.q.length ? s : null;
}

/** Los mismos módulos dentro de la página de análisis de Yahoo. */
export function trendFromPage(html: string): any {
  for (let i = html.indexOf('data-url="'); i >= 0; i = html.indexOf('data-url="', i + 10)) {
    const end = html.indexOf('"', i + 10);
    if (!html.slice(i, end).includes("earningsTrendNonGaap")) continue;
    const from = html.indexOf(">", end) + 1;
    return JSON.parse(JSON.parse(html.slice(from, html.indexOf("</script>", from))).body)?.quoteSummary?.result?.[0] ?? null;
  }
  return null;
}

let session: { cookie: string; crumb: string; at: number } | null = null;
async function yahooSession() {
  if (session && Date.now() - session.at < 30 * 60 * 1000) return session;
  session = null;
  const a = await fetch("https://fc.yahoo.com/", { headers: { "User-Agent": UA }, redirect: "manual" });
  await a.body?.cancel();
  const cookie = a.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  if (!cookie) return null;
  const b = await fetch("https://query1.finance.yahoo.com/v1/test/getcrumb", { headers: { "User-Agent": UA, Cookie: cookie } });
  const crumb = (await b.text()).trim();
  // Si limita, contesta "Too Many Requests" en lugar del código
  if (!b.ok || !crumb || crumb.length > 24 || /\s|</.test(crumb)) return null;
  return (session = { cookie, crumb, at: Date.now() });
}

/** Foto de hoy de Yahoo; null = no hay previsiones de ese valor. Lanza un error si Yahoo no responde. */
export async function fetchSnapshot(ticker: string, page = true): Promise<Snapshot | null> {
  // BRK-B se queda así; 0700-HK (normTicker) vuelve a ser 0700.HK
  const symbol = encodeURIComponent(ticker.replace(/-([A-Z]{2})$/, ".$1"));
  const s = await yahooSession().catch(() => null);
  if (s) {
    const r = await fetch(`https://query2.finance.yahoo.com/v10/finance/quoteSummary/${symbol}?modules=${MODULES}&crumb=${encodeURIComponent(s.crumb)}`, { headers: { "User-Agent": UA, Cookie: s.cookie, Accept: "application/json" } });
    if (r.ok) return parseTrend(((await r.json()) as any)?.quoteSummary?.result?.[0]);
    await r.body?.cancel();
    if (r.status === 404) return null;
    session = null;
  }
  if (!page) throw new Error("yahoo_session");
  const r = await fetch(`https://finance.yahoo.com/quote/${symbol}/analysis/`, { headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "en-US,en;q=0.9" } });
  if (!r.ok) { await r.body?.cancel(); throw new Error(`yahoo_page_${r.status}`); }
  const result = trendFromPage(await r.text());
  if (!result) throw new Error("yahoo_page_empty");
  return parseTrend(result);
}

/** Pide la foto y la guarda con la fecha de hoy. */
async function refresh(db: D1Database, ticker: string, page = true): Promise<{ data: Snapshot | null; on: string; error?: string }> {
  const on = new Date().toISOString().slice(0, 10);
  let data: Snapshot | null = null, error: string | undefined;
  try { data = await fetchSnapshot(ticker, page); if (!data) error = "none"; } catch (e: any) { error = String(e?.message || e).slice(0, 120); }
  const state = db.prepare("INSERT INTO analyst_estimates_state (ticker, checked_at, error) VALUES (?, ?, ?) ON CONFLICT(ticker) DO UPDATE SET checked_at = excluded.checked_at, error = excluded.error").bind(ticker, Date.now(), error ?? null);
  await db.batch(data ? [db.prepare("INSERT INTO analyst_estimates (ticker, taken_on, data) VALUES (?, ?, ?) ON CONFLICT(ticker, taken_on) DO UPDATE SET data = excluded.data").bind(ticker, on, JSON.stringify(data)), state] : [state]);
  return { data, on, error };
}

/** Tarea programada: empresas del universo sin foto de esta semana o que han presentado un informe desde entonces. */
export async function runEstimatesCron(db: D1Database, max: number): Promise<Record<string, unknown>> {
  const now = Date.now();
  const rows = await db
    .prepare(
      `SELECT c.ticker FROM sec_companies c
       LEFT JOIN analyst_estimates_state s ON s.ticker = c.ticker
       LEFT JOIN (SELECT ticker, MAX(taken_on) AS d FROM analyst_estimates GROUP BY ticker) e ON e.ticker = c.ticker
       WHERE c.quarterly IS NOT NULL AND (s.ticker IS NULL
         OR (s.error IS NOT NULL AND s.checked_at < ?)
         OR (s.error IS NULL AND (s.checked_at < ? OR (c.last_filed >= e.d AND s.checked_at < ?))))
       ORDER BY COALESCE(s.checked_at, 0), c.in_universe DESC LIMIT ?`,
    )
    .bind(now - 6 * 3600000, now - 7 * DAY, now - DAY, max)
    .all<{ ticker: string }>();
  const list = (rows.results || []).map((r) => r.ticker);
  let ok = 0, pages = 3; // la página pesa 1,2 MB: pocas por ejecución
  const errors: Record<string, string> = {};
  for (const t of list) {
    // Sin sesión de Yahoo y sin páginas que gastar, se deja para la siguiente
    if (!(await yahooSession().catch(() => null)) && pages-- <= 0) break;
    const r = await refresh(db, t);
    if (r.data) ok++; else errors[t] = r.error!;
  }
  return { due: list.length, ok, ...(Object.keys(errors).length ? { errors } : {}) };
}

/** Pasa la foto a dólares. Una cifra cuya moneda no se puede cambiar se queda sin dato. */
async function toUsd(s: Snapshot): Promise<{ years: EstimatePeriod[]; quarters: EstimatePeriod[]; fx: string[] }> {
  const all = [...s.y, ...s.q].flatMap((p) => [p.rev, p.gaap, p.adj]).filter((x): x is Raw => !!x);
  const foreign = [...new Set(all.map((x) => x.c))].filter((c) => c !== "USD");
  const rates = new Map<string, number>([["USD", 1]]);
  await Promise.all(foreign.map(async (c) => { const f = await fxRate(c).catch(() => null); if (f) rates.set(c, f.rate); }));
  const fig = (x: Raw | null): Figure | null => {
    const r = x && rates.get(x.c);
    if (!x || !r) return null;
    const v = (i: number) => (typeof x.v[i] === "number" ? x.v[i]! / r : null);
    return { avg: v(0)!, low: v(1), high: v(2), n: x.v[3] ?? 0, ago: v(4), was: v(5) };
  };
  const conv = (ps: RawPeriod[]) => ps.map((p) => ({ end: p.end, rev: fig(p.rev), gaap: fig(p.gaap), adj: fig(p.adj) })).filter((p) => p.rev || p.gaap || p.adj);
  return { years: conv(s.y), quarters: conv(s.q), fx: foreign.filter((c) => rates.has(c)) };
}

export const estimatesRoutes = new Hono<AppEnv>();

// Lo que esperan crecer el próximo ejercicio frente al que está en curso (Stock Screener): { T: [ventas %, BPA %] }.
// De previsión a previsión y en la misma moneda: ni escisiones ni cambio. BPA ajustado, sin % si parte de pérdidas.
estimatesRoutes.get("/", async (c) => {
  const f = (y: number, k: string) => `json_extract(e.data, '$.y[${y}].${k}.v[0]')`;
  const n = (y: number, k: string) => `json_extract(e.data, '$.y[${y}].${k}.v[3]')`;
  const rows = await c.env.DB.prepare(
    `SELECT e.ticker AS t, ${f(0, "rev")} AS r0, ${f(1, "rev")} AS r1, ${n(1, "rev")} AS rn, ${f(0, "adj")} AS e0, ${f(1, "adj")} AS e1, ${n(1, "adj")} AS en
     FROM analyst_estimates e JOIN (SELECT ticker, MAX(taken_on) AS d FROM analyst_estimates GROUP BY ticker) l ON l.ticker = e.ticker AND l.d = e.taken_on`,
  ).all<Record<string, number | null> & { t: string }>();
  // Con menos de 3 analistas la media es la opinión de uno o dos
  const g = (a: number | null, b: number | null, k: number | null) => (a && b && a > 0 && b > 0 && (k ?? 0) >= 3 ? Math.round((b / a - 1) * 1000) / 10 : null);
  const out: Record<string, [number | null, number | null]> = {};
  for (const r of rows.results) {
    const v: [number | null, number | null] = [g(r.r0, r.r1, r.rn), g(r.e0, r.e1, r.en)];
    if (v[0] !== null || v[1] !== null) out[r.t] = v;
  }
  return c.json(out);
});

estimatesRoutes.get("/:ticker", async (c) => {
  const t = normTicker(c.req.param("ticker")), db = c.env.DB, now = Date.now();
  const [last, state, sec] = (await db.batch([
    db.prepare("SELECT taken_on, data FROM analyst_estimates WHERE ticker = ? ORDER BY taken_on DESC LIMIT 1").bind(t),
    db.prepare("SELECT checked_at, error FROM analyst_estimates_state WHERE ticker = ?").bind(t),
    db.prepare("SELECT last_filed FROM sec_companies WHERE ticker = ?").bind(t),
  ])).map((r) => (r.results as any[])[0]);
  let on: string | null = last?.taken_on ?? null, data: Snapshot | null = last ? JSON.parse(last.data) : null, failed = false;
  const age = state ? now - state.checked_at : Infinity;
  const due = state?.error ? age > (state.error === "none" ? DAY : 10 * 60 * 1000) : age > 7 * DAY || (!!on && sec?.last_filed >= on && age > DAY);
  if (due) {
    const r = await refresh(db, t);
    if (r.data) { data = r.data; on = r.on; }
    else failed = r.error !== "none";
  } else failed = !!state?.error && state.error !== "none";
  const out: Estimates & { stale?: true } = { ticker: t, asOf: data ? on : null, ...(data ? await toUsd(data) : { years: [], quarters: [], fx: [] }) };
  // `stale` evita que la caché de Cloudflare guarde un fallo
  return c.json(failed ? { ...out, stale: true } : out);
});
