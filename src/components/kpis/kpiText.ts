// Textos (ES/EN) de la pestaña KPIs. El motor (utils/businessAnalysis.ts) solo da códigos y cifras. Los nombres de los
// negocios vienen de la SEC en inglés, así que las frases no concuerdan con ellos en género ni en número.
import type { AxisKey, BizLens, BizLine, BizSignal, Business, KpiChart, KpiData, KpiItem, KpiTone, KpiUnit } from "../../utils/businessAnalysis";
import { big, isNum, pc } from "../dcf/dcfText";
import { monthOf, sg, toneName } from "../financials/analysisText";

type L2 = [string, string];
const p0 = (v: number) => pc(v, Math.abs(v) >= 10 ? 0 : 1);
const pts = (v: number, es: boolean) => { const n = Math.abs(v).toFixed(Math.abs(v) < 0.95 && Math.round(Math.abs(v) * 100) % 10 ? 2 : 1); return `${n} ${es ? (n === "1.0" ? "punto" : "puntos") : n === "1.0" ? "point" : "points"}`; };

// ------------------------------------------------------------------ formatos de los KPIs
/** Valor de un KPI. "%" son crecimientos ya en puntos, con signo; "share", niveles en %. */
export function kpiValue(v: number | null | undefined, unit: KpiUnit | "x"): string {
  if (!isNum(v)) return "—";
  const a = Math.abs(v), s = v < 0 ? "−" : "", dec = Math.round(a * 100) % 10 ? 2 : Math.round(a * 10) % 10 ? 1 : 0;
  switch (unit) {
    case "%": return `${v > 0 ? "+" : s}${a.toFixed(dec)}%`;
    case "share": return `${s}${a.toFixed(dec)}%`;
    case "GWh": return `${s}${a.toFixed(1)} GWh`;
    case "d": return `${v.toFixed(0)} d`;
    case "kbd": return `${Math.round(v).toLocaleString("en-US")} kb/d`;
    case "mmcfd": return `${Math.round(v).toLocaleString("en-US")} MMcf/d`;
    case "x": return v.toFixed(1);
    case "$": return a >= 1000 ? `${s}$${Math.round(a).toLocaleString("en-US")}` : `${s}$${a.toFixed(2)}`;
    case "$M": return a >= 1e6 ? `${s}$${(a / 1e6).toFixed(2)}T` : a >= 1000 ? `${s}$${(a / 1000).toFixed(a >= 1e5 ? 0 : 1)}B` : `${s}$${a.toFixed(0)}M`;
    case "n": return a >= 1e6 ? `${s}${(a / 1e6).toFixed(2)}M` : a >= 1e4 ? `${s}${(a / 1e3).toFixed(0)}K` : a >= 1e3 ? Math.round(v).toLocaleString("en-US") : `${s}${a.toFixed(a < 100 ? dec : 0)}`;
    default: return a >= 1000 ? `${s}${(a / 1000).toFixed(2)}B` : `${s}${a.toFixed(a >= 100 ? 0 : a >= 10 ? 1 : 2)}M`;
  }
}
export const kpiName = (key: string, data: KpiData, es: boolean): string => {
  const k = data.kpis.find((x) => x.key === key), s = data.charts.flatMap((c) => c.series ?? []).find((x) => x.key === key);
  const n = k ?? s;
  return n ? (es ? n.es : n.en) : key;
};
/** Dentro de un grupo, el nombre corto: "Reservas · Mobility" → "Mobility". */
export const shortName = (key: string, data: KpiData, es: boolean) => kpiName(key, data, es).replace(/^.*· /, "");
export const chartName = (c: KpiChart, es: boolean) => (es ? c.es : c.en);
export const kpiToneName = (t: KpiTone, es: boolean) => (t === "flat" ? (es ? "Sin cambios" : "No change") : toneName(t, es));

// ------------------------------------------------------------------ negocios
export const axisName = (a: AxisKey, es: boolean) => ({ segment: es ? "Segmentos" : "Segments", product: es ? "Productos" : "Products", geography: es ? "Geografía" : "Geography" })[a];
export const bizLens = (l: BizLens, b: Business, es: boolean) =>
  l === "ttm" ? (b.lens === "ttm" && b.yearly ? (es ? "Último año" : "Last year") : es ? "12 meses" : "12 months") : l === "quarter" ? (es ? "Trimestre" : "Quarter") : b.lens === "years" && b.years === 2 ? (es ? "2 años" : "2 years") : es ? "3 años" : "3 years";
