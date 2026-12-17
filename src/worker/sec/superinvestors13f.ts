// Carteras de los superinversores al día con sus 13F-HR de la SEC (como los estados financieros y los
// KPIs de las empresas). La tarea programada revisa cada gestora cada 12 h (lista de informes de
// data.sec.gov, 1 conexión); si hay un 13F nuevo o una enmienda, descarga ese trimestre y el anterior
// (para la actividad) y los guarda en D1 (sec_13f). Al leer se traduce cada CUSIP a ticker (semilla
// cusipSeed.ts → tabla cusip_tickers → OpenFIGI) y se calcula la actividad frente al trimestre anterior.
// Sin datos de la SEC, la app sigue con los fijos de src/data/superinvestors.

import { secFetch, cik10, fetchBudgetLeft, useFetchBudget, BudgetExhausted } from "./client";
import { parseInfoTable, parseCover, aggregatePositions, activityOf, titleCase, periodLabel, filingLabel, type F13Row, type F13Position } from "./thirteenF";
import { CUSIP_SEED } from "./cusipSeed";
import { normName } from "../nport";
import { TICKER_CLASSIFICATION } from "../../data/tickerClassification";
import { applySuperinvestorUpdates, type SuperinvestorHolding, type SuperinvestorMeta } from "../../data/superinvestors";

// Clave de src/data/superinvestors → CIK de quien presenta el 13F. Pershing Square presenta desde el
// T2 2026 como "Pershing Square Inc." (la gestora antigua, 1336528, solo avisos 13F-NT) y Greenlight
// como "DME Capital Management, LP"; comprobado acción por acción con el 13F del T2 2026.
export const FILERS: Record<string, number> = {
  buffett: 1067983, // Berkshire Hathaway Inc
  ackman: 2026053, // Pershing Square Inc.
  hohn: 1647251, // TCI Fund Management Ltd
  tepper: 1656456, // Appaloosa LP
  klarman: 1061768, // Baupost Group LLC (declara los valores en miles)
  gates: 1166559, // Gates Foundation Trust
  lilu: 1709323, // Himalaya Capital Management LLC
  einhorn: 1489933, // DME Capital Management, LP (Greenlight)
  gerstner: 1541617, // Altimeter Capital Management, LP
  laffont: 1135730, // Coatue Management LLC
  coleman: 1167483, // Tiger Global Management LLC
  aschenbrenner: 2045724, // Situational Awareness LP
};

const CHECK_EVERY_MS = 12 * 3600 * 1000;

interface FilingRef {
  form: string;
  filed: string;
  period: string;
  accession: string;
}

async function listFilings(cik: number, ua?: string): Promise<FilingRef[]> {
  const r = await secFetch(`https://data.sec.gov/submissions/CIK${cik10(cik)}.json`, ua);
  if (!r.ok) throw new Error(`submissions ${r.status}`);
  const j: any = await r.json();
  const f = j.filings?.recent || {};
  const out: FilingRef[] = [];
  for (let i = 0; i < (f.form?.length || 0); i++) {
    if (f.form[i] !== "13F-HR" && f.form[i] !== "13F-HR/A") continue;
    out.push({ form: f.form[i], filed: f.filingDate[i], period: f.reportDate[i], accession: f.accessionNumber[i] });
  }
  return out;
}

/** Filas de un informe (original o enmienda) y su tipo de enmienda. 2-3 conexiones. */
async function readFiling(cik: number, accession: string, ua?: string): Promise<{ rows: F13Row[]; amendmentType: string | null; period: string | null }> {
  const folder = `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replace(/-/g, "")}`;
  const ir = await secFetch(`${folder}/index.json`, ua);
  if (!ir.ok) throw new Error(`index ${ir.status} ${accession}`);
  const items: any[] = ((await ir.json()) as any).directory?.item || [];
  const names: string[] = items.map((x) => String(x.name));
  const cover = names.includes("primary_doc.xml") ? parseCover(await (await secFetch(`${folder}/primary_doc.xml`, ua)).text()) : { period: null, amendmentType: null };
  const rows: F13Row[] = [];
  for (const n of names.filter((n) => /\.xml$/i.test(n) && n !== "primary_doc.xml")) {
    const t = await (await secFetch(`${folder}/${n}`, ua)).text();
    if (/infoTable>/.test(t)) rows.push(...parseInfoTable(t));
  }
  return { rows, ...cover };
}

/**
 * Posiciones de un trimestre combinando el original y sus enmiendas por orden de presentación: una
 * enmienda "RESTATEMENT" sustituye todo; "NEW HOLDINGS" añade posiciones (las que tenían trato
 * confidencial); las que solo corrigen la portada no traen tabla y no cambian nada.
 */
