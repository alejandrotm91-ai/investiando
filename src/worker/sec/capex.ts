// Capex con etiqueta propia de la empresa. La API companyfacts solo trae etiquetas estándar, y
// algunas empresas declaran el capex con una suya en ciertos años (Nvidia hasta 2022:
// nvda:PurchasesOfPropertyAndEquipmentAndIntangibleAssets; ConocoPhillips desde 2023:
// cop:PaymentToAcquireProductiveAssetsAndInvestments). Sin capex no hay flujo de caja libre.
//
// Si una empresa tiene capex en unos periodos y en otros no (con flujo operativo), se lee el XBRL
// del informe original de esos periodos y se toma su etiqueta propia de capex, si hay una sola.
// Lo leído se guarda en sec_meta ("capex:TICKER") para no volver a descargarlo.

import { fetchBudgetLeft } from "./client";
import { EXT_CAPEX_TAG, OWN_CAPEX_TAG, normalizeCompanyFacts, type CompanyFacts, type SecFact, type SecPeriod } from "./normalize";
import { parseExtensionFacts } from "./xbrl";
import type { Filing } from "./sync";

const CAPEX_NAME = /^(?:(?:Payments?(?:To|For)(?:Acquire|Purchase)?|Purchases?(?:Of|RelatedTo)?|AdditionsTo)\w*?(?:PropertyPlant|PropertyAnd|PropertyEquipment|ProductiveAssets|FixedAssets)\w*|CapitalExpenditures?)$/;
const NOT_CAPEX = /Financ|Proceeds|Accru|Incurred|NotYetPaid|Business|Segment|Policy|Sale|Disposi|Deposit|Lease|Increase|Decrease|Capitalized|Noncash|Commitment/;
export const isCapexName = (tag: string) => CAPEX_NAME.test(tag) && !NOT_CAPEX.test(tag);

// Alquiler de maquinaria: la flota va en su propia línea y es casi toda la inversión (United Rentals
// 2025: 4.149 M$ de flota y 379 M$ del resto). Se suman; su caché lleva otra clave porque la antigua solo
// guardaba el resto.
const FLEET_TAG = "PaymentsToAcquirePropertySubjectToOrAvailableForOperatingLease";
const FLEET = new Set(["URI"]);

// Empresas que nunca dan el capex con una etiqueta estándar (o solo una parte): la suya, comprobada en su último 10-K y
// 10-Q. Hertz: compras menos ventas de coches, casi toda su inversión (el 10-K usa la etiqueta estándar de `std`; sus
// otras cifras solo cuentan edificios y equipos, 97 M$ de 1.994 M$ en 2025). Cigna: neto de ventas.
/** ¿Su inversión va neta de lo que vende? (Hertz: en un trimestre puede vender más coches de los que compra) */
export const isNetCapex = (ticker: string): boolean => /^PaymentsForProceedsFrom/.test(OWN_CAPEX[ticker]?.std ?? "");

const OWN_CAPEX: Record<string, { test: RegExp; std?: string }> = {
  NEE: { test: /^CapitalExpendituresIndependentPowerInvestmentsAndNuclearFuelPurchases$/ },
  PSX: { test: /^CapitalExpendituresAndInvestments$/ },
  CI: { test: /^PaymentsForProceedsFromPropertyPlantAndEquipment$/ },
  TKO: { test: /^PaymentsToAcquirePropertyPlantAndEquipmentAndOther$/ },
  CNH: { test: /^ExpendituresForPropertyPlantAndEquipment(AndIntangibleAssets|NetOf\w+)$/ },
  HTZ: { test: /^PaymentsForProceedsFromRevenueEarningEquipmentAndProductiveAssets$/, std: "PaymentsForProceedsFromProductiveAssets" },
};

const MAX_FILINGS = 6; // informes por sincronización (cada uno, 1-3 conexiones)
const OCF_TAGS = ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"];

interface Cache { checked: string[]; facts: SecFact[] }

const gapsOf = (periods: SecPeriod[], own?: SecFact[]) =>
  periods.filter((p) => typeof p.operatingCashFlow === "number" && (own ? !own.some((f) => f.end === p.date) : typeof p.capitalExpenditure !== "number")).map((p) => p.date);

function inject(merged: CompanyFacts, facts: SecFact[], tag = EXT_CAPEX_TAG) {
  if (!facts.length) return;
  const gaap = (merged.facts["us-gaap"] ||= {});
  const list = ((gaap[tag] ||= { units: {} }).units.USD ||= []);
  for (const f of facts) if (!list.some((x) => x.start === f.start && x.end === f.end)) list.push(f);
}

