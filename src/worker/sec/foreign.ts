// Empresas extranjeras (20-F + 6-K): lectura de la SEC, cola de 6-K y extracción con Claude.
// Cálculo puro en foreignCore.ts (ver allí el porqué de cada paso).
//
// - Anual: XBRL del 20-F/40-F (companyfacts y, si aún no lo trae, la instancia del propio informe).
// - Trimestral: XBRL de los 6-K si lo traen (companyfacts). Si no, 6-K presentados de 10 a 80 días después del cierre de un trimestre. Se descarga el
//   documento, se comprueba sin IA que trae una cuenta de resultados con BPA y Claude Haiku extrae las
//   columnas de los estados; se validan contra el texto (tabla sec_foreign, migración 0014).
// - La tarea programada (runForeignCron) revisa una vez al día los envíos de las extranjeras consultadas
//   y procesa la cola; al aceptar un 6-K marca la empresa para recargar la capa 1.

import type { CompanyFacts } from "./normalize";
import { secFetch, fetchBudgetLeft } from "./client";
import { parseXbrlInstance } from "./xbrl";
import { askClaudeJson, SEC_MODEL, type ClaudeEnv } from "./claude";
import { htmlToText } from "./earnings";
import { fetchFilingText, foreignFilingsList, isBudgetError } from "./sync";
import {
  annualFactsFromForeign, isForeignFiler, reportsInUsd, quarterEndFor, docPriority, statementsScore, statementsExcerpt,
  EXTRACT_SCHEMA, EXTRACT_SYSTEM, validateExtraction, factsFrom6K, alignPeriods, gaapSwitch, replacedBySwitch, addUntagged, factKeys, LOCAL_CURRENCY_SCORE, reportingCurrency, type Extraction, type ExtractedPeriod,
} from "./foreignCore";
import { localGaap, scoreAccounts, SCORE_ACCOUNTS_VERSION } from "./scoreAccounts";
import { fillExtensionCapex } from "./capex";
import { normalizeCompanyFacts } from "./normalize";

const DAY = 86400000;
const HISTORY_DAYS = 3 * 366 + 100; // ~12 trimestres
const MAX_DOC_BYTES = 10_000_000;

export { isForeignFiler };

function accnsIn(cf: CompanyFacts, onlyAccounts = false): Set<string> {
  const s = new Set<string>();
  for (const [name, ns] of Object.entries(cf.facts || {})) {
    if (onlyAccounts && name !== "us-gaap" && name !== "ifrs-full") continue;
    for (const node of Object.values(ns))
      for (const list of Object.values(node.units || {}))
        for (const f of list) s.add(f.accn);
  }
  return s;
}

/**
 * Cuentas en su moneda, solo para el score de salud (scoreAccounts.ts), en sec_meta `score:TICKER`. `latest`:
 * registro del último 20-F/40-F; si es el de las guardadas no se rehacen (la empresa se resincroniza a diario).
 */
