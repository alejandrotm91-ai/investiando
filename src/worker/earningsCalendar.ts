import { Hono } from "hono";
import type { AppEnv } from "./env";
import { rememberPayload, recallPayload } from "./quoteCache";
import { TICKER_CLASSIFICATION } from "../data/tickerClassification";
import { gicsSector } from "../utils/scoreMetrics";

// Calendario de resultados de todo el mercado de EE. UU. (pestaña Earnings).
// - Lista del día: calendario de Nasdaq (api.nasdaq.com, responde desde Cloudflare): todas las
//   empresas, BPA estimado (consenso Zacks), BPA publicado, sorpresa, capitalización y hora
//   (antes/después de la sesión) mientras el día no ha pasado.
// - Página del calendario de Yahoo (HTML; su API pide cookie y "crumb", que Yahoo no da a las IP de
//   Cloudflare): nombre del evento ("Q3 2027 Earnings Announcement"), BMO/AMC y el consenso de
//   Yahoo, que es el que usa el resto de la app. Solo se toma si sus empresas coinciden con las de
//   Nasdaq ese día (sin ello Yahoo a veces devuelve la página de otro día).
// - Sector: clasificación fija de la app (gicsSector) o, si no está, el del buscador de Nasdaq
//   (guardado una vez por semana en quote_cache, clave EARNSECTORS).
// Cada día se guarda en memoria y en D1 (quote_cache, clave EARN:AAAA-MM-DD). Al volver a pedir un
// día ya pasado, la hora y el nombre del evento guardados se conservan (Yahoo y Nasdaq dejan de
// darlos una vez publicado el resultado).

export type ReportTime = "BMO" | "AMC" | "TNS";

export interface EarningsRow {
  ticker: string;
  name: string;
  /** "Q3 2027 Earnings" (Yahoo) o null. */
  event: string | null;
  /** Cierre del trimestre fiscal ("Oct/2026", Nasdaq). */
  fiscalQuarter: string | null;
  time: ReportTime;
  epsEst: number | null;
  epsAct: number | null;
  /** Sorpresa en % ((real − estimado) / |estimado|). */
  surprisePct: number | null;
  marketCap: number | null;
  sector: string | null;
}