export const lineName = (l: Pick<BizLine, "label" | "rest">, es: boolean) => (l.rest ? (es ? `Otras ${l.rest} líneas` : `Other ${l.rest} lines`) : l.label);
export function bizPeriod(b: Business, es: boolean): string {
  const [x, y] = [monthOf(b.to, es), monthOf(b.from, es)];
  if (b.lens === "quarter") return es ? `Trimestre cerrado en ${x}, frente al de ${y}` : `Quarter ended ${x}, against ${y}`;
  if (b.lens === "years") return es ? `Ejercicio cerrado en ${x}, frente al de ${y}; crecimientos por año` : `Fiscal year ended ${x}, against ${y}; growth per year`;
  if (b.yearly) return es ? `Ejercicio cerrado en ${x}, frente al anterior` : `Fiscal year ended ${x}, against the one before`;
  return es ? `12 meses hasta ${x}, frente a los 12 anteriores` : `12 months to ${x}, against the 12 before`;
}

/** Nombre dentro de una frase: el que la empresa llama "Other" va entre comillas, o la frase no se entiende. */
export const quoted = (name: string, es: boolean) => (/^(all )?others?$/i.test(name) ? (es ? `«${name}»` : `“${name}”`) : name);
/** La frase grande: cuánto crece y quién lo pone. */
export function bizHeadline(b: Business, fin: boolean, es: boolean): string {
  const g = p0(Math.abs(b.total.growth)), y = b.years > 1 ? (es ? " al año" : " a year") : "", up = b.total.growth >= 0, geo = b.axis === "geography", many = es ? (geo ? "mercados" : "negocios") : geo ? "markets" : "businesses", lead = quoted(b.lead?.label ?? "", es), lag = quoted(b.lag?.label ?? "", es);
  const sells = es ? `${fin ? "Ingresa" : "Vende"} un ${g} ${up ? "más" : "menos"}${y}` : fin ? `Revenue is ${up ? "up" : "down"} ${g}${y}` : `It sells ${g} ${up ? "more" : "less"}${y}`;
  const same = es ? (fin ? "Ingresa casi lo mismo" : "Vende casi lo mismo") : fin ? "Revenue is about the same" : "It sells about the same";
  switch (b.head) {
    case "up.one": return es ? `${sells}, y casi todo viene de ${lead}` : `${sells}, nearly all of it from ${lead}`;
    case "up.most": return es ? `${sells}, y más de la mitad viene de ${lead}` : `${sells}, more than half of it from ${lead}`;
    case "up.many": return es ? `${sells}, repartido entre varios ${many}` : `${sells}, spread across several ${many}`;
    case "down.one": return es ? `${sells}, sobre todo por ${lag}` : `${sells}, mostly because of ${lag}`;
    case "down.many": return es ? `${sells}, con caídas en varios ${many}` : `${sells}, with declines in several ${many}`;
    case "flat.mix": return es ? `${same}: ${lead} sube y ${lag} baja` : `${same}: ${lead} is up, ${lag} is down`;
    case "flat.none": return es ? `${same}, sin grandes cambios entre sus ${many}` : `${same}, with little change between its ${many}`;
    default: return Math.abs(b.total.growth) < 1.5 ? same : sells;
  }
}
/** Dos o tres frases: qué gana peso, quién gana el dinero y qué va en contra. */
export function bizWhy(b: Business, fin: boolean, es: boolean): string {
  const S = fin ? (es ? "los ingresos" : "revenue") : es ? "las ventas" : "sales", out: string[] = [], q = (n: string) => quoted(n, es);
  const same = b.head === "up.many" && b.lead && b.shift === b.lead && b.lead.share > b.lead.shareBefore!;
  if (b.head === "up.many" && b.lead) {
    const l = b.lead, w = same ? (es ? `, y gana peso: del ${p0(l.shareBefore!)} al ${p0(l.share)} de ${S}` : `, and it is gaining weight: from ${p0(l.shareBefore!)} to ${p0(l.share)} of ${S}`) : "";
    out.push(es ? `Lo que más suma es ${q(l.label)}, con ${big(l.delta)} más${w}.` : `The biggest addition is ${q(l.label)}, with ${big(l.delta)} more${w}.`);
  }
  if (b.shift && !same) {
    const s = b.shift, up = s.share > s.shareBefore!;
    out.push(es ? `${q(s.label)} ${up ? "gana" : "pierde"} peso: del ${p0(s.shareBefore!)} al ${p0(s.share)} de ${S}.` : `${q(s.label)} is ${up ? "gaining" : "losing"} weight: from ${p0(s.shareBefore!)} to ${p0(s.share)} of ${S}.`);
  }
  if (b.engine) out.push(es ? `El beneficio sale sobre todo de ${q(b.engine.label)}: pone el ${p0(b.engine.share)} de ${S} y el ${p0(b.engine.profitShare!)} de lo que ganan sus negocios.` : `Profit comes mainly from ${q(b.engine.label)}: ${p0(b.engine.share)} of ${S} and ${p0(b.engine.profitShare!)} of what its businesses earn.`);
  if (b.lag && b.head.startsWith("up")) out.push(es ? `En contra, ${q(b.lag.label)}: ${big(Math.abs(b.lag.delta!))} menos.` : `Against it, ${q(b.lag.label)}: ${big(Math.abs(b.lag.delta!))} less.`);
  if (b.lead && b.head.startsWith("down")) out.push(es ? `A favor, ${q(b.lead.label)}: ${big(b.lead.delta)} más.` : `In its favour, ${q(b.lead.label)}: ${big(b.lead.delta)} more.`);
  if (!out.length) { const top = b.lines[0]; out.push(es ? `Lo más grande es ${q(top.label)}, con el ${p0(top.share)} de ${S}.` : `The largest is ${q(top.label)}, with ${p0(top.share)} of ${S}.`); }
  return out.slice(0, 3).join(" ");
}
/** Bajo "Qué negocio crece más". */
export function bizRace(b: Business, fin: boolean, es: boolean): string {
  const real = b.lines.filter((l) => !l.rest && l.growth !== null && l.now > 0), fast = real.filter((l) => l.growth! > b.total.growth + 0.5).length, down = real.filter((l) => l.growth! < 0).length;
  const S = fin ? (es ? "sus ingresos" : "its revenue") : es ? "sus ventas" : "its sales";
  const a = es ? `La raya marca lo que crecen ${fin ? "todos sus ingresos" : "todas sus ventas"}: ${sg(b.total.growth)}${b.years > 1 ? " al año" : ""}.` : `The mark is growth in all ${S}: ${sg(b.total.growth)}${b.years > 1 ? " a year" : ""}.`;
  const c = es ? `${fast ? `${fast} de ${real.length} ${fast === 1 ? "va" : "van"} por delante` : "Todo va a un ritmo parecido"}${down ? ` y ${down} ${down === 1 ? "cae" : "caen"}` : ""}.` : `${fast ? `${fast} of ${real.length} ${fast === 1 ? "is" : "are"} ahead of it` : "Everything moves at a similar pace"}${down ? ` and ${down} ${down === 1 ? "is" : "are"} falling` : ""}.`;
  return `${a} ${c}`;
}

