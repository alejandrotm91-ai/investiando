// Capa 2 de la SEC: ingresos (y beneficio operativo si se publica) por segmento, producto y
// geografía, leídos del XBRL de cada 10-Q/10-K. La API companyfacts no los trae: solo da cifras
// consolidadas, así que se lee el XBRL de cada informe (archivo *_htm.xml).
//
// Dificultades y cómo se resuelven:
//  - Cada empresa estructura distinto. Se usan tres ejes estándar: StatementBusinessSegmentsAxis
//    (segmentos), srt:ProductOrServiceAxis (productos) y srt:StatementGeographicalAxis (geografía).
//    Se aceptan contextos con solo ese eje, o ese eje + ConsolidationItemsAxis = OperatingSegments.
//  - Totales mezclados con su desglose (Apple: "Products" e iPhone/Mac/iPad; Nvidia: "Data Center" e
//    Hyperscale/AI Clouds). En cada periodo se elige el desglose más detallado cuya suma coincide
//    con los ingresos consolidados oficiales (búsqueda de subconjuntos).
//  - Si ningún desglose suma el total (segmentos antes de eliminaciones entre segmentos), se muestran
//    todos y se indica la cobertura.
//  - Trimestres: el 10-Q da 3 meses y acumulado; el T4 = ejercicio − 9 meses, como en la capa 1.
//  - Reorganizaciones: los informes nuevos repiten los periodos anteriores con la estructura nueva
//    (Microsoft 2026); manda el informe más reciente de cada periodo.

import type { SecPeriod } from "./normalize";

export type AxisKey = "segment" | "product" | "geography";

const AXES: Record<string, AxisKey> = {
  "us-gaap:StatementBusinessSegmentsAxis": "segment",
  "srt:ProductOrServiceAxis": "product",
  "srt:StatementGeographicalAxis": "geography",
  // Hasta 2018 estos ejes (y ConsolidationItemsAxis) llevaban el prefijo us-gaap
  "us-gaap:ProductOrServiceAxis": "product",
  "us-gaap:StatementGeographicalAxis": "geography",
};
const REVENUE_TAGS = [
  "Revenues",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "RevenuesNetOfInterestExpense",
  "RevenueFromContractWithCustomerIncludingAssessedTax",
  "SalesRevenueNet", // antes de la norma de ingresos de 2018 (ASC 606): 10-K de 2017 y anteriores
  "SalesRevenueGoodsNet", // ventas de productos antes de 2018 (Pfizer)
];
const OI_TAG = "OperatingIncomeLoss";
// Países y regiones etiquetados por error en el eje de segmentos (Nvidia, 10-K de 2017)
const REGION_MEMBER = /^country:|:(Other)?(Americas|AsiaPacific|Asia|Europe|EMEA|LatinAmerica|NorthAmerica|NonUs|International|RestOfWorld)\w*Member$/i;
/** Si un informe pone dos o más países en el eje de segmentos, sus países y regiones pasan a geografía. */
export function regionsOffSegmentAxis(facts: SegFact[]): SegFact[] {
  const countries = new Map<string, Set<string>>(); // informe → países en el eje de segmentos
  for (const f of facts) if (f[0] === "segment" && /^country:/.test(f[1])) (countries.get(f[6]) ?? countries.set(f[6], new Set()).get(f[6])!).add(f[1]);
  if (![...countries.values()].some((c) => c.size >= 2)) return facts;
  return facts.map((f) =>
    f[0] === "segment" && (countries.get(f[6])?.size ?? 0) >= 2 && REGION_MEMBER.test(f[1]) ? (["geography", ...f.slice(1)] as SegFact) : f
  );
}

const GENERIC_SUFFIX = /^(equipment|inc|incorporated|corp|corporation|co|company|llc|ltd|plc|systems?|group|business|division|unit)$/;
const AGGREGATE_MEMBER = /:ReportableSegmentAggregationBeforeOtherOperatingSegmentMember$/;
/**
 * Gastos por segmento (obligatorios en el XBRL desde los 10-K de 2024, norma ASU 2023-07): coste de
 * ventas, gastos comerciales y generales, I+D, amortizaciones e inversión (capex). Por cada concepto,
 * la primera etiqueta con dato.
 */
