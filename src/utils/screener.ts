/**
 * Stock Screener: todas las cifras de la app por empresa y los filtros que se les aplican. Cálculo puro: las cifras salen
 * de la referencia del score (salud, márgenes, deuda, tipo), del Dip Finder (crecimientos, múltiplos, precio, perfil) y de
 * las previsiones de los analistas. Una empresa sin el dato de un filtro no lo cumple. Reglas en AGENTS.md §19.
 * Vista: components/screener/.
 */
import type { ScoredRow } from "./engine";
import type { BenchmarkRow } from "./scoreBenchmarks";
import type { DipRow } from "../worker/dipCore";
import type { GrowthNote } from "./growth";

type L2 = [string, string]; // ES, EN
export type GroupId = "company" | "growth" | "profit" | "value" | "health" | "dividend" | "price" | "scores";
export type Unit = "pct" | "pp" | "x" | "usd" | "score" | "n" | "beta";
/** Una fila del Dip Finder; las de ?rest=1 llegan sin las series del gráfico. */
export type ScreenDip = Omit<DipRow, "peSpark" | "sparkStart" | "epsQ">;
export interface Sources { score: ScoredRow | null; bench: BenchmarkRow | null; dip: ScreenDip | null; next: [number | null, number | null] | null }
export type Range = [number | null, number | null];
export interface Metric {
  id: string; group: GroupId; name: L2;
  /** Cabecera de la columna. */
  short: L2;
  what: L2;
  unit: Unit;
  /** Sube o baja: en la tabla lleva signo y color. */
  signed?: true;
  /** Cortes del desplegable; el nombre solo si dice más que la cifra. */
  opts: { r: Range; name?: L2 }[];
  get: (s: Sources) => number | null | undefined;
  note?: (d: ScreenDip) => GrowthNote | undefined;
}
export interface ScreenRow {
  t: string; name: string; sector: string | null; subsector: string | null;
  type: string | null; profile: string | null; signals: string[];
  /** MAG 7 y ETF que la llevan entre sus mayores posiciones. */
  groups: string[];
  v: Record<string, number | null>;
  /** Crecimientos que no se leen como un porcentaje (growth.ts): sin cifra, con su palabra. */
  notes: Record<string, GrowthNote>;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const pct = (v: unknown) => { const n = num(v); return n === null ? null : n * 100; };
const min = (...xs: number[]) => xs.map((x) => ({ r: [x, null] as Range }));
const max = (...xs: number[]) => xs.map((x) => ({ r: [null, x] as Range }));
const m = (s: Sources, k: string) => num((s.bench?.metrics as any)?.[k]);
const flag = (s: Sources, k: string) => num((s.bench?.flags as any)?.[k]);
const f = (s: Sources, k: keyof DipRow["f"]) => s.dip?.f[k];
const diff = (a: unknown, b: unknown) => { const x = num(a), y = num(b); return x === null || y === null ? null : (x - y) * 100; };
/** Sin dividendo es un 0 %, no un dato que falta. */
const yieldOf = (s: Sources) => (s.dip ? s.dip.dy.v ?? 0 : num(s.bench?.quote?.divYield));
const mult = (s: Sources, k: "pe" | "ev" | "ps" | "pfcf" | "pb", bench?: string) => (s.dip ? s.dip[k].v : bench ? m(s, bench) : null);
const GROWTH = min(0, 5, 10, 15, 20, 30, 50), FALL = { r: [null, 0] as Range, name: ["Cae", "Falling"] as L2 };

export const GROUPS: { id: GroupId; name: L2 }[] = [
  { id: "company", name: ["Empresa", "Company"] },
  { id: "growth", name: ["Crecimiento", "Growth"] },
  { id: "profit", name: ["Rentabilidad", "Profitability"] },
  { id: "value", name: ["Valoración", "Valuation"] },
  { id: "health", name: ["Solidez", "Strength"] },
  { id: "dividend", name: ["Dividendo", "Dividend"] },
  { id: "price", name: ["Precio", "Price"] },
  { id: "scores", name: ["Notas de la app", "App scores"] },
];

export const METRICS: Metric[] = [
  // ---- empresa
  {
    id: "cap", group: "company", unit: "usd", name: ["Capitalización", "Market cap"], short: ["Capitaliz.", "Mkt cap"],
    what: ["Lo que vale en bolsa toda la empresa.", "What the whole company is worth on the market."],
    opts: [{ r: [1e12, null] }, { r: [2e11, null], name: ["Gigantes", "Mega caps"] }, { r: [1e10, 2e11], name: ["Grandes", "Large caps"] }, { r: [2e9, 1e10], name: ["Medianas", "Mid caps"] }, { r: [null, 2e9], name: ["Pequeñas", "Small caps"] }],
    get: (s) => num(s.bench?.quote?.marketCap),
  },
  {
    id: "rev", group: "company", unit: "usd", name: ["Ventas, 12 meses", "Revenue, 12 months"], short: ["Ventas", "Revenue"],
    what: ["Todo lo que ha vendido en sus cuatro últimos trimestres.", "Everything it sold in its last four quarters."],
    opts: [{ r: [1e11, null] }, { r: [5e10, null] }, { r: [1e10, null] }, { r: [1e9, null] }, { r: [null, 1e9] }],
    get: (s) => f(s, "revTtm"),
  },
  // ---- crecimiento
  { id: "revQ", group: "growth", unit: "pct", signed: true, name: ["Crecimiento de ventas, trimestre", "Revenue growth, latest quarter"], short: ["Ventas trim.", "Rev. qtr"], what: ["Ventas del último trimestre frente al mismo de hace un año.", "Latest quarter's revenue against the same quarter a year ago."], opts: [...GROWTH, FALL], get: (s) => pct(f(s, "revQYoY")) },
  { id: "revTtm", group: "growth", unit: "pct", signed: true, name: ["Crecimiento de ventas, 12 meses", "Revenue growth, 12 months"], short: ["Ventas 12 m", "Rev. 12M"], what: ["Ventas de los 12 últimos meses frente a los 12 anteriores.", "Revenue over the last 12 months against the 12 before."], opts: [...GROWTH, FALL], get: (s) => pct(f(s, "revTtmYoY")) },
  {
    id: "rev3", group: "growth", unit: "pct", signed: true, name: ["Crecimiento de ventas, 3 años", "Revenue growth, 3 years"], short: ["Ventas 3 a", "Rev. 3Y"],
    what: ["Lo que han crecido las ventas cada año, de media, en los tres últimos. Sin dato si en ese tiempo se separó de parte del negocio.", "How much revenue has grown per year, on average, over the last three. No figure if it parted with some of its business in that time."],
    opts: [...GROWTH, FALL], get: (s) => (s.dip ? pct(f(s, "revCagr3")) : m(s, "revenue_cagr")),
  },
  { id: "rev5", group: "growth", unit: "pct", signed: true, name: ["Crecimiento de ventas, 5 años", "Revenue growth, 5 years"], short: ["Ventas 5 a", "Rev. 5Y"], what: ["Lo que han crecido las ventas cada año, de media, en los cinco últimos.", "How much revenue has grown per year, on average, over the last five."], opts: [...min(0, 5, 10, 15, 20, 30), FALL], get: (s) => pct(f(s, "revCagr5")) },
  {
    id: "revNext", group: "growth", unit: "pct", signed: true, name: ["Crecimiento de ventas previsto", "Expected revenue growth"], short: ["Ventas prev.", "Rev. exp."],
    what: ["Lo que esperan los analistas que crezcan las ventas el próximo ejercicio frente al que está en curso. Hacen falta tres analistas o más.", "How much analysts expect revenue to grow next fiscal year against the current one. Needs three analysts or more."],
    opts: [...min(0, 5, 10, 15, 20, 30), FALL], get: (s) => s.next?.[0],
  },
  { id: "epsQ", group: "growth", unit: "pct", signed: true, name: ["Crecimiento del BPA, trimestre", "EPS growth, latest quarter"], short: ["BPA trim.", "EPS qtr"], what: ["Beneficio por acción del último trimestre frente al de hace un año. Si entonces perdía dinero o apenas ganaba, un porcentaje no significa nada y no cuenta.", "Latest quarter's earnings per share against a year ago. If it was losing money or barely earning then, a percentage means nothing and doesn't count."], opts: [...GROWTH, FALL], get: (s) => pct(f(s, "epsQYoY")), note: (d) => d.g?.epsQ },
  { id: "epsTtm", group: "growth", unit: "pct", signed: true, name: ["Crecimiento del BPA, 12 meses", "EPS growth, 12 months"], short: ["BPA 12 m", "EPS 12M"], what: ["Beneficio por acción de los 12 últimos meses frente a los 12 anteriores.", "Earnings per share over the last 12 months against the 12 before."], opts: [...GROWTH, FALL], get: (s) => pct(f(s, "epsTtmYoY")), note: (d) => d.g?.epsTtm },
  { id: "eps3", group: "growth", unit: "pct", signed: true, name: ["Crecimiento del BPA, 3 años", "EPS growth, 3 years"], short: ["BPA 3 a", "EPS 3Y"], what: ["Lo que ha crecido el beneficio por acción cada año en los tres últimos ejercicios, sin que un año raro mande: es el que usa la nota de Crecimiento.", "How much earnings per share have grown per year over the last three fiscal years, without one odd year deciding it: the one the Growth score uses."], opts: [...GROWTH, FALL], get: (s) => m(s, "eps_cagr") },
  { id: "eps5", group: "growth", unit: "pct", signed: true, name: ["Crecimiento del BPA, 5 años", "EPS growth, 5 years"], short: ["BPA 5 a", "EPS 5Y"], what: ["Lo que ha crecido el beneficio por acción cada año, de media, en los cinco últimos.", "How much earnings per share have grown per year, on average, over the last five."], opts: [...min(0, 5, 10, 15, 20, 30), FALL], get: (s) => pct(f(s, "epsCagr5")) },
  { id: "epsNext", group: "growth", unit: "pct", signed: true, name: ["Crecimiento del BPA previsto", "Expected EPS growth"], short: ["BPA prev.", "EPS exp."], what: ["Lo que esperan los analistas que crezca el beneficio por acción el próximo ejercicio frente al que está en curso, sin partidas puntuales.", "How much analysts expect earnings per share to grow next fiscal year against the current one, excluding one-off items."], opts: [...min(0, 5, 10, 15, 20, 30), FALL], get: (s) => s.next?.[1] },
  { id: "fcfTtm", group: "growth", unit: "pct", signed: true, name: ["Crecimiento del flujo libre, 12 meses", "Free cash flow growth, 12 months"], short: ["FCF 12 m", "FCF 12M"], what: ["El dinero que le queda por acción después de invertir, frente a un año antes.", "Cash left per share after investing, against a year ago."], opts: [...min(0, 10, 20, 30, 50), FALL], get: (s) => (s.dip?.fin ? null : pct(f(s, "fcfpsTtmYoY"))), note: (d) => d.g?.fcfTtm },
  { id: "fcf3", group: "growth", unit: "pct", signed: true, name: ["Crecimiento del flujo libre, 3 años", "Free cash flow growth, 3 years"], short: ["FCF 3 a", "FCF 3Y"], what: ["Lo que ha crecido cada año el dinero que le queda después de invertir, en los tres últimos ejercicios.", "How much the cash left after investing has grown per year over the last three fiscal years."], opts: [...min(0, 5, 10, 20, 30), FALL], get: (s) => m(s, "fcf_cagr") },
  // ---- rentabilidad
  { id: "gross", group: "profit", unit: "pct", name: ["Margen bruto", "Gross margin"], short: ["M. bruto", "Gross m."], what: ["De cada $100 que vende, cuánto queda tras pagar lo que cuesta producirlo.", "Out of every $100 it sells, how much is left after paying what it costs to make it."], opts: [...min(20, 40, 60, 80), ...max(20)], get: (s) => m(s, "gross_margin") },
  { id: "op", group: "profit", unit: "pct", name: ["Margen operativo", "Operating margin"], short: ["M. operativo", "Op. margin"], what: ["De cada $100 que vende, cuánto le deja el negocio antes de intereses e impuestos. En bancos y aseguradoras, antes de impuestos.", "Out of every $100 it sells, how much the business leaves before interest and taxes. For banks and insurers, before taxes."], opts: [...min(0, 10, 15, 20, 30, 40), { r: [null, 0], name: ["Pierde dinero", "Loses money"] }], get: (s) => m(s, "operating_margin") },
  { id: "opChg", group: "profit", unit: "pp", signed: true, name: ["Margen operativo vs. hace 3 años", "Operating margin vs. 3 years ago"], short: ["M. op. 3 a", "Op. m. 3Y"], what: ["Puntos que ha ganado o perdido el margen operativo en tres años: si sube, cada venta le deja más.", "Points the operating margin has gained or lost in three years: if it is up, each sale leaves more."], opts: [...min(0, 2, 5, 10), { r: [null, 0], name: ["Se estrecha", "Narrowing"] }], get: (s) => diff(f(s, "opMargin"), f(s, "opMargin3y")) },
  { id: "grossChg", group: "profit", unit: "pp", signed: true, name: ["Margen bruto vs. hace 3 años", "Gross margin vs. 3 years ago"], short: ["M. bruto 3 a", "Gross m. 3Y"], what: ["Puntos que ha ganado o perdido el margen bruto en tres años. Si baja, compite en precio o le cuesta más producir.", "Points the gross margin has gained or lost in three years. If it is down, it is competing on price or costs are rising."], opts: [...min(0, 2, 5), { r: [null, 0], name: ["Se estrecha", "Narrowing"] }], get: (s) => diff(f(s, "grossMargin"), f(s, "grossMargin3y")) },
  { id: "fcfm", group: "profit", unit: "pct", name: ["Margen de flujo libre", "Free cash flow margin"], short: ["M. FCF", "FCF m."], what: ["De cada $100 que vende, cuánto dinero le queda después de invertir.", "Out of every $100 it sells, how much cash is left after investing."], opts: [...min(0, 10, 15, 20, 30), { r: [null, 0], name: ["Quema caja", "Burning cash"] }], get: (s) => m(s, "fcf_margin") },
  { id: "roic", group: "profit", unit: "pct", name: ["ROIC", "ROIC"], short: ["ROIC", "ROIC"], what: ["Lo que gana al año por cada $100 invertidos en el negocio. Del 15 % en adelante es un buen negocio. En bancos y aseguradoras, sobre sus fondos propios.", "What it earns a year on every $100 invested in the business. 15% or more is a good business. For banks and insurers, on their equity."], opts: min(8, 10, 15, 20, 30), get: (s) => m(s, "roic") },
  { id: "roe", group: "profit", unit: "pct", name: ["ROE", "ROE"], short: ["ROE", "ROE"], what: ["Lo que gana al año por cada $100 de los accionistas. Mucha deuda o muchas recompras lo inflan: míralo junto al ROIC.", "What it earns a year on every $100 of shareholders' money. Heavy debt or buybacks inflate it: read it next to ROIC."], opts: min(8, 10, 15, 20, 30), get: (s) => pct(f(s, "roe")) },
  { id: "conv", group: "profit", unit: "pct", name: ["Beneficio que llega a caja", "Earnings turned into cash"], short: ["Conversión", "Conversion"], what: ["Flujo libre entre beneficio neto: 100 % es que todo lo que gana acaba en caja.", "Free cash flow over net income: 100% means everything it earns ends up as cash."], opts: [...min(50, 80, 100), { r: [null, 50] }], get: (s) => (s.dip?.fin ? null : pct(f(s, "fcfConv"))) },
  // ---- valoración
  { id: "pe", group: "value", unit: "x", name: ["PER", "P/E"], short: ["PER", "P/E"], what: ["Precio entre el beneficio por acción de 12 meses: los años de beneficio que pagas. Sin dato si pierde dinero.", "Price over 12-month earnings per share: the years of earnings you pay for. No figure if it loses money."], opts: [...max(10, 15, 20, 25, 35), ...min(35)], get: (s) => mult(s, "pe", "trailing_pe") },
  { id: "fpe", group: "value", unit: "x", name: ["PER previsto", "Forward P/E"], short: ["PER prev.", "Fwd P/E"], what: ["Precio entre el beneficio que esperan los analistas.", "Price over the earnings analysts expect."], opts: [...max(10, 15, 20, 25, 35), ...min(35)], get: (s) => m(s, "forward_pe") },
  { id: "peg", group: "value", unit: "x", name: ["PEG", "PEG"], short: ["PEG", "PEG"], what: ["PER entre lo que ha crecido el beneficio por acción al año en los tres últimos ejercicios. Por debajo de 1 pagas poco por ese crecimiento, si continúa.", "P/E over the yearly growth of earnings per share in the last three fiscal years. Below 1 you pay little for that growth, if it continues."], opts: max(0.5, 1, 1.5, 2), get: (s) => { const pe = mult(s, "pe", "trailing_pe"), g = m(s, "eps_cagr"); return pe && g && g > 0 ? pe / g : null; } },
  { id: "ev", group: "value", unit: "x", name: ["EV/EBITDA", "EV/EBITDA"], short: ["EV/EBITDA", "EV/EBITDA"], what: ["Lo que vale la empresa con su deuda, entre lo que gana antes de intereses, impuestos y amortizaciones.", "What the company is worth including debt, over earnings before interest, taxes and depreciation."], opts: [...max(8, 12, 16, 20, 30), ...min(30)], get: (s) => mult(s, "ev", "ev_ebitda") },
  { id: "ps", group: "value", unit: "x", name: ["Precio / ventas", "Price / sales"], short: ["P/Ventas", "P/S"], what: ["Lo que pagas por cada dólar que vende. Útil si aún no gana dinero.", "What you pay for every dollar it sells. Useful when it isn't profitable yet."], opts: [...max(1, 2, 5, 10), ...min(10)], get: (s) => mult(s, "ps") },
  { id: "pfcf", group: "value", unit: "x", name: ["Precio / flujo libre", "Price / free cash flow"], short: ["P/FCF", "P/FCF"], what: ["Los años de dinero libre que pagas al precio de hoy.", "The years of free cash you pay for at today's price."], opts: [...max(10, 15, 20, 30), ...min(30)], get: (s) => mult(s, "pfcf") },
  { id: "pb", group: "value", unit: "x", name: ["Precio / valor contable", "Price / book"], short: ["P/VC", "P/B"], what: ["Precio entre los fondos propios por acción. Sirve sobre todo en bancos y aseguradoras.", "Price over equity per share. Mostly useful for banks and insurers."], opts: max(1, 1.5, 3, 5), get: (s) => mult(s, "pb") },
  { id: "fcfy", group: "value", unit: "pct", name: ["Rentabilidad del flujo libre", "Free cash flow yield"], short: ["Rent. FCF", "FCF yield"], what: ["El dinero libre de un año entre lo que vale la empresa: lo que te rentaría si te lo repartieran todo.", "A year of free cash over what the company is worth: your yield if all of it were paid out."], opts: min(0, 3, 5, 8, 10), get: (s) => m(s, "fcf_yield") },
  { id: "disc", group: "value", unit: "pct", signed: true, name: ["Precio vs. sus múltiplos habituales", "Price vs. its usual multiples"], short: ["Vs. habitual", "Vs. usual"], what: ["Cuánto se aleja el precio del que tendría a los múltiplos a los que suele cotizar (mediana de 5 años). En negativo, más barata que de costumbre.", "How far the price is from where it would be at the multiples it usually trades at (5-year median). Negative means cheaper than usual."], opts: [...max(0, -10, -20, -30), { r: [0, null], name: ["Más cara que de costumbre", "Pricier than usual"] }], get: (s) => pct(s.dip?.disc) },
  { id: "implied", group: "value", unit: "pct", name: ["Crecimiento que descuenta el precio", "Growth the price implies"], short: ["Descuenta", "Implied"], what: ["Lo que tendría que crecer al año durante 10 años para que el precio de hoy tenga sentido. Cuanto más bajo, menos se le exige.", "How much it would have to grow a year for 10 years for today's price to make sense. The lower, the less it has to prove."], opts: max(0, 5, 10, 15, 20), get: (s) => pct(s.dip?.impliedG) },
  { id: "gap", group: "value", unit: "pp", signed: true, name: ["Crecimiento logrado vs. el que descuenta", "Growth delivered vs. implied"], short: ["Brecha", "Gap"], what: ["Puntos al año que ha crecido por encima de lo que descuenta el precio. En positivo, el precio le pide menos de lo que ya ha hecho.", "Points a year it has grown above what the price implies. Positive means the price asks for less than it has already done."], opts: [...min(0, 5, 10), { r: [null, 0], name: ["Se le exige más", "Asked for more"] }], get: (s) => diff(s.dip?.histG, s.dip?.impliedG) },
  // ---- solidez
  { id: "debt", group: "health", unit: "x", name: ["Deuda neta / EBITDA", "Net debt / EBITDA"], short: ["Deuda neta", "Net debt"], what: ["Los años de EBITDA que tardaría en pagar su deuda. En negativo, tiene más caja que deuda. Sin dato en bancos y aseguradoras.", "The years of EBITDA it would take to pay off its debt. Negative means more cash than debt. Not for banks and insurers."], opts: [{ r: [null, 0], name: ["Más caja que deuda", "More cash than debt"] }, ...max(1, 2, 3), ...min(4)], get: (s) => flag(s, "netDebtEbitda") },
  { id: "cover", group: "health", unit: "x", name: ["Cobertura de intereses", "Interest coverage"], short: ["Cobertura", "Coverage"], what: ["Cuántas veces paga sus intereses con el beneficio operativo. Por debajo de 2 va justa. El tope es 100.", "How many times operating profit covers its interest. Below 2 is tight. Capped at 100."], opts: [...min(2, 5, 10, 20), ...max(2)], get: (s) => m(s, "interest_cov") },
  { id: "dilution", group: "health", unit: "pct", signed: true, name: ["Acciones en circulación (al año)", "Shares outstanding (yearly)"], short: ["Acciones", "Shares"], what: ["Lo que ha cambiado cada año el número de acciones en los tres últimos ejercicios. En negativo recompra; en positivo, tu parte se reduce.", "How much the share count has changed per year over the last three fiscal years. Negative means buybacks; positive means your slice shrinks."], opts: [{ r: [null, 0], name: ["Recompra", "Buying back"] }, { r: [null, -2], name: ["Recompra mucho", "Buying back a lot"] }, ...max(2, 5), { r: [5, null], name: ["Emite mucho", "Issuing a lot"] }], get: (s) => flag(s, "shareDilution3y") },
  { id: "capex", group: "health", unit: "pct", name: ["Inversión sobre ventas", "Capex over sales"], short: ["Capex", "Capex"], what: ["De cada $100 que vende, cuánto gasta en fábricas, equipos y servidores.", "Out of every $100 it sells, how much it spends on plants, equipment and servers."], opts: [...max(3, 5, 10), ...min(15, 30)], get: (s) => flag(s, "capexRatio") },
  { id: "sbc", group: "health", unit: "pct", name: ["Pago en acciones / flujo libre", "Stock pay / free cash flow"], short: ["Pago acc.", "Stock pay"], what: ["Qué parte del flujo libre equivale a lo que paga a su plantilla en acciones. Muy alto, ese flujo libre es menos de lo que parece.", "How much of free cash flow equals what it pays staff in stock. If very high, that cash flow is less than it looks."], opts: [...max(10, 25, 50), ...min(50)], get: (s) => (s.dip?.fin ? null : pct(f(s, "sbcShare"))) },
  { id: "revDown", group: "health", unit: "pct", name: ["Caída típica de ventas", "Typical sales drop"], short: ["Caída ventas", "Sales drop"], what: ["Cuánto bajan sus ventas en los años malos (0 = nunca han bajado). Mide lo previsible que es.", "How much sales fall in bad years (0 = they never have). It measures how predictable the business is."], opts: [{ r: [null, 0], name: ["Nunca han bajado", "Never fell"] }, ...max(1, 3, 5), ...min(10)], get: (s) => m(s, "rev_downside") },
  // ---- dividendo
  { id: "yield", group: "dividend", unit: "pct", name: ["Rentabilidad por dividendo", "Dividend yield"], short: ["Dividendo", "Dividend"], what: ["Lo que ha repartido en un año entre el precio de hoy.", "What it paid out in a year over today's price."], opts: [{ r: [0.01, null], name: ["Reparte dividendo", "Pays a dividend"] }, ...min(1, 2, 3, 4, 5), { r: [null, 0], name: ["No reparte", "Pays none"] }], get: yieldOf },
  { id: "payout", group: "dividend", unit: "pct", name: ["Dividendo sobre beneficio", "Payout of earnings"], short: ["Payout", "Payout"], what: ["Qué parte del beneficio reparte. Más del 100 % es repartir más de lo que gana.", "What share of earnings it pays out. Over 100% means paying more than it earns."], opts: [...max(30, 50, 70, 100), ...min(100)], get: (s) => (s.dip?.dy.v && s.dip.pe.v ? s.dip.dy.v * s.dip.pe.v : null) },
  { id: "payoutFcf", group: "dividend", unit: "pct", name: ["Dividendo sobre flujo libre", "Payout of free cash flow"], short: ["Payout FCF", "FCF payout"], what: ["Qué parte del dinero que le queda después de invertir se va en dividendos.", "What share of the cash left after investing goes to dividends."], opts: [...max(30, 50, 70, 100), ...min(100)], get: (s) => (s.dip?.dy.v && s.dip.pfcf.v ? s.dip.dy.v * s.dip.pfcf.v : null) },
  // ---- precio
  { id: "m1", group: "price", unit: "pct", signed: true, name: ["Precio, 1 mes", "Price, 1 month"], short: ["1 mes", "1M"], what: ["Cambio del precio en un mes.", "Price change over a month."], opts: [...min(0, 5, 10), ...max(0, -5, -10)], get: (s) => pct(s.dip?.live.m1) },
  { id: "m3", group: "price", unit: "pct", signed: true, name: ["Precio, 3 meses", "Price, 3 months"], short: ["3 meses", "3M"], what: ["Cambio del precio en tres meses.", "Price change over three months."], opts: [...min(0, 10, 20), ...max(0, -10, -20)], get: (s) => pct(s.dip?.live.m3) },
  { id: "m6", group: "price", unit: "pct", signed: true, name: ["Precio, 6 meses", "Price, 6 months"], short: ["6 meses", "6M"], what: ["Cambio del precio en seis meses.", "Price change over six months."], opts: [...min(0, 10, 25), ...max(0, -10, -25)], get: (s) => pct(s.dip?.live.m6) },
  { id: "y1", group: "price", unit: "pct", signed: true, name: ["Precio, 1 año", "Price, 1 year"], short: ["1 año", "1Y"], what: ["Cambio del precio en un año.", "Price change over a year."], opts: [...min(0, 15, 30, 50), ...max(0, -15, -30)], get: (s) => pct(s.dip?.live.y1) },
  { id: "high", group: "price", unit: "pct", signed: true, name: ["Desde su máximo de 52 semanas", "From its 52-week high"], short: ["Desde máx.", "From high"], what: ["Lo que le falta para volver a su precio más alto del último año.", "How far it is below its highest price of the last year."], opts: [{ r: [-5, null], name: ["Cerca de máximos", "Near its high"] }, ...max(-10, -20, -30, -50)], get: (s) => pct(s.dip?.live.dd52) },
  { id: "ma200", group: "price", unit: "pct", signed: true, name: ["Frente a su media de 200 sesiones", "Against its 200-day average"], short: ["Media 200", "200-day"], what: ["Por encima de la media, la tendencia de fondo es alcista; por debajo, bajista.", "Above the average, the long-term trend is up; below it, down."], opts: [{ r: [0, null], name: ["Por encima", "Above"] }, ...min(10), { r: [null, 0], name: ["Por debajo", "Below"] }, ...max(-10)], get: (s) => pct(s.dip?.live.ma200) },
  { id: "rsi", group: "price", unit: "n", name: ["RSI de 14 sesiones", "14-day RSI"], short: ["RSI", "RSI"], what: ["Fuerza de las últimas subidas y bajadas, de 0 a 100. Por debajo de 30 ha caído muy deprisa; por encima de 70 ha subido muy deprisa.", "Strength of recent moves, from 0 to 100. Below 30 it has fallen very fast; above 70 it has risen very fast."], opts: [{ r: [null, 30], name: ["Sobreventa", "Oversold"] }, ...max(40), { r: [40, 60] }, { r: [70, null], name: ["Sobrecompra", "Overbought"] }], get: (s) => num(s.dip?.live.rsi) },
  { id: "beta", group: "price", unit: "beta", name: ["Beta", "Beta"], short: ["Beta", "Beta"], what: ["Cuánto se mueve cuando el mercado se mueve un 1 %. Por debajo de 1 es más tranquila que el mercado.", "How much it moves when the market moves 1%. Below 1 it is calmer than the market."], opts: [...max(0.5, 0.8, 1), ...min(1, 1.5)], get: (s) => m(s, "beta") },
  // ---- notas
  { id: "score", group: "scores", unit: "score", name: ["Score de salud", "Health score"], short: ["Salud", "Health"], what: ["La nota de la app: calidad, estabilidad y crecimiento frente a las empresas de su sector. De 65 en adelante, fuerte.", "The app's score: quality, stability and growth against companies in its sector. 65 or more is strong."], opts: [...min(80, 65, 50), ...max(49)], get: (s) => s.score?.scores.balanced },
  { id: "quality", group: "scores", unit: "score", name: ["Calidad", "Quality"], short: ["Calidad", "Quality"], what: ["Rentabilidad y márgenes frente a su sector.", "Returns and margins against its sector."], opts: min(80, 65, 50), get: (s) => s.score?.factors.quality },
  { id: "stability", group: "scores", unit: "score", name: ["Estabilidad", "Stability"], short: ["Estabilidad", "Stability"], what: ["Lo poco que caen sus ventas y su margen en los años malos, su beta y su cobertura de intereses, frente a su sector.", "How little sales and margin fall in bad years, its beta and interest coverage, against its sector."], opts: min(80, 65, 50), get: (s) => s.score?.factors.stability },
  { id: "growth", group: "scores", unit: "score", name: ["Crecimiento", "Growth"], short: ["Crecim.", "Growth"], what: ["Ventas, beneficio por acción y flujo libre de tres años frente a su sector.", "Three years of revenue, earnings per share and free cash flow against its sector."], opts: min(80, 65, 50), get: (s) => s.score?.factors.growth },
  { id: "valuation", group: "scores", unit: "score", name: ["Valoración", "Valuation"], short: ["Valoración", "Valuation"], what: ["Lo barata que está frente a su sector. Es una nota aparte: no entra en la de salud.", "How cheap it is against its sector. It stands apart: it isn't part of the health score."], opts: min(80, 65, 50), get: (s) => s.score?.factors.valuation },
  { id: "dip", group: "scores", unit: "score", name: ["Dip Score", "Dip Score"], short: ["Dip Score", "Dip Score"], what: ["Barata frente a su historia, con el negocio sano y poco riesgo de trampa.", "Cheap against its own history, with a healthy business and little trap risk."], opts: min(75, 65, 50), get: (s) => s.dip?.score },
  { id: "traps", group: "scores", unit: "n", name: ["Señales de trampa de valor", "Value trap signals"], short: ["Trampa", "Trap"], what: ["De ocho señales que en el pasado precedieron a desplomes del beneficio, cuántas tiene hoy.", "Out of eight signals that preceded earnings collapses in the past, how many it shows today."], opts: [{ r: [null, 0], name: ["Ninguna", "None"] }, { r: [null, 1], name: ["Una como mucho", "One at most"] }, { r: [3, null] }], get: (s) => s.dip?.flags.length },
];
export const METRIC = new Map(METRICS.map((x) => [x.id, x]));

/** Listas donde se marcan una o varias opciones. En señales hacen falta todas; en el resto, cualquiera. */
export type ListId = "type" | "profile" | "sector" | "subsector" | "group" | "signals";
export const LISTS: ListId[] = ["type", "profile", "sector", "subsector", "group", "signals"];
export const SIGNALS = ["dip", "smart", "accelerating", "cheap_growth", "net_cash", "no_loss"] as const;

export interface Filters { range: Record<string, Range>; list: Partial<Record<ListId, string[]>> }
export const EMPTY: Filters = { range: {}, list: {} };

export function buildRow(t: string, name: string, cls: { sector: string | null; subsector: string | null }, s: Sources, groups: string[] = []): ScreenRow {
  const v: ScreenRow["v"] = {}, notes: ScreenRow["notes"] = {};
  for (const x of METRICS) {
    const note = s.dip ? x.note?.(s.dip) : undefined;
    if (note) notes[x.id] = note;
    const n = note && note.k !== "jump" ? null : num(x.get(s));
    v[x.id] = n;
  }
  const d = s.dip, signals: string[] = [];
  if (d?.isDip) signals.push("dip");
  if (d?.smart.length) signals.push("smart");
  if (d?.positives.includes("accelerating")) signals.push("accelerating");
  if (d?.positives.includes("expectations_gap")) signals.push("cheap_growth");
  if (s.bench ? s.bench.flags?.netCash : d?.positives.includes("net_cash")) signals.push("net_cash");
  if ((d?.pe.v ?? s.bench?.metrics.trailing_pe ?? null) !== null) signals.push("no_loss");
  return { t, name, sector: cls.sector, subsector: cls.subsector, type: s.score?.type ?? null, profile: d?.profile?.id ?? null, signals, groups, v, notes };
}

export const inRange = (v: number | null, [lo, hi]: Range) => v !== null && (lo === null || v >= lo) && (hi === null || v <= hi);
function inList(r: ScreenRow, id: ListId, want: string[]): boolean {
  if (id === "signals") return want.every((x) => r.signals.includes(x));
  if (id === "group") return want.some((x) => r.groups.includes(x));
  const v = r[id];
  return v !== null && want.includes(v);
}

/** Cumple todos los filtros, salvo el que se quite con `skip` (para contar cuántas saldrían con cada opción). */
export function matches(r: ScreenRow, fl: Filters, skip?: string): boolean {
  for (const id in fl.range) if (id !== skip && !inRange(r.v[id] ?? null, fl.range[id])) return false;
  for (const id of LISTS) if (id !== skip && fl.list[id]?.length && !inList(r, id, fl.list[id]!)) return false;
  return true;
}
export const countList = (rows: ScreenRow[], id: ListId, value: string) => rows.filter((r) => inList(r, id, [value])).length;

export const activeIds = (fl: Filters) => [...LISTS.filter((id) => fl.list[id]?.length), ...Object.keys(fl.range)];
export function without(fl: Filters, id: string): Filters {
  const range = { ...fl.range }, list = { ...fl.list };
  delete range[id];
  delete list[id as ListId];
  if (id === "sector") delete list.subsector; // las subindustrias dependen del sector elegido
  return { range, list };
}
export const sameFilters = (a: Filters, b: Filters) => {
  const key = (x: Filters) => JSON.stringify([Object.entries(x.range).sort(), LISTS.map((id) => [...(x.list[id] ?? [])].sort())]);
  return key(a) === key(b);
};

export const onlyDips = (fl: Filters) => !!fl.list.signals?.includes("dip");
/** Los mismos filtros, con o sin el de estar en dip (botón Dip). */
export function withDip(fl: Filters, on: boolean): Filters {
  const signals = [...(fl.list.signals ?? []).filter((x) => x !== "dip"), ...(on ? ["dip"] : [])], list = { ...fl.list, signals };
  if (!signals.length) delete (list as Filters["list"]).signals;
  return { range: fl.range, list };
}

/** Filtros guardados en el navegador: se descarta lo que ya no exista. */
export function readFilters(x: any): Filters {
  const out: Filters = { range: {}, list: {} }, ok = (n: unknown) => n === null || num(n) !== null;
  for (const [id, r] of Object.entries(x?.range ?? {})) if (METRIC.has(id) && Array.isArray(r) && r.length === 2 && r.every(ok) && r.some((n) => n !== null)) out.range[id] = r as Range;
  for (const id of LISTS) { const l = x?.list?.[id]; if (Array.isArray(l) && l.length) out.list[id] = l.filter((s: unknown) => typeof s === "string"); }
  return out;
}

export const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
};

