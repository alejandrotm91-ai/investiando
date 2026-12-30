import { Hono } from "hono";
import { forwardPeUsd } from "./foreignUsd";
import type { AppEnv } from "./env";
import { getYahoo } from "./yahoo";
import { rememberPayload, recallPayload } from "./quoteCache";
import { secFetch } from "./sec/client";
import { ensureServerScoreBenchmarks } from "./scores";
import { getAllBenchmarks, type BenchmarkRow } from "../utils/scoreBenchmarks";
import { buildScores, type RawFeatures } from "../utils/engine";
import { gicsSector } from "../utils/scoreMetrics";
import { TICKER_CLASSIFICATION } from "../data/tickerClassification";
import { normName, parseNport, tag, type NportHolding } from "./nport";

// ETF y fondos: qué hay dentro y sus métricas "mirando a través".
// 1) Yahoo (topHoldings, fundProfile…): 10 mayores posiciones, sectores, gastos, patrimonio y
//    múltiplos del fondo (Yahoo da los inversos: P/E = 1 / priceToEarnings).
// 2) SEC N-PORT: cartera completa del último informe trimestral público (1-2 meses de retraso).
//    Fondo → serie (company_tickers_mf.json) → último NPORT-P de la serie (feed atom de EDGAR) →
//    primary_doc.xml. Las posiciones traen nombre y CUSIP, no ticker: se cruzan por nombre con
//    company_tickers.json (≈98-99 % del peso en SMH, QQQ o VOO) y por CUSIP en las acciones de
//    dos clases (GOOG/GOOGL, BRK…).
// 3) Métricas del fondo con las de cada empresa en la referencia del score (scores.ts, estados de la
//    SEC + Yahoo): PER armónico, PER previsto, PEG, crecimiento, márgenes, ROIC, rentabilidad del
//    flujo libre y por dividendo y score de salud, ponderados por peso, con la cobertura indicada.

const DAY = 86400000;
const HOLDINGS_TTL = DAY; // se comprueba si hay un N-PORT nuevo como mucho una vez al día
const RESPONSE_TTL = 6 * 60 * 60 * 1000;
const MAX_SENT = 300; // posiciones que se envían al navegador
/** Fondos sin N-PORT (son «unit trusts») y otro que sigue el mismo índice con las mismas acciones: S&P 500 y S&P MidCap 400. */
const SAME_INDEX: Record<string, string> = { SPY: "VOO", MDY: "IJH" };
const HOLDINGS_VERSION = 2; // 2: las permutas sobre acciones cuentan como acciones

interface StoredHoldings {
  seriesId: string;
  cik: number;
  accession: string;
  filed: string;
  periodEnd: string | null;
  seriesName: string | null;
  netAssets: number | null;
  count: number;
  holdings: NportHolding[];
  otherPct: number; // peso de las posiciones no guardadas
  checkedAt: number;
  version?: number;
}

const num = (v: any): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const r2 = (v: number | null) => (v === null || !Number.isFinite(v) ? null : Number(v.toFixed(2)));

// ---------- Fondo → serie de la SEC ----------------------------------------------------------

let mfIndex: Map<string, { cik: number; seriesId: string }> | null = null;
async function seriesOf(ticker: string, ua?: string): Promise<{ cik: number; seriesId: string } | null> {
  if (!mfIndex) {
    const r = await secFetch("https://www.sec.gov/files/company_tickers_mf.json", ua);
    if (!r.ok) throw new Error(`company_tickers_mf ${r.status}`);
    const j: any = await r.json();
    const f: string[] = j.fields || [];
    const iC = f.indexOf("cik"), iS = f.indexOf("seriesId"), iT = f.indexOf("symbol");
    mfIndex = new Map();
    for (const row of j.data || []) mfIndex.set(String(row[iT]).toUpperCase(), { cik: Number(row[iC]), seriesId: String(row[iS]) });
  }
  return mfIndex.get(ticker) ?? mfIndex.get(ticker.replace(/-/g, ".")) ?? null;
}