export type CostKey = "cogs" | "sga" | "rnd" | "sm" | "ga" | "da" | "capex";
// Una lista dentro de la lista = suma de partes (solo si están todas). Etiquetas propias de empresa
// con su prefijo: costes directos de Uber (seguros, pagos…) y la amortización de contenidos de
// Netflix, que con "otros costes de ingresos" forma su coste de ventas.
export const COST_TAGS: Record<CostKey, (string | string[])[]> = {
  cogs: [
    "CostOfGoodsAndServicesSold", "CostOfRevenue", "CostOfGoodsSold", "CostOfServices",
    "uber:PlatformParticipantDirectTransactionCosts",
    ["nflx:CostOfServicesAmortizationOfStreamingContentAssets", "OtherCostOfOperatingRevenue"],
    ["nflx:CostofServicesAmortizationofStreamingContentAssets", "OtherCostOfOperatingRevenue"], // así en el 10-K
  ],
  sga: ["SellingGeneralAndAdministrativeExpense"],
  rnd: ["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"],
  sm: ["SellingAndMarketingExpense"],
  ga: ["GeneralAndAdministrativeExpense"],
  da: ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet", "Depreciation"],
  capex: ["SegmentExpenditureAdditionToLongLivedAssets", "PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
};
// Beneficio del segmento si no hay operativo: antes de impuestos (Caterpillar) o EBITDA ajustado
// (Uber en su 10-K; en los 10-Q lo etiqueta como beneficio operativo)
const PROFIT_ALT = ["uber:AdjustedEarningsBeforeInterestTaxesDepreciationAndAmortization", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest"];
const REVENUE_SET = new Set(REVENUE_TAGS);
const TAGS = new Set([...REVENUE_TAGS, OI_TAG, ...PROFIT_ALT, ...Object.values(COST_TAGS).flat(2)]);

/**
 * Cifra de un miembro en un periodo: [eje, miembro, etiqueta, inicio, fin, valor, presentado].
 * Eje "total" (miembro "total"): ingresos consolidados tal como los publica ese informe, para
 * comparar el desglose con su propio total si después se rehízo (Pfizer 2018-2019 sin Upjohn).
 */
export type SegFact = [AxisKey | "total", string, string, string, string, number, string];
export const TOTAL = "total";

const attr = (s: string, name: string) => s.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

/**
 * Cifras por segmento/producto/geografía de un informe XBRL. Si un miembro aparece a la vez solo
 * con su eje y con "segmentos operativos" (Caterpillar: ventas externas frente a ventas con las de
 * otros segmentos), `prefer` elige la variante; sin él, la que aparece primero.
 */
export function parseSegmentFacts(xml: string, filed: string, prefer?: "ops" | "plain"): SegFact[] {
  const ctx = new Map<string, { axis: AxisKey | "total"; member: string; start: string; end: string; via?: string; half?: string; ops: boolean }>();
  const ctxRe = /<(?:[\w-]+:)?context\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?context>/g;
  const raw: { id: string; body: string; dims: string[][] }[] = [];
  const productMembers = new Set<string>();
  const productWithSegment = new Set<string>(); // productos que aparecen junto a un segmento
  // Contextos con cifras de ingresos (para ver qué productos aparecen en ellas)
  const revCtx = new Set<string>();
  for (const m of xml.matchAll(/<us-gaap:(\w+)\b([^>]*?)>[^<]*<\/us-gaap:\1>/g)) {
    if (REVENUE_SET.has(m[1])) revCtx.add(attr(m[2], "contextRef") ?? "");
  }
  for (const m of xml.matchAll(ctxRe)) {
    const id = attr(m[1], "id");
    const body = m[2];
    if (!id || /typedMember/.test(body)) continue;
    const dims = [...body.matchAll(/<(?:[\w-]+:)?explicitMember[^>]*dimension="([^"]+)"[^>]*>\s*([^<\s]+)\s*</g)].map((x) => [x[1], x[2]]);
    if (revCtx.has(id)) for (const [d, mem] of dims) if (AXES[d] === "product") {
      productMembers.add(mem);
      if (dims.some(([d2]) => AXES[d2] === "segment")) productWithSegment.add(mem);
    }
    raw.push({ id, body, dims });
  }
  // Un solo producto en las cifras de ingresos (Chevron: "OilAndGas" en todas) no informa de nada: se ignora
  const soleProduct = productMembers.size === 1 ? [...productMembers][0] : null;
  // Igual si es el único producto que acompaña a los segmentos (ExxonMobil 2020-2022: segmento ×
  // "ventas y otros ingresos de explotación" × EE. UU./resto); entonces solo junto a un segmento
  const segProduct = productWithSegment.size === 1 ? [...productWithSegment][0] : null;
  for (const { id, body, dims: all } of raw) {
    // Sin dimensiones: ingresos consolidados del informe
    if (all.length === 0) {
      const start = body.match(/<(?:[\w-]+:)?startDate>\s*([\d-]+)\s*</)?.[1];
      const end = body.match(/<(?:[\w-]+:)?endDate>\s*([\d-]+)\s*</)?.[1];
      if (start && end && revCtx.has(id)) ctx.set(id, { axis: TOTAL, member: TOTAL, start, end, ops: false });
      continue;
    }
    const withSeg = all.some(([d]) => AXES[d] === "segment");
    const dims = all.filter(([d, mem]) => !(AXES[d] === "product" && (mem === soleProduct || (withSeg && mem === segProduct))));
    const main = dims.filter(([d]) => AXES[d]);
    // "Segmento declarado" (Caterpillar 2019-2022): junto al eje de segmentos no cambia la cifra y
    // se ignora; con geografía es la suma de los segmentos, no las ventas de la región.
    const subseg = ([d, m]: string[]) => /:SubsegmentsConsolidationItemsAxis$/.test(d) && /:ReportableSubsegmentsMember$/.test(m);
    const rest = dims.filter((x) => !AXES[x[0]] && !(subseg(x) && main.length === 1 && AXES[main[0][0]] === "segment"));
    // Geografía cruzada con un producto (Netflix: países × "Streaming"): se guarda aparte y solo se
    // usa si no hay cifra geográfica pura y el producto es único (ver más abajo).
    // Segmento × (EE. UU. | fuera de EE. UU.) (Chevron desde 2023): las dos mitades se suman si el
    // informe no da el segmento solo.
    let via: string | undefined;
    let half: string | undefined;
    if (main.length === 2 && rest.length === 0) {
      const geo = main.find(([d]) => AXES[d] === "geography");
      const prod = main.find(([d]) => AXES[d] === "product");
      const seg = main.find(([d]) => AXES[d] === "segment");
      if (geo && seg && /^(country:US|us-gaap:NonUsMember)$/.test(geo[1])) {
        half = geo[1];
        main.splice(0, 2, seg);
      } else {
        if (!geo || !prod) continue;
        via = prod[1];
        main.splice(0, 2, geo);
      }
    }
    if (main.length !== 1) continue;
    // Miembro estándar "suma de los segmentos declarados" (Chevron desde 2023): es un total, no un segmento
    if (AGGREGATE_MEMBER.test(main[0][1])) continue;
    // Solo el eje, o el eje + "segmentos operativos" (Apple, UnitedHealth)
    if (rest.length > 1 || (rest.length === 1 && !(/:ConsolidationItemsAxis$/.test(rest[0][0]) && /:OperatingSegmentsMember$/.test(rest[0][1])))) continue;
    const start = body.match(/<(?:[\w-]+:)?startDate>\s*([\d-]+)\s*</)?.[1];
    const end = body.match(/<(?:[\w-]+:)?endDate>\s*([\d-]+)\s*</)?.[1];
    if (!start || !end) continue;
    ctx.set(id, { axis: AXES[main[0][0]], member: main[0][1], start, end, via, half, ops: rest.length === 1 });
  }
  const out: SegFact[] = [];
  const seen = new Map<string, { i: number; ops: boolean }>();
  const crossed = new Map<string, { fact: SegFact; via: Set<string> }>();
  const halves = new Map<string, { fact: SegFact; parts: Map<string, number> }>();
  // Etiquetas estándar sin prefijo; las propias de cada empresa (en COST_TAGS), con él
  const factRe = /<([\w-]+):(\w+)\b([^>]*?)>([^<]*)<\/\1:\2>/g;
  for (const m of xml.matchAll(factRe)) {
    const [, prefix, local, attrs, raw] = m;
    const tag = prefix === "us-gaap" ? local : `${prefix}:${local}`;
    if (!TAGS.has(tag)) continue;
    const c = ctx.get(attr(attrs, "contextRef") ?? "");
    const val = Number(raw.trim());
    if (!c || !Number.isFinite(val) || (c.axis === TOTAL && !REVENUE_SET.has(tag))) continue;
    const key = `${c.axis}|${c.member}|${tag}|${c.start}|${c.end}`;
    if (c.half) {
      const cur = halves.get(key) ?? { fact: [c.axis, c.member, tag, c.start, c.end, 0, filed] as SegFact, parts: new Map<string, number>() };
      cur.parts.set(c.half, val);
      halves.set(key, cur);
      continue;
    }
    if (c.via) {
      const cur = crossed.get(key);
      if (cur) cur.via.add(c.via);
      else crossed.set(key, { fact: [c.axis, c.member, tag, c.start, c.end, val, filed], via: new Set([c.via]) });
      continue;
    }
    const prev = seen.get(key);
    if (prev) {
      if (prefer && prev.ops !== c.ops && c.ops === (prefer === "ops")) {
        out[prev.i] = [c.axis, c.member, tag, c.start, c.end, val, filed];
        prev.ops = c.ops;
      }
      continue;
    }
    seen.set(key, { i: out.length, ops: c.ops });
    out.push([c.axis, c.member, tag, c.start, c.end, val, filed]);
  }
  for (const [key, x] of crossed) if (!seen.has(key) && x.via.size === 1) out.push(x.fact);
  for (const [key, x] of halves) {
    if (seen.has(key) || x.parts.size !== 2) continue;
    const f = [...x.fact] as SegFact;
    f[5] = [...x.parts.values()].reduce((a, b) => a + b, 0);
    out.push(f);
  }
  return regionsOffSegmentAxis(out);
}

/** Etiquetas de los miembros (archivo *_lab.xml del informe): "aapl:IPhoneMember" → "iPhone". */
export function parseLabels(labXml: string, wanted: Set<string>): Record<string, string> {
  const locs = new Map<string, string>(); // xlink:label del localizador → nombre local
  for (const m of labXml.matchAll(/<(?:[\w-]+:)?loc\b([^>]*)\/?>/g)) {
    const href = attr(m[1], "xlink:href");
    const lab = attr(m[1], "xlink:label");
    const name = href?.split("#")[1];
    if (lab && name) locs.set(lab, name.replace(/^([a-z0-9-]+)_/i, "$1:"));
  }
  const arcs = new Map<string, string[]>(); // localizador → etiquetas
  for (const m of labXml.matchAll(/<(?:[\w-]+:)?labelArc\b([^>]*)\/?>/g)) {
    const from = attr(m[1], "xlink:from");
    const to = attr(m[1], "xlink:to");
    if (from && to) arcs.set(from, [...(arcs.get(from) ?? []), to]);
  }
  const texts = new Map<string, { role: string; text: string }[]>();
  for (const m of labXml.matchAll(/<(?:[\w-]+:)?label\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?label>/g)) {
    const lab = attr(m[1], "xlink:label");
    if (!lab) continue;
    const role = attr(m[1], "xlink:role") ?? "";
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
    texts.set(lab, [...(texts.get(lab) ?? []), { role, text }]);
  }
  const out: Record<string, string> = {};
  for (const [loc, name] of locs) {
    if (!wanted.has(name)) continue;
    const all = (arcs.get(loc) ?? []).flatMap((l) => texts.get(l) ?? []);
    const pick = all.find((t) => /terseLabel$/.test(t.role)) ?? all.find((t) => /\/label$/.test(t.role)) ?? all[0];
    if (pick) out[name] = pick.text.replace(/\s*\[Member\]$/i, "").replace(/\s+(Segment|Member)$/i, "").trim();
  }
  return out;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\u00a0/g, " ");
}

const COUNTRIES: Record<string, string> = {
  US: "United States", CN: "China", JP: "Japan", TW: "Taiwan", GB: "United Kingdom", DE: "Germany", FR: "France",
  IN: "India", CA: "Canada", KR: "South Korea", IE: "Ireland", SG: "Singapore", MX: "Mexico", BR: "Brazil",
  NL: "Netherlands", CH: "Switzerland", HK: "Hong Kong", AU: "Australia", IT: "Italy", ES: "Spain", IL: "Israel",
  MY: "Malaysia", NonUs: "International",
};

/**
 * Etiqueta de un miembro. En los países estándar la etiqueta del informe puede venir de otro
 * contexto (Caterpillar: "U.S. Plans" por sus pensiones; AT&T: "Domestic equities"): entonces, nombre fijo.
 */
export function memberLabel(id: string, labels: Record<string, string>): string {
  const own = labels[id];
  if (own && (/^country:/.test(id) || id === "us-gaap:NonUsMember") && /\b(plans?|pensions?|equit(y|ies)|securities|bonds?|funds?)\b/i.test(own))
    return humanize(id);
  return own || humanize(id);
}

/** Nombre legible a partir del miembro XBRL si el informe no trae etiqueta. */
export function humanize(member: string): string {
  const local = member.split(":").pop()!.replace(/Member$/, "").replace(/Segment$/, "");
  if (COUNTRIES[local]) return COUNTRIES[local];
  return local
    .replace(/ThreeSixFive/g, " 365 ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/\bAnd\b/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------- construcción por periodos

export interface SegPeriod {
  date: string;
  start: string;
  kind: "Q" | "FY";
  fiscalYear: number;
  fiscalQuarter: number | null;
  revenue: Record<string, number>; // miembro → ingresos
  operatingIncome: Record<string, number>; // miembro → beneficio operativo (si lo hay)
  // Gastos por segmento (solo eje de segmentos). `base`: ingresos del segmento en el mismo informe que
  // los gastos, si difieren de los mostrados (histórico rehecho de un 8-K con solo ventas externas)
  costs?: Partial<Record<CostKey | "base", Record<string, number>>>;
  total: number | null; // ingresos consolidados oficiales del periodo
  matched: boolean; // el desglose suma el total
  asReported?: boolean; // cuadra con el total publicado en el mismo informe, no con el rehecho después
  recast?: boolean; // cifras rehechas con la estructura actual, del 8-K de reorganización (capa 4)
  src?: string; // fecha del informe más reciente del que salen las cifras
  derived?: boolean; // alguna cifra calculada por diferencia de acumulados (T4 = año − 9 meses)
}

export interface SegAxis {
  tag: string;
  members: { id: string; label: string }[];
  periods: SegPeriod[];
  recast?: RecastRef; // 8-K de reorganización usado para los periodos con recast = true
}

/** 8-K con el histórico rehecho tras una reorganización (capa 4, recast.ts). */
export interface RecastRef { axis: AxisKey; filed: string; accn: string; url: string | null }

/** Empresa con un solo segmento (Netflix): no es un desglose, pero sus gastos dan márgenes y costes. */
export interface SingleSegment { id: string; label: string; periods: SegPeriod[] }

export interface SegmentData {
  single?: SingleSegment;
  asOf: string | null; // último informe usado
  axes: Partial<Record<AxisKey, SegAxis>>;
}

const DAY = 86400000;
const nextDay = (d: string) => new Date(new Date(d + "T00:00:00Z").getTime() + DAY).toISOString().slice(0, 10);

/**
 * Desglose más detallado cuya suma coincide con el total (±0,3 %) y que no mezcla un total con sus
 * propias partes (Oracle: "Software" junto a "Support" y "License"). null si no hay ninguno.
 */
function bestSubset(vals: [string, number][], target: number, confirmParent: (parent: string, kids: string[]) => boolean = () => true): string[] | null {
  let list = vals;
  if (list.length > 18) list = [...list].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 18);
  const n = list.length;
  if (n === 0) return null;
  const tol = Math.abs(target) * 0.003 + 1e6;
  const sums = new Float64Array(1 << n);
  const pop = (m: number) => { let c = 0; for (; m; m &= m - 1) c++; return c; };
  const matches: number[] = [];
  for (let mask = 1; mask < 1 << n; mask++) {
    const low = mask & -mask;
    sums[mask] = sums[mask ^ low] + list[31 - Math.clz32(low)][1];
    if (Math.abs(sums[mask] - target) <= tol) matches.push(mask);
  }
  // ¿Algún miembro del desglose es la suma de otros dos o más del mismo desglose?
  const hasParent = (mask: number) => {
    for (let i = 0; i < n; i++) {
      if (!(mask & (1 << i))) continue;
      const v = list[i][1];
      const t = Math.abs(v) * 0.002 + 1e5;
      const rest = mask & ~(1 << i);
      for (let sub = rest; sub; sub = (sub - 1) & rest) {
        if ((sub & (sub - 1)) && Math.abs(sums[sub] - v) <= t) {
          const kids = list.filter((_, k) => sub & (1 << k)).map(([id]) => id);
          if (confirmParent(list[i][0], kids)) return true;
        }
      }
    }
    return false;
  };
  matches.sort((a, b) => pop(b) - pop(a));
  const best = matches.find((m) => !hasParent(m));
  if (best === undefined) return null;
  return list.filter((_, i) => best & (1 << i)).map(([id]) => id);
}

/**
 * Acumulado anterior implícito en cada informe (acumulado hasta el trimestre − ese trimestre). Cuenta
 * como cifra publicada por ese informe (sale de un solo informe, no mezcla estructuras).
 */
function impliedFacts(facts: SegFact[], annual: SecPeriod[], quarterly: SecPeriod[]): SegFact[] {
  const fyStart = new Map<number, string>();
  for (const a of annual) fyStart.set(a.fiscalYear, a.startDate);
  for (const q of quarterly) if (q.fiscalQuarter === 1 && !fyStart.has(q.fiscalYear)) fyStart.set(q.fiscalYear, q.startDate);
  // fin de trimestre → [inicio del ejercicio, fin del trimestre anterior del mismo ejercicio]
  const prevOf = new Map<string, [string, string]>();
  const byYear = new Map<number, SecPeriod[]>();
  for (const q of quarterly) byYear.set(q.fiscalYear, [...(byYear.get(q.fiscalYear) ?? []), q]);
  for (const [fy, qs] of byYear) {
    const fs = fyStart.get(fy);
    if (!fs) continue;
    qs.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 1; i < qs.length; i++) prevOf.set(qs[i].date, [fs, qs[i - 1].date]);
  }
  const key = (f: SegFact, start: string, end: string) => `${f[0]}|${f[1]}|${f[2]}|${start}|${end}|${f[6]}`;
  const have = new Map<string, SegFact>();
  // Cifras publicadas de cada periodo (de cualquier informe): la implícita solo las sustituye si
  // difiere más que el redondeo (restar cifras redondeadas a millones descuadra 1-2 M)
  const published = new Map<string, number[]>();
  for (const f of facts) {
    if (f[0] === TOTAL) continue;
    have.set(key(f, f[3], f[4]), f);
    const pk = `${f[0]}|${f[1]}|${f[2]}|${f[3]}|${f[4]}`;
    (published.get(pk) ?? published.set(pk, []).get(pk)!).push(f[5]);
  }
  // Por grupo (eje, etiqueta, periodo, informe): si alguna línea cambia de verdad (reclasificación),
  // entran todas las del grupo, para no mezclar líneas de dos informes; si ninguna, ninguna
  const groups = new Map<string, { facts: SegFact[]; changed: boolean }>();
  for (const f of facts) {
    if (f[0] === TOTAL) continue;
    const prev = prevOf.get(f[4]);
    if (!prev || f[3] !== prev[0]) continue; // no es un acumulado del ejercicio
    const q = have.get(key(f, nextDay(prev[1]), f[4]));
    if (!q || have.has(key(f, prev[0], prev[1]))) continue; // sin su trimestre, o el informe ya lo publica
    const v = f[5] - q[5];
    const pub = published.get(`${f[0]}|${f[1]}|${f[2]}|${prev[0]}|${prev[1]}`) ?? [];
    const changed = !pub.some((p) => Math.abs(p - v) <= Math.max(2.5e6, Math.abs(p) * 0.001));
    const x: SegFact = [f[0], f[1], f[2], prev[0], prev[1], v, f[6]];
    const gk = `${f[0]}|${f[2]}|${prev[0]}|${prev[1]}|${f[6]}`;
    const g = groups.get(gk) ?? groups.set(gk, { facts: [], changed: false }).get(gk)!;
    g.facts.push(x);
    // Una línea sin cifra publicada para ese periodo (fuera de lo guardado) también cuenta como nueva
    if (changed) g.changed = true;
  }
  // Cifras publicadas de cada grupo por informe (eje, etiqueta, periodo → informe → miembro → valor),
  // sin las rehechas de los 8-K (capa 4), que no son un 10-Q/10-K
  const pubGroups = new Map<string, Map<string, Map<string, number>>>();
  for (const f of facts) {
    if (f[0] === TOTAL || f[6].endsWith("R")) continue;
    const k = `${f[0]}|${f[2]}|${f[3]}|${f[4]}`;
    const byFiled = pubGroups.get(k) ?? pubGroups.set(k, new Map()).get(k)!;
    (byFiled.get(f[6]) ?? byFiled.set(f[6], new Map()).get(f[6])!).set(f[1], f[5]);
  }
  const out: SegFact[] = [];
  for (const g of groups.values()) {
    if (!g.changed) continue;
    // Si sustituye cifras ya publicadas, debe sumar lo mismo que el informe más reciente que las
    // publica: una reclasificación entre líneas mantiene el total (Nvidia); un cambio de perímetro no
    // (Becton: el 10-Q posterior a la venta de un negocio da el T1 sin él y ya no cuadra con la capa 1)
    // (sobre las líneas que tienen los dos)
    const [x0] = g.facts;
    const pub = pubGroups.get(`${x0[0]}|${x0[2]}|${x0[3]}|${x0[4]}`);
    if (pub?.size) {
      const was = pub.get([...pub.keys()].sort().pop()!)!;
      const common = g.facts.filter((f) => was.has(f[1]));
      const sum = common.reduce((a, f) => a + f[5], 0);
      const prev = common.reduce((a, f) => a + was.get(f[1])!, 0);
      if (common.length && Math.abs(sum - prev) > Math.max(2.5e6 * common.length, Math.abs(prev) * 0.005)) continue;
    }
    out.push(...g.facts);
  }
  return out;
}

interface PeriodRef { date: string; start: string; kind: "Q" | "FY"; fiscalYear: number; fiscalQuarter: number | null; total: number | null }

/**
 * Agrupa las cifras por periodo (calendario fiscal de la capa 1) y elige el desglose de cada eje.
 */
export function buildSegments(facts: SegFact[], annual: SecPeriod[], quarterly: SecPeriod[], labels: Record<string, string>, asOf: string | null, recasts: RecastRef[] = []): SegmentData {
  // Acumulados implícitos: en cada informe, acumulado − su último trimestre = acumulado anterior según
  // ese informe. El 10-Q del T2 define así el T1 (y el del año anterior) con su clasificación: si la
  // empresa reclasifica (Nvidia movió clientes entre Hyperscale y AI Clouds en el T2 FY27), manda
  // sobre el T1 del 10-Q del T1, que de otro modo nunca se sustituía (ningún informe posterior repite
  // ese periodo de 3 meses).
  const implied = impliedFacts(facts, annual, quarterly);
  // Renombres (memberAliases) solo con cifras publicadas: las implícitas llevan redondeo (32 frente a
  // 31 M) y bastaban para separar dos nombres del mismo segmento (Colgate: Pet → Hill's Pet Nutrition)
  const publishedFacts = facts;
  if (implied.length) facts = [...facts, ...implied];
  // Cifra más reciente por (eje, miembro, etiqueta, inicio, fin), con los renombres unificados
  // Totales publicados en cada informe: periodo → informe → etiqueta → valor
  const reported = new Map<string, Map<string, Map<string, number>>>();
  for (const f of facts) {
    if (f[0] !== TOTAL) continue;
    const k = `${f[3]}|${f[4]}`;
    const byFiled = reported.get(k) ?? reported.set(k, new Map()).get(k)!;
    (byFiled.get(f[6]) ?? byFiled.set(f[6], new Map()).get(f[6])!).set(f[2], f[5]);
  }
  /**
   * Total del informe `filed` para el periodo, con la misma etiqueta que el desglose (con otra, un
   * subconjunto de segmentos podría coincidir por casualidad con una cifra parcial).
   */
  const reportedTotals = (p: PeriodRef, filed: string, tag: string): number[] => {
    const v = reported.get(`${p.start}|${p.date}`)?.get(filed)?.get(tag);
    return typeof v === "number" && v > 0 ? [v] : [];
  };
  const latest = new Map<string, SegFact>();
  for (const f of applyAliases(regionsOffSegmentAxis(facts.filter((x) => x[0] !== TOTAL)), labels, regionsOffSegmentAxis(publishedFacts.filter((x) => x[0] !== TOTAL)))) {
    if (AGGREGATE_MEMBER.test(f[1])) continue; // guardado antes de que el lector lo descartara
    const k = `${f[0]}|${f[1]}|${f[2]}|${f[3]}|${f[4]}`;
    const cur = latest.get(k);
    if (!cur || f[6] >= cur[6]) latest.set(k, f);
  }
  // Sin las cifras rehechas de los 8-K (capa 4, fecha + "R"): base de los márgenes, que salen del 10-Q/10-K
  const hasRecastFacts = facts.some((f) => f[6].endsWith("R"));
  const latestOrig = new Map<string, SegFact>();
  if (hasRecastFacts)
    for (const f of applyAliases(regionsOffSegmentAxis(facts.filter((x) => x[0] !== TOTAL && !x[6].endsWith("R"))), labels, regionsOffSegmentAxis(publishedFacts.filter((x) => x[0] !== TOTAL && !x[6].endsWith("R"))))) {
      const k = `${f[0]}|${f[1]}|${f[2]}|${f[3]}|${f[4]}`;
      const cur = latestOrig.get(k);
      if (!cur || f[6] >= cur[6]) latestOrig.set(k, f);
    }
  let fromOrig = false;
  let usedRecast = false; // el último cálculo usó alguna cifra de un 8-K rehecho
  let usedOldest = ""; // informe más antiguo entre las cifras del último cálculo
  // `usedFiled`: fecha del informe más reciente entre las cifras usadas en el último cálculo
  let usedFiled = "";
  const val = (axis: string, member: string, tag: string, start: string, end: string) => {
    const f = (fromOrig ? latestOrig : latest).get(`${axis}|${member}|${tag}|${start}|${end}`);
    if (f && f[6].endsWith("R")) usedRecast = true;
    if (f && (!usedOldest || f[6] < usedOldest)) usedOldest = f[6];
    if (f && f[6] > usedFiled) usedFiled = f[6];
    return f?.[5];
  };

  // Periodos: ejercicios y trimestres, con el inicio del ejercicio de cada trimestre
  const fyStart = new Map<number, string>();
  for (const a of annual) fyStart.set(a.fiscalYear, a.startDate);
  for (const q of quarterly) if (q.fiscalQuarter === 1 && !fyStart.has(q.fiscalYear)) fyStart.set(q.fiscalYear, q.startDate);
  const qByYear = new Map<number, SecPeriod[]>();
  for (const q of quarterly) qByYear.set(q.fiscalYear, [...(qByYear.get(q.fiscalYear) ?? []), q]);
  for (const list of qByYear.values()) list.sort((a, b) => a.date.localeCompare(b.date));

  const refs: PeriodRef[] = [
    ...quarterly.map((q) => ({ date: q.date, start: q.startDate, kind: "Q" as const, fiscalYear: q.fiscalYear, fiscalQuarter: q.fiscalQuarter, total: typeof q.totalRevenue === "number" ? q.totalRevenue : null })),
    ...annual.map((a) => ({ date: a.date, start: a.startDate, kind: "FY" as const, fiscalYear: a.fiscalYear, fiscalQuarter: null, total: typeof a.totalRevenue === "number" ? a.totalRevenue : null })),
  ];

  // Valor de un miembro en un periodo: directo; si no, acumulado − acumulado anterior (T4 = año − 9M)
  let usedDerived = false;
  const periodValue = (axis: string, member: string, tag: string, p: PeriodRef): number | undefined => {
    const outerFiled = usedFiled;
    usedFiled = "";
    const direct = val(axis, member, tag, p.start, p.date);
    const directFiled = usedFiled;
    usedFiled = outerFiled > directFiled ? outerFiled : directFiled;
    if (p.kind === "FY") return direct;
    // Una cifra directa de un 8-K rehecho (capa 4, fecha + "R") cede ante el cálculo con informes
    // posteriores (el 10-K siguiente trae el ejercicio con la clasificación vigente: T4 = año − 9M)
    if (direct !== undefined && !directFiled.endsWith("R")) return direct;
    const keepDerived = usedDerived;
    const keepFiled = usedFiled;
    usedFiled = "";
    usedRecast = false;
    usedOldest = "";
    const d = derivedValue(axis, member, tag, p);
    const dFiled = usedFiled;
    // Solo si todas las cifras del cálculo son de informes posteriores al 8-K (ninguna del propio 8-K,
    // que daría la misma cifra, ni de antes, que podría ser de la estructura antigua)
    if (direct !== undefined && !(d !== undefined && !usedRecast && usedOldest > directFiled)) {
      usedDerived = keepDerived;
      usedFiled = keepFiled;
      return direct;
    }
    usedDerived = true;
    usedFiled = keepFiled > dFiled ? keepFiled : dFiled;
    return d;
  };
  const derivedValue = (axis: string, member: string, tag: string, p: PeriodRef): number | undefined => {
    const fs = fyStart.get(p.fiscalYear);
    const qs = qByYear.get(p.fiscalYear) ?? [];
    const i = qs.findIndex((q) => q.date === p.date);
    if (!fs || i <= 0) return undefined;
    const cum = (end: string, idx: number): number | undefined => {
      const c = val(axis, member, tag, fs, end);
      if (c !== undefined) return c;
      if (idx === 0) return val(axis, member, tag, fs, end);
      const prev = cum(qs[idx - 1].date, idx - 1);
      const q = val(axis, member, tag, nextDay(qs[idx - 1].date), end);
      return prev !== undefined && q !== undefined ? prev + q : undefined;
    };
    const now = cum(p.date, i);
    const before = cum(qs[i - 1].date, i - 1);
    return now !== undefined && before !== undefined ? now - before : undefined;
  };

  /** Gastos de los segmentos `members` en el periodo (por concepto, la primera etiqueta con dato). */
  const costsFor = (members: string[], p: PeriodRef, tag?: string, revenue?: Record<string, number>) => {
    const costs: Partial<Record<CostKey | "base", Record<string, number>>> = {};
    for (const [key, tags] of Object.entries(COST_TAGS) as [CostKey, (string | string[])[]][]) {
      const byMember: Record<string, number> = {};
      for (const m of members) {
        for (const t of tags) {
          const parts = (Array.isArray(t) ? t : [t]).map((x) => periodValue("segment", m, x, p));
          if (parts.some((v) => v === undefined)) continue;
          byMember[m] = (parts as number[]).reduce((a, b) => a + b, 0);
          break;
        }
      }
      if (Object.keys(byMember).length) costs[key] = byMember;
    }
    if (!Object.keys(costs).length) return null;
    // Ingresos del 10-Q/10-K si los mostrados vienen de un 8-K rehecho (Caterpillar: ventas externas
    // frente a ventas totales del segmento, que es contra lo que mide sus costes y beneficio)
    if (hasRecastFacts && tag && revenue) {
      fromOrig = true;
      const base: Record<string, number> = {};
      for (const m of members) {
        const v = periodValue("segment", m, tag, p);
        if (v !== undefined && revenue[m] !== undefined && Math.abs(v - revenue[m]) > Math.abs(revenue[m]) * 0.005) base[m] = v;
      }
      fromOrig = false;
      if (Object.keys(base).length) costs.base = base;
    }
    return costs;
  };
  /** Beneficio del segmento: operativo; si no hay, antes de impuestos (Caterpillar). */
  const profitFor = (axis: AxisKey, m: string, p: PeriodRef) => {
    let o = periodValue(axis, m, OI_TAG, p);
    if (o === undefined && axis === "segment") for (const t of PROFIT_ALT) if ((o = periodValue(axis, m, t, p)) !== undefined) break;
    return o;
  };

  const out: SegmentData = { asOf, axes: {} };
  for (const axis of ["segment", "product", "geography"] as AxisKey[]) {
    const membersOf = new Map<string, Set<string>>(); // etiqueta → miembros
    for (const f of latest.values()) {
      if (f[0] !== axis) continue;
      if (!membersOf.has(f[2])) membersOf.set(f[2], new Set());
      membersOf.get(f[2])!.add(f[1]);
    }
    const recast = recasts.find((r) => r.axis === axis);
    const candidates: { tag: string; periods: SegPeriod[]; score: number }[] = [];
    for (const tag of REVENUE_TAGS) {
      const members = membersOf.get(tag);
      if (!members || members.size === 0) continue;
      const periods: SegPeriod[] = [];
      let matchedCount = 0;
      const newestOf: string[] = [];
      const derivedOf: Set<string>[] = [];
      const perPeriod = refs.map((p) => {
        const found: [string, number, string][] = [];
        const derived = new Set<string>();
        for (const m of members) {
          usedFiled = "";
          usedDerived = false;
          const v = periodValue(axis, m, tag, p);
          if (v !== undefined) found.push([m, v, usedFiled]);
          if (v !== undefined && usedDerived) derived.add(m);
        }
        derivedOf.push(derived);
        // Reorganizaciones: manda el informe más reciente que publica el periodo. Los miembros que
        // ese informe ya no usa (segmentos antiguos) se descartan para ese periodo.
        // Si hay cifras publicadas directamente, las calculadas (T4 = año − 9 meses, que pueden mezclar
        // informes de antes y después de una reorganización) no deciden cuál es el más reciente
        const direct = found.filter((f) => !derived.has(f[0]));
        const pool = direct.length ? direct : found;
        const newest = pool.reduce((mx, f) => (f[2] > mx ? f[2] : mx), "");
        newestOf.push(newest);
        return pool.filter((f) => f[2] === newest).map(([m, v]) => [m, v] as [string, number]);
      });
      // Un miembro es el total de otros solo si coincide con su suma en al menos dos periodos
      // (una coincidencia puntual no cuenta: Azure ≈ 365 Cloud + Xbox en un trimestre de Microsoft)
      const maps = perPeriod.map((v) => new Map(v));
      const freq = new Map<string, number>();
      for (const v of perPeriod) for (const [m] of v) freq.set(m, (freq.get(m) ?? 0) + 1);
      const confirmParent = (parent: string, kids: string[]) => {
        let hits = 0;
        for (const mp of maps) {
          const pv = mp.get(parent);
          if (pv === undefined || kids.some((k) => !mp.has(k))) continue;
          const sum = kids.reduce((acc, k) => acc + mp.get(k)!, 0);
          if (Math.abs(sum - pv) <= Math.abs(pv) * 0.002 + 1e5 && ++hits >= 2) return true;
        }
        return false;
      };
      // Si el desglose no suma el total actual (rehecho después: escisiones, operaciones
      // interrumpidas), se prueba con el total que publicó el mismo informe que el desglose
      const asRep: (number | undefined)[] = [];
      // El total publicado debe ser del mismo orden que el actual: una escisión lo cambia, pero no a menos
      // de la mitad. Si no, la etiqueta es una cifra parcial (bancos: RevenueFromContract… son solo las
      // comisiones, ~15 % de los ingresos de Capital One) y su desglose no vale como ingresos por segmento
      const differs = (t: number, total: number | null) =>
        total === null || (Math.abs(t - total) > Math.abs(t) * 0.003 + 1e6 && t >= total * 0.5 && t <= total * 3);
      const choices = refs.map((p, pi) => {
        if (!perPeriod[pi].length) return null;
        const c = p.total !== null ? bestSubset(perPeriod[pi], p.total, confirmParent) : null;
        if (c) return c;
        for (const t of reportedTotals(p, newestOf[pi], tag)) {
          if (!differs(t, p.total)) continue;
          const c2 = bestSubset(perPeriod[pi], t, confirmParent);
          if (c2) {
            asRep[pi] = t;
            return c2;
          }
        }
        return null;
      });
      // Productos/geografía que no cuadran: valen las mismas líneas que en al menos dos periodos que sí
      // cuadran, si cubren entre el 90 % y el 100 % de los ingresos (Netflix hasta 2022: regiones solo de
      // streaming, el DVD aparte). La diferencia se muestra aparte.
      const structures = new Map<string, number>();
      for (const c of choices) if (c && c.length >= 2) structures.set([...c].sort().join("|"), (structures.get([...c].sort().join("|")) ?? 0) + 1);
      const confirmed = [...structures].filter(([, n]) => n >= 2).map(([k]) => k.split("|")).sort((a, b) => b.length - a.length);
      const partialOf = (vals: [string, number][], total: number | null) => {
        if (!total || total <= 0) return null;
        const mp = new Map(vals);
        for (const st of confirmed) {
          if (!st.every((m) => mp.has(m))) continue;
          const sum = st.reduce((a, m) => a + mp.get(m)!, 0);
          if (sum < total * 0.9 || sum > total * 1.003) continue;
          // Con las líneas nuevas del periodo si siguen sin pasar del total (CBRE separó "Critical
          // infrastructure" en 2026: solo un periodo que cuadra la tiene; un subtotal pasaría del total)
          const extra = vals.filter(([m, v]) => !st.includes(m) && v > 0);
          const all = sum + extra.reduce((a, [, v]) => a + v, 0);
          return extra.length && all <= total * 1.003 ? [...st, ...extra.map(([m]) => m)] : st;
        }
        return null;
      };
      for (const [pi, p] of refs.entries()) {
        const vals = perPeriod[pi];
        if (vals.length === 0) continue;
        const chosen = choices[pi];
        let partial = !chosen && axis !== "segment" ? partialOf(vals, p.total) : null;
        if (!chosen && !partial && axis !== "segment")
          for (const t of reportedTotals(p, newestOf[pi], tag)) {
            if (!differs(t, p.total) || !(partial = partialOf(vals, t))) continue;
            asRep[pi] = t;
            break;
          }
        // Sin coincidencia: un solo miembro no es un desglose (p. ej. "ReportableSegment")
        if (!chosen && !partial && (vals.length < 2 || axis !== "segment")) continue; // productos/geografía: solo si cuadra
        const use = new Set(chosen ?? partial ?? withoutParents(vals, labels, freq, confirmParent));
        if (use.size < 2) continue; // una sola línea no es un desglose
        const revenue: Record<string, number> = {};
        const oi: Record<string, number> = {};
        for (const [m, v] of vals) if (use.has(m)) revenue[m] = v;
        for (const m of use) {
          const o = profitFor(axis, m, p);
          if (o !== undefined) oi[m] = o;
        }
        if (chosen) matchedCount++;
        const total = asRep[pi] ?? p.total;
        const sp: SegPeriod = { date: p.date, start: p.start, kind: p.kind, fiscalYear: p.fiscalYear, fiscalQuarter: p.fiscalQuarter, revenue, operatingIncome: oi, total, matched: !!chosen };
        if (asRep[pi] !== undefined) sp.asReported = true;
        if (axis === "segment") {
          const costs = costsFor([...use], p, tag, revenue);
          if (costs) sp.costs = costs;
        }
        if (recast && newestOf[pi] === `${recast.filed}R`) sp.recast = true; // recastKey() en recast.ts
        sp.src = newestOf[pi];
        if ([...use].some((m) => derivedOf[pi].has(m))) sp.derived = true;
        periods.push(sp);
      }
      if (periods.length === 0) continue;
      const score = matchedCount * 1000 + periods.length;
      candidates.push({ tag, periods, score });
    }
    // La etiqueta con más periodos que cuadran manda; los periodos que solo tienen otra etiqueta
    // (años antiguos con "SalesRevenueNet", un año en que la empresa cambió de etiqueta) se añaden
    candidates.sort((a, b) => b.score - a.score);
    if (!candidates.length) continue;
    const bestAxis: SegAxis = { tag: candidates[0].tag, members: [], periods: [...candidates[0].periods] };
    for (const c of candidates.slice(1)) {
      for (const p of c.periods) if (!bestAxis.periods.some((q) => q.date === p.date && q.kind === p.kind)) bestAxis.periods.push(p);
    }
    if (recast && bestAxis.periods.some((x) => x.recast)) bestAxis.recast = recast;
    // Productos y geografía solo si algún periodo cuadra con el total (si no, es un desglose parcial)
    if (axis !== "segment" && !bestAxis.periods.some((p) => p.matched)) continue;
    // Eje desfasado: su último periodo es de hace más de 15 meses respecto al último de la empresa
    const newestCompany = refs.reduce((m, r) => (r.date > m ? r.date : m), "");
    const newestAxis = bestAxis.periods.reduce((m, r) => (r.date > m ? r.date : m), "");
    if (newestCompany && new Date(newestCompany).getTime() - new Date(newestAxis).getTime() > 456 * DAY) continue;
    // Una sola línea de negocio en todos los periodos no aporta nada
    const ids = new Set(bestAxis.periods.flatMap((p) => Object.keys(p.revenue)));
    if (ids.size < 2) continue;
    // Orden: por ingresos del periodo más reciente (los que ya no existen, al final)
    const latestP = [...bestAxis.periods].sort((a, b) => b.date.localeCompare(a.date))[0];
    bestAxis.members = [...ids]
      .sort((a, b) => (latestP.revenue[b] ?? -Infinity) - (latestP.revenue[a] ?? -Infinity))
      .map((id) => ({ id, label: memberLabel(id, labels) }));
    bestAxis.periods.sort((a, b) => b.date.localeCompare(a.date) || (a.kind === "FY" ? 1 : -1));
    out.axes[axis] = bestAxis;
  }
  // Un solo segmento en el último informe (Netflix desde 2024; antes tuvo varios): sus gastos se
  // guardan aparte para los márgenes, en los periodos en que existe
  const segRev = [...latest.values()].filter((f) => f[0] === "segment" && REVENUE_SET.has(f[2]));
  const newestSeg = segRev.reduce((mx, f) => (f[6] > mx ? f[6] : mx), "");
  const segMembers = new Set(segRev.filter((f) => f[6] === newestSeg).map((f) => f[1]));
  if (!out.axes.segment && segMembers.size === 1) {
    const m = [...segMembers][0];
    const periods: SegPeriod[] = [];
    for (const p of refs) {
      let rev: number | undefined;
      for (const t of REVENUE_TAGS) if ((rev = periodValue("segment", m, t, p)) !== undefined) break;
      const costs = rev !== undefined && rev > 0 ? costsFor([m], p) : null;
      if (rev === undefined || !costs) continue;
      const oi = profitFor("segment", m, p);
      periods.push({
        date: p.date, start: p.start, kind: p.kind, fiscalYear: p.fiscalYear, fiscalQuarter: p.fiscalQuarter,
        revenue: { [m]: rev }, operatingIncome: oi === undefined ? {} : { [m]: oi }, total: p.total, matched: true, costs,
      });
    }
    if (periods.length) out.single = { id: m, label: memberLabel(m, labels), periods: periods.sort((a, b) => b.date.localeCompare(a.date) || (a.kind === "FY" ? 1 : -1)) };
  }
  return out;
}

/**
 * Sin desglose que cuadre (eliminaciones entre segmentos): se quitan los miembros "padre" cuyo
 * nombre encabeza el de otros dos o más y que valen al menos lo que el mayor de ellos
 * (UnitedHealth: "Optum" frente a "Optum Rx", "Optum Health" y "Optum Insight").
 */
function withoutParents(
  vals: [string, number][],
  labels: Record<string, string>,
  freq: Map<string, number>,
  confirm: (parent: string, kids: string[]) => boolean
): string[] {
  const name = (id: string) => memberLabel(id, labels).toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 0.002 + 1e5;
  // Suma de otras dos o más líneas (Caterpillar 2016-2017: "Machinery, Energy & Transportation"
  // = Construction + Resource + Energy & Transportation), confirmado en dos periodos y con un nombre
  // de agregado: contiene el de una de las partes o dice "total"/"reportable"/"combined"/"segments" (si no, las
  // coincidencias numéricas quitarían segmentos de verdad)
  const isSum = (id: string, v: number) => {
    const n = name(id);
    const aggregate = /\b(total|reportable|combined|segments)\b/.test(n); // FedEx: "Freight and Express Segments"
    const o = vals.filter(([k, x]) => k !== id && x > 0 && x < v);
    if (o.length < 2 || o.length > 12) return false;
    for (let mask = 1; mask < 1 << o.length; mask++) {
      if ((mask & (mask - 1)) === 0) continue; // al menos dos
      let sum = 0;
      for (let i = 0; i < o.length; i++) if (mask & (1 << i)) sum += o[i][1];
      if (!near(sum, v)) continue;
      const kids = o.filter((_, i) => mask & (1 << i)).map(([k]) => k);
      if ((aggregate || kids.some((k) => name(k).length >= 4 && n.includes(name(k)))) && confirm(id, kids)) return true;
    }
    return false;
  };
  const kept = vals.filter(([id, v]) => {
    const n = name(id);
    // Líneas de total ("Total sales and revenues from reportable segments" de Caterpillar)
    if (/^total\b/.test(n) && vals.length > 2) return false;
    const kids = vals.filter(([o]) => o !== id && name(o).startsWith(n + " "));
    if (kids.length >= 2 && v >= Math.max(...kids.map(([, x]) => x))) return false;
    return !(vals.length > 2 && isSum(id, v));
  });
  // Dos miembros con el mismo nombre en un periodo: el que aparece en más periodos
  const byName = new Map<string, string>();
  for (const [id] of kept) {
    const n = normLabel(memberLabel(id, labels));
    const prev = byName.get(n);
    if (!prev || (freq.get(id) ?? 0) > (freq.get(prev) ?? 0)) byName.set(n, id);
  }
  return kept.filter(([id]) => byName.get(normLabel(memberLabel(id, labels))) === id).map(([id]) => id);
}

/** Nombre normalizado para comparar etiquetas ("Datacenter" = "Data Center", "&" = "and"). */
export const normLabel = (s: string) =>
  s.toLowerCase().replace(/&/g, " and ").replace(/\b(operating|reportable|segments?|member|and)\b/g, "").replace(/[^a-z0-9]/g, "");

/**
 * Renombres: el mismo segmento con otro miembro XBRL según el informe (Texas Instruments en el 10-K
 * frente a sus 10-Q, "OptumRx" → "Optum Rx", "Commercial Operating" → "Commercial"). Dos miembros del
 * mismo eje son el mismo si nunca aparecen en el mismo informe, ninguna cifra de un periodo común
 * difiere más de un 1 % y o bien se llaman igual o bien coinciden en algún periodo común.
 * Devuelve miembro antiguo → miembro más reciente.
 */
export function memberAliases(facts: SegFact[], labels: Record<string, string>): Map<string, string> {
  interface Info { axis: SegFact[0]; filed: Set<string>; last: string; vals: Map<string, number> }
  const info = new Map<string, Info>();
  for (const f of facts) {
    const k = `${f[0]}|${f[1]}`;
    let x = info.get(k);
    if (!x) info.set(k, (x = { axis: f[0], filed: new Set(), last: "", vals: new Map() }));
    x.filed.add(f[6]);
    if (f[6] > x.last) x.last = f[6];
    x.vals.set(`${f[2]}|${f[3]}|${f[4]}`, f[5]);
  }
  const ids = [...info.keys()];
  const alias = new Map<string, string>();
  const best = new Map<string, number>();
  for (const a of ids) {
    for (const b of ids) {
      const A = info.get(a)!, B = info.get(b)!;
      if (a === b || A.axis !== B.axis || A.last >= B.last) continue; // a = antiguo, b = reciente
      if ([...A.filed].some((d) => B.filed.has(d))) continue;
      let same = 0, bad = false;
      for (const [k, v] of A.vals) {
        const w = B.vals.get(k);
        if (w === undefined) continue;
        if (Math.abs(v - w) <= Math.abs(w) * 0.0005 + 5e5) same++;
        else if (Math.abs(v - w) > Math.abs(w) * 0.01) bad = true;
      }
      if (bad) continue;
      const ma = a.slice(a.indexOf("|") + 1), mb = b.slice(b.indexOf("|") + 1);
      const la = normLabel(memberLabel(ma, labels)), lb = normLabel(memberLabel(mb, labels));
      // Mismo nombre, o el mismo más una palabra genérica (Chevron: "Upstream Equipment" → "Upstream";
      // "Collins Aerospace Systems"). Otros añadidos cambian el alcance ("Client" → "Client and Gaming").
      const [short, long] = la.length <= lb.length ? [la, lb] : [lb, la];
      const prefix = short.length >= 5 && short !== long && long.startsWith(short) && GENERIC_SUFFIX.test(long.slice(short.length));
      const score = (la && la === lb ? 100 : prefix ? 50 : 0) + same;
      if (score === 0 || (la !== lb && !prefix && same === 0)) continue;
      if (score > (best.get(a) ?? 0)) {
        best.set(a, score);
        alias.set(a, b);
      }
    }
  }
  // Resultado por miembro, siguiendo cadenas (a → b → c)
  const out = new Map<string, string>();
  for (const a of alias.keys()) {
    let t = alias.get(a)!;
    for (let i = 0; i < 5 && alias.has(t); i++) t = alias.get(t)!;
    out.set(a, t);
  }
  return out;
}

/** Aplica los renombres: las cifras de miembros antiguos pasan al miembro actual. */
export function applyAliases(facts: SegFact[], labels: Record<string, string>, basis: SegFact[] = facts): SegFact[] {
  const alias = memberAliases(basis, labels);
  if (alias.size === 0) return facts;
  return facts.map((f) => {
    const t = alias.get(`${f[0]}|${f[1]}`);
    return t ? ([f[0], t.slice(t.indexOf("|") + 1), f[2], f[3], f[4], f[5], f[6]] as SegFact) : f;
  });
}

/** Miembros de las cifras (para pedir sus etiquetas). */
export function membersIn(facts: SegFact[]): Set<string> {
  return new Set(facts.filter((f) => f[0] !== TOTAL).map((f) => f[1]));
}
