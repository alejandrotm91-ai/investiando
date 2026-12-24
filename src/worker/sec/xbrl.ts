// Lee el XBRL de un informe concreto (archivo *_htm.xml del 10-Q/10-K) y devuelve sus cifras en
// el mismo formato que la API "companyfacts". Se usa cuando esa API no incluye un informe ya
// presentado (pasa: Visa, Citi o NextEra tenían 10-Q de hace meses sin procesar).
// Solo cifras de la empresa en conjunto (sin dimensiones: segmentos, clases de acción…).

import type { CompanyFacts, SecFact } from "./normalize";

interface Ctx {
  start?: string;
  end: string;
}

const attr = (s: string, name: string) => s.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

/** Contextos sin dimensiones y unidades (USD, USD/shares, shares) de una instancia XBRL. */
function contextsAndUnits(xml: string): { ctx: Map<string, Ctx>; units: Map<string, string> } {
  // Contextos sin dimensiones
  const ctx = new Map<string, Ctx>();
  const ctxRe = /<(?:[\w-]+:)?context\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?context>/g;
  for (const m of xml.matchAll(ctxRe)) {
    const id = attr(m[1], "id");
    const body = m[2];
    if (!id || /<(?:[\w-]+:)?(segment|scenario)\b/.test(body)) continue;
    const inst = body.match(/<(?:[\w-]+:)?instant>\s*([\d-]+)\s*</)?.[1];
    const start = body.match(/<(?:[\w-]+:)?startDate>\s*([\d-]+)\s*</)?.[1];
    const end = body.match(/<(?:[\w-]+:)?endDate>\s*([\d-]+)\s*</)?.[1];
    if (inst) ctx.set(id, { end: inst });
    else if (start && end) ctx.set(id, { start, end });
  }
  // Unidades: USD, USD/shares, shares
  const units = new Map<string, string>();
  const unitRe = /<(?:[\w-]+:)?unit\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?unit>/g;
  for (const m of xml.matchAll(unitRe)) {
    const id = attr(m[1], "id");
    if (!id) continue;
    const measures = [...m[2].matchAll(/<(?:[\w-]+:)?measure>\s*([^<\s]+)\s*</g)].map((x) => x[1].split(":").pop()!);
    if (/divide/.test(m[2]) && measures.length === 2) units.set(id, `${measures[0]}/${measures[1]}`);
    else if (measures.length === 1) units.set(id, measures[0]);
  }
  return { ctx, units };
}

/** Cifras sin dimensiones de una instancia XBRL: us-gaap y, si se pide, ifrs-full (20-F de extranjeras). */
export function parseXbrlInstance(xml: string, meta: { accn: string; form: string; filed: string }, namespaces: string[] = ["us-gaap"]): CompanyFacts["facts"] {
  const { ctx, units } = contextsAndUnits(xml);
  const facts: CompanyFacts["facts"] = { "us-gaap": {} };
  const ns = namespaces.map((n) => n.replace(/-/g, "\\-")).join("|");
  const factRe = new RegExp(`<(${ns}):(\\w+)\\b([^>]*?)(?:\\/>|>([^<]*)<\\/\\1:\\2>)`, "g");
  for (const m of xml.matchAll(factRe)) {
    const [, prefix, tag, attrs, raw] = m;
    const gaap = (facts[prefix] ||= {});
    if (raw === undefined || /xsi:nil="true"/.test(attrs)) continue;
    const c = ctx.get(attr(attrs, "contextRef") ?? "");
    const unit = units.get(attr(attrs, "unitRef") ?? "");
    const val = Number(raw.trim());
    if (!c || !unit || !Number.isFinite(val)) continue;
    const f: SecFact = { end: c.end, val, accn: meta.accn, form: meta.form, filed: meta.filed };
    if (c.start) f.start = c.start;
    const node = (gaap[tag] ||= { units: {} });
    const list = (node.units[unit] ||= []);
    if (!list.some((x) => x.start === f.start && x.end === f.end)) list.push(f);
  }
  return facts;
}

