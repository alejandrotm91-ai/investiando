// Textos y formatos del Stock Screener. Los nombres y la explicación de cada cifra van con ella en utils/screener.ts.
import { METRIC, type Filters, type ListId, type Metric, type Range } from "../../utils/screener";
import { TICKER_CLASSIFICATION } from "../../data/tickerClassification";
import { typeLabel } from "../../utils/i18nLabels";
import { big } from "../dcf/dcfText";
import { SECTOR_BY_KEY } from "../dip/sectors";
import { PROFILES, profileOf } from "../dip/profileText";

type L2 = [string, string]; // ES, EN
export const pick = (t: L2, es: boolean) => t[es ? 0 : 1];

/** Cifra de la tabla. */
export function show(x: Metric, v: number | null): string {
  if (v === null) return "—";
  const a = Math.abs(v), s = v < 0 ? "−" : "";
  switch (x.unit) {
    case "usd": return big(v);
    case "score": case "n": return String(Math.round(v));
    case "beta": return `${s}${a.toFixed(2)}`;
    case "x": return `${s}${a.toFixed(a >= 100 ? 0 : 1)}×`;
    default: {
      const t = a.toFixed(a >= 100 ? 0 : 1), zero = Number(t) === 0;
      return `${zero ? "" : v < 0 ? "−" : x.signed ? "+" : ""}${t}${x.unit === "pp" ? " p" : "%"}`;
    }
  }
}

/** Cifra de un corte, sin decimales de sobra: 20%, $200B, 1.5×. */
export function cut(x: Metric, v: number): string {
  const n = (y: number) => String(Number(Math.abs(y).toFixed(2))), s = v < 0 ? "−" : "";
  if (x.unit === "usd") { const a = Math.abs(v); return `${s}$${a >= 1e12 ? `${n(a / 1e12)}T` : a >= 1e9 ? `${n(a / 1e9)}B` : `${n(a / 1e6)}M`}`; }
  return `${s}${n(v)}${x.unit === "pct" ? "%" : x.unit === "x" ? "×" : ""}`;
}

/** "20% o más", "hasta 25×", "10% a 20%". */
export function rangeText(x: Metric, [lo, hi]: Range, es: boolean): string {
  const p = x.unit === "pp" ? (es ? " puntos" : " points") : "";
  if (lo !== null && hi !== null) return `${cut(x, lo)} ${es ? "a" : "to"} ${cut(x, hi)}${p}`;
  if (lo !== null) return `${cut(x, lo)}${p} ${es ? "o más" : "or more"}`;
  if (hi !== null) return hi < 0 ? `${cut(x, hi)}${p} ${es ? "o menos" : "or less"}` : `${es ? "hasta" : "up to"} ${cut(x, hi)}${p}`;
  return "";
}
/** Con mayúscula, cuando va sola en su casilla. */
export const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const same = (a: Range, b: Range) => a[0] === b[0] && a[1] === b[1];
export const optionOf = (x: Metric, r?: Range) => (r ? x.opts.find((o) => same(o.r, r)) : undefined);

const SUB_ES = new Map(Object.values(TICKER_CLASSIFICATION).map((c) => [c.subsector, c.subsector_es]));

export const LIST_INFO: Record<ListId, { name: L2; what: L2 }> = {
  type: { name: ["Tipo de empresa", "Company type"], what: ["Cómo es el negocio según lo que ha crecido en tres años, su rentabilidad, su estabilidad y su sector. Es el tipo que ves en toda la app.", "What kind of business it is, from three years of growth, its returns, its stability and its sector. The type you see across the app."] },
  profile: { name: ["Según sus cuentas", "By its financials"], what: ["Cómo va hoy: si vende más que hace un año y si le queda más o menos de cada venta. ", "How it is doing today: whether it sells more than a year ago and whether it keeps more or less of each sale."] },
  group: { name: ["Grupo o ETF", "Group or ETF"], what: ["Las 7 magníficas o las mayores posiciones de un ETF, según su última cartera en la SEC. Las que no están en la app no salen.", "The Magnificent 7 or an ETF's largest holdings, from its latest portfolio at the SEC. Those not in the app won't show."] },
  sector: { name: ["Sector", "Sector"], what: ["Los once sectores del S&P 500.", "The eleven S&P 500 sectors."] },
  subsector: { name: ["Subsector", "Industry"], what: ["Si eliges antes un sector, aquí solo salen los suyos.", "Pick a sector first and only its industries show here."] },
  signals: { name: ["Señales", "Signals"], what: ["Lecturas de la app. Si marcas varias, tiene que cumplirlas todas.", "The app's own readings. If you tick several, it must meet all of them."] },
};