/** Informe original (el primero presentado) del flujo operativo con cierre en `end`. */
function originalFiling(merged: CompanyFacts, end: string, skip: Set<string>): Filing | null {
  let best: SecFact | null = null;
  for (const tag of OCF_TAGS) {
    for (const f of merged.facts["us-gaap"]?.[tag]?.units?.USD ?? []) {
      if (f.end !== end || !f.start || skip.has(f.accn) || !/^10-[KQ]/.test(f.form)) continue;
      if (!best || f.filed < best.filed) best = f;
    }
  }
  return best ? { accn: best.accn, form: best.form, filed: best.filed, period: end, doc: "" } : null;
}

/**
 * Completa el capex que falta con la etiqueta propia de la empresa. Modifica `merged` y devuelve
 * los estados normalizados de nuevo si añadió algo (si no, null).
 */
export async function fillExtensionCapex(
  db: D1Database,
  ticker: string,
  merged: CompanyFacts,
  current: { annual: SecPeriod[]; quarterly: SecPeriod[] },
  fetchInstance: (f: Filing) => Promise<string | null>,
  currency = "USD" // moneda del informe (scoreAccounts.ts: cuentas en otra moneda)
): Promise<{ annual: SecPeriod[]; quarterly: SecPeriod[]; more?: boolean } | null> {
  const all = [...current.annual, ...current.quarterly];
  // Sin capex en ningún periodo (bancos, aseguradoras): no aplica
  const own = OWN_CAPEX[ticker];
  if (!own && !all.some((p) => typeof p.capitalExpenditure === "number")) return null;
  const fleet = FLEET.has(ticker);
  const key = `${own ? "capex-own" : fleet ? "capex-fleet" : "capex"}:${ticker}`, target = own ? OWN_CAPEX_TAG : EXT_CAPEX_TAG;
  const row = await db.prepare("SELECT value FROM sec_meta WHERE key = ?").bind(key).first<{ value: string }>().catch(() => null);
  const cache: Cache = row?.value ? JSON.parse(row.value) : { checked: [], facts: [] };
  if (own?.std) inject(merged, (merged.facts["us-gaap"]?.[own.std]?.units?.USD ?? []).filter((f) => f.start), target);
  inject(merged, cache.facts, target);
  const ownFacts = () => (own ? merged.facts["us-gaap"]?.[target]?.units?.USD ?? [] : undefined);
  let out = cache.facts.length || own?.std ? normalizeCompanyFacts(merged) : current;
  let changed = false;
  const tried = new Set(cache.checked);
  for (let n = 0; n < MAX_FILINGS; n++) {
    // Del periodo más reciente al más antiguo: cada informe trae también el año anterior (10-K: dos)
    const gaps = [...new Set(gapsOf([...out.annual, ...out.quarterly], ownFacts()))].sort().reverse();
    let filing: Filing | null = null;
    for (const d of gaps) if ((filing = originalFiling(merged, d, tried))) break;
    if (!filing || fetchBudgetLeft() < 8) break;
    tried.add(filing.accn);
    cache.checked.push(filing.accn);
    changed = true;
    const xml = await fetchInstance(filing).catch(() => null);
    if (!xml) continue;
    const byTag = parseExtensionFacts(xml, filing, (t) => (own ? own.test.test(t) : isCapexName(t)) || (fleet && t === FLEET_TAG), currency);
    const fleetFacts = byTag.get(FLEET_TAG);
    byTag.delete(FLEET_TAG);
    if (fleet && !fleetFacts) continue;
    // Solo si hay una única etiqueta de capex en el informe (si hay varias, no se sabe cuál es el total)
    if (byTag.size !== 1) continue;
    const rest = [...byTag.values()][0];
    const facts = !fleetFacts ? rest : rest.flatMap((f) => {
      const x = fleetFacts.find((y) => y.start === f.start && y.end === f.end);
      return x ? [{ ...f, val: f.val + x.val }] : [];
    });
    cache.facts.push(...facts.filter((f) => !cache.facts.some((x) => x.start === f.start && x.end === f.end)));
    inject(merged, facts, target);
    if (!own) out = normalizeCompanyFacts(merged); // con etiqueta propia, los huecos salen de sus cifras: basta al final
  }
  if (own && changed) out = normalizeCompanyFacts(merged);
  if (changed) {
    await db
      .prepare("INSERT INTO sec_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .bind(key, JSON.stringify(cache), Date.now())
      .run();
  }
  // Quedan informes por leer de una empresa con etiqueta propia: se sigue en la próxima sincronización
  const more = !!own && gapsOf([...out.annual, ...out.quarterly], ownFacts()).some((d) => originalFiling(merged, d, tried));
  return cache.facts.length || own?.std ? { ...out, more } : null;
}