// ---------- Nombre de empresa → ticker ---------------------------------------------------------

let nameIndex: Map<string, string> | null = null;
async function tickerIndex(ua?: string): Promise<Map<string, string>> {
  if (nameIndex) return nameIndex;
  const r = await secFetch("https://www.sec.gov/files/company_tickers.json", ua);
  if (!r.ok) throw new Error(`company_tickers ${r.status}`);
  const j: any = await r.json();
  const idx = new Map<string, string>();
  // El primer ticker de cada empresa es el principal (la lista va por capitalización)
  for (const row of Object.values<any>(j)) {
    const k = normName(String(row.title || ""));
    if (k && !idx.has(k)) idx.set(k, String(row.ticker).toUpperCase().replace(/\./g, "-"));
  }
  nameIndex = idx;
  return idx;
}

// ---------- N-PORT --------------------------------------------------------------------------

async function latestNport(seriesId: string, ua?: string): Promise<{ accession: string; folder: string; filed: string } | null> {
  const r = await secFetch(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${seriesId}&type=NPORT-P&dateb=&owner=include&count=10&output=atom`, ua);
  if (!r.ok) return null;
  const xml = await r.text();
  const entry = xml.split("<entry>")[1];
  if (!entry) return null;
  const href = tag(entry, "filing-href");
  const filed = tag(entry, "filing-date");
  const accession = tag(entry, "accession-number");
  if (!href || !accession) return null;
  return { accession, folder: href.replace(/\/[^/]*$/, ""), filed: filed || "" };
}

/** Cartera completa del último N-PORT del fondo (guardada en D1; se renueva si hay un informe nuevo). */
async function fundHoldings(ticker: string, ua?: string, waitUntil?: (p: Promise<unknown>) => void): Promise<StoredHoldings | null> {
  const key = `ETFH:${ticker}`;
  const saved = await recallPayload<StoredHoldings>(key);
  // Guardado antes de leer las permutas: solo se rehace si el fondo tiene derivados que pesen
  const old = !!saved?.data && saved.data.version !== HOLDINGS_VERSION && saved.data.holdings.some((h) => h.k === "DE" && Math.abs(h.p) > 0.05);
  if (saved?.data && !old && Date.now() - (saved.data.checkedAt || 0) < HOLDINGS_TTL) return saved.data;
  try {
    const series = saved?.data ? { cik: saved.data.cik, seriesId: saved.data.seriesId } : await seriesOf(ticker, ua);
    if (!series) return null;
    const latest = await latestNport(series.seriesId, ua);
    if (!latest) return saved?.data ?? null;
    let out: StoredHoldings;
    if (saved?.data && !old && saved.data.accession === latest.accession) {
      out = { ...saved.data, checkedAt: Date.now() };
    } else {
      const [r, names] = await Promise.all([secFetch(`${latest.folder}/primary_doc.xml`, ua), tickerIndex(ua)]);
      if (!r.ok) return saved?.data ?? null;
      const parsed = parseNport(await r.text(), names);
      if (!parsed.holdings.length) return saved?.data ?? null;
      out = { ...parsed, seriesId: series.seriesId, cik: series.cik, accession: latest.accession, filed: latest.filed, checkedAt: Date.now(), version: HOLDINGS_VERSION };
    }
    const p = rememberPayload(key, out, 0).catch(() => {});
    if (waitUntil) waitUntil(p);
    else await p;
    return out;
  } catch (e) {
    console.error("etf nport", ticker, e);
    return saved?.data ?? null;
  }
}

// ---------- Yahoo ----------------------------------------------------------------------------

const YAHOO_SECTORS: Record<string, string> = {
  realestate: "Real Estate",
  consumer_cyclical: "Consumer Discretionary",
  basic_materials: "Materials",
  consumer_defensive: "Consumer Staples",
  technology: "Technology",
  communication_services: "Communication Services",
  financial_services: "Financials",
  utilities: "Utilities",
  industrials: "Industrials",
  energy: "Energy",
  healthcare: "Healthcare",
};

async function yahooFund(ticker: string): Promise<any | null> {
  const yf = getYahoo();
  const r: any = await Promise.race([
    yf.quoteSummary(ticker, { modules: ["topHoldings", "fundProfile", "defaultKeyStatistics", "summaryDetail", "price", "quoteType"] }, { validateResult: false }).catch(() => null),
    new Promise((ok) => setTimeout(() => ok(null), 9000)),
  ]);
  if (!r) return null;
  const th = r.topHoldings || {};
  const fp = r.fundProfile || {};
  const ks = r.defaultKeyStatistics || {};
  const sd = r.summaryDetail || {};
  const inv = (v: any) => (num(v) && v > 0 ? r2(1 / v) : null);
  const sectors = (Array.isArray(th.sectorWeightings) ? th.sectorWeightings : [])
    .flatMap((o: any) => Object.entries(o || {}))
    .map(([k, v]: [string, any]) => ({ sector: YAHOO_SECTORS[k] || k, pct: r2((num(v) ?? 0) * 100) as number }))
    .filter((s: any) => s.pct > 0)
    .sort((a: any, b: any) => b.pct - a.pct);
  return {
    quoteType: r.quoteType?.quoteType || r.price?.quoteType || null,
    name: r.price?.longName || r.price?.shortName || r.quoteType?.longName || null,
    price: num(r.price?.regularMarketPrice) ?? num(sd.previousClose),
    profile: {
      family: fp.family || ks.fundFamily || null,
      category: fp.categoryName || ks.category || null,
      legalType: fp.legalType || ks.legalType || null,
      expenseRatio: r2((num(fp.feesExpensesInvestment?.annualReportExpenseRatio) ?? NaN) * 100),
      categoryExpenseRatio: r2((num(fp.feesExpensesInvestmentCat?.annualReportExpenseRatio) ?? NaN) * 100),
      turnover: r2((num(fp.feesExpensesInvestment?.annualHoldingsTurnover) ?? NaN) * 100),
      totalAssets: num(ks.totalAssets) ?? num(sd.totalAssets),
      yield: r2((num(ks.yield) ?? num(sd.yield) ?? NaN) * 100),
      inception: (() => {
        const d = ks.fundInceptionDate ? new Date(ks.fundInceptionDate) : null;
        return d && !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
      })(),
      beta3y: num(ks.beta3Year),
      ytdReturn: r2((num(ks.ytdReturn) ?? NaN) * 100),
      return3y: r2((num(ks.threeYearAverageReturn) ?? NaN) * 100),
      return5y: r2((num(ks.fiveYearAverageReturn) ?? NaN) * 100),
      trailingPE: num(sd.trailingPE),
    },
    top: (Array.isArray(th.holdings) ? th.holdings : []).map((h: any) => ({
      symbol: h.symbol ? String(h.symbol).toUpperCase() : null,
      name: h.holdingName || h.symbol || "",
      pct: r2((num(h.holdingPercent) ?? 0) * 100),
    })),
    sectors,
    ratios: {
      pe: inv(th.equityHoldings?.priceToEarnings),
      pb: inv(th.equityHoldings?.priceToBook),
      ps: inv(th.equityHoldings?.priceToSales),
      pcf: inv(th.equityHoldings?.priceToCashflow),
    },
    alloc: {
      stock: r2((num(th.stockPosition) ?? NaN) * 100),
      bond: r2((num(th.bondPosition) ?? NaN) * 100),
      cash: r2((num(th.cashPosition) ?? NaN) * 100),
      other: r2(((num(th.otherPosition) ?? 0) + (num(th.preferredPosition) ?? 0) + (num(th.convertiblePosition) ?? 0)) * 100),
    },
  };
}

// ---------- Mirar a través ---------------------------------------------------------------------

function sectorOf(ticker: string, bench?: BenchmarkRow | null): string | null {
  const cls = TICKER_CLASSIFICATION[ticker] || TICKER_CLASSIFICATION[ticker.replace("-", ".")];
  return gicsSector(cls?.sector) ?? bench?.sector ?? null;
}

/** Media ponderada de una métrica (con recorte de extremos) sobre las posiciones que la tienen. */
function wavg(list: { w: number; v: number | null | undefined }[], lo = -Infinity, hi = Infinity) {
  let s = 0, ws = 0;
  for (const { w, v } of list) {
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    s += w * Math.max(lo, Math.min(hi, v));
    ws += w;
  }
  return { value: ws > 0 ? s / ws : null, weight: ws };
}

/** PER de la cartera = precio total ÷ beneficio total, es decir, media armónica ponderada. */
function harmonic(list: { w: number; pe: number | null | undefined }[]) {
  let inv = 0, ws = 0;
  for (const { w, pe } of list) {
    if (typeof pe !== "number" || !(pe > 0)) continue;
    inv += w / pe;
    ws += w;
  }
  return { value: inv > 0 ? ws / inv : null, weight: ws };
}

export interface ExtraQuote {
  pe: number | null;
  forwardPe: number | null;
  divYield: number | null;
}

/**
 * Métricas del fondo a partir de sus posiciones. Crecimiento, márgenes, ROIC, flujo libre y score salen
 * de la referencia del score (empresas con estados de la SEC); el PER, el PER previsto y el dividendo
 * de las que no están en ella (extranjeras como TSMC o ASML) se completan con la cotización de Yahoo.
 */
export function lookThrough(holdings: { ticker: string | null; name: string; pct: number }[], extra: Map<string, ExtraQuote> = new Map()) {
  const all = getAllBenchmarks();
  const bench = new Map(all.map((b) => [b.symbol.toUpperCase(), b]));
  const equity = holdings.filter((h) => h.pct > 0);
  const totalPct = equity.reduce((s, h) => s + h.pct, 0) || 1;
  const covered = equity
    .map((h) => ({ h, b: h.ticker ? bench.get(h.ticker) ?? bench.get(h.ticker === "GOOG" ? "GOOGL" : h.ticker === "BRK-A" ? "BRK-B" : "") ?? null : null }))
    .filter((x): x is { h: (typeof equity)[number]; b: BenchmarkRow } => !!x.b);
  const cov = covered.reduce((s, x) => s + x.h.pct, 0);

  // Score de salud de cada empresa cubierta (misma comparación por sector que Holdings → Health)
  const rows: RawFeatures[] = covered.map(({ b }) => ({ symbol: b.symbol, name: b.quote?.name || b.symbol, sector: b.sector || "", ...b.metrics, ...(b.flags || {}) }));
  const scored = new Map(buildScores(rows).map((r) => [r.symbol.toUpperCase(), r]));

  const W = (f: (b: BenchmarkRow) => number | null | undefined) => covered.map(({ h, b }) => ({ w: h.pct, v: f(b) }));
  const coveredSet = new Set(covered.map((x) => x.h));
  const others = equity.filter((h) => !coveredSet.has(h) && h.ticker && extra.has(h.ticker)).map((h) => ({ h, q: extra.get(h.ticker as string)! }));
  const pe = harmonic([...covered.map(({ h, b }) => ({ w: h.pct, pe: b.metrics.trailing_pe })), ...others.map(({ h, q }) => ({ w: h.pct, pe: q.pe }))]);
  const fpe = harmonic([...covered.map(({ h, b }) => ({ w: h.pct, pe: b.metrics.forward_pe })), ...others.map(({ h, q }) => ({ w: h.pct, pe: q.forwardPe }))]);
  const dy = wavg([...covered.map(({ h, b }) => ({ w: h.pct, v: b.quote?.divYield ?? 0 })), ...others.map(({ h, q }) => ({ w: h.pct, v: q.divYield ?? 0 }))]);
  const eps = wavg(W((b) => b.metrics.eps_cagr), -30, 60);
  const rev = wavg(W((b) => b.metrics.revenue_cagr), -30, 60);
  const score = wavg(covered.map(({ h, b }) => ({ w: h.pct, v: scored.get(b.symbol.toUpperCase())?.scores.balanced ?? null })));
  const factor = (f: "growth" | "quality" | "stability" | "valuation") =>
    r2(wavg(covered.map(({ h, b }) => ({ w: h.pct, v: scored.get(b.symbol.toUpperCase())?.factors[f] ?? null }))).value);

  // Sectores con todas las posiciones (las que no se reconocen van a "Other")
  const bySector = new Map<string, number>();
  for (const h of equity) {
    const s = (h.ticker && sectorOf(h.ticker, bench.get(h.ticker))) || "Other";
    bySector.set(s, (bySector.get(s) || 0) + h.pct);
  }
  const peg = pe.value && eps.value && eps.value > 0 ? pe.value / eps.value : null;

  return {
    coveragePct: r2((cov / totalPct) * 100),
    holdingsCovered: covered.length,
    pe: r2(pe.value),
    peCoveragePct: r2((pe.weight / totalPct) * 100),
    forwardPe: r2(fpe.value),
    forwardPeCoveragePct: r2((fpe.weight / totalPct) * 100),
    epsGrowth3y: r2(eps.value),
    revenueGrowth3y: r2(rev.value),
    peg: r2(peg),
    operatingMargin: r2(wavg(W((b) => b.metrics.operating_margin), -50, 80).value),
    grossMargin: r2(wavg(W((b) => b.metrics.gross_margin), 0, 100).value),
    roic: r2(wavg(W((b) => b.metrics.roic), -50, 100).value),
    fcfYield: r2(wavg(W((b) => b.metrics.fcf_yield), -20, 30).value),
    dividendYield: r2(dy.value),
    quotedPct: r2(((cov + others.reduce((s, x) => s + x.h.pct, 0)) / totalPct) * 100),
    beta: r2(wavg(W((b) => b.metrics.beta)).value),
    healthScore: r2(score.value),
    factors: { growth: factor("growth"), quality: factor("quality"), stability: factor("stability"), valuation: factor("valuation") },
    sectors: [...bySector.entries()].map(([sector, v]) => ({ sector, pct: r2((v / totalPct) * 100) as number })).sort((a, b) => b.pct - a.pct),
    perHolding: new Map<string, any>([
      ...others.map(({ h, q }) => [h.ticker as string, { pe: r2(q.pe), forwardPe: r2(q.forwardPe) }] as [string, any]),
      ...covered.map(({ b }) => {
        const s = scored.get(b.symbol.toUpperCase());
        return [
          b.symbol.toUpperCase(),
          {
            sector: b.sector,
            pe: b.metrics.trailing_pe ?? null,
            forwardPe: b.metrics.forward_pe ?? null,
            epsGrowth3y: b.metrics.eps_cagr ?? null,
            revenueGrowth3y: b.metrics.revenue_cagr ?? null,
            roic: b.metrics.roic ?? null,
            score: s?.scores.balanced ?? null,
          },
        ] as [string, any];
      }),
    ]),
  };
}

/** PER, PER previsto y dividendo de Yahoo para las posiciones fuera de la referencia (las 100 de más peso). */
async function extraQuotes(fund: string, list: { ticker: string | null; pct: number }[], waitUntil?: (p: Promise<unknown>) => void): Promise<Map<string, ExtraQuote>> {
  const inBench = new Set(getAllBenchmarks().map((b) => b.symbol.toUpperCase()));
  const want = list
    .filter((h) => h.ticker && !inBench.has(h.ticker) && !(h.ticker === "GOOG" && inBench.has("GOOGL")) && !(h.ticker === "BRK-A" && inBench.has("BRK-B")))
    .sort((a, b) => b.pct - a.pct)
    .slice(0, 100)
    .map((h) => h.ticker as string);
  const out = new Map<string, ExtraQuote>();
  if (!want.length) return out;
  const ask = (): Promise<any> =>
    Promise.race([getYahoo().quote(want, {}, { validateResult: false }).catch(() => null), new Promise((ok) => setTimeout(() => ok(null), 7000))]);
  try {
    // Yahoo falla a menudo desde Cloudflare: un reintento y, si no, las últimas cotizaciones guardadas
    let r: any = await ask();
    if (!Array.isArray(r) || !r.length) r = await ask();
    if (!Array.isArray(r) || !r.length) {
      const saved = await recallPayload<[string, ExtraQuote][]>(`ETFQ:${fund}`);
      return new Map(saved?.data ?? []);
    }
    for (const q of r) {
      if (!q?.symbol) continue;
      const pe = num(q.trailingPE);
      const fpe = q.financialCurrency && q.financialCurrency !== "USD" ? forwardPeUsd(q.regularMarketPrice, q.epsForward, q.trailingPE, q.forwardPE) : num(q.forwardPE);
      const dy = num(q.trailingAnnualDividendYield) ?? (num(q.dividendYield) !== null ? (q.dividendYield as number) / 100 : null);
      out.set(String(q.symbol).toUpperCase(), { pe: pe && pe > 0 ? pe : null, forwardPe: fpe && fpe > 0 ? fpe : null, divYield: dy !== null ? dy * 100 : null });
    }
    const p = rememberPayload(`ETFQ:${fund}`, [...out.entries()], 6 * 60 * 60 * 1000).catch(() => {});
    if (waitUntil) waitUntil(p);
  } catch {
    // sin cotización: esas posiciones quedan fuera del PER
  }
  return out;
}

// ---------- Ruta -------------------------------------------------------------------------------

export async function etfData(ticker: string, env: { SEC_USER_AGENT?: string }, waitUntil?: (p: Promise<unknown>) => void) {
  const [yahooLive, nport] = await Promise.all([yahooFund(ticker).catch(() => null), fundHoldings(SAME_INDEX[ticker] ?? ticker, env.SEC_USER_AGENT, waitUntil)]);
  // Datos del fondo en Yahoo: si fallan (pasa desde Cloudflare), los últimos buenos guardados
  let yh = yahooLive?.quoteType ? yahooLive : null;
  if (yh) {
    const p = rememberPayload(`ETFY:${ticker}`, yh, 6 * 60 * 60 * 1000).catch(() => {});
    if (waitUntil) waitUntil(p);
  } else {
    yh = (await recallPayload<any>(`ETFY:${ticker}`))?.data ?? null;
  }
  const qt = yh?.quoteType ? String(yh.quoteType).toUpperCase() : null;
  const isFund = qt ? qt === "ETF" || qt === "MUTUALFUND" : !!nport;
  if (!isFund) return { ticker, isFund: false };

  await ensureServerScoreBenchmarks(waitUntil);

  // Posiciones para mirar a través: N-PORT (completa) o, sin ella, las 10 mayores de Yahoo
  const equityNport = nport ? nport.holdings.filter((h) => h.k === "EC" || h.k === null) : [];
  const source: "nport" | "yahoo" | null = equityNport.length ? "nport" : yh?.top?.length ? "yahoo" : null;
  const ltInput: { ticker: string | null; name: string; pct: number }[] =
    source === "nport"
      ? equityNport.map((h) => ({ ticker: h.t, name: h.n, pct: h.p }))
      : source === "yahoo"
        ? yh.top.map((h: any) => ({ ticker: h.symbol ? h.symbol.replace(/\./g, "-") : null, name: h.name, pct: h.pct ?? 0 }))
        : [];
  const extra = await extraQuotes(ticker, ltInput, waitUntil);
  const lt = source ? lookThrough(ltInput, extra) : null;

  const per = lt?.perHolding ?? new Map();
  const mappedPct = nport ? equityNport.filter((h) => h.t).reduce((s, h) => s + h.p, 0) : null;
  const equityPct = nport ? equityNport.reduce((s, h) => s + h.p, 0) : null;
  const countries = new Map<string, number>();
  if (nport) for (const h of nport.holdings) if (h.k === "EC" && h.ctry) countries.set(h.ctry, (countries.get(h.ctry) || 0) + h.p);

  const { perHolding: _drop, ...ltOut } = lt || ({} as any);
  return {
    ticker,
    isFund: true,
    name: yh?.name || nport?.seriesName || ticker,
    quoteType: qt,
    asOf: new Date().toISOString(),
    profile: yh?.profile ?? null,
    yahoo: yh ? { top: yh.top, sectors: yh.sectors, ratios: yh.ratios, alloc: yh.alloc } : null,
    nport: nport
      ? {
          seriesName: nport.seriesName,
          via: SAME_INDEX[ticker] ?? null, // cartera de otro fondo del mismo índice
          filed: nport.filed,
          periodEnd: nport.periodEnd,
          netAssets: nport.netAssets,
          count: nport.count,
          equityPct: r2(equityPct),
          mappedPct: r2(equityPct ? ((mappedPct ?? 0) / equityPct) * 100 : null),
          countries: [...countries.entries()].map(([c, v]) => ({ country: c, pct: r2(v) as number })).sort((a, b) => b.pct - a.pct).slice(0, 12),
          holdings: nport.holdings.slice(0, MAX_SENT).map((h) => ({
            name: h.n,
            ticker: h.t,
            pct: r2(h.p),
            value: h.v,
            type: h.k,
            country: h.ctry,
            ...(h.t && per.get(h.t) ? per.get(h.t) : {}),
          })),
        }
      : null,
    lookThrough: lt ? { source, ...ltOut, perHolding: undefined } : null,
    // Respuesta completa (Yahoo en vivo y P/E de la mayoría de la cartera): se guarda más tiempo en memoria
    complete: !!yahooLive?.quoteType && !!lt && (lt.peCoveragePct ?? 0) >= 50,
  };
}

const memo = new Map<string, { at: number; data: any }>();

export const etfRoutes = new Hono<AppEnv>();

etfRoutes.get("/:ticker", async (c) => {
  const ticker = c.req.param("ticker").trim().toUpperCase().replace(/\./g, "-");
  if (!/^[A-Z0-9^=-]{1,12}$/.test(ticker)) return c.json({ error: "Invalid ticker" }, 400);
  const hit = memo.get(ticker);
  if (hit && Date.now() - hit.at < RESPONSE_TTL) {
    c.header("Cache-Control", "public, max-age=1800");
    return c.json(hit.data);
  }
  try {
    const data = await etfData(ticker, c.env, (p) => c.executionCtx.waitUntil(p));
    const complete = !!(data as any).complete;
    if (data.isFund) {
      // Mayores posiciones, en pequeño, para los grupos del Dip Finder (GET /api/dipfinder/etfs)
      const d = data as any;
      const nport = (d.nport?.holdings ?? []).filter((h: any) => h.ticker).slice(0, 60).map((h: any) => h.ticker);
      const top = nport.length ? nport : (d.yahoo?.top ?? []).map((h: any) => h.symbol).filter(Boolean);
      if (top.length) c.executionCtx.waitUntil(rememberPayload(`ETFTOP:${ticker}`, top, 6 * 60 * 60 * 1000).catch(() => {}));
    }
    if (data.isFund && memo.size > 200) memo.delete(memo.keys().next().value!);
    if (data.isFund) memo.set(ticker, { at: complete ? Date.now() : Date.now() - RESPONSE_TTL + 5 * 60 * 1000, data });
    c.header("Cache-Control", `public, max-age=${complete ? 1800 : 300}`);
    return c.json(data);
  } catch (e: any) {
    console.error("etf", ticker, e);
    return c.json({ error: "No fund data available", code: "NO_DATA" }, 503);
  }
});