async function saveScoreAccounts(db: D1Database, ticker: string, cik: number, facts: CompanyFacts["facts"], latest: string, ua?: string): Promise<void> {
  const currency = reportingCurrency(facts);
  if (!currency) return;
  const merged: CompanyFacts = { cik, entityName: ticker, facts: localGaap(facts, currency) };
  // Capex con etiqueta propia (Alibaba, PDD). Modifica `merged`
  const { annual } = normalizeCompanyFacts(merged);
  await fillExtensionCapex(db, ticker, merged, { annual, quarterly: [] }, (f) => fetchFilingText(cik, f, "instance", ua), currency);
  const accounts = scoreAccounts(facts, merged.facts, currency);
  if (!accounts) return;
  // Sin conexiones para leer más capex en esta ejecución: se guarda, pero se completa en la siguiente
  const done = fetchBudgetLeft() >= 8;
  await db
    .prepare("INSERT INTO sec_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(`score:${ticker}`, JSON.stringify({ ...accounts, v: SCORE_ACCOUNTS_VERSION, latest: done ? latest : null }), Date.now())
    .run();
}

async function scoreAccountsUpToDate(db: D1Database, ticker: string, latest: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT json_extract(value, '$.latest') AS latest, json_extract(value, '$.v') AS v FROM sec_meta WHERE key = ?")
    .bind(`score:${ticker}`)
    .first<{ latest: string | null; v: number }>();
  return row?.latest === latest && row.v === SCORE_ACCOUNTS_VERSION;
}

/**
 * Cifras us-gaap sintéticas de una extranjera: 20-F (como "10-K") + 6-K aceptados (como "10-Q").
 * `forms` devuelve accn → formulario real, para restaurarlo tras normalizar.
 */
export async function foreignCompanyFacts(
  db: D1Database,
  ticker: string,
  cik: number,
  all: CompanyFacts[],
  ua?: string
): Promise<{ cf: CompanyFacts; forms: Map<string, string> }> {
  // 20-F/40-F presentados que companyfacts aún no recoge (NU: el de 2025 faltaba en diciembre de 2026)
  // Solo para el score: un informe del que companyfacts solo trae la portada cuenta como no leído (Aeroméxico)
  const onlyScore = LOCAL_CURRENCY_SCORE.has(ticker);
  const have = new Set(all.flatMap((cf) => [...accnsIn(cf, onlyScore)]));
  const since = new Date(Date.now() - 2 * 366 * DAY).toISOString().slice(0, 10);
  const filings = await foreignFilingsList(cik, since, ua).catch((e) => {
    if (isBudgetError(e)) throw e;
    return [];
  });
  const annuals = filings.filter((f) => /^(20|40)-F/.test(f.form));
  const latest = annuals[0]?.accn ?? "";
  const upToDate = onlyScore && !!latest && (await scoreAccountsUpToDate(db, ticker, latest));
  let unread = false;
  // Y los 6-K recientes con cifras etiquetadas que tampoco trae: Bitdeer rehízo en dos sus cuentas de 2023-2026 en us-gaap
  const tagged6K = onlyScore ? [] : filings.filter((f) => f.form.startsWith("6-K") && f.xbrl && !have.has(f.accn));
  for (const f of [...(upToDate ? [] : annuals.filter((f) => !have.has(f.accn)).slice(0, 2)), ...tagged6K.slice(0, 3)]) {
    const xml = await fetchFilingText(cik, f, "instance", ua).catch((e) => {
      if (isBudgetError(e)) throw e;
      return null;
    });
    if (xml) all.push({ cik, entityName: all[0]?.entityName ?? ticker, facts: parseXbrlInstance(xml, { accn: f.accn, form: f.form, filed: f.filed }, ["us-gaap", "ifrs-full"]) });
    else unread = true;
  }
  const merged: CompanyFacts["facts"] = {};
  for (const cf of all)
    for (const [ns, tags] of Object.entries(cf.facts || {}))
      for (const [tag, node] of Object.entries(tags))
        for (const [unit, list] of Object.entries(node.units || {}))
          (((merged[ns] ||= {})[tag] ||= { units: {} }).units[unit] ||= []).push(...list);
  // Muchas etiquetan también los estados de sus 6-K (ARM, Alcon, Sea): esas cifras mandan sobre las leídas con IA
  const { gaap, forms } = annualFactsFromForeign(merged, "USD", true);

  const tagged = factKeys(gaap);
  // 6-K leídos con IA: solo lo que no viene etiquetado
  const rows = (
    await db.prepare("SELECT accn, filed, data FROM sec_foreign WHERE ticker = ? AND status = 'done'").bind(ticker).all<{ accn: string; filed: string; data: string }>()
  ).results;
  const read = rows.flatMap((r) => {
    try {
      return [{ r, periods: JSON.parse(r.data) as ExtractedPeriod[] }];
    } catch {
      return [];
    }
  });
  alignPeriods(read.map((x) => x.periods));
  const sw = gaapSwitch(merged);
  for (const { r, periods: all6K } of read) {
    const periods = all6K.filter((p) => !replacedBySwitch(sw, p, r.filed));
    forms.set(r.accn, "6-K");
    addUntagged(gaap, factsFrom6K(periods, { accn: r.accn, filed: r.filed }), tagged);
  }
  // Seguimiento diario de sus 6-K (runForeignCron), solo si el 20-F está en dólares: con cuentas en
  // otra moneda (Canadian National en CAD, Ferrovial en EUR) los 6-K se rechazarían todos
  // Con el último informe sin leer se quedan las guardadas y se reintenta en la siguiente sincronización
  if (onlyScore && latest && !upToDate && !unread)
    await saveScoreAccounts(db, ticker, cik, merged, latest, ua).catch((e) => {
      if (isBudgetError(e)) throw e;
      console.warn("score accounts", ticker, e);
    });
  // Aeroméxico publica en dólares, pero su ADR no es una acción: fuera de los modelos, como el resto de la lista
  const usd = !onlyScore && reportsInUsd(merged);
  if (usd)
    await db
      .prepare("INSERT INTO sec_meta (key, value, updated_at) VALUES (?, ?, 0) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(`foreign:${ticker}`, JSON.stringify({ cik }))
      .run();
  else
    await db.batch([
      db.prepare("DELETE FROM sec_meta WHERE key = ?").bind(`foreign:${ticker}`),
      db.prepare("DELETE FROM sec_foreign WHERE ticker = ?").bind(ticker),
    ]);
  // Cuentas en otra moneda: sin cifras (la conversión de cortesía a dólares es solo del último año)
  return { cf: { cik, entityName: all[0]?.entityName ?? ticker, facts: { "us-gaap": usd ? gaap : {} } }, forms };
}

// ---------------------------------------------------------------- cola de 6-K

/** Da de alta los 6-K candidatos de una empresa. Devuelve cuántos nuevos. */
export async function enqueueForeign(db: D1Database, ticker: string, cik: number, ua?: string): Promise<number> {
  const since = new Date(Date.now() - HISTORY_DAYS * DAY).toISOString().slice(0, 10);
  const list = (await foreignFilingsList(cik, since, ua)).filter((f) => f.form.startsWith("6-K") && (f.size === 0 || f.size >= 30000));
  const stmts = [];
  for (const f of list) {
    const q = quarterEndFor(f.filed);
    if (!q) continue;
    stmts.push(
      db
        .prepare("INSERT OR IGNORE INTO sec_foreign (accn, ticker, cik, filed, doc, quarter_end, priority, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)")
        .bind(f.accn, ticker, cik, f.filed, f.doc, q, docPriority(f.doc), Date.now())
    );
  }
  if (!stmts.length) return 0;
  const res = await db.batch(stmts);
  return res.reduce((n, r) => n + (r.meta?.changes ?? 0), 0);
}

async function fetchDoc(url: string, ua?: string): Promise<string | null> {
  const r = await secFetch(url, ua);
  if (!r.ok || Number(r.headers.get("content-length") ?? 0) > MAX_DOC_BYTES) {
    await r.body?.cancel();
    return null;
  }
  const html = await r.text();
  return html.length > MAX_DOC_BYTES ? null : htmlToText(html);
}

/** Texto con los estados financieros del 6-K: el documento principal o, si no los trae, sus anexos. */
async function statementsText(row: { cik: number; accn: string; doc: string | null }, ua?: string): Promise<{ text: string; url: string } | null> {
  const base = `https://www.sec.gov/Archives/edgar/data/${row.cik}/${row.accn.replace(/-/g, "")}`;
  if (row.doc && /\.html?$/i.test(row.doc)) {
    const text = await fetchDoc(`${base}/${row.doc}`, ua);
    if (text && statementsScore(text) > 0) return { text, url: `${base}/${row.doc}` };
  }
  // Anexos (EX-99.x): los .htm del envío, de mayor a menor
  if (fetchBudgetLeft() < 3) return null;
  const idx = await secFetch(`${base}/index.json`, ua);
  if (!idx.ok) {
    await idx.body?.cancel();
    return null;
  }
  const items: { name: string; size: string }[] = ((await idx.json()) as any)?.directory?.item ?? [];
  const docs = items
    .filter((x) => /\.html?$/i.test(x.name) && x.name !== row.doc && !/index/i.test(x.name) && Number(x.size || 0) < MAX_DOC_BYTES && Number(x.size || 0) > 20000)
    .sort((a, b) => docPriority(b.name) - docPriority(a.name) || Number(b.size) - Number(a.size))
    .slice(0, 2);
  for (const d of docs) {
    if (fetchBudgetLeft() < 2) break;
    const text = await fetchDoc(`${base}/${d.name}`, ua);
    if (text && statementsScore(text) > 0) return { text, url: `${base}/${d.name}` };
  }
  return null;
}

interface ForeignRow { accn: string; ticker: string; cik: number; filed: string; doc: string | null; quarter_end: string }

async function setRow(db: D1Database, accn: string, status: string, info: object, data?: unknown) {
  await db
    .prepare("UPDATE sec_foreign SET status = ?, info = ?, data = ?, updated_at = ? WHERE accn = ?")
    .bind(status, JSON.stringify(info), data === undefined ? null : JSON.stringify(data), Date.now(), accn)
    .run();
}

/** Procesa un 6-K de la cola. Devuelve el estado final. */
export async function processForeign(db: D1Database, env: ClaudeEnv, row: ForeignRow, ua?: string): Promise<string> {
  const doc = await statementsText(row, ua);
  if (!doc) {
    await setRow(db, row.accn, "skip", { reason: "sin cuenta de resultados con BPA" });
    return "skip";
  }
  const excerpt = statementsExcerpt(doc.text);
  // Moneda: sin dólares en el fragmento no se llama a Claude
  if (!/U\.?\s?S\.?\s*dollars?|US\$|USD|\$/i.test(excerpt)) {
    await setRow(db, row.accn, "skip", { reason: "estados sin dólares", url: doc.url });
    return "skip";
  }
  const { data, usage } = await askClaudeJson<Extraction>(env, {
    system: EXTRACT_SYSTEM,
    user: `Estados financieros del 6-K de ${row.ticker} presentado el ${row.filed} (trimestre a ${row.quarter_end}):\n\n${excerpt}`,
    schema: EXTRACT_SCHEMA,
    maxTokens: 8000,
    effort: "low",
    model: SEC_MODEL,
  });
  const v = validateExtraction(data, excerpt, row.quarter_end);
  const info = { url: doc.url, reason: v.reason ?? null, dropped: v.dropped, currency: data?.currency ?? null, notes: data?.notes ?? null, usage, chars: excerpt.length };
  if (!v.ok) {
    await setRow(db, row.accn, "rejected", info, v.periods);
    return "rejected";
  }
  await setRow(db, row.accn, "done", info, v.periods);
  // El resto de candidatos de ese trimestre ya no hace falta; la capa 1 se recarga con lo nuevo
  await db.batch([
    db.prepare("UPDATE sec_foreign SET status = 'skip', info = ?, updated_at = ? WHERE ticker = ? AND quarter_end = ? AND status = 'pending'")
      .bind(JSON.stringify({ reason: `trimestre ya leído en ${row.accn}` }), Date.now(), row.ticker, row.quarter_end),
    db.prepare("UPDATE sec_companies SET synced_at = 0 WHERE ticker = ?").bind(row.ticker),
  ]);
  return "done";
}

/**
 * Tarea programada: revisa una vez al día los envíos de las extranjeras consultadas en 60 días y
 * procesa la cola (como mucho `maxClaude` extracciones), del trimestre más reciente al más antiguo.
 */
export async function runForeignCron(db: D1Database, env: ClaudeEnv & { SEC_USER_AGENT?: string }, maxClaude = 3): Promise<Record<string, unknown>> {
  const ua = env.SEC_USER_AGENT;
  const report: Record<string, unknown> = { enqueued: {}, processed: [] as string[] };
  const tracked = (
    await db
      .prepare(
        `SELECT m.key, m.value, m.updated_at FROM sec_meta m JOIN sec_companies c ON c.ticker = substr(m.key, 9)
         WHERE m.key LIKE 'foreign:%' AND (c.in_universe = 1 OR c.requested_at > ?) ORDER BY m.updated_at ASC`
      )
      .bind(Date.now() - 60 * DAY)
      .all<{ key: string; value: string; updated_at: number }>()
  ).results;
  let checked = 0;
  for (const t of tracked) {
    if (t.updated_at > Date.now() - DAY || checked >= 3 || fetchBudgetLeft() < 8) continue;
    const ticker = t.key.slice(8);
    const cik = Number(JSON.parse(t.value || "{}").cik);
    if (!cik) continue;
    try {
      const added = await enqueueForeign(db, ticker, cik, ua);
      (report.enqueued as any)[ticker] = added;
      await db.prepare("UPDATE sec_meta SET updated_at = ? WHERE key = ?").bind(Date.now(), t.key).run();
      // Un 20-F nuevo no lo ve la revisión de 10-K/10-Q: se recarga si presentó algo después de lo guardado
      const last = await db.prepare("SELECT last_filed FROM sec_companies WHERE ticker = ?").bind(ticker).first<{ last_filed: string | null }>();
      const newer = (await foreignFilingsList(cik, last?.last_filed ?? "0000", ua)).some((f) => /^(20|40)-F/.test(f.form) && f.filed > (last?.last_filed ?? ""));
      // Un 6-K nuevo puede traer ya sus cifras etiquetadas
      if (newer || added) await db.prepare("UPDATE sec_companies SET synced_at = 0 WHERE ticker = ?").bind(ticker).run();
      checked++;
    } catch (e) {
      if (isBudgetError(e)) break;
    }
  }
  if (!env.ANTHROPIC_API_KEY) return report;
  const queue = (
    await db
      .prepare(
        // Por turnos entre empresas (el trimestre más reciente que le falta a cada una): ordenando solo por
        // trimestre, cada extranjera nueva con 6-K recientes pasaba siempre por delante de los antiguos de NU
        `SELECT accn, ticker, cik, filed, doc, quarter_end FROM (
           SELECT f.*, ROW_NUMBER() OVER (PARTITION BY f.ticker ORDER BY f.quarter_end DESC, f.priority DESC, f.filed ASC) AS rn
           FROM sec_foreign f
           WHERE f.status = 'pending' AND NOT EXISTS (SELECT 1 FROM sec_foreign d WHERE d.ticker = f.ticker AND d.quarter_end = f.quarter_end AND d.status = 'done')
         ) ORDER BY rn, quarter_end DESC LIMIT 12`
      )
      .all<ForeignRow>()
  ).results;
  let claude = 0;
  const doneQuarters = new Set<string>();
  for (const row of queue) {
    if (claude >= maxClaude || fetchBudgetLeft() < 6) break;
    if (doneQuarters.has(`${row.ticker}:${row.quarter_end}`)) continue;
    try {
      const st = await processForeign(db, env, row, ua);
      if (st === "done" || st === "rejected") claude++;
      if (st === "done") doneQuarters.add(`${row.ticker}:${row.quarter_end}`);
      (report.processed as string[]).push(`${row.ticker} ${row.quarter_end} ${row.doc}: ${st}`);
    } catch (e: any) {
      if (isBudgetError(e)) break;
      const msg = String(e?.message || e);
      // Sin saldo en la API: se para y se reintenta más tarde
      if (/credit balance|billing/i.test(msg)) {
        report.error = msg.slice(0, 200);
        break;
      }
      claude++;
      await setRow(db, row.accn, "error", { reason: msg.slice(0, 300) });
      (report.processed as string[]).push(`${row.ticker} ${row.quarter_end} ${row.doc}: error ${msg.slice(0, 120)}`);
    }
  }
  return report;
}