async function buildPeriod(cik: number, refs: FilingRef[], ua?: string) {
  let rows: F13Row[] = [];
  const sorted = [...refs].sort((a, b) => (a.filed + a.accession).localeCompare(b.filed + b.accession));
  for (const ref of sorted) {
    const f = await readFiling(cik, ref.accession, ua);
    if (!f.rows.length) continue;
    if (ref.form === "13F-HR" || /restat/i.test(f.amendmentType || "")) rows = f.rows;
    else rows = rows.concat(f.rows);
  }
  return aggregatePositions(rows, refs[0].period);
}

async function storedPeriods(db: D1Database, investor: string): Promise<Map<string, string>> {
  const r = await db.prepare("SELECT period, accessions FROM sec_13f WHERE investor = ?").bind(investor).all<{ period: string; accessions: string }>();
  return new Map((r.results || []).map((x) => [x.period, x.accessions]));
}

/** Revisa una gestora y guarda los trimestres nuevos o enmendados (el último y el anterior). */
export async function sync13F(db: D1Database, investor: string, ua?: string, force = false): Promise<{ investor: string; periods: string[]; skipped?: string }> {
  const cik = FILERS[investor];
  if (!cik) throw new Error(`Gestora desconocida: ${investor}`);
  const filings = await listFilings(cik, ua);
  const byPeriod = new Map<string, FilingRef[]>();
  for (const f of filings) byPeriod.set(f.period, [...(byPeriod.get(f.period) || []), f]);
  const periods = [...byPeriod.keys()].sort().reverse().slice(0, 2);
  const stored = await storedPeriods(db, investor);
  const done: string[] = [];
  for (const period of periods) {
    const refs = byPeriod.get(period)!;
    const accessions = JSON.stringify(refs.map((r) => r.accession).sort());
    if (!force && stored.get(period) === accessions) continue;
    // 3 conexiones por informe como mucho; si no quedan, sigue en la próxima ejecución
    if (fetchBudgetLeft() < refs.length * 3 + 1) return { investor, periods: done, skipped: "budget" };
    const agg = await buildPeriod(cik, refs, ua);
    if (!agg.positions.length) continue;
    const filed = refs.map((r) => r.filed).sort().pop()!;
    await db
      .prepare(
        "INSERT INTO sec_13f (investor, period, cik, filed, accessions, data, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(investor, period) DO UPDATE SET cik = excluded.cik, filed = excluded.filed, accessions = excluded.accessions, data = excluded.data, updated_at = excluded.updated_at"
      )
      .bind(investor, period, cik, filed, accessions, JSON.stringify(agg), Date.now())
      .run();
    done.push(period);
  }
  if (done.length) {
    memo = null;
    await mapCusips(db, await latestCusips(db, investor), ua).catch((e) => console.error("13F tickers", e));
  }
  return { investor, periods: done };
}

// ---------- CUSIP → ticker ---------------------------------------------------------------------

async function latestCusips(db: D1Database, investor: string): Promise<{ c: string; n: string }[]> {
  const row = await db.prepare("SELECT data FROM sec_13f WHERE investor = ? ORDER BY period DESC LIMIT 1").bind(investor).first<{ data: string }>();
  return row ? (JSON.parse(row.data).positions as F13Position[]).map((p) => ({ c: p.c, n: p.n })) : [];
}

async function knownCusips(db: D1Database): Promise<Map<string, { ticker: string | null; updated: number }>> {
  const r = await db.prepare("SELECT cusip, ticker, updated_at FROM cusip_tickers").all<{ cusip: string; ticker: string | null; updated_at: number }>();
  return new Map((r.results || []).map((x) => [x.cusip, { ticker: x.ticker, updated: x.updated_at }]));
}

