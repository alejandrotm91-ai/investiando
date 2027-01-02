// BPA y acciones medias de empresas que solo los publican por clase de acción (companyfacts no trae
// cifras con dimensiones, así que no tienen BPA en ningún periodo y la pestaña Valuation se quedaba
// sin P/E hasta que Yahoo rellenaba los últimos trimestres):
//   - Visa (V cotiza en Clase A): BPA diluido y acciones diluidas de la Clase A "as-converted", que
//     ya incluyen las B y C convertidas (beneficio total ÷ acciones Clase A ≈ BPA Clase A).
//   - Berkshire (BRK-B): BPA básico por "acción equivalente Clase B" (no tiene dilución).
//   - Hershey (HSY, desde 2015): acción común con la Clase B convertida en el diluido.
//   - Baker Hughes (BKR, desde 2025) y KKR: Clase A / acción común. KKR calcula el BPA sobre el
//     beneficio disponible para comunes (después de dividendos preferentes), que también vale.
//   - Carvana (CVNA): Clase A en los 10-Q hasta el T1 2026; los ejercicios y los trimestres siguientes, en total.
//   - Ares (ARES): no etiqueta el BPA total, solo el dividendo declarado y el BPA no distribuido de
//     la Clase A + sin voto (método de dos clases: BPA = dividendo + no distribuido; 0,21 $ en el T3
//     2026 = 1,35 − 1,14) y las "unidades" medias. Se valida contra el beneficio para comunes, que
//     incluye lo repartido a acciones restringidas no consolidadas (60-103 %).
//
// Se lee el XBRL del informe original de los periodos sin BPA (como mucho MAX_FILINGS por
// sincronización, del más reciente al más antiguo; cada 10-Q/10-K trae también el año anterior) y
// las cifras se añaden con las etiquetas estándar sin dimensión, para que normalize.ts las trate
// igual que las del resto. Solo se aceptan los periodos en que BPA × acciones ≈ beneficio neto
// (±3 %) del mismo informe. Lo leído se guarda en sec_meta ("classeps:TICKER").

import { fetchBudgetLeft } from "./client";
import { normalizeCompanyFacts, type CompanyFacts, type SecFact, type SecPeriod } from "./normalize";
import { parseClassFacts, parseXbrlInstance } from "./xbrl";
import type { Filing } from "./sync";

interface ClassDef {
  member: string; // miembro del eje StatementClassOfStockAxis, sin prefijo
  diluted: boolean; // false: solo publica BPA básico (sin dilución), que vale también como diluido
  twoClass?: boolean; // BPA = dividendo declarado + BPA no distribuido; acciones en "unidades" (Ares)
}
export const CLASS_EPS: Record<string, ClassDef> = {
  V: { member: "CommonClassAMember", diluted: true },
  "BRK-B": { member: "EquivalentClassBMember", diluted: false },
  HSY: { member: "CommonStockMember", diluted: true },
  BKR: { member: "CommonClassAMember", diluted: true },
  KKR: { member: "CommonStockMember", diluted: true },
  CVNA: { member: "CommonClassAMember", diluted: true },
  ARES: { member: "ClassACommonStockAndNonVotingCommonStockMember", diluted: true, twoClass: true },
};

const MAX_FILINGS = 6;
const NI_TAGS = ["NetIncomeLoss", "NetIncomeLossAvailableToCommonStockholdersBasic", "ProfitLoss"];
// Cifras con las que se valida BPA × acciones (cualquiera que cuadre)
const CHECK_TAGS = [...NI_TAGS, "NetIncomeLossAvailableToCommonStockholdersDiluted"];
const SRC_TAGS = ["EarningsPerShareDiluted", "EarningsPerShareBasic", "WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfSharesOutstandingBasic"];
const TWO_CLASS_TAGS = ["CommonStockDividendsPerShareDeclared", "EarningsPerShareBasicUndistributed", "WeightedAverageLimitedPartnershipUnitsOutstandingDiluted", "WeightedAverageLimitedPartnershipUnitsOutstanding"];