/** Los tipos del motor (determineTypeAndValuation en utils/engine.ts). */
export const TYPES: { id: string; what: L2 }[] = [
  { id: "Hypergrowth", what: ["Ventas +20 % al año o más en tres años, sin quemar caja", "Revenue +20% a year or more over three years, not burning cash"] },
  { id: "Growth Compounder", what: ["Compounder que crece: ventas o beneficio a buen ritmo, y rentable", "A growing compounder: solid revenue or profit growth, and profitable"] },
  { id: "Mature Compounder", what: ["Compounder maduro: estable, crece más despacio", "A mature compounder: stable, growing more slowly"] },
  { id: "Financial / Fintech", what: ["Bancos, aseguradoras, pagos y gestoras", "Banks, insurers, payments and asset managers"] },
  { id: "Cyclical", what: ["Su beneficio depende del ciclo o de una materia prima", "Its profit depends on the cycle or on a commodity"] },
  { id: "Infrastructure / Utility", what: ["Eléctricas, inmobiliarias y negocios que invierten mucho", "Utilities, real estate and capital-heavy businesses"] },
  { id: "Speculative", what: ["Quema caja, y es inestable o emite acciones", "Burns cash, and is unstable or issues shares"] },
  { id: "Turnaround", what: ["Sus ventas cayeron, pero sus márgenes mejoran", "Revenue fell, but margins are improving"] },
];
export const MAG7 = ["AAPL", "MSFT", "GOOGL", "AMZN", "NVDA", "META", "TSLA"];
export const COMPANY_GROUPS: { id: string; name: L2; what: L2 }[] = [
  { id: "MAG7", name: ["MAG 7", "MAG 7"], what: ["Las siete magníficas", "The Magnificent Seven"] },
  { id: "SMH", name: ["SMH", "SMH"], what: ["Semiconductores", "Semiconductors"] },
  { id: "IGV", name: ["IGV", "IGV"], what: ["Software", "Software"] },
  { id: "SCHD", name: ["SCHD", "SCHD"], what: ["Dividendos", "Dividends"] },
  { id: "VIG", name: ["VIG", "VIG"], what: ["Dividendo creciente", "Dividend growth"] },
  { id: "QQQ", name: ["QQQ", "QQQ"], what: ["Nasdaq-100", "Nasdaq-100"] },
  { id: "ITA", name: ["ITA", "ITA"], what: ["Aeroespacial y defensa", "Aerospace and defense"] },
  { id: "XLE", name: ["XLE", "XLE"], what: ["Energía", "Energy"] },
  { id: "MOAT", name: ["MOAT", "MOAT"], what: ["Ventaja competitiva, según Morningstar", "Wide moat, according to Morningstar"] },
];
const SIGNAL: Record<string, { name: L2; what: L2 }> = {
  dip: { name: ["En dip", "In a dip"], what: ["Un 10 % o más bajo máximos y barata frente a sus múltiplos habituales", "10% or more below its high and cheap against its usual multiples"] },
  smart: { name: ["La tiene un superinversor", "Held by a superinvestor"], what: ["Está en el último 13F de alguno de los que sigue la app", "In the latest 13F of one of those the app follows"] },
  accelerating: { name: ["Beneficio que acelera", "Accelerating earnings"], what: ["Su BPA creció en el último trimestre 5 puntos más que en el anterior", "EPS grew 5 points more in the latest quarter than in the one before"] },
  cheap_growth: { name: ["Se le exige poco", "Low expectations"], what: ["El precio descuenta 5 puntos menos de crecimiento del que ha tenido", "The price implies 5 points less growth than it has delivered"] },
  net_cash: { name: ["Más caja que deuda", "More cash than debt"], what: ["Podría pagar hoy toda su deuda", "It could pay off all its debt today"] },
  no_loss: { name: ["Gana dinero", "Profitable"], what: ["Beneficio positivo en los 12 últimos meses", "Positive earnings over the last 12 months"] },
};
export const isList = (id: string): id is ListId => id in LIST_INFO;
export const filterName = (id: string, es: boolean) => pick(isList(id) ? LIST_INFO[id].name : METRIC.get(id)!.name, es);
export function valueName(id: ListId, v: string, es: boolean): string {
  if (id === "type") return typeLabel(v, es ? "ES" : "EN");
  if (id === "profile") { const p = profileOf(v); return p ? pick(p.name, es) : v; }
  if (id === "sector") return (es ? SECTOR_BY_KEY.get(v)?.es : undefined) ?? v;
  if (id === "subsector") return (es ? SUB_ES.get(v) : undefined) ?? v;
  if (id === "group") { const g = COMPANY_GROUPS.find((x) => x.id === v); return g ? pick(g.name, es) : v; }
  return SIGNAL[v] ? pick(SIGNAL[v].name, es) : v;
}
export function valueWhat(id: ListId, v: string, es: boolean): string | undefined {
  if (id === "type") { const t = TYPES.find((x) => x.id === v); return t && pick(t.what, es); }
  if (id === "profile") { const p = PROFILES.find((x) => x.id === v); return p && pick(p.sub, es); }
  if (id === "group") { const g = COMPANY_GROUPS.find((x) => x.id === v); return g && pick(g.what, es); }
  return id === "signals" && SIGNAL[v] ? pick(SIGNAL[v].what, es) : undefined;
}

/** Lo que dice un filtro activo: "20% o más", "Hipercrecimiento", "3 sectores". */
export function filterValue(id: string, fl: Filters, es: boolean): string {
  if (isList(id)) {
    const l = fl.list[id] ?? [];
    return l.length === 1 ? valueName(id, l[0], es) : es ? `${l.length} elegidos` : `${l.length} selected`;
  }
  const x = METRIC.get(id)!, r = fl.range[id], o = optionOf(x, r);
  return o?.name ? pick(o.name, es) : rangeText(x, r, es);
}
/** En las fichas de arriba de la tabla se nombra el filtro y su valor; con dos opciones, las dos. */
export function chipText(id: string, fl: Filters, es: boolean): string {
  if (isList(id)) { const l = fl.list[id] ?? []; return l.length <= 2 ? l.map((v) => valueName(id, v, es)).join(id === "signals" ? " + " : es ? " o " : " or ") : `${filterName(id, es)}: ${l.length}`; }
  return `${pick(METRIC.get(id)!.short, es)}: ${filterValue(id, fl, es)}`;
}