// OpenFIGI (Bloomberg, gratis sin clave: 10 CUSIP por petición y 25 peticiones por minuto).
// Ticker de la bolsa de EE. UU. ("BRK/B" → "BRK.B", como el resto de la app).
async function openFigi(cusips: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  for (let i = 0; i < cusips.length; i += 10) {
    const batch = cusips.slice(i, i + 10);
    useFetchBudget(1);
    const r = await fetch("https://api.openfigi.com/v3/mapping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch.map((c) => ({ idType: "ID_CUSIP", idValue: c, exchCode: "US" }))),
    });
    if (!r.ok) throw new Error(`OpenFIGI ${r.status}`);
    const j: any[] = await r.json();
    batch.forEach((c, k) => {
      const data: any[] = j[k]?.data || [];
      const eq = data.find((d) => d.marketSector === "Equity") || data[0];
      out.set(c, eq?.ticker ? String(eq.ticker).toUpperCase().replace(/\//g, ".") : null);
    });
  }
  return out;
}

// Abreviaturas habituales de los nombres del 13F ("TEVA PHARMACEUTICAL INDS LTD")
const ABBREV: Record<string, string> = {
  INDS: "INDUSTRIES", FINL: "FINANCIAL", HLDGS: "HOLDINGS", HLDG: "HOLDING", INTL: "INTERNATIONAL", PETE: "PETROLEUM",
  MGMT: "MANAGEMENT", SVCS: "SERVICES", ENTMT: "ENTERTAINMENT", COMMUNICATNS: "COMMUNICATIONS", SYS: "SYSTEMS",
  TECHNOLOGIES: "TECHNOLOGIES", MATLS: "MATERIALS", PPTYS: "PROPERTIES", MFG: "MANUFACTURING", NATL: "NATIONAL",
  AMER: "AMERICAN", LABS: "LABORATORIES", PHARMACEUTICALS: "PHARMACEUTICALS", RES: "RESOURCES", BANCORPORATION: "BANCORP",
};
const expand = (n: string) =>
  n
    .toUpperCase()
    .replace(/\b([A-Z]) ([A-Z])(?: ([A-Z]))?\b/g, (_m, a, b, c) => a + b + (c || "")) // "N V" → "NV", "S P A" → "SPA"
    .replace(/\b[A-Z]+\b/g, (w) => ABBREV[w] || w);

/**
 * Respaldo para los CUSIP extranjeros (CINS: Alcon, Ferrari, Teva, Bending Spoons), que OpenFIGI no
 * conoce: nombre del 13F (con las abreviaturas expandidas) contra la lista de empresas de la SEC.
 */
async function byName(list: { c: string; n: string }[], ua?: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!list.length) return out;
  const r = await secFetch("https://www.sec.gov/files/company_tickers.json", ua);
  if (!r.ok) return out;
  const idx = new Map<string, string>();
  for (const row of Object.values<any>(await r.json())) {
    const k = normName(String(row.title || ""));
    if (k && !idx.has(k)) idx.set(k, String(row.ticker).toUpperCase().replace(/-/g, "."));
  }
  for (const p of list) {
    const t = idx.get(normName(expand(p.n))) || idx.get(normName(p.n));
    if (t) out.set(p.c, t);
  }
  return out;
}

/** Traduce los CUSIP que no están en la semilla ni en D1 (o que OpenFIGI no conocía hace 30 días). */
async function mapCusips(db: D1Database, list: { c: string; n: string }[], ua?: string): Promise<number> {
  const known = await knownCusips(db);
  const stale = Date.now() - 30 * 86400 * 1000;
  const missing = list.filter((p) => !CUSIP_SEED[p.c] && (!known.has(p.c) || (known.get(p.c)!.ticker === null && known.get(p.c)!.updated < stale)));
  if (!missing.length) return 0;
  const found = await openFigi(missing.map((p) => p.c));
  const named = await byName(missing.filter((p) => !found.get(p.c)), ua);
  const names = new Map(list.map((p) => [p.c, p.n]));
  const stmt = db.prepare(
    "INSERT INTO cusip_tickers (cusip, ticker, name, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(cusip) DO UPDATE SET ticker = excluded.ticker, name = excluded.name, source = excluded.source, updated_at = excluded.updated_at"
  );
  await db.batch(
    [...found].map(([c, t]) => stmt.bind(c, t || named.get(c) || null, names.get(c) || null, t ? "openfigi" : named.has(c) ? "name" : "none", Date.now()))
  );
  memo = null;
  return found.size;
}

// ---------- Tarea programada ------------------------------------------------------------------