interface Cache { checked: string[]; facts: Record<string, SecFact[]> }

const gapsOf = (periods: SecPeriod[]) =>
  periods.filter((p) => typeof p.netIncome === "number" && typeof p.dilutedEPS !== "number").map((p) => p.date);

function inject(merged: CompanyFacts, facts: Record<string, SecFact[]>) {
  const gaap = (merged.facts["us-gaap"] ||= {});
  for (const [tag, list] of Object.entries(facts)) {
    const unit = tag.startsWith("EarningsPerShare") ? "USD/shares" : "shares";
    const dst = ((gaap[tag] ||= { units: {} }).units[unit] ||= []);
    for (const f of list) if (!dst.some((x) => x.start === f.start && x.end === f.end)) dst.push(f);
  }
}

/** Informe original (el primero presentado) del beneficio neto con cierre en `end`. */
function originalFiling(merged: CompanyFacts, end: string, skip: Set<string>): Filing | null {
  let best: SecFact | null = null;
  for (const tag of NI_TAGS) {
    for (const f of merged.facts["us-gaap"]?.[tag]?.units?.USD ?? []) {
      if (f.end !== end || !f.start || skip.has(f.accn) || !/^10-[KQ]/.test(f.form)) continue;
      if (!best || f.filed < best.filed) best = f;
    }
  }
  return best ? { accn: best.accn, form: best.form, filed: best.filed, period: end, doc: "" } : null;
}

/** Cifras de la clase que cuadran con el beneficio neto del informe, con las etiquetas de destino. */
export function readFiling(xml: string, filing: Filing, def: ClassDef): Record<string, SecFact[]> {
  const byTag = parseClassFacts(xml, filing, def.member, def.twoClass ? TWO_CLASS_TAGS : SRC_TAGS);
  const gaap = parseXbrlInstance(xml, filing)["us-gaap"] ?? {};
  const nis = (start: string, end: string) =>
    CHECK_TAGS.map((t) => gaap[t]?.units?.USD?.find((x) => x.start === start && x.end === end)?.val).filter((v): v is number => typeof v === "number" && v !== 0);
  if (def.twoClass) return readTwoClass(byTag, nis);
  const ni = (start: string, end: string, total: number) => nis(start, end).some((n) => Math.abs(total / n - 1) <= 0.03);
  const epsTag = def.diluted ? "EarningsPerShareDiluted" : "EarningsPerShareBasic";
  const shTag = def.diluted ? "WeightedAverageNumberOfDilutedSharesOutstanding" : "WeightedAverageNumberOfSharesOutstandingBasic";
  const out: Record<string, SecFact[]> = {};
  const add = (tag: string, f: SecFact) => (out[tag] ||= []).push(f);
  for (const eps of byTag.get(epsTag) ?? []) {
    const sh = byTag.get(shTag)?.find((x) => x.start === eps.start && x.end === eps.end);
    if (!sh || sh.val <= 0 || !ni(eps.start!, eps.end, eps.val * sh.val)) continue;
    add("EarningsPerShareDiluted", eps);
    add("WeightedAverageNumberOfDilutedSharesOutstanding", sh);
    if (def.diluted) {
      // BPA básico de la clase; sus acciones básicas no (en Visa son solo las de Clase A, sin convertir)
      const b = byTag.get("EarningsPerShareBasic")?.find((x) => x.start === eps.start && x.end === eps.end);
      if (b) add("EarningsPerShareBasic", b);
    } else {
      add("EarningsPerShareBasic", eps);
      add("WeightedAverageNumberOfSharesOutstandingBasic", sh);
    }
  }
  return out;
}