const BIZ: Record<BizSignal["id"], [L2, L2]> = {
  loss: [["Negocio que pierde dinero", "Business losing money"], ["Un negocio en pérdidas consume parte de lo que ganan los demás. Puede ser una apuesta por crecer o un problema.", "A loss-making business eats into what the others earn. It can be a bet on growth or a problem."]],
  margin_down: [["Margen que baja", "Falling margin"], ["De cada 100 $ que vende ese negocio, lo que le queda tras sus gastos.", "Out of every $100 that business sells, what is left after its costs."]],
  margin_up: [["Margen que sube", "Rising margin"], ["De cada 100 $ que vende ese negocio, lo que le queda tras sus gastos.", "Out of every $100 that business sells, what is left after its costs."]],
  falling: [["Negocio que cae", "Shrinking business"], ["De los que pesan al menos un 5 %, el que más ventas pierde.", "Among those worth at least 5% of the total, the one losing most sales."]],
  concentrated: [["Depende de un negocio", "Relies on one business"], ["Cuando casi todo viene de un sitio, lo que le pase ahí decide el resultado de la empresa.", "When nearly everything comes from one place, whatever happens there decides the company's result."]],
  china: [["Ventas en China", "Sales in China"], ["Las ventas en China dependen también de aranceles y límites a la exportación, no solo del negocio.", "Sales in China also depend on tariffs and export limits, not only on the business."]],
};
export const bizSignalName = (s: BizSignal, es: boolean) => BIZ[s.id][0][es ? 0 : 1];
export const bizSignalWhat = (s: BizSignal, es: boolean) => BIZ[s.id][1][es ? 0 : 1];
export const bizSignalValue = (s: BizSignal, v = s.value) => (s.unit === "money" ? big(v) : s.id === "falling" ? sg(v) : pc(v));
export function bizSignalText(s: BizSignal, label: string, b: Business, fin: boolean, es: boolean): string {
  const name = quoted(label, es);
  const S = fin ? (es ? "los ingresos" : "revenue") : es ? "las ventas" : "sales", v = s.vars, y = b.years > 1 ? (es ? " al año" : " a year") : "", ago = b.years > 1 ? (es ? `hace ${b.years} años` : `${b.years} years ago`) : es ? "hace un año" : "a year ago";
  switch (s.id) {
    case "loss": return v.better ? (es ? `${name} sigue en pérdidas, pero pierde menos que antes.` : `${name} still loses money, but less than before.`) : v.eaten >= 1 ? (es ? `${name} se come el ${p0(v.eaten)} de lo que ganan los demás.` : `${name} eats ${p0(v.eaten)} of what the others earn.`) : es ? `${name} está en pérdidas, aunque son pequeñas para el conjunto.` : `${name} is loss-making, though small for the whole.`;
    case "margin_down": case "margin_up": {
      const more = s.id === "margin_up", d = `$${Math.abs(v.d).toFixed(1)}`;
      return es ? `De cada $100 que vende ${name}, le quedan ${d} ${more ? "más" : "menos"} que ${ago}. Pesa el ${p0(v.share)} de ${S}.` : `Out of every $100 ${name} sells, it keeps ${d} ${more ? "more" : "less"} than ${ago}. It is ${p0(v.share)} of ${S}.`;
    }
    case "falling": return es ? `${name} baja un ${p0(Math.abs(s.value))}${y}, hasta ${big(v.now)}. Todavía es el ${p0(v.share)} de ${S}.` : `${name} is down ${p0(Math.abs(s.value))}${y}, to ${big(v.now)}. It is still ${p0(v.share)} of ${S}.`;
    case "concentrated": return es ? `${name} pone ${big(b.lines.find((l) => l.id === s.line)?.now)} de los ${big(b.total.now)} que ${fin ? "ingresa" : "vende"}.` : `${name} brings in ${big(b.lines.find((l) => l.id === s.line)?.now)} of its ${big(b.total.now)}.`;
    case "china": return es ? `${big(v.now)}${isNum(v.g) ? `, un ${p0(Math.abs(v.g))} ${v.g >= 0 ? "más" : "menos"}${y}` : ""}.` : `${big(v.now)}${isNum(v.g) ? `, ${p0(Math.abs(v.g))} ${v.g >= 0 ? "more" : "less"}${y}` : ""}.`;
  }
}
const COST: Record<string, L2> = { cogs: ["Coste de ventas", "Cost of sales"], sga: ["Comercial y administración", "Selling and administration"], rnd: ["I+D", "R&D"], sm: ["Ventas y marketing", "Sales and marketing"], ga: ["Administración", "Administration"], other: ["Otros gastos", "Other costs"] };
export const costName = (k: string, es: boolean) => COST[k]?.[es ? 0 : 1] ?? k;