/** Revisa las gestoras que hace más de 12 h que no se miran (las más antiguas primero). */
export async function run13FCron(db: D1Database, ua?: string, max = 3): Promise<Record<string, unknown>> {
  const row = await db.prepare("SELECT value FROM sec_meta WHERE key = '13f_checked'").first<{ value: string }>().catch(() => null);
  const checked: Record<string, number> = row ? JSON.parse(row.value) : {};
  const due = Object.keys(FILERS)
    .filter((k) => Date.now() - (checked[k] || 0) > CHECK_EVERY_MS)
    .sort((a, b) => (checked[a] || 0) - (checked[b] || 0))
    .slice(0, max);
  const out: Record<string, unknown> = {};
  for (const investor of due) {
    if (fetchBudgetLeft() < 4) break;
    try {
      const r = await sync13F(db, investor, ua);
      out[investor] = r.periods.length ? r.periods : r.skipped || "sin cambios";
      if (!r.skipped) checked[investor] = Date.now();
    } catch (e) {
      if (e instanceof BudgetExhausted) break;
      out[investor] = `error: ${String((e as Error)?.message || e)}`;
      checked[investor] = Date.now() - CHECK_EVERY_MS + 3600 * 1000; // se reintenta en 1 h
    }
  }
  if (due.length) {
    await db
      .prepare("INSERT INTO sec_meta (key, value, updated_at) VALUES ('13f_checked', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .bind(JSON.stringify(checked), Date.now())
      .run();
  }
  return out;
}

// ---------- Lectura ---------------------------------------------------------------------------

export type Investor13F = Partial<SuperinvestorMeta> & { periodEnd: string; holdings: SuperinvestorHolding[] };

let memo: { at: number; data: Record<string, Investor13F> } | null = null;

export async function latest13F(db: D1Database): Promise<Record<string, Investor13F>> {
  if (memo && Date.now() - memo.at < 10 * 60 * 1000) return memo.data;
  const r = await db
    .prepare("SELECT investor, period, filed, accessions, data FROM sec_13f ORDER BY investor, period DESC")
    .all<{ investor: string; period: string; filed: string; accessions: string; data: string }>();
  const rows = r.results || [];
  const known = await knownCusips(db).catch(() => new Map<string, { ticker: string | null; updated: number }>());
  const tickerOf = (c: string) => CUSIP_SEED[c]?.[0] ?? known.get(c)?.ticker ?? null;
  const data: Record<string, Investor13F> = {};
  for (const investor of Object.keys(FILERS)) {
    const mine = rows.filter((x) => x.investor === investor);
    if (!mine.length) continue;
    const cur = mine[0];
    const prev = mine[1] || null;
    const curData = JSON.parse(cur.data) as { positions: F13Position[]; optionsValue: number };
    const prevPos = new Map<string, F13Position>(prev ? (JSON.parse(prev.data).positions as F13Position[]).map((p) => [p.c, p]) : []);
    const total = curData.positions.reduce((s, p) => s + p.v, 0);
    if (total <= 0) continue;
    const holdings: SuperinvestorHolding[] = [];
    const unmapped: NonNullable<SuperinvestorMeta["unmapped"]> = [];
    for (const p of curData.positions) {
      const ticker = tickerOf(p.c);
      const seed = CUSIP_SEED[p.c];
      const company = seed?.[1] || titleCase(p.n);
      if (!ticker) {
        unmapped.push({ cusip: p.c, company, valueM: +(p.v / 1e6).toFixed(2) });
        continue;
      }
      const price = p.s > 0 ? +(p.v / p.s).toFixed(2) : 0;
      const cls = TICKER_CLASSIFICATION[ticker] || TICKER_CLASSIFICATION[ticker.replace(/\./g, "-")];
      holdings.push({
        ticker,
        company,
        shares: p.s,
        avgCost: price,
        reportedPrice: price,
        valueM: +(p.v / 1e6).toFixed(2),
        portfolioWeight: +((p.v / total) * 100).toFixed(3),
        sector: seed?.[2] || cls?.sector || "",
        activity: prev ? activityOf(prevPos.get(p.c), p) : undefined,
      } as SuperinvestorHolding);
    }
    const curCusips = new Set(curData.positions.map((p) => p.c));
    const sold = [...prevPos.values()]
      .filter((p) => !curCusips.has(p.c))
      .map((p) => ({ ticker: tickerOf(p.c), company: CUSIP_SEED[p.c]?.[1] || titleCase(p.n), shares: p.s, valueM: +(p.v / 1e6).toFixed(2) }));
    data[investor] = {
      period: periodLabel(cur.period),
      periodEnd: cur.period,
      filingDate: filingLabel(cur.filed),
      aum13F: +(total / 1e9).toFixed(2),
      source: `SEC EDGAR 13F-HR (${JSON.parse(cur.accessions).join(", ")})`,
      holdings,
      accessions: JSON.parse(cur.accessions),
      previousPeriod: prev?.period ?? null,
      sold,
      unmapped,
      optionsValueM: +((curData.optionsValue || 0) / 1e6).toFixed(2),
    };
  }
  memo = { at: Date.now(), data };
  return data;
}

/** Pone los datos de la SEC en el objeto SUPERINVESTORS que usan las rutas antiguas. */
export async function apply13F(db: D1Database): Promise<void> {
  const data = await latest13F(db).catch((e) => {
    console.error("13F lectura", e);
    return {};
  });
  if (Object.keys(data).length) applySuperinvestorUpdates(data);
}