/** Método de dos clases (Ares): BPA = dividendo declarado + BPA no distribuido de la clase. */
function readTwoClass(byTag: Map<string, SecFact[]>, nis: (start: string, end: string) => number[]): Record<string, SecFact[]> {
  const out: Record<string, SecFact[]> = {};
  const same = (a: SecFact) => (b: SecFact) => b.start === a.start && b.end === a.end;
  for (const u of byTag.get("EarningsPerShareBasicUndistributed") ?? []) {
    const dps = byTag.get("CommonStockDividendsPerShareDeclared")?.find(same(u));
    const shD = byTag.get("WeightedAverageLimitedPartnershipUnitsOutstandingDiluted")?.find(same(u));
    const shB = byTag.get("WeightedAverageLimitedPartnershipUnitsOutstanding")?.find(same(u)) ?? shD;
    if (!dps || !shD || shD.val <= 0 || !shB) continue;
    const eps = { ...u, val: Math.round((dps.val + u.val) * 100) / 100 };
    const total = eps.val * shD.val;
    // Lo repartido a acciones restringidas no vencidas sale del beneficio para comunes: 60-103 %
    // Dividendo mayor que el beneficio (Ares T1 2025: 1,12 $ declarados y −1,12 $ no distribuido): el BPA
    // publicado es 0 aunque el beneficio para comunes sea positivo; vale si ese beneficio no llega al dividendo.
    const zeroByDividend = eps.val === 0 && dps.val > 0 && nis(u.start!, u.end).some((n) => n >= 0 && n < dps.val * shD.val);
    if (!zeroByDividend && !nis(u.start!, u.end).some((n) => n > 0 && total / n >= 0.6 && total / n <= 1.03)) continue;
    (out.EarningsPerShareDiluted ||= []).push(eps);
    (out.EarningsPerShareBasic ||= []).push(eps);
    (out.WeightedAverageNumberOfDilutedSharesOutstanding ||= []).push(shD);
    (out.WeightedAverageNumberOfSharesOutstandingBasic ||= []).push(shB);
  }
  return out;
}

/**
 * Completa el BPA y las acciones de las empresas de CLASS_EPS. Modifica `merged`. Devuelve los
 * estados normalizados de nuevo si añadió algo (si no, null) y si quedan informes por leer.
 */
export async function fillClassEps(
  db: D1Database,
  ticker: string,
  merged: CompanyFacts,
  current: { annual: SecPeriod[]; quarterly: SecPeriod[] },
  fetchInstance: (f: Filing) => Promise<string | null>
): Promise<{ result: { annual: SecPeriod[]; quarterly: SecPeriod[] } | null; more: boolean }> {
  const def = CLASS_EPS[ticker];
  if (!def) return { result: null, more: false };
  const key = `classeps:${ticker}`;
  const row = await db.prepare("SELECT value FROM sec_meta WHERE key = ?").bind(key).first<{ value: string }>().catch(() => null);
  const cache: Cache = row?.value ? JSON.parse(row.value) : { checked: [], facts: {} };
  const hasFacts = () => Object.values(cache.facts).some((l) => l.length);
  inject(merged, cache.facts);
  let out = hasFacts() ? normalizeCompanyFacts(merged) : current;
  let changed = false;
  let more = false;
  const tried = new Set(cache.checked);
  for (let n = 0; ; n++) {
    const gaps = [...new Set(gapsOf([...out.annual, ...out.quarterly]))].sort().reverse();
    let filing: Filing | null = null;
    for (const d of gaps) if ((filing = originalFiling(merged, d, tried))) break;
    if (!filing) break;
    // Quedan informes: se siguen leyendo en la próxima sincronización
    if (n >= MAX_FILINGS || fetchBudgetLeft() < 8) {
      more = true;
      break;
    }
    tried.add(filing.accn);
    cache.checked.push(filing.accn);
    changed = true;
    const xml = await fetchInstance(filing).catch(() => null);
    if (!xml) continue;
    const facts = readFiling(xml, filing, def);
    for (const [tag, list] of Object.entries(facts)) {
      const dst = (cache.facts[tag] ||= []);
      for (const f of list) if (!dst.some((x) => x.start === f.start && x.end === f.end)) dst.push(f);
    }
    inject(merged, facts);
    out = normalizeCompanyFacts(merged);
  }
  if (changed) {
    await db
      .prepare("INSERT INTO sec_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .bind(key, JSON.stringify(cache), Date.now())
      .run();
  }
  return { result: hasFacts() ? out : null, more };
}