export interface EarningsDay {
  date: string;
  rows: EarningsRow[];
  source: "nasdaq" | "yahoo" | "nasdaq+yahoo" | "cache" | "none";
  updatedAt: string;
  stale?: boolean;
}

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const NASDAQ_HEADERS = { "User-Agent": UA, Accept: "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" };
const memo = new Map<string, { at: number; day: EarningsDay }>();

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Hoy en Nueva York (AAAA-MM-DD). */
export function todayNY(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function normTime(t: any): ReportTime {
  const s = String(t || "").toUpperCase();
  if (s === "BMO" || s.includes("PRE-MARKET")) return "BMO";
  if (s === "AMC" || s.includes("AFTER-HOURS")) return "AMC";
  return "TNS";
}

const surprise = (est: number | null, act: number | null): number | null =>
  est != null && act != null && est !== 0 ? Number((((act - est) / Math.abs(est)) * 100).toFixed(2)) : null;

/** "$1.34", "($0.12)", "N/A", "$224,448,266,000" → número. */
function money(s: any): number | null {
  if (typeof s !== "string") return null;
  const t = s.trim();
  if (!t || /N\/A|^-+$/i.test(t) || !/\d/.test(t)) return null;
  const neg = /^\(.*\)$/.test(t) || t.startsWith("-");
  const v = Number(t.replace(/[^0-9.]/g, ""));
  return Number.isFinite(v) ? (neg ? -v : v) : null;
}

/** "227.08B", "950.3M", "1.2T" → número. */
function capText(s: string | undefined): number | null {
  const m = /^([\d.]+)\s*([KMBT])?$/i.exec((s || "").trim());
  if (!m) return null;
  const mult = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[(m[2] || "").toUpperCase() as "K"] ?? 1;
  return Number(m[1]) * mult;
}

async function fromNasdaq(date: string): Promise<EarningsRow[]> {
  const r = await fetch(`https://api.nasdaq.com/api/calendar/earnings?date=${date}`, { headers: NASDAQ_HEADERS });
  if (!r.ok) throw new Error(`Nasdaq ${r.status}`);
  const j: any = await r.json();
  const rows: any[] = j?.data?.rows || [];
  return rows
    .map((x) => {
      const epsEst = money(x.epsForecast);
      const epsAct = money(x.eps);
      const sp = Number(x.surprise);
      return {
        ticker: String(x.symbol || "").toUpperCase().replace(/\./g, "-"),
        name: String(x.name || x.symbol || ""),
        event: null,
        fiscalQuarter: x.fiscalQuarterEnding ? String(x.fiscalQuarterEnding) : null,
        time: normTime(x.time),
        epsEst,
        epsAct,
        surprisePct: epsAct != null && Number.isFinite(sp) && String(x.surprise).trim() !== "" ? sp : surprise(epsEst, epsAct),
        marketCap: money(x.marketCap),
        sector: null,
      } as EarningsRow;
    })
    .filter((x) => x.ticker);
}

interface YahooRow {
  ticker: string;
  name: string;
  event: string | null;
  time: ReportTime;
  epsEst: number | null;
  epsAct: number | null;
  surprisePct: number | null;
  marketCap: number | null;
}

const decode = (s: string) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .trim();

/** Tabla de la página del calendario de Yahoo para ese día (hasta 100 filas, de mayor a menor capitalización). */
async function fromYahooPage(date: string): Promise<YahooRow[]> {
  // Sin compresión: con Accept-Encoding, la caché de Yahoo sirve a veces la página de otro día.
  const r = await fetch(`https://finance.yahoo.com/calendar/earnings?day=${date}&offset=0&size=100`, {
    headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "en-US,en;q=0.9", "Accept-Encoding": "identity" },
  });
  if (!r.ok) throw new Error(`Yahoo ${r.status}`);
  const html = await r.text();
  const a = html.indexOf("<tbody");
  const b = html.indexOf("</tbody>", a);
  if (a < 0 || b < 0) return [];
  const body = html.slice(a, b);
  const out: YahooRow[] = [];
  for (const tr of body.split(/<tr\b/).slice(1)) {
    const cell = (id: string) => {
      const m = new RegExp(`data-testid-cell="${id}"[^>]*>([\\s\\S]*?)</td>`).exec(tr);
      return m ? decode(m[1]) : "";
    };
    const ticker = cell("ticker").split(/\s/)[0].toUpperCase().replace(/\./g, "-");
    if (!ticker) continue;
    const ev = cell("eventname");
    const est = money(cell("epsestimate"));
    const act = money(cell("epsactual"));
    const sp = Number(cell("epssurprisepct").replace("+", ""));
    out.push({
      ticker,
      name: cell("companyshortname") || ticker,
      event: ev && ev !== "-" ? ev.replace(/\s+Announcement$/i, "") : null,
      time: normTime(cell("startdatetimetype")),
      epsEst: est,
      epsAct: act,
      surprisePct: act != null && Number.isFinite(sp) ? sp : surprise(est, act),
      marketCap: capText(cell("intradaymarketcap")),
    });
  }
  return out;
}

// ── Sector ─────────────────────────────────────────────────────────────────────────────────
const NASDAQ_SECTOR: Record<string, string> = {
  Finance: "Financials",
  "Health Care": "Healthcare",
  Technology: "Technology",
  "Consumer Discretionary": "Consumer Discretionary",
  "Consumer Staples": "Consumer Staples",
  Industrials: "Industrials",
  "Real Estate": "Real Estate",
  Energy: "Energy",
  Utilities: "Utilities",
  "Basic Materials": "Materials",
  Telecommunications: "Communication Services",
};
let sectorMap: { at: number; map: Record<string, string> } | null = null;
const SECTOR_TTL = 7 * 24 * 3600 * 1000;