export interface Histogram { lo: number; hi: number; bins: number[]; n: number; median: number | null; log: boolean; at: (v: number) => number }
/** Reparto de una cifra entre las empresas. Los extremos se juntan en la primera y la última barra; tamaños, en escala logarítmica. */
export function histogram(rows: ScreenRow[], x: Metric, count = 28): Histogram {
  const xs = rows.map((r) => r.v[x.id]).filter((v): v is number => v !== null).sort((a, b) => a - b);
  const log = x.unit === "usd", q = (p: number) => xs[Math.min(xs.length - 1, Math.max(0, Math.round(p * (xs.length - 1))))] ?? 0;
  const t = (v: number) => (log ? Math.log10(Math.max(v, 1)) : v);
  const [a, b]: [number, number] = x.unit === "score" ? [0, 100] : [q(0.03), q(0.96)];
  const lo = t(a), hi = Math.max(t(b), lo + 1e-6);
  const at = (v: number) => Math.min(1, Math.max(0, (t(v) - lo) / (hi - lo)));
  const bins = new Array<number>(count).fill(0);
  for (const v of xs) bins[Math.min(count - 1, Math.floor(at(v) * count))]++;
  return { lo: a, hi: b, bins, n: xs.length, median: median(xs), log, at };
}

/** Búsquedas de partida: juegos de filtros con nombre. */
export const PRESETS: { id: string; name: L2; sub: L2; f: Filters }[] = [
  { id: "hyper", name: ["Hipercrecimiento rentable", "Profitable hypergrowth"], sub: ["Ventas +25 %, con caja positiva", "Sales +25%, cash-positive"], f: { list: {}, range: { revTtm: [25, null], rev3: [20, null], fcfm: [0, null] } } },
  { id: "compounders", name: ["Compounders rebajados", "Compounders on sale"], sub: ["Más baratos que de costumbre", "Cheaper than usual"], f: { list: { profile: ["compounder"] }, range: { disc: [null, -10] } } },
  { id: "fortress", name: ["Gran negocio, sin deuda", "Great business, no debt"], sub: ["ROIC 20 % o más y caja neta", "ROIC 20% or more, net cash"], f: { list: {}, range: { roic: [20, null], op: [20, null], debt: [null, 0] } } },
  { id: "garp", name: ["Crecen a buen precio", "Growth at a fair price"], sub: ["PEG hasta 1,5 y PER hasta 25", "PEG up to 1.5, P/E up to 25"], f: { list: {}, range: { revTtm: [8, null], peg: [null, 1.5], pe: [null, 25], score: [50, null] } } },
  { id: "margins", name: ["Cada venta deja más", "Each sale leaves more"], sub: ["Margen +5 puntos en 3 años", "Margin +5 points in 3 years"], f: { list: {}, range: { opChg: [5, null], revTtm: [10, null], roic: [15, null] } } },
  { id: "income", name: ["Dividendo que se sostiene", "Dividends that hold up"], sub: ["2,5 % o más, bien cubierto", "2.5% or more, well covered"], f: { list: {}, range: { yield: [2.5, null], payoutFcf: [null, 75], stability: [50, null] } } },
  { id: "fallen", name: ["Sanas y castigadas", "Healthy and beaten down"], sub: ["Salud fuerte, −15 % desde máximos", "Strong health, −15% from highs"], f: { list: {}, range: { score: [65, null], high: [null, -15], traps: [null, 1] } } },
  { id: "calm", name: ["Tranquilas y sólidas", "Calm and solid"], sub: ["Beta baja y ventas estables", "Low beta, steady sales"], f: { list: {}, range: { beta: [null, 0.8], stability: [65, null], op: [15, null] } } },
];