// ------------------------------------------------------------------ cifras propias
/** Qué es cada cifra, para quien no conoce la sigla. Sin entrada, el nombre va sin (ⓘ). */
const WHAT: [RegExp, string, string][] = [
  [/^(rpo|us_comm_rdv)$/, "Ventas ya firmadas por contrato que aún no ha cobrado como ingreso. Dan una idea de los próximos trimestres.", "Sales already signed but not yet booked as revenue. They hint at coming quarters."],
  [/^crpo/, "La parte de los contratos firmados que se convertirá en ingresos en los próximos 12 meses.", "The part of signed contracts that will become revenue in the next 12 months."],
  [/backlog/, "Pedidos firmados que aún no ha entregado: trabajo asegurado para los próximos trimestres.", "Signed orders not yet delivered: work secured for coming quarters."],
  [/book_to_bill/, "Pedidos que entran por cada dólar que factura. Por encima de 1, la cartera crece.", "Orders coming in for each dollar billed. Above 1, the backlog grows."],
  [/arr$|^arr/, "Ingresos por suscripción que cobraría en un año con los clientes de hoy.", "Subscription revenue it would collect in a year from today's customers."],
  [/^nii$/, "Lo que el banco cobra por sus préstamos menos lo que paga por los depósitos.", "What the bank earns on loans minus what it pays on deposits."],
  [/^nim$/, "Lo que gana al año por cada 100 $ que presta o invierte, tras pagar los depósitos.", "What it earns a year per $100 lent or invested, after paying for deposits."],
  [/rotce|^roe$|core_roe|adj_roe/, "Beneficio anual por cada 100 $ de capital de los accionistas.", "Yearly profit per $100 of shareholders' capital."],
  [/cet1/, "Capital de máxima calidad frente a los riesgos que asume. Es el colchón que vigila el regulador.", "Top-quality capital against the risks it takes. It is the cushion regulators watch."],
  [/efficiency/, "Lo que gasta para ingresar 100 $. Cuanto más bajo, mejor.", "What it spends to bring in $100. The lower, the better."],
  [/(^|_)nco(_|$)|write_off/, "Préstamos que da por perdidos. Cuanto más bajo, mejor.", "Loans it gives up on collecting. The lower, the better."],
  [/^t?bvps|bvps/, "Lo que valdría cada acción según el balance, si se liquidara todo.", "What each share would be worth on the balance sheet if everything were settled."],
  [/combined|_cr$|^cr_/, "Siniestros y gastos por cada 100 $ de primas. Por debajo de 100, gana dinero asegurando.", "Claims and costs per $100 of premiums. Below 100, it makes money on insurance."],
  [/^mcr$|^mbr$|benefit_ratio|benefit_expense/, "Lo que gasta en atención médica por cada 100 $ de primas. Cuanto más bajo, más margen.", "What it spends on care per $100 of premiums. The lower, the wider its margin."],
  [/ffo/, "El beneficio que se usa en las inmobiliarias: sin la amortización de los edificios, que no es dinero que salga.", "The profit measure for real estate trusts: before building depreciation, which isn't cash going out."],
  [/ss_?noi|noi/, "Lo que ganan los mismos inmuebles que ya tenía hace un año, sin contar compras.", "What the properties it already owned a year ago earn, leaving out purchases."],
  [/occupancy|load_factor|utilization/, "Parte de su capacidad que está ocupada o en uso.", "Share of its capacity that is filled or in use."],
  [/^comp|_comp$|sss$|identical|^ss_rev/, "Ventas de las tiendas o locales que ya estaban abiertos hace un año. Separa el crecimiento propio de las aperturas.", "Sales at locations already open a year ago. It separates real growth from new openings."],
  [/^organic/, "Crecimiento sin compras de empresas ni cambios de divisa.", "Growth leaving out acquisitions and currency moves."],
  [/^fcf|_fcf|^dcf$|^affo/, "Caja que le queda tras pagar la inversión. Es lo que puede repartir o usar para reducir deuda.", "Cash left after paying for investment. It can go to shareholders or to cutting debt."],
  [/ebitda|^aoi$/, "Beneficio antes de intereses, impuestos y amortizaciones, con los ajustes que decide la empresa.", "Profit before interest, tax and depreciation, with the adjustments the company chooses."],
  [/adj_eps|ani_ps|^re_ps/, "Beneficio por acción sin las partidas que la empresa considera puntuales.", "Earnings per share leaving out items the company treats as one-offs."],
  [/nongaap|_adj$|opm_core|gm_core|_ng$|comp_op_margin/, "Margen con los ajustes de la empresa: suele dejar fuera lo que paga en acciones y las compras de empresas.", "Margin with the company's adjustments: it usually leaves out stock pay and acquisitions."],
  [/^gm_|^gm$|home_gm|agg_gm/, "De cada 100 $ que vende, lo que queda tras el coste de producir o comprar.", "Out of every $100 it sells, what is left after the cost of making or buying."],
  [/^opm|operating_margin|^op_margin/, "De cada 100 $ que vende, lo que queda tras todos los gastos de su actividad.", "Out of every $100 it sells, what is left after all its operating costs."],
  [/operating_ratio/, "Lo que gasta por cada 100 $ que ingresa. Cuanto más bajo, mejor.", "What it spends per $100 of revenue. The lower, the better."],
  [/churn/, "Clientes que se dan de baja cada mes. Cuanto más bajo, mejor.", "Customers leaving each month. The lower, the better."],
  [/arpu|^arm/, "Ingreso medio por cliente al mes.", "Average monthly revenue per customer."],
  [/aum|client_assets|^auc$|^aus$/, "Dinero de clientes que gestiona o custodia. De ahí salen sus comisiones.", "Client money it manages or holds. Its fees come from here."],
  [/inflow|nna|net_deposits|raised|flows/, "Dinero nuevo de clientes que entra, sin contar lo que suben o bajan los mercados.", "New client money coming in, leaving out market moves."],
  [/^mapcs$|^dap$/, "Personas que usan el servicio en el periodo.", "People who use the service in the period."],
  [/gross_bookings|^gbv$|^gmv|^gov$|^gb$/, "Todo lo que pagan los clientes en la plataforma. La empresa solo se queda una parte.", "Everything customers pay on the platform. The company keeps only part of it."],
  [/^take|take_rate|net_rev_margin/, "Parte de lo que pagan los clientes que se queda la empresa.", "Share of what customers pay that the company keeps."],
  [/^tac/, "Lo que paga a otras webs y navegadores para que le lleven usuarios. Cuanto más bajo, mejor.", "What it pays other sites and browsers to send it users. The lower, the better."],
  [/revpar/, "Ingreso por habitación disponible: junta precio y ocupación.", "Revenue per available room: it combines price and occupancy."],
  [/rule40/, "Crecimiento más margen. Por encima de 40 se considera sano en software.", "Growth plus margin. Above 40 is considered healthy in software."],
  [/casm|ncc_ex|unit_cost|aisc|cash_opex|refining_cost|refining_opex/, "Lo que le cuesta cada unidad que produce o transporta. Cuanto más bajo, mejor.", "What each unit it makes or carries costs. The lower, the better."],
  [/trasm/, "Ingreso por cada asiento y milla que ofrece.", "Revenue per seat and mile offered."],
  [/ndr|^retention/, "Lo que gastan hoy los clientes de hace un año. Por encima de 100, cada uno compra más.", "What last year's customers spend today. Above 100, each one is buying more."],
];
export const kpiWhat = (id: string, es: boolean) => WHAT.find(([r]) => r.test(id))?.[es ? 1 : 2] ?? "";