async function nasdaqSectors(waitUntil?: (p: Promise<unknown>) => void): Promise<Record<string, string>> {
  if (sectorMap && Date.now() - sectorMap.at < SECTOR_TTL) return sectorMap.map;
  const saved = await recallPayload<Record<string, string>>("EARNSECTORS").catch(() => null);
  if (saved) sectorMap = { at: Date.parse(saved.updatedAt), map: saved.data };
  if (!sectorMap || Date.now() - sectorMap.at >= SECTOR_TTL) {
    const job = (async () => {
      const r = await fetch("https://api.nasdaq.com/api/screener/stocks?tableonly=true&download=true&marketcap=mega|large|mid|small", { headers: NASDAQ_HEADERS });
      if (!r.ok) throw new Error(`Nasdaq screener ${r.status}`);
      const j: any = await r.json();
      const map: Record<string, string> = {};
      for (const x of j?.data?.rows || []) {
        const s = NASDAQ_SECTOR[x.sector];
        if (s && x.symbol) map[String(x.symbol).toUpperCase().replace(/[./]/g, "-")] = s;
      }
      if (Object.keys(map).length > 500) {
        sectorMap = { at: Date.now(), map };
        await rememberPayload("EARNSECTORS", map, 0);
      }
    })().catch((e) => console.warn("[earnings] sectores:", e?.message || e));
    if (sectorMap) waitUntil?.(job);
    else await job;
  }
  return sectorMap?.map ?? {};
}

function sectorOf(ticker: string, nq: Record<string, string>): string | null {
  const fixed = TICKER_CLASSIFICATION[ticker]?.sector;
  return gicsSector(fixed) ?? nq[ticker] ?? null;
}

// ── Día ────────────────────────────────────────────────────────────────────────────────────
/** Tiempo de vida de un día en caché: los pasados ya no cambian; hoy y los próximos, sí. */
function ttl(date: string): number {
  const today = todayNY();
  if (date < today) return date < addDays(today, -3) ? 24 * 3600 * 1000 : 3 * 3600 * 1000;
  return date === today ? 10 * 60 * 1000 : 3 * 3600 * 1000;
}

/** Sector de cada fila al responder (el mapa de Nasdaq puede llegar después de guardar el día). */
async function withSectors(day: EarningsDay, waitUntil?: (p: Promise<unknown>) => void): Promise<EarningsDay> {
  if (day.rows.every((r) => r.sector)) return day;
  const nq = await nasdaqSectors(waitUntil);
  return { ...day, rows: day.rows.map((r) => (r.sector ? r : { ...r, sector: sectorOf(r.ticker, nq) })) };
}

export async function earningsDay(date: string, waitUntil?: (p: Promise<unknown>) => void): Promise<EarningsDay> {
  return withSectors(await loadDay(date, waitUntil), waitUntil);
}

/** Para la tarea programada: renueva hoy (cada hora) o, si está al día, mañana (cada 6 h). Máx. 2-3 conexiones. */
export async function warmEarnings(): Promise<string | null> {
  const today = todayNY();
  for (const [date, maxAge] of [[today, 3600e3], [addDays(today, 1), 6 * 3600e3]] as const) {
    const saved = await recallPayload<EarningsDay>(`EARN:${date}`).catch(() => null);
    if (saved && Date.now() - Date.parse(saved.updatedAt) < maxAge) continue;
    memo.delete(date);
    const d = await loadDay(date, undefined, true);
    return `${date}: ${d.rows.length} (${d.source})`;
  }
  return null;
}

