// Dip Finder (Stock Explorer → Dip Finder): acciones que cotizan por debajo de su valoración habitual
// sin que el negocio se haya roto. Cálculo puro en dipCore.ts.
//
// - Base por empresa (tabla dip_base, migración 0013): estados de la SEC (capa 1) + cierres mensuales de
//   10 años, splits y dividendos de Yahoo (1 conexión por empresa). La calcula una tarea programada propia
//   (DIP_CRON en wrangler.jsonc, con sus 50 conexiones) para todas las empresas de la capa SEC: la primera vez
//   y después cada 20 h o cuando la empresa presenta un 10-Q/10-K.
// - GET /api/dipfinder: precio actual (spark de Yahoo, 20 valores por llamada) sobre esa base, puntuación,
//   mediana del sector a 3 meses y compras de los superinversores del último 13F. ?extra=T1,T2 añade valores
//   fuera del universo (se calcula su base al momento si la capa 1 ya está cargada; como mucho 5). ?rest=1 da
//   el resto de empresas con cuentas en la SEC (consultadas alguna vez), para el Stock Screener.

import { Hono } from "hono";
import type { AppEnv } from "./env";
import { getSecFinancials, secForModels, normTicker } from "./sec/sync";
import { sparkQuotes, type SparkQuote } from "./spark";
import { latest13F } from "./sec/superinvestors13f";
import { SUPERINVESTORS } from "../data/superinvestors";
import { classificationOf } from "../data/tickerClassification";
import { businessProfile } from "../utils/businessProfile";
import { gicsSector } from "../utils/scoreMetrics";
import { DIP_BASE_VERSION, computeDipBase, scoreDip, liveStats, type ChartInput, type DipBase, type DipRow } from "./dipCore";
import { SEC_UNIVERSE } from "./sec/universe";
import { ensureServerScoreBenchmarks } from "./scores";
import { buildScores, getRawFeatures } from "../utils/engine";
import { getBenchmark, getScoreBenchmarkVersion } from "../utils/scoreBenchmarks";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const HOUR = 3600000;
export const DIP_CRON = "5,15,25,35,45,55 * * * *";