const unitWord = (it: KpiItem, d: number, es: boolean) => (it.mode === "ratio" ? Math.abs(d).toFixed(2) : it.unit === "share" ? pts(d, es) : Math.abs(d).toFixed(1));
/** La frase de una cifra: cuánto cambia en un año y si el ritmo va a más o a menos. */
export function kpiText(it: KpiItem, es: boolean): string {
  const { value: v, before: b, change: c, changeBefore: cb, mode } = it;
  if (!isNum(v)) return "";
  const less = it.lower ? (es ? " Aquí, menos es mejor." : " Here, lower is better.") : "", rec = it.record ? (es ? ` Es el máximo de ${it.record} trimestres.` : ` It is the highest in ${it.record} quarters.`) : "";
  if (mode === "rate") {
    if (!isNum(b)) return (v > 0 ? (es ? "Crecimiento frente al mismo trimestre del año anterior." : "Growth against the same quarter a year earlier.") : v < 0 ? (es ? "Descenso frente al mismo trimestre del año anterior." : "Decline against the same quarter a year earlier.") : es ? "Sin cambio frente al mismo trimestre del año anterior." : "No change against the same quarter a year earlier.") + less;
    const was = kpiValue(b, "%"), d = v - b;
    if (v < 0 && b < 0) return (es ? `En negativo, igual que hace un año (${was}).` : `Negative, as it was a year ago (${was}).`) + less;
    if (v < 0) return (es ? `Ahora en negativo; hace un año, ${was}.` : `Now negative; a year ago, ${was}.`) + less;
    if (Math.abs(v) < 1 && b >= 1) return (es ? `Casi sin crecimiento; hace un año, ${was}.` : `Almost no growth; a year ago, ${was}.`) + less;
    if (b < 0 && v > 0) return (es ? `De nuevo en positivo; hace un año, ${was}.` : `Positive again; a year ago, ${was}.`) + less;
    return (Math.abs(d) < 1 ? (es ? `Ritmo parecido al de hace un año (${was}).` : `A similar pace to a year ago (${was}).`) : d > 0 ? (es ? `El ritmo se acelera: hace un año era ${was}.` : `The pace is picking up: a year ago it was ${was}.`) : es ? `El ritmo se frena: hace un año era ${was}.` : `The pace is slowing: a year ago it was ${was}.`) + less;
  }
  if (!isNum(b)) return es ? "Todavía no hay cifra de hace un año para comparar." : "No figure from a year ago to compare with yet.";
  if (mode === "points" || mode === "ratio") {
    const d = v - b, u = unitWord(it, d, es);
    if (it.tone === "flat" || Math.abs(d) < 0.005) return (es ? "Casi igual que hace un año." : "About the same as a year ago.") + less;
    return (es ? `${d > 0 ? "Sube" : "Baja"} ${u} en un año.` : `${d > 0 ? "Up" : "Down"} ${u} in a year.`) + less + rec;
  }
  if (!isNum(c)) return b === 0 ? (es ? "Hace un año era cero." : "A year ago it was zero.") : v < 0 && b < 0 ? (v > b ? (es ? "Sigue en negativo, pero menos que hace un año." : "Still negative, but less so than a year ago.") : es ? "Sigue en negativo, y más que hace un año." : "Still negative, and more so than a year ago.") : v < 0 ? (es ? "Pasa a negativo: hace un año sumaba." : "It has turned negative: a year ago it was positive.") : v === 0 ? (es ? "Se queda en cero." : "It has dropped to zero.") : es ? "Pasa a positivo: hace un año restaba." : "It has turned positive: a year ago it was negative.";
  if (v < 0 && b < 0) return v > b ? (es ? "Sigue en negativo, pero menos que hace un año." : "Still negative, but less so than a year ago.") : es ? "Sigue en negativo, y más que hace un año." : "Still negative, and more so than a year ago.";
  const main = c >= 200 ? (es ? `${(v / b).toFixed(1)} veces la cifra de hace un año.` : `${(v / b).toFixed(1)} times the figure of a year ago.`) : Math.abs(c) < 2 ? (es ? "Casi igual que hace un año." : "About the same as a year ago.") : es ? `Un ${p0(Math.abs(c))} ${c > 0 ? "más" : "menos"} que hace un año.` : `${p0(Math.abs(c))} ${c > 0 ? "more" : "less"} than a year ago.`;
  let pace = "";
  if (isNum(cb) && Math.abs(c) < 200 && Math.abs(cb) < 200) {
    if (c >= 2 && cb < 0) pace = es ? ` El año anterior había caído un ${p0(-cb)}.` : ` It had fallen ${p0(-cb)} the year before.`;
    else if (c >= 2 && c - cb >= 3) pace = es ? ` El ritmo se acelera: antes era ${sg(cb)}.` : ` The pace is picking up: it was ${sg(cb)}.`;
    else if (c >= 2 && cb - c >= 3) pace = es ? ` El ritmo se frena: antes era ${sg(cb)}.` : ` The pace is slowing: it was ${sg(cb)}.`;
    else if (c <= -2 && cb <= -2) pace = es ? " Es el segundo año de caída." : " It is the second year of decline.";
    else if (c <= -2 && cb >= 2) pace = es ? ` El año anterior había subido un ${p0(cb)}.` : ` It had risen ${p0(cb)} the year before.`;
  }
  return main + pace + less + rec;
}
/** El cambio en un año, corto: para las filas de un grupo. */
export function kpiChange(it: KpiItem, es: boolean): string {
  const { value: v, before: b, change: c } = it;
  if (it.mode === "rate") return isNum(b) ? `${es ? "antes" : "was"} ${kpiValue(b, "%")}` : "";
  if (!isNum(v) || !isNum(b)) return es ? "nuevo" : "new";
  if (it.mode !== "level") { const d = v - b, n = Math.abs(d).toFixed(Math.abs(d) < 0.95 ? 2 : 1); return Number(n) === 0 ? (es ? "igual" : "same") : `${d > 0 ? "+" : "−"}${n}${it.unit === "share" ? " pts" : ""}`; }
  if (!isNum(c) || b < 0) return `${es ? "antes" : "was"} ${kpiValue(b, it.unit)}`;
  return c >= 1000 ? `×${(v / b).toFixed(0)}` : sg(c);
}
export function groupText(it: KpiItem, data: KpiData, es: boolean): string {
  const live = it.rows.filter((r) => !r.stale && isNum(r.change)), n = (t: KpiTone[]) => live.filter((r) => t.includes(r.tone)).length;
  const lead = isNum(it.value) ? `${kpiText(it, es)} ` : "";
  if (live.length === 1) return `${lead}${shortName(live[0].key!, data, es)}: ${kpiText(live[0], es).trim()}`;
  if (!live.length) return lead.trim() || (es ? "Todavía no hay cifra de hace un año para comparar." : "No figure from a year ago to compare with yet.");
  if (it.mode === "level") {
    const best = [...live].filter((r) => isNum(r.before)).sort((a, b) => b.value! - b.before! - (a.value! - a.before!)), up = best[0], down = best[best.length - 1], out: string[] = [];
    const amt = (r: KpiItem) => kpiValue(Math.abs(r.value! - r.before!), r.unit);
    if (up && up.value! > up.before!) out.push(es ? `La mayor subida, ${shortName(up.key!, data, es)} (${amt(up)})` : `The biggest rise, ${shortName(up.key!, data, es)} (${amt(up)})`);
    if (down && down.value! < down.before!) out.push(es ? `${out.length ? "la" : "La"} mayor caída, ${shortName(down.key!, data, es)} (${amt(down)})` : `${out.length ? "the" : "The"} biggest drop, ${shortName(down.key!, data, es)} (${amt(down)})`);
    return `${lead}${out.length ? `${out.join("; ")}.` : ""}`.trim();
  }
  if (it.mode === "rate") { // son crecimientos: que sigan en positivo no es "mejorar" si van más despacio
    const N = live.length, grow = live.filter((r) => r.value! > 0).length, d = live.map((r) => r.value! - r.before!), fast = d.filter((x) => x >= 1).length, slow = d.filter((x) => x <= -1).length;
    const a = es ? (grow === N ? (N === 2 ? "Crecen los dos" : `Crecen los ${N}`) : grow ? `${grow === 1 ? "Crece" : "Crecen"} ${grow} de ${N}` : "No crece ninguno") : grow === N ? (N === 2 ? "Both are growing" : `All ${N} are growing`) : grow ? `${grow} of ${N} ${grow === 1 ? "is" : "are"} growing` : "None is growing";
    const all = (k: number) => k === N;
    if (!grow) return `${a}${fast === N ? (es ? ", aunque van mejor que hace un año" : ", though they are doing better than a year ago") : ""}.`;
    const b = es ? [fast && `${all(fast) ? "todos" : fast} ${fast === 1 && !all(fast) ? "va" : "van"} más deprisa que hace un año`, slow && `${all(slow) ? "todos" : slow}${fast ? "" : slow === 1 ? " va" : " van"} más despacio${fast ? "" : " que hace un año"}`] : [fast && `${all(fast) ? "all" : fast} faster than a year ago`, slow && `${all(slow) ? "all" : slow} slower${fast ? "" : " than a year ago"}`];
    const c = b.filter(Boolean).join(es ? " y " : " and ");
    return `${a}${c ? `; ${c}` : es ? ", a un ritmo parecido al de hace un año" : ", at a similar pace to a year ago"}.`;
  }
  const g = n(["good"]), w = n(["watch", "bad"]);
  return `${lead}${g || w ? (es ? `${[g && `${g} de ${live.length} ${g === 1 ? "mejora" : "mejoran"}`, w && `${w} ${g ? "" : `de ${live.length} `}${w === 1 ? "empeora" : "empeoran"}`].filter(Boolean).join(" y ")}.` : `${[g && `${g} of ${live.length} improving`, w && `${w} ${g ? "" : `of ${live.length} `}getting worse`].filter(Boolean).join(", ")}.`) : es ? "Sin cambios que destacar en un año." : "No notable change in a year."}`.trim();
}
export function guidanceText(it: KpiItem, es: boolean): string {
  const v = it.vars, m = (x: number) => kpiValue(x, "$M");
  let s = es ? `${m(v.actual)}, cuando había previsto ${m(v.told)}. ` : `${m(v.actual)}, against its outlook of ${m(v.told)}. `;
  s += v.of > 1 ? (es ? `Ha superado su previsión en ${v.beaten} de los últimos ${v.of} trimestres.` : `It has beaten its outlook in ${v.beaten} of the last ${v.of} quarters.`) : "";
  if (isNum(v.next)) s += es ? ` Para el próximo prevé ${m(v.next)}${isNum(v.nextGrowth) ? `, un ${p0(Math.abs(v.nextGrowth))} ${v.nextGrowth >= 0 ? "más" : "menos"} que un año antes` : ""}.` : ` It expects ${m(v.next)} next${isNum(v.nextGrowth) ? `, ${p0(Math.abs(v.nextGrowth))} ${v.nextGrowth >= 0 ? "more" : "less"} than a year earlier` : ""}.`;
  return s;
}
export function mixText(it: KpiItem, es: boolean): string {
  const { code, v, p, units } = it.vars, V = v >= 0.5, P = p >= 0.5;
  if (code === 0) return es ? (units ? "Crece por las dos vías: en número y en lo que ingresa por cada uno." : "Crece por las dos vías: vende más cantidad y a mejor precio.") : units ? "It grows both ways: in number and in revenue for each one." : "It grows both ways: more volume and better prices.";
  if (code === 1) return es ? (units ? "Todo el crecimiento viene de ingresar más por cada uno; en número baja." : "Todo el empuje viene del precio, y vende menos cantidad. Eso no se puede repetir siempre.") : units ? "All the growth comes from earning more on each one; the number is falling." : "All the push comes from price, while volume falls. That can't be repeated forever.";
  if (code === 2) return es ? (units ? "Crece en número, pero ingresa menos por cada uno." : "Vende más cantidad, pero a un precio medio más bajo.") : units ? "It grows in number, but earns less on each one." : "It sells more volume, but at a lower average price.";
  if (code === 3) return es ? (v < 0 && p < 0 ? "Bajan las dos cosas." : v < 0 ? "Baja la cantidad, y lo que cobra por cada unidad no lo compensa." : "Baja lo que ingresa por cada unidad, y la cantidad no lo compensa.") : v < 0 && p < 0 ? "Both are falling." : v < 0 ? "Volume falls, and price doesn't make up for it." : "It earns less on each unit, and volume doesn't make up for it.";
  return es ? (V ? "Crece por cantidad; lo que cobra por cada unidad apenas cambia." : P ? "Crece por lo que cobra; la cantidad apenas cambia." : "Ni la cantidad ni el precio se mueven.") : V ? "Growth comes from volume; the price per unit barely changes." : P ? "Growth comes from price; volume barely changes." : "Neither volume nor price is moving.";
}