async function loadDay(date: string, waitUntil?: (p: Promise<unknown>) => void, force = false): Promise<EarningsDay> {
  const hit = memo.get(date);
  if (!force && hit && Date.now() - hit.at < ttl(date)) return hit.day;

  const saved = await recallPayload<EarningsDay>(`EARN:${date}`).catch(() => null);
  if (!force && saved && Date.now() - Date.parse(saved.updatedAt) < ttl(date)) {
    memo.set(date, { at: Date.parse(saved.updatedAt), day: saved.data });
    return saved.data;
  }

  const [nq, yh, sectors] = await Promise.all([
    fromNasdaq(date).catch((e) => (console.warn(`[earnings] Nasdaq ${date}:`, e?.message || e), null)),
    fromYahooPage(date).catch((e) => (console.warn(`[earnings] Yahoo ${date}:`, e?.message || e), null)),
    nasdaqSectors(waitUntil),
  ]);

  let rows: EarningsRow[] | null = null;
  let source: EarningsDay["source"] = "none";
  if (nq) {
    rows = nq;
    source = "nasdaq";
    // Yahoo solo si es la página de este día: la mayoría de sus empresas deben estar en la lista de Nasdaq.
    if (yh?.length) {
      const byT = new Map<string, EarningsRow>(nq.map((r) => [r.ticker, r]));
      const common = yh.filter((y) => byT.has(y.ticker)).length;
      if (common >= Math.max(3, yh.length * 0.6)) {
        source = "nasdaq+yahoo";
        for (const y of yh) {
          const r = byT.get(y.ticker);
          if (!r) continue;
          if (y.event) r.event = y.event;
          if (y.time !== "TNS") r.time = y.time;
          // El consenso de Yahoo es el que usa el resto de la app.
          if (y.epsEst != null) {
            r.epsEst = y.epsEst;
            if (y.epsAct != null) r.epsAct = y.epsAct;
            r.surprisePct = r.epsAct != null ? (y.epsAct != null && y.surprisePct != null ? y.surprisePct : surprise(r.epsEst, r.epsAct)) : null;
          }
        }
      }
    }
  } else if (yh?.length && date >= todayNY()) {
    // Sin Nasdaq no se puede comprobar que la página sea de ese día salvo para hoy y los próximos días.
    rows = yh.map((y) => ({ ...y, fiscalQuarter: null, sector: null }));
    source = "yahoo";
  }

  if (rows) {
    // Lo que se supo antes (hora, evento) se conserva cuando las fuentes dejan de darlo.
    const before = new Map<string, EarningsRow>((saved?.data?.rows ?? []).map((r) => [r.ticker, r]));
    for (const r of rows) {
      const old = before.get(r.ticker);
      if (old) {
        if (r.time === "TNS" && old.time !== "TNS") r.time = old.time;
        if (!r.event && old.event) r.event = old.event;
      }
      r.sector = sectorOf(r.ticker, sectors);
    }
    rows.sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0));
    const day: EarningsDay = { date, rows, source, updatedAt: new Date().toISOString() };
    memo.set(date, { at: Date.now(), day });
    await rememberPayload(`EARN:${date}`, day, 0).catch(() => {});
    return day;
  }
  if (saved) {
    const day: EarningsDay = { ...saved.data, source: "cache", stale: true };
    memo.set(date, { at: Date.now() - ttl(date) + 5 * 60 * 1000, day });
    return day;
  }
  return { date, rows: [], source: "none", updatedAt: new Date().toISOString(), stale: true };
}

export const earningsRoutes = new Hono<AppEnv>();

/** Fecha real y a menos de un año de hoy: cada día nuevo se descarga y se guarda en D1. */
function validDay(date: string): boolean {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T12:00:00Z`) : NaN;
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === date && Math.abs(t - Date.now()) < 366 * 86400000;
}

/** Varios días seguidos (1-14) desde `start`: las filas de cada uno. */
earningsRoutes.get("/week", async (c) => {
  const today = todayNY();
  const start = c.req.query("start") || today;
  const days = Math.min(14, Math.max(1, Math.floor(Number(c.req.query("days"))) || 7));
  if (!validDay(start)) return c.json({ error: "start = AAAA-MM-DD" }, 400);
  const dates = Array.from({ length: days }, (_, i) => addDays(start, i));
  const wu = (p: Promise<unknown>) => c.executionCtx.waitUntil(p);
  // De dos en dos para no lanzar 14 consultas a la vez contra Nasdaq y Yahoo.
  const out: EarningsDay[] = [];
  for (let i = 0; i < dates.length; i += 2) out.push(...(await Promise.all(dates.slice(i, i + 2).map((x) => earningsDay(x, wu)))));
  const allPast = dates[dates.length - 1] < addDays(today, -3);
  c.header("Cache-Control", `public, max-age=${allPast ? 3600 : 300}`);
  return c.json({ today, days: out });
});

earningsRoutes.get("/day/:date", async (c) => {
  const date = c.req.param("date");
  if (!validDay(date)) return c.json({ error: "AAAA-MM-DD" }, 400);
  return c.json(await earningsDay(date, (p) => c.executionCtx.waitUntil(p)));
});
