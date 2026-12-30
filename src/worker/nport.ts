// Lectura de los informes N-PORT de la SEC (cartera completa de un fondo) y cruce de nombres de
// empresa con tickers. Puro (sin red), para poder probarlo fuera del Worker.

const MAX_STORED = 1500; // posiciones guardadas por fondo (el resto se suma en "otras")

// Acciones de dos clases con el mismo nombre en N-PORT: se distinguen por CUSIP
const CUSIP_TICKER: Record<string, string> = {
  "02079K107": "GOOG",
  "02079K305": "GOOGL",
  "084670702": "BRK-B",
  "084670108": "BRK-A",
  "35137L105": "FOXA",
  "35137L204": "FOX",
  "65249B109": "NWSA",
  "65249B208": "NWS",
};

export interface NportHolding {
  n: string; // nombre
  t: string | null; // ticker (cruce por nombre o CUSIP)
  c: string | null; // CUSIP
  p: number; // % del patrimonio
  v: number | null; // valor en USD
  k: string | null; // tipo (EC = acción, DBT = deuda, STIV = liquidez…)
  ctry: string | null; // país del emisor
}

const SUFFIX = /\b(incorporated|inc|corporation|corp|company|co|cos|companies|ltd|limited|plc|nv|sa|ag|se|spa|holdings?|group|the|class [a-z]|cl [a-z]|adr|ads|sponsored|ord|shs|com|common stock|new|de|lp|llc)\b/g;
const ENTITIES: Record<string, string> = { "&amp;": "&", "&apos;": "'", "&quot;": '"', "&#39;": "'", "&lt;": "<", "&gt;": ">" };
export function normName(s: string): string {
  return s
    .replace(/&[a-z#0-9]+;/gi, (m) => ENTITIES[m.toLowerCase()] ?? " ")
    .toLowerCase()
    .replace(/\s*\/\s*[a-z]{1,4}\s*\/?\s*$/g, " ") // sufijos de estado de EDGAR: "/DE/", "/ MA"
    .replace(/\.(?=[a-z]\b)/g, "") // "N.V." → "NV"
    .replace(/&/g, " and ")
    .replace(/'/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(SUFFIX, " ")
    .replace(/\s+/g, "");
}

export const tag = (s: string, t: string): string | null => {
  const m = s.match(new RegExp(`<${t}>([^<]*)</${t}>`));
  return m ? m[1].trim() : null;
};

/**
 * Permuta de rentabilidad total sobre una acción (MAGS tiene así más de la mitad de su cartera): el informe solo le da
 * de peso la ganancia pendiente. La exposición real es el importe contratado, ya a precios de la fecha del informe (las
 * siete de MAGS suman así el 100,0 %); en negativo si va en corto.
 */
function stockSwap(it: string, names: Map<string, string>, netAssets: number | null): NportHolding | null {
  if (!netAssets || !it.includes("<swapDeriv")) return null;
  const ref = it.match(/<otherRefInst>([\s\S]*?)<\/otherRefInst>/)?.[1];
  const notional = Number(tag(it, "notionalAmt"));
  if (!ref || !(notional > 0)) return null;
  const name = tag(ref, "issuerName") || tag(ref, "issueTitle") || "";
  const cusip = ref.match(/<cusip value="([^"]+)"/)?.[1] ?? null;
  const t = (cusip && CUSIP_TICKER[cusip]) || names.get(normName(name)) || null; // sin ticker conocido (índices, bonos) no se toma
  if (!t) return null;
  const v = notional * (it.includes("<otherRecDesc") ? 1 : -1);
  return { n: name, t, c: cusip, p: (v / netAssets) * 100, v, k: "EC", ctry: tag(it, "invCountry") };
}

export function parseNport(xml: string, names: Map<string, string>): {
  periodEnd: string | null;
  seriesName: string | null;
  netAssets: number | null;
  count: number;
  holdings: NportHolding[];
  otherPct: number;
} {
  const head = xml.slice(0, Math.min(xml.length, 20000));
  const netAssets = Number(tag(head, "netAssets")) || null;
  const items: NportHolding[] = [];
  const re = /<invstOrSec>([\s\S]*?)<\/invstOrSec>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const it = m[1];
    const swap = stockSwap(it, names, netAssets);
    if (swap) { items.push(swap); continue; }
    const name = tag(it, "name") || tag(it, "title") || "";
    const pct = Number(tag(it, "pctVal"));
    if (!Number.isFinite(pct)) continue;
    const cusip = tag(it, "cusip");
    const cat = tag(it, "assetCat") || (it.match(/assetCat="([^"]+)"/)?.[1] ?? null);
    let t: string | null = cusip && CUSIP_TICKER[cusip] ? CUSIP_TICKER[cusip] : null;
    if (!t && cat === "EC") t = names.get(normName(name)) ?? names.get(normName(tag(it, "title") || "")) ?? null;
    items.push({
      n: name.replace(/&amp;/g, "&").replace(/&apos;|&#39;/g, "'"),
      t,
      c: cusip && cusip !== "000000000" && cusip !== "N/A" ? cusip : null,
      p: pct,
      v: Number(tag(it, "valUSD")) || null,
      k: cat,
      ctry: tag(it, "invCountry"),
    });
  }
  // Varias líneas del mismo valor (lotes, clases) se suman
  const merged = new Map<string, NportHolding>();
  for (const h of items) {
    const key = h.t || h.c || h.n;
    const prev = merged.get(key);
    if (prev) {
      prev.p += h.p;
      prev.v = (prev.v ?? 0) + (h.v ?? 0) || null;
    } else merged.set(key, { ...h });
  }
  const all = [...merged.values()].sort((a, b) => b.p - a.p);
  const kept = all.slice(0, MAX_STORED);
  const otherPct = all.slice(MAX_STORED).reduce((s, h) => s + h.p, 0);
  for (const h of kept) h.p = Number(h.p.toFixed(4));
  return {
    periodEnd: tag(head, "repPdDate") || tag(head, "repPdEnd"),
    seriesName: tag(head, "seriesName"),
    netAssets,
    count: all.length,
    holdings: kept,
    otherPct: Number(otherPct.toFixed(3)),
  };
}