/** Columnas de la tabla para cada vista; delante van siempre las cifras de los filtros activos. */
export const VIEWS: { id: string; name: L2; cols: string[] }[] = [
  { id: "summary", name: ["Resumen", "Summary"], cols: ["cap", "score", "revTtm", "op", "pe", "y1"] },
  { id: "growth", name: ["Crecimiento", "Growth"], cols: ["revQ", "revTtm", "rev3", "revNext", "epsTtm", "eps3", "epsNext"] },
  { id: "profit", name: ["Rentabilidad", "Profitability"], cols: ["gross", "op", "opChg", "fcfm", "roic", "roe", "conv"] },
  { id: "value", name: ["Valoración", "Valuation"], cols: ["pe", "fpe", "peg", "ev", "pfcf", "fcfy", "disc"] },
  { id: "health", name: ["Solidez", "Strength"], cols: ["debt", "cover", "dilution", "capex", "sbc", "revDown"] },
  { id: "dividend", name: ["Dividendo", "Dividend"], cols: ["yield", "payout", "payoutFcf", "fcfy", "score"] },
  { id: "price", name: ["Precio", "Price"], cols: ["m1", "m3", "m6", "y1", "high", "ma200", "rsi", "beta"] },
  { id: "scores", name: ["Notas", "Scores"], cols: ["score", "quality", "stability", "growth", "valuation", "dip", "traps"] },
];
export const SORT_LOW_FIRST = new Set(["pe", "fpe", "peg", "ev", "ps", "pfcf", "pb", "disc", "implied", "debt", "dilution", "payout", "payoutFcf", "high", "beta", "traps", "revDown", "sbc", "capex"]);
