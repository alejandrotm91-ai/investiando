// Lectura de los 13F-HR de la SEC (posiciones trimestrales de los gestores con más de 100 M$ en
// acciones de EE. UU.). Puro (sin red), para poder probarlo fuera del Worker.
//
// El 13F trae, por cada línea: emisor, clase, CUSIP, valor, nº de acciones, tipo (SH acciones / PRN
// principal de bonos) y si es una opción (Put/Call). Un mismo CUSIP aparece en varias líneas (una
// por gestor asociado o tipo de discrecionalidad): se suman.

export interface F13Row {
  name: string;
  cls: string;
  cusip: string;
  value: number;
  shares: number;
  type: string; // SH | PRN
  putCall: string | null;
}

export interface F13Position {
  c: string; // CUSIP
  n: string; // emisor tal como lo escribe el 13F ("ALLY FINL INC")
  k: string; // clase ("COM", "CL A", "SPONSORED ADS")
  s: number; // acciones
  v: number; // valor en USD
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&apos;": "'", "&quot;": '"', "&#39;": "'", "&lt;": "<", "&gt;": ">" };
const decode = (s: string) => s.replace(/&[a-z#0-9]+;/gi, (m) => ENTITIES[m.toLowerCase()] ?? " ").trim();

// Las etiquetas pueden ir con prefijo de espacio de nombres (<ns1:infoTable>)
const tagOf = (block: string, t: string): string | null => {
  const m = block.match(new RegExp(`<(?:\\w+:)?${t}>([^<]*)</(?:\\w+:)?${t}>`));
  return m ? decode(m[1]) : null;
};

export function parseInfoTable(xml: string): F13Row[] {
  const rows: F13Row[] = [];
  const re = /<(?:\w+:)?infoTable>([\s\S]*?)<\/(?:\w+:)?infoTable>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const b = m[1];
    rows.push({
      name: tagOf(b, "nameOfIssuer") || "",
      cls: tagOf(b, "titleOfClass") || "",
      cusip: (tagOf(b, "cusip") || "").toUpperCase(),
      value: Number(tagOf(b, "value")) || 0,
      shares: Number(tagOf(b, "sshPrnamt")) || 0,
      type: (tagOf(b, "sshPrnamtType") || "SH").toUpperCase(),
      putCall: tagOf(b, "putCall"),
    });
  }
  return rows;
}

/** Datos de la portada (primary_doc.xml): periodo y tipo de enmienda. */
export function parseCover(xml: string): { period: string | null; amendmentType: string | null } {
  const p = tagOf(xml, "periodOfReport"); // MM-DD-YYYY
  const period = p && /^\d{2}-\d{2}-\d{4}$/.test(p) ? `${p.slice(6)}-${p.slice(0, 2)}-${p.slice(3, 5)}` : null;
  return { period, amendmentType: tagOf(xml, "amendmentType") };
}

// Warrants y derechos: no son acciones (el 13F los declara como SH con la clase "W EXP 12/1/202")
const NOT_STOCK = /(^|[\s*])W(TS?)?(\s+EXP|\s*$)|WARRANT|\bRIGHTS?\b/i;

/**
 * Posiciones largas en acciones por CUSIP. Fuera: opciones (Put/Call), bonos (PRN), warrants y
 * derechos. Valores en USD: desde 2023 el 13F va en dólares, antes en miles; algunos gestores siguen
 * declarando en miles (Baupost), así que si el precio mediano por acción sale por debajo de 1 $ se
 * multiplican por 1.000.
 */
export function aggregatePositions(rows: F13Row[], period: string): { positions: F13Position[]; optionsValue: number; excludedValue: number; thousands: boolean } {
  const by = new Map<string, F13Position>();
  let optionsValue = 0;
  let excludedValue = 0;
  for (const r of rows) {
    if (!r.cusip) continue;
    if (r.putCall) {
      optionsValue += r.value;
      continue;
    }
    if (r.type !== "SH" || NOT_STOCK.test(r.cls)) {
      excludedValue += r.value;
      continue;
    }
    const p = by.get(r.cusip) || { c: r.cusip, n: r.name, k: r.cls, s: 0, v: 0 };
    p.s += r.shares;
    p.v += r.value;
    by.set(r.cusip, p);
  }
  const positions = [...by.values()].filter((p) => p.s > 0 || p.v > 0);
  const prices = positions.filter((p) => p.s > 0).map((p) => p.v / p.s).sort((a, b) => a - b);
  const median = prices.length ? prices[Math.floor(prices.length / 2)] : 0;
  const thousands = period < "2023-01-01" || (prices.length > 0 && median < 1);
  if (thousands) {
    for (const p of positions) p.v *= 1000;
    optionsValue *= 1000;
    excludedValue *= 1000;
  }
  positions.sort((a, b) => b.v - a.v);
  return { positions, optionsValue, excludedValue, thousands };
}

const SPLITS = [2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50];

/**
 * Cambio frente al trimestre anterior, con el formato que ya usaba la app ("Buy", "Add 12.50%",
 * "Reduce 5.89%", "Hold"). Un split no es una compra: si las acciones se multiplican (o dividen) por
 * un factor de split exacto y el valor de la posición apenas cambia, se trata como "Hold".
 */
export function activityOf(prev: { s: number; v: number } | undefined, cur: { s: number; v: number }): string {
  if (!prev || prev.s <= 0) return "Buy";
  if (cur.s === prev.s) return "Hold";
  const ratio = cur.s / prev.s;
  const valueRatio = prev.v > 0 ? cur.v / prev.v : 1;
  for (const f of SPLITS) {
    for (const r of [f, 1 / f]) {
      if (Math.abs(ratio - r) / r < 0.002 && valueRatio > 0.6 && valueRatio < 1.6) return "Hold";
    }
  }
  const pct = (ratio - 1) * 100;
  if (Math.abs(pct) < 0.005) return "Hold";
  return pct > 0 ? `Add ${pct.toFixed(2)}%` : `Reduce ${Math.abs(pct).toFixed(2)}%`;
}

/** "ALLY FINL INC" → "Ally Finl Inc" (solo para emisores sin nombre conocido). */
export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(Adr|Ads|Etf|Lp|Nv|Sa|Ag|Se|Plc|Llc|Reit)\b/g, (m) => m.toUpperCase());
}

const MONTHS_ES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-09-30" → "Q3 2026 (30-Sep-2026)", como el resto de la app. */
export function periodLabel(period: string): string {
  const [y, m, d] = period.split("-").map(Number);
  return `Q${Math.ceil(m / 3)} ${y} (${String(d).padStart(2, "0")}-${MONTHS_EN[m - 1]}-${y})`;
}

/** "2026-11-16" → "16-Nov-2026" (meses en español, como "14-Ago-2026"). */
export function filingLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${String(d).padStart(2, "0")}-${MONTHS_ES[m - 1]}-${y}`;
}