async function fetchMonthlyChart(ticker: string): Promise<ChartInput | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=10y&interval=1mo&events=div%7Csplit`;
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!r.ok) return null;
  const j: any = await r.json().catch(() => null);
  const res = j?.chart?.result?.[0];
  if (!res?.timestamp?.length) return null;
  return {
    timestamps: res.timestamp,
    closes: res.indicators?.quote?.[0]?.close ?? [],
    splits: Object.values(res.events?.splits ?? {}).map((s: any) => ({ date: new Date(s.date * 1000).toISOString(), numerator: Number(s.numerator), denominator: Number(s.denominator) })),
    dividends: Object.values(res.events?.dividends ?? {})
      .map((d: any) => ({ t: d.date * 1000, amount: Number(d.amount) }))
      .filter((d) => Number.isFinite(d.amount) && d.amount > 0),
  };
}

const classOf = classificationOf;

/** Calcula y guarda la base de una empresa. */
export async function buildDipBase(db: D1Database, ticker: string): Promise<{ base: DipBase | null; error?: string }> {
  const t = normTicker(ticker);
  let base: DipBase | null = null;
  let error: string | undefined;
  let secSyncedAt: number | null = null;
  try {
    const sec = await getSecFinancials(db, t, { syncIfMissing: false });
    secSyncedAt = sec?.syncedAt ?? null;
    if (!sec || sec.quarterly.length < 4) error = "no_sec";
    else {
      const chart = await fetchMonthlyChart(t);
      if (!chart) error = "no_prices";
      else {
        const cls = classOf(t);
        base = computeDipBase({ ticker: t, name: sec.name, sector: gicsSector(cls?.sector), subsector: cls?.subsector ?? null, quarterly: sec.quarterly, annual: sec.annual, chart });
        if (!base) error = "insufficient_data";
        else base.profile = businessProfile(t, { annualAll: sec.annual, quarterlyAll: sec.quarterly });
      }
    }
  } catch (e: any) {
    error = String(e?.message || e).slice(0, 200);
  }
  await db
    .prepare(
      `INSERT INTO dip_base (ticker, computed_at, sec_synced_at, data, error) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(ticker) DO UPDATE SET computed_at = excluded.computed_at, sec_synced_at = excluded.sec_synced_at,
         data = COALESCE(excluded.data, dip_base.data), error = excluded.error`,
    )
    .bind(t, Date.now(), secSyncedAt, base ? JSON.stringify(base) : null, error ?? null)
    .run();
  memo = null;
  return { base, error };
}

/** Tarea programada: bases nuevas o caducadas (1 conexión a Yahoo por empresa). */
export async function runDipCron(db: D1Database, max = 30): Promise<Record<string, unknown>> {
  const now = Date.now();
  const rows = await db
    .prepare(
      `SELECT c.ticker FROM sec_companies c LEFT JOIN dip_base d ON d.ticker = c.ticker
       WHERE c.synced_at > 0 AND c.quarterly IS NOT NULL
         AND (d.ticker IS NULL
           OR (d.error IS NULL AND d.computed_at < ?)
           OR (d.error IS NOT NULL AND d.computed_at < ?)
           OR (c.synced_at > COALESCE(d.sec_synced_at, 0) AND d.computed_at < ?)
           OR (d.error IS NULL AND d.data IS NOT NULL AND COALESCE(json_extract(d.data, '$.v'), 0) < ?))
       ORDER BY COALESCE(d.computed_at, 0) ASC LIMIT ?`,
    )
    .bind(now - 20 * HOUR, now - 3 * HOUR, now - HOUR, DIP_BASE_VERSION, max)
    .all<{ ticker: string }>();
  const list = (rows.results || []).map((r) => r.ticker);
  let ok = 0;
  const errors: Record<string, string> = {};
  for (let i = 0; i < list.length; i += 4) {
    await Promise.all(
      list.slice(i, i + 4).map(async (t) => {
        const r = await buildDipBase(db, t);
        if (r.base) ok++;
        else errors[t] = r.error || "error";
      }),
    );
  }
  return { checked: list.length, ok, ...(Object.keys(errors).length ? { errors } : {}) };
}

// ---------- Lectura ---------------------------------------------------------------------------

type Bases = Map<string, { base: DipBase; at: number }>;
let memo: { at: number; bases: Bases } | null = null;

async function readBases(db: D1Database, where: string, ...args: string[]): Promise<Bases> {
  const r = await db
    .prepare(`SELECT d.ticker, d.data, d.computed_at FROM dip_base d LEFT JOIN sec_companies c ON c.ticker = d.ticker WHERE d.data IS NOT NULL AND ${where}`)
    .bind(...args)
    .all<{ ticker: string; data: string; computed_at: number }>();
  const bases: Bases = new Map();
  for (const row of r.results || []) {
    try {
      bases.set(row.ticker, { base: JSON.parse(row.data), at: row.computed_at });
    } catch {
      // fila dañada: se recalcula en la próxima ejecución
    }
  }
  return bases;
}
/** Bases del universo (300 empresas), 10 minutos en memoria. */
async function loadBases(db: D1Database) {
  if (!memo || Date.now() - memo.at > 10 * 60 * 1000) memo = { at: Date.now(), bases: await readBases(db, "c.in_universe = 1") };
  return memo.bases;
}
const basesOf = (db: D1Database, tickers: string[]) => readBases(db, `d.ticker IN (${tickers.map(() => "?").join(",")})`, ...tickers);

// Precio actual (spark) por valor, 10 minutos
const live = new Map<string, { at: number; q: SparkQuote }>();
async function livePrices(tickers: string[]): Promise<Map<string, SparkQuote>> {
  const now = Date.now();
  const stale = tickers.filter((t) => !(live.get(t) && now - live.get(t)!.at < 10 * 60 * 1000));
  if (stale.length) {
    const got = await sparkQuotes(stale, "1y").catch(() => ({} as Record<string, SparkQuote>));
    for (const [k, q] of Object.entries(got)) live.set(normTicker(k), { at: now, q });
  }
  const out = new Map<string, SparkQuote>();
  for (const t of tickers) {
    const hit = live.get(t);
    if (hit) out.set(t, hit.q);
  }
  return out;
}

/** Superinversores que compraron o aumentaron (≥ 5 %) en su último 13F, por ticker. */
async function smartMoney(db: D1Database): Promise<Map<string, { name: string; act: string }[]>> {
  const out = new Map<string, { name: string; act: string }[]>();
  const data = await latest13F(db).catch(() => ({} as Awaited<ReturnType<typeof latest13F>>));
  for (const [key, inv] of Object.entries(data)) {
    const name = (SUPERINVESTORS as any)[key]?.name || key;
    for (const h of inv.holdings || []) {
      const act = String(h.activity || "");
      const m = /^Add ([\d.]+)%/.exec(act);
      if (act !== "Buy" && !(m && Number(m[1]) >= 5)) continue;
      const t = normTicker(h.ticker);
      const list = out.get(t) || [];
      list.push({ name, act: act === "Buy" ? "new" : `+${Math.round(Number(m![1]))}%` });
      out.set(t, list);
    }
  }
  return out;
}

/** Salud y valoración frente al sector de cada empresa (la misma nota que en el resto de la app). */
type Health = { score: number | null; valuation: number | null; debtBrake: boolean };
const SAME_COMPANY: Record<string, string> = { GOOG: "GOOGL", "BRK-A": "BRK-B" }; // la referencia solo tiene una clase
let healthMemo: { version: number; map: Map<string, Health> } | null = null;
async function healthScores(tickers: string[], waitUntil: (p: Promise<unknown>) => void): Promise<Map<string, Health>> {
  await ensureServerScoreBenchmarks(waitUntil).catch(() => null);
  const version = getScoreBenchmarkVersion();
  if (healthMemo?.version !== version) healthMemo = { version, map: new Map() };
  const { map } = healthMemo;
  const todo = tickers.filter((t) => !map.has(t) && getBenchmark(SAME_COMPANY[t] ?? t));
  buildScores(todo.map((t) => getRawFeatures(SAME_COMPANY[t] ?? t, t, ""))).forEach((r, i) => {
    map.set(todo[i], { score: r.scores.balanced, valuation: r.factors.valuation, debtBrake: !!r.debtBrake });
  });
  return map;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

let resultMemo: { at: number; rows: DipRow[]; meta: any } | null = null;

async function computeRows(db: D1Database, tickers: string[], bases: Map<string, { base: DipBase }>, waitUntil: (p: Promise<unknown>) => void, sectorMed?: Record<string, number>) {
  const [prices, smart, health] = await Promise.all([livePrices(tickers), smartMoney(db), healthScores(tickers, waitUntil)]);
  const prepared: { base: DipBase; price: number; closes: number[]; high52?: number; stale: boolean }[] = [];
  const recompute: string[] = [];
  for (const t of tickers) {
    let b = bases.get(t)?.base;
    if (!b) continue;
    // Manda la clasificación actual: la base puede ser anterior a una corrección del sector
    const cls = classOf(t);
    const s = gicsSector(cls?.sector);
    if (cls && s && (s !== b.sector || cls.subsector !== b.subsector)) b = { ...b, sector: s, subsector: cls.subsector };
    const q = prices.get(t);
    const price = q?.regularMarketPrice ?? b.priceAt ?? 0;
    if (!(price > 0)) continue;
    // Un split posterior al cálculo de la base dejaría las cifras por acción en otra escala
    if (q && b.priceAt && (price / b.priceAt < 0.45 || price / b.priceAt > 2.2)) {
      recompute.push(t);
      continue;
    }
    prepared.push({ base: b, price, closes: q?.closes ?? [], high52: q?.fiftyTwoWeekHigh, stale: !q });
  }
  let med = sectorMed;
  if (!med) {
    const bySector: Record<string, number[]> = {};
    for (const p of prepared) {
      const m3 = liveStats({ price: p.price, closes: p.closes }).m3;
      if (p.base.sector && m3 !== undefined) (bySector[p.base.sector] ??= []).push(m3);
    }
    med = Object.fromEntries(Object.entries(bySector).filter(([, xs]) => xs.length >= 4).map(([k, xs]) => [k, median(xs)!]));
  }
  const rows = prepared.map((p) => {
    const row = scoreDip(p.base, { price: p.price, closes: p.closes, high52: p.high52 }, { sectorMed3m: p.base.sector ? med![p.base.sector] ?? null : null, smart: smart.get(p.base.ticker), health: health.get(p.base.ticker) });
    // rank: puesto por capitalización en el universo (grupos "Top 15 por sector" de la vista)
    const withRank = { ...row, rank: UNIVERSE_RANK.get(p.base.ticker) ?? null };
    return p.stale ? { ...withRank, priceStale: true } : withRank;
  });
  return { rows, sectorMed: med, recompute };
}

const UNIVERSE_RANK = new Map(SEC_UNIVERSE.map((u, i) => [u.ticker, i + 1]));

export const dipRoutes = new Hono<AppEnv>();

// Mayores posiciones guardadas de los ETF temáticos (las escribe /api/etf). Los que falten los pide el
// navegador a /api/etf, que los guarda: una consulta ligera en lugar de una por fondo.
dipRoutes.get("/etfs", async (c) => {
  const list = [...new Set(String(c.req.query("t") || "").toUpperCase().split(",").filter((s) => /^[A-Z0-9-]{1,10}$/.test(s)))].slice(0, 20);
  if (!list.length) return c.json({});
  const rows = await c.env.DB.prepare(`SELECT ticker, data, updated_at FROM quote_cache WHERE ticker IN (${list.map(() => "?").join(",")})`)
    .bind(...list.map((t) => `ETFTOP:${t}`))
    .all<{ ticker: string; data: string; updated_at: string }>();
  const out: Record<string, string[]> = {};
  const limit = Date.now() - 3 * 24 * HOUR;
  for (const r of rows.results) if (Date.parse(r.updated_at) > limit) out[r.ticker.slice(7)] = JSON.parse(r.data);
  return c.json(out);
});

dipRoutes.get("/", async (c) => {
  const db = c.env.DB;
  const parse = (q: string | undefined) =>
    String(q || "")
      .split(",")
      .map((s) => normTicker(s))
      .filter((s) => /^[A-Z0-9-]{1,10}$/.test(s))
      .slice(0, 60);
  // ?only=T1,T2: solo esas filas (Stock Matrix de Holdings); las que no estén en el universo se añaden como extra
  const only = parse(c.req.query("only"));
  const extra = [...new Set([...parse(c.req.query("extra")), ...only])];
  const later = (p: Promise<unknown>) => c.executionCtx.waitUntil(p);
  if (c.req.query("rest") && !only.length) {
    // Petición aparte de la del universo: el plan gratuito da pocos milisegundos de CPU por petición
    try {
      const bases = await readBases(db, "COALESCE(c.in_universe, 0) = 0");
      const { rows } = await computeRows(db, [...bases.keys()], bases, later, resultMemo?.meta.sectorMed);
      return c.json({ asOf: new Date().toISOString(), rows: rows.map(({ peSpark, sparkStart, epsQ, ...r }) => r) });
    } catch (e: any) {
      console.error("dipfinder rest", e);
      return c.json({ error: "Dip Finder unavailable", code: "NO_DATA" }, 503);
    }
  }
  try {
    const bases = await loadBases(db);
    // Universo: cálculo completo, 5 minutos en memoria
    if (!resultMemo || Date.now() - resultMemo.at > 5 * 60 * 1000) {
      const { rows, sectorMed, recompute } = await computeRows(db, [...bases.keys()], bases, later);
      if (recompute.length) {
        const list = recompute.slice(0, 90); // D1: como mucho 100 parámetros; el resto, en la próxima
        c.executionCtx.waitUntil(db.prepare(`UPDATE dip_base SET computed_at = 0 WHERE ticker IN (${list.map(() => "?").join(",")})`).bind(...list).run().catch(() => null));
      }
      const total = await db.prepare("SELECT COUNT(*) AS n FROM sec_companies WHERE in_universe = 1").first<{ n: number }>();
      resultMemo = { at: Date.now(), rows, meta: { sectorMed, universe: total?.n ?? null } };
    }
    const rows = [...resultMemo.rows];
    const have = new Set(rows.map((r) => r.t));
    // Valores fuera del universo
    const pending: string[] = [];
    const missing: string[] = [];
    const want = extra.filter((t) => !have.has(t)).slice(0, 12);
    if (want.length) {
      let built = 0;
      const saved = await basesOf(db, want);
      for (const t of want) {
        const hit = saved.get(t);
        if (hit && Date.now() - hit.at < 24 * HOUR) continue;
        if (built >= 5) { pending.push(t); continue; }
        built++;
        const r = await buildDipBase(db, t);
        if (!r.base) {
          if (r.error === "no_sec") {
            // La capa 1 se carga en segundo plano; la próxima consulta ya podrá calcularla
            const sec = await secForModels(db, t, (p) => c.executionCtx.waitUntil(p), c.env.SEC_USER_AGENT).catch(() => null);
            // Ya se intentó y no hay 10-K/10-Q (emisores extranjeros con 20-F, como NU): sin datos, no "calculando"
            const tried = sec ? null : await db.prepare("SELECT error FROM sec_companies WHERE ticker = ? AND synced_at > 0").bind(t).first<{ error: string | null }>().catch(() => null);
            (sec || tried?.error ? missing : pending).push(t);
          } else missing.push(t);
        }
      }
      const all = built ? await basesOf(db, want) : saved;
      const ready = want.filter((t) => all.has(t));
      if (ready.length) {
        const { rows: extraRows } = await computeRows(db, ready, all, later, resultMemo.meta.sectorMed);
        rows.push(...extraRows.map((r) => ({ ...r, extra: true })));
      }
    }
    return c.json({
      asOf: new Date(resultMemo.at).toISOString(),
      universe: resultMemo.meta.universe,
      analyzed: resultMemo.rows.length,
      sectorMed3m: resultMemo.meta.sectorMed,
      pending,
      missing,
      rows: only.length ? rows.filter((r) => only.includes(r.t)) : rows,
    });
  } catch (e: any) {
    console.error("dipfinder", e);
    return c.json({ error: "Dip Finder unavailable", code: "NO_DATA" }, 503);
  }
});