// Prefijos estándar: lo demás es una etiqueta propia de la empresa (nvda:, cop:…)
const STD_PREFIX = new Set(["us-gaap", "dei", "srt", "xbrli", "xbrldi", "link", "xlink", "ix", "iso4217", "country", "ecd", "cyd", "stpr", "naics", "sic", "exch", "currency", "invest", "utr", "xsi", "xs"]);

/**
 * Cifras en dólares (o en `currency`), sin dimensiones y con duración, de las etiquetas propias de la empresa cuyo
 * nombre cumple `test`. Devuelve las cifras por etiqueta.
 */
export function parseExtensionFacts(xml: string, meta: { accn: string; form: string; filed: string }, test: (tag: string) => boolean, currency = "USD"): Map<string, SecFact[]> {
  const { ctx, units } = contextsAndUnits(xml);
  const out = new Map<string, SecFact[]>();
  const factRe = /<([A-Za-z][\w-]*):(\w+)\b([^>]*?)(?:\/>|>([^<]*)<\/\1:\2>)/g;
  for (const m of xml.matchAll(factRe)) {
    const [, prefix, tag, attrs, raw] = m;
    if (raw === undefined || STD_PREFIX.has(prefix) || !test(tag) || /xsi:nil="true"/.test(attrs)) continue;
    const c = ctx.get(attr(attrs, "contextRef") ?? "");
    if (!c?.start || units.get(attr(attrs, "unitRef") ?? "") !== currency) continue;
    const val = Number(raw.trim());
    if (!Number.isFinite(val)) continue;
    const list = out.get(tag) ?? [];
    if (!list.some((x) => x.start === c.start && x.end === c.end)) list.push({ start: c.start, end: c.end, val, accn: meta.accn, form: meta.form, filed: meta.filed });
    out.set(tag, list);
  }
  return out;
}

/**
 * Cifras de una sola clase de acción: contextos cuya única dimensión es StatementClassOfStockAxis
 * con el miembro `member` (nombre sin prefijo, p. ej. "CommonClassAMember"). Visa y Berkshire solo
 * publican el BPA y las acciones medias por clase, y companyfacts no trae cifras con dimensiones.
 * Devuelve, por etiqueta us-gaap de `tags`, las cifras con duración.
 */
export function parseClassFacts(
  xml: string,
  meta: { accn: string; form: string; filed: string },
  member: string,
  tags: string[]
): Map<string, SecFact[]> {
  const ctx = new Map<string, Ctx>();
  const ctxRe = /<(?:[\w-]+:)?context\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?context>/g;
  for (const m of xml.matchAll(ctxRe)) {
    const id = attr(m[1], "id");
    const body = m[2];
    const dims = [...body.matchAll(/dimension="([^"]+)"[^>]*>\s*([^<\s]+)\s*</g)];
    if (!id || dims.length !== 1) continue;
    const [, axis, mem] = dims[0];
    if (axis.split(":").pop() !== "StatementClassOfStockAxis" || mem.split(":").pop() !== member) continue;
    const start = body.match(/<(?:[\w-]+:)?startDate>\s*([\d-]+)\s*</)?.[1];
    const end = body.match(/<(?:[\w-]+:)?endDate>\s*([\d-]+)\s*</)?.[1];
    if (start && end) ctx.set(id, { start, end });
  }
  const out = new Map<string, SecFact[]>();
  const want = new Set(tags);
  const factRe = /<us-gaap:(\w+)\b([^>]*?)(?:\/>|>([^<]*)<\/us-gaap:\1>)/g;
  for (const m of xml.matchAll(factRe)) {
    const [, tag, attrs, raw] = m;
    if (!want.has(tag) || raw === undefined || /xsi:nil="true"/.test(attrs)) continue;
    const c = ctx.get(attr(attrs, "contextRef") ?? "");
    const val = Number(raw.trim());
    if (!c?.start || !Number.isFinite(val)) continue;
    const list = out.get(tag) ?? [];
    if (!list.some((x) => x.start === c.start && x.end === c.end)) list.push({ start: c.start, end: c.end, val, accn: meta.accn, form: meta.form, filed: meta.filed });
    out.set(tag, list);
  }
  return out;
}
