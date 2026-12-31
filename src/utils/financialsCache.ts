// Datos por empresa compartidos por todas las pantallas: estados financieros (GET
// /api/portfolio/financials/:ticker) y ficha con la cotización (GET /api/stock/:ticker). Cada empresa se
// descarga una vez: dos pantallas que la piden a la vez comparten la misma petición y cambiar de pestaña
// no la repite. Toda pantalla nueva debe usar estas funciones y no pedirlo por su cuenta.

import type { Estimates } from "./forecast";

type Fin = { annual: any[]; quarterly: any[] } & Record<string, any>;

const FIN_TTL = 30 * 60 * 1000;
const MAX_PARALLEL = 6; // una cartera grande pediría cientos de empresas a la vez

const financials: Record<string, Fin> = {};
const loadedAt: Record<string, number> = {};
const inFlight = new Map<string, Promise<Fin | null>>();

/** Normalize ticker key to uppercase */
export function normalizeFinancialKey(ticker: string): string {
  return (ticker || "").trim().toUpperCase();
}

const byDateDesc = (a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime();

/** Rehace `annual` y `quarterly` a partir de las series completas (el servidor no las manda dos veces). */
function expand(d: any): Fin {
  const out: any = { ...d };
  if (Array.isArray(d.annualAll)) {
    out.annualAll = [...d.annualAll].sort(byDateDesc);
    if (Array.isArray(d.annualPe)) {
      const pe = new Map<string, any[]>(d.annualPe.map((x: any[]) => [x[0], x]));
      out.annual = out.annualAll
        .filter((a: any) => pe.has(a.date))
        .map((a: any) => {
          const [, yearClose, yearPe, isCurrentYear] = pe.get(a.date)!;
          return { ...a, ...(yearClose !== null ? { yearClose } : {}), ...(yearPe !== null ? { yearPe } : {}), ...(isCurrentYear !== null ? { isCurrentYear } : {}) };
        });
      delete out.annualPe;
    }
  }
  if (Array.isArray(d.quarterlyAll)) {
    out.quarterlyAll = [...d.quarterlyAll].sort(byDateDesc);
    if (typeof d.quarterlyN === "number") out.quarterly = out.quarterlyAll.slice(0, d.quarterlyN);
    delete out.quarterlyN;
  }
  out.annual = [...(out.annual ?? [])].sort(byDateDesc);
  out.quarterly = [...(out.quarterly ?? [])].sort(byDateDesc);
  return out;
}

/** Retrieve cached financials for a ticker if available */
export function getCachedFinancials(ticker: string): Fin | null {
  return financials[normalizeFinancialKey(ticker)] || null;
}

/** Get snapshot of all currently cached financials */
export function getAllCachedFinancials(): Record<string, Fin> {
  return { ...financials };
}

/** Estados de una empresa: de memoria, de la petición en curso o del servidor. null si falla. */
export function getFinancials(ticker: string): Promise<Fin | null> {
  const key = normalizeFinancialKey(ticker);
  if (!key || key === "CASH" || key === "USD") return Promise.resolve(null);
  const have = financials[key];
  if (have && Date.now() - loadedAt[key] < FIN_TTL) return Promise.resolve(have);
  const running = inFlight.get(key);
  if (running) return running;
  const p = fetch(`/api/portfolio/financials/${encodeURIComponent(key)}`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((d) => {
      if (!d || d.error) return have ?? null;
      const fin = expand(d);
      financials[key] = fin;
      if (ticker.trim() !== key) financials[ticker.trim()] = fin;
      loadedAt[key] = Date.now();
      return fin;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

/** Estados de varias empresas, de seis en seis. Devuelve todo lo que hay en memoria. */
export async function fetchFinancialsForTickers(tickers: string[]): Promise<Record<string, Fin>> {
  const queue = Array.from(new Set(tickers.map(normalizeFinancialKey))).filter((t) => t && t !== "CASH" && t !== "USD");
  await Promise.all(
    Array.from({ length: Math.min(MAX_PARALLEL, queue.length) }, async () => {
      for (let t = queue.shift(); t; t = queue.shift()) await getFinancials(t);
    })
  );
  return getAllCachedFinancials();
}

// ---------------------------------------------------------------- ficha de la acción

const stocks = new Map<string, { at: number; data: Promise<any | null> }>();

/**
 * Ficha de /api/stock (precio, objetivos, beta, perfil…), o null si falla. `maxAgeMs`: antigüedad que
 * admite la pantalla; los cálculos de valoración admiten 10 minutos, el precio en vivo pide 0.
 */
export function getStock(ticker: string, maxAgeMs = 10 * 60 * 1000): Promise<any | null> {
  const key = normalizeFinancialKey(ticker);
  const hit = stocks.get(key);
  if (hit && Date.now() - hit.at < Math.max(maxAgeMs, 5000)) return hit.data;
  const data = fetch(`/api/stock/${encodeURIComponent(key)}`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((d) => {
      if (!d) stocks.delete(key); // un fallo no se recuerda
      return d;
    });
  stocks.set(key, { at: Date.now(), data });
  return data;
}

const valuations = new Map<string, { at: number; data: Promise<any | null> }>();

/** Serie de múltiplos de /api/valuation (15 minutos en memoria), o null si falla. */
export function getValuation(ticker: string): Promise<any | null> {
  const key = normalizeFinancialKey(ticker);
  const hit = valuations.get(key);
  if (hit && Date.now() - hit.at < 15 * 60 * 1000) return hit.data;
  const data = fetch(`/api/valuation/${encodeURIComponent(key)}`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((d) => {
      if (!d) valuations.delete(key);
      return d;
    });
  valuations.set(key, { at: Date.now(), data });
  return data;
}

// Desglose por negocio (GET /api/sec/segments/:ticker) y cifras propias (GET /api/sec/kpis/:ticker). Cambian con cada
// informe trimestral; null = la empresa no lo publica. Un fallo no se guarda y se distingue lanzando un error.
const SEC_TTL = 15 * 60 * 1000;
const secCache = new Map<string, { at: number; p: Promise<any> }>();
function getSec(path: "segments" | "kpis", ticker: string): Promise<any> {
  const key = `${path}:${normalizeFinancialKey(ticker)}`, have = secCache.get(key);
  if (have && Date.now() - have.at < SEC_TTL) return have.p;
  const p = fetch(`/api/sec/${path}/${encodeURIComponent(normalizeFinancialKey(ticker))}`).then((r) => {
    if (r.ok) return r.json();
    if (r.status === 404) return null;
    throw new Error(`HTTP ${r.status}`);
  });
  secCache.set(key, { at: Date.now(), p });
  p.catch(() => secCache.delete(key));
  return p;
}
export const getSegments = (ticker: string) => getSec("segments", ticker);
export const getKpis = (ticker: string) => getSec("kpis", ticker);

/** Previsiones de los analistas (GET /api/estimates/:ticker), o null si no hay ninguna o falla. */
const estimates = new Map<string, { at: number; p: Promise<Estimates | null> }>();
export function getEstimates(ticker: string): Promise<Estimates | null> {
  const key = normalizeFinancialKey(ticker), have = estimates.get(key);
  if (have && Date.now() - have.at < 60 * 60 * 1000) return have.p;
  const p = fetch(`/api/estimates/${encodeURIComponent(key)}`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((d: any) => {
      if (!d || d.stale) estimates.delete(key); // un fallo no se recuerda
      return d && (d.years?.length || d.quarters?.length) ? (d as Estimates) : null;
    });
  estimates.set(key, { at: Date.now(), p });
  return p;
}
