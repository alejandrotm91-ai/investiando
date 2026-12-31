// Textos (ES/EN) del análisis de las cuentas. El motor (utils/statementAnalysis.ts) solo da códigos y cifras.
import type { Lens, Line, LineId, Signal, SignalId, StatementAnalysis, Template, Tone } from "../../utils/statementAnalysis";
import { big, pc, usd } from "../dcf/dcfText";

type L2 = [string, string];
const pick = (x: L2, es: boolean) => x[es ? 0 : 1];
const isFin = (t: Template) => t === "bank" || t === "insurer" || t === "manager";
/** Porcentaje con signo: sin decimales a partir de 100. */
export const sg = (v: number) => `${Math.abs(v) < 0.05 ? "" : v < 0 ? "−" : "+"}${Math.abs(v).toFixed(Math.abs(v) >= 100 ? 0 : 1)}%`;
const p0 = (v: number) => pc(v, Math.abs(v) >= 100 ? 0 : 1);
/** De cada 100 $: 33, 4.5, 0.6. */
export const cents = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(v).toFixed(Math.abs(v) >= 99.95 ? 0 : 1)}`;
const times = (v: number) => `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}×`;

export const lensName = (l: Lens, a: StatementAnalysis | null, es: boolean) =>
  l === "ttm" ? (es ? (a?.lens === "ttm" && a.yearly ? "Último año" : "12 meses") : a?.lens === "ttm" && a.yearly ? "Last year" : "12 months")
    : l === "quarter" ? (es ? "Trimestre" : "Quarter") : es ? "3 años" : "3 years";
/** "hace un año", "hace 3 años". */
const ago = (a: StatementAnalysis, es: boolean) => (a.years === 1 ? (es ? "hace un año" : "a year ago") : es ? `hace ${a.years} años` : `${a.years} years ago`);
const perYear = (a: { years: number }, es: boolean) => (a.years > 1 ? (es ? " al año" : " a year") : "");
export const monthOf = (iso: string, es: boolean) => new Intl.DateTimeFormat(es ? "es-ES" : "en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso));

export function periodText(a: StatementAnalysis, es: boolean): string {
  const [x, y] = [monthOf(a.to, es), monthOf(a.from, es)];
  if (a.lens === "quarter") return es ? `Trimestre cerrado en ${x}, frente al de ${y}` : `Quarter ended ${x}, against ${y}`;
  if (a.lens === "years") return es ? `Ejercicio cerrado en ${x}, frente al de ${y}; crecimientos por año` : `Fiscal year ended ${x}, against ${y}; growth per year`;
  if (a.yearly) return es ? `Ejercicio cerrado en ${x}, frente al anterior` : `Fiscal year ended ${x}, against the one before`;
  return es ? `12 meses hasta ${x}, frente a los 12 anteriores` : `12 months to ${x}, against the 12 before`;
}

const TEMPLATE: Record<Template, [L2, L2]> = {
  general: [["Empresa de productos o servicios", "Products and services company"], ["Se mira si los costes crecen más que las ventas, si el beneficio se convierte en caja, la deuda y qué hace con el dinero.", "Whether costs outgrow sales, whether profit turns into cash, how much it owes, and what it does with the money."]],
  software: [["Software y servicios de internet", "Software and internet services"], ["Copiar un programa cuesta casi nada, así que pesan el gasto en I+D y comercial, lo que cobra por adelantado y lo que paga en acciones a su plantilla.", "Copying software costs next to nothing, so what matters is R&D and selling expense, cash collected in advance, and pay in shares."]],
  cyclical: [["Negocio cíclico", "Cyclical business"], ["Su beneficio sube y baja con la economía o con un precio que no controla. Por eso el margen de hoy se compara con el de sus últimos ejercicios.", "Its profit rises and falls with the economy, or with a price it doesn't control. That's why today's margin is set against its past fiscal years."]],
  utility: [["Eléctrica, gas o agua", "Utility"], ["Invierte más de lo que genera porque la tarifa le devuelve lo invertido. Lo que importa es cuánto paga con su propia caja, la deuda y los intereses.", "It invests more than it generates because regulated rates pay it back. What matters is how much it funds itself, its debt and its interest."]],
  reit: [["Inmobiliaria cotizada (REIT)", "Real estate trust (REIT)"], ["La amortización de los edificios baja el beneficio pero no es dinero que salga. Se mira el beneficio más amortizaciones (FFO) por acción, el dividendo y la deuda.", "Depreciation lowers profit but no cash leaves. What counts is profit plus depreciation (FFO) per share, the dividend and the debt."]],
  bank: [["Banco", "Bank"], ["Su materia prima es el dinero: no hay coste de ventas ni caja libre. Se miran sus gastos, lo que aparta para impagos, los depósitos y la rentabilidad del capital.", "Money is its raw material: no cost of sales and no free cash flow. What counts is its expenses, what it sets aside for bad loans, deposits and return on equity."]],
  insurer: [["Aseguradora", "Insurer"], ["Se mira cuánto de las primas se va en siniestros, la rentabilidad del capital y el colchón que le queda.", "How much of its premiums goes on claims, its return on equity and the cushion it keeps."]],
  manager: [["Gestora o intermediario financiero", "Asset manager or broker"], ["Vive de comisiones. Se miran el margen, la rentabilidad del capital y lo que reparte.", "It lives on fees. What counts is margin, return on equity and what it pays out."]],
  early: [["Empresa aún sin beneficios", "Company not yet profitable"], ["Mientras no gane dinero, lo importante es si pierde menos por cada venta, cuánta caja quema y para cuánto le llega.", "Until it makes money, what matters is whether it loses less on each sale, how much cash it burns and how long that lasts."]],
};
export const templateText = (t: Template, es: boolean) => ({ name: pick(TEMPLATE[t][0], es), text: pick(TEMPLATE[t][1], es) });

const LINE: Record<LineId, [L2, L2]> = {
  cogs: [["Coste de ventas", "Cost of sales"], ["Lo que cuesta fabricar o comprar lo que vende.", "What it costs to make or buy what it sells."]],
  claims: [["Siniestros y prestaciones", "Claims and benefits"], ["Lo que paga o reserva para sus asegurados.", "What it pays or sets aside for policyholders."]],
  rd: [["Investigación y desarrollo", "Research and development"], ["Crear y mejorar productos.", "Creating and improving products."]],
  sm: [["Ventas y marketing", "Sales and marketing"], ["Equipo comercial y publicidad.", "Sales staff and advertising."]],
  ga: [["Administración", "Administration"], ["Oficinas, dirección, abogados y demás gastos generales.", "Offices, management, legal and other overheads."]],
  sga: [["Comercial y administración", "Selling and administration"], ["Equipo comercial, publicidad, tiendas, oficinas y dirección.", "Sales staff, advertising, stores, offices and management."]],
  opex: [["Gastos de funcionamiento", "Operating expenses"], ["Plantilla, oficinas, tecnología y demás gastos que no son intereses.", "Staff, offices, technology and other non-interest costs."]],
  provision: [["Provisión para impagos", "Provision for bad loans"], ["Lo que aparta por los préstamos que no espera cobrar.", "What it sets aside for loans it doesn't expect to recover."]],
  da: [["Amortizaciones", "Depreciation"], ["Desgaste de instalaciones, equipos y compras pasadas. No es dinero que salga este año.", "Wear on plants, equipment and past purchases. No cash leaves this year."]],
  charges: [["Reestructuración y deterioros", "Restructuring and write-downs"], ["Despidos, cierres y compras que ya no valen lo que pagó.", "Layoffs, closures and acquisitions worth less than it paid."]],
  other: [["Otros gastos de su actividad", "Other operating costs"], ["Lo que la empresa no desglosa con una etiqueta propia.", "What the company doesn't break out separately."]],
  costs: [["Todos sus gastos", "All its costs"], ["La empresa no los desglosa.", "The company doesn't break them down."]],
  finance: [["Intereses e inversiones", "Interest and investments"], ["Intereses que paga menos lo que gana con sus inversiones. En negativo, suma al beneficio.", "Interest paid less what it earns on investments. A negative figure adds to profit."]],
  tax: [["Impuestos", "Taxes"], ["Impuesto de sociedades. En negativo, Hacienda le devuelve.", "Corporate tax. A negative figure is a refund or credit."]],
  partners: [["Parte de otros socios", "Other owners' share"], ["Lo que corresponde a socios de sus filiales, y negocios vendidos o separados.", "What belongs to partners in its subsidiaries, and businesses sold or spun off."]],
  op: [["Beneficio operativo", "Operating profit"], ["Lo que gana con su negocio, antes de intereses e impuestos.", "What its business earns before interest and tax."]],
  pretax: [["Beneficio antes de impuestos", "Profit before tax"], ["Lo que queda tras todos los gastos.", "What is left after all costs."]],
  net: [["Beneficio neto", "Net profit"], ["Lo que queda para el accionista.", "What is left for shareholders."]],
};
export const lineText = (id: LineId, es: boolean) => ({ name: pick(LINE[id][0], es), text: pick(LINE[id][1], es) });
/** El nombre dentro de una frase, con su artículo en español. */
const ART: Partial<Record<LineId, string>> = { cogs: "el coste de ventas", claims: "los siniestros", rd: "la investigación y desarrollo", sm: "el gasto en ventas y marketing", ga: "la administración", sga: "el gasto comercial y de administración", opex: "los gastos de funcionamiento", provision: "la provisión para impagos", da: "las amortizaciones", charges: "las reestructuraciones y deterioros", other: "otros gastos de su actividad", costs: "sus gastos", finance: "los intereses e inversiones", tax: "los impuestos", partners: "lo que es de otros socios o de negocios ya vendidos" };
const inline = (id: LineId, es: boolean) => (es ? ART[id] ?? LINE[id][0][0].toLowerCase() : id === "rd" ? "R&D" : id === "other" ? "other operating costs" : id === "partners" ? "other owners' share and businesses already sold" : LINE[id][0][1].toLowerCase());
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const join = (x: string[], es: boolean) => (x.length < 2 ? x.join("") : `${x.slice(0, -1).join(", ")}${es ? (/^i|^hi/i.test(x[x.length - 1]) ? " e " : " y ") : " and "}${x[x.length - 1]}`);
export const salesWord = (t: Template, es: boolean) => (isFin(t) || t === "reit" ? (es ? "ingresos" : "revenue") : es ? "ventas" : "sales");

/** La frase grande: ventas × margen. */
export function headlineText(a: Pick<StatementAnalysis, "headline" | "template" | "years"> & { revenue: { growth: number } }, es: boolean): string {
  const { sales, margin, loss } = a.headline, fin = isFin(a.template) || a.template === "reit", g = p0(Math.abs(a.revenue.growth)), y = perYear(a, es);
  const S = es
    ? sales === "flat" ? (fin ? "Ingresa casi lo mismo" : "Vende casi lo mismo") : `${fin ? "Ingresa" : "Vende"} un ${g} ${sales === "up" ? "más" : "menos"}${y}`
    : sales === "flat" ? (fin ? "Revenue is about the same" : "It sells about the same") : fin ? `Revenue is ${sales === "up" ? "up" : "down"} ${g}${y}` : `It sells ${g} ${sales === "up" ? "more" : "less"}${y}`;
  const of = fin ? (es ? "de cada dólar" : "of each dollar") : es ? "de cada venta" : "of each sale";
  const bad = margin === "down", but = (sales === "up") === !bad || (sales === "flat") ? false : true;
  const link = (contrary: boolean) => (es ? (contrary ? " pero " : " y ") : contrary ? ", but " : " and ");
  if (loss === "new") return S + link(sales !== "down") + (es ? "ha pasado a perder dinero" : "it has started losing money");
  if (loss === "ended") return S + link(sales === "down") + (es ? "ha dejado atrás las pérdidas" : "it has moved out of losses");
  if (loss) return S + link(loss === "narrower" ? sales === "down" : sales === "up") + (loss === "narrower" ? (es ? `pierde menos en ${of.slice(3)}` : `it loses less on ${of.slice(3)}`) : loss === "wider" ? (es ? `pierde más en ${of.slice(3)}` : `it loses more on ${of.slice(3)}`) : es ? "sigue perdiendo dinero" : "it is still losing money");
  if (margin === "flat") return S + link(false) + (es ? `se queda con la misma parte ${of}` : `it keeps the same share ${of}`);
  return S + link(but || (sales === "flat" && bad)) + (margin === "up" ? (es ? `se queda con más ${of}` : `it keeps more ${of}`) : es ? `se queda con menos ${of}` : `it keeps less ${of}`);
}

/** De dónde sale el titular. */
export function whyText(a: StatementAnalysis, es: boolean): string {
  const out: string[] = [], sw = salesWord(a.template, es);
  if (a.margin) {
    const n = inline(a.margin.id, es), now = cents(a.margin.now), b = cents(a.margin.before);
    out.push(a.margin.now >= 0
      ? es ? `De cada $100 que ${isFin(a.template) || a.template === "reit" ? "ingresa" : "vende"} le quedan ${now} de ${n}; ${ago(a, es)}, ${b}.` : `Out of every $100 of ${sw} it keeps ${now} as ${n}; ${ago(a, es)} it was ${b}.`
      : es ? `Por cada $100 que ${isFin(a.template) ? "ingresa" : "vende"} pierde ${cents(-a.margin.now)} antes de intereses e impuestos; ${ago(a, es)}, ${a.margin.before < 0 ? `perdía ${cents(-a.margin.before)}` : `ganaba ${b}`}.` : `For every $100 of ${sw} it loses ${cents(-a.margin.now)} before interest and tax; ${ago(a, es)} it ${a.margin.before < 0 ? `lost ${cents(-a.margin.before)}` : `made ${b}`}.`);
  }
  if (a.driver) {
    const { id, points, growth } = a.driver, d = cents(Math.abs(points));
    const tail = growth === null ? "" : es ? ` (${growth >= 0 ? "crece" : "baja"} un ${p0(Math.abs(growth))}${perYear(a, es)}; ${isFin(a.template) || a.template === "reit" ? "los ingresos" : "las ventas"}, ${sg(a.revenue.growth)})` : ` (${sg(growth)}${perYear(a, es)}, against ${sg(a.revenue.growth)} for ${sw})`;
    out.push(es ? `Lo que más ha cambiado: ${inline(id, es)}, ${d} ${points > 0 ? "más" : "menos"} de cada $100${tail}.` : `The biggest change: ${inline(id, es)}, ${d} ${points > 0 ? "more" : "less"} out of every $100${tail}.`);
  }
  if (a.below) {
    const c = big(Math.abs(a.below.change));
    out.push(es
      ? `El beneficio neto ${a.below.up ? "sube aunque su negocio gana menos" : "baja aunque su negocio gana más"}: la diferencia está en ${inline(a.below.id, es)}, ${c} ${a.below.up ? "mejor" : "peor"} que ${ago(a, es)}.`
      : `Net profit is ${a.below.up ? "up although the business earns less" : "down although the business earns more"}: the gap comes from ${inline(a.below.id, es)}, ${c} ${a.below.up ? "better" : "worse"} than ${ago(a, es)}.`);
  }
  return out.join(" ");
}

/** Crece claramente más que las ventas. */
export const outpaces = (l: Line, g: number) => l.role === "cost" && l.growth !== null && l.growth - g > Math.max(1, Math.abs(g) * 0.08) && l.share > l.shareBefore;

/** Lo que dice la carrera de crecimientos. */
export function raceText(a: StatementAnalysis, rows: Line[], es: boolean): string {
  const g = a.revenue.growth, fast = rows.filter((l) => outpaces(l, g)).sort((x, y) => y.share - y.shareBefore - (x.share - x.shareBefore)).slice(0, 3);
  const slow = rows.filter((l) => l.role === "cost" && l.growth !== null && g - l.growth > Math.max(1, Math.abs(g) * 0.08) && l.shareBefore > l.share).sort((x, y) => x.share - x.shareBefore - (y.share - y.shareBefore)).slice(0, 2);
  const s = es ? (isFin(a.template) || a.template === "reit" ? "los ingresos" : "las ventas") : salesWord(a.template, es);
  const list = (x: Line[]) => join(x.map((l) => `${inline(l.id, es)} (${sg(l.growth!)})`), es);
  const base = es ? `${cap(s)} ${g >= 0 ? "crecen" : "caen"} un ${p0(Math.abs(g))}${perYear(a, es)}.` : `${cap(s)} ${g >= 0 ? (s === "sales" ? "grow" : "grows") : s === "sales" ? "fall" : "falls"} ${p0(Math.abs(g))}${perYear(a, es)}.`;
  const one = (x: Line[]) => x.length === 1 && !["claims", "opex", "da", "charges", "other", "costs"].includes(x[0].id);
  const f = !fast.length ? "" : es ? ` ${cap(list(fast))} ${one(fast) ? "crece" : "crecen"} más deprisa y ${one(fast) ? "se come" : "se comen"} parte del beneficio.` : ` ${cap(list(fast))} ${one(fast) ? "is growing" : "are growing"} faster and ${one(fast) ? "eats" : "eat"} into profit.`;
  const w = !slow.length ? "" : es ? ` ${cap(list(slow))} ${one(slow) ? "va" : "van"} por detrás, y eso ayuda.` : ` ${cap(list(slow))} ${one(slow) ? "is" : "are"} running behind, which helps.`;
  return base + (f + w || (es ? " Los gastos van al mismo ritmo." : " Costs are moving in step."));
}

const NAME: Record<SignalId, [L2, L2]> = {
  pace: [["Ritmo de crecimiento", "Pace of growth"], ["Si crece más o menos deprisa que antes. Un cambio de ritmo suele notarse antes en las ventas que en el beneficio.", "Whether it is growing faster or slower than before. A change of pace usually shows in sales before it shows in profit."]],
  bought: [["Compras de empresas", "Acquisitions"], ["Cuando compra otra empresa, sus ventas y sus gastos se suman de golpe. El crecimiento de ese año no es todo suyo.", "When it buys another company, that company's sales and costs are added at once. That year's growth isn't all its own."]],
  oneoff: [["Beneficio que no se repite", "Profit that won't repeat"], ["Vender un negocio, revalorizar una inversión o un crédito fiscal cambian el beneficio neto un año, pero no dicen cuánto gana la empresa.", "Selling a business, marking up an investment or a tax credit moves net profit for a year, but says little about what the company earns."]],
  split: [["Se separó de parte del negocio", "It parted with some of the business"], ["Cuando vende o separa una división, rehace las ventas y los gastos de antes sin ella, pero no el balance ni la caja.", "When it sells or spins off a division it restates past sales and costs without it, but not the balance sheet or cash."]],
  cycle: [["Momento del ciclo", "Point in the cycle"], ["El margen de hoy frente al de sus últimos ejercicios. En un negocio cíclico, un margen muy alto suele bajar y uno muy bajo, subir.", "Today's margin against its past fiscal years. In a cyclical business a very high margin tends to fall and a very low one to rise."]],
  cash: [["Caja frente a beneficio", "Cash against profit"], ["Caja libre dividida entre beneficio neto. Si durante años la caja va muy por debajo, el beneficio está en papel o en inversiones que aún tienen que rendir.", "Free cash flow divided by net profit. If cash lags well behind for years, the profit is on paper or in investments still to pay off."]],
  burn: [["Caja que quema", "Cash burn"], ["Lo que sale de caja tras pagar gastos e inversiones, y para cuánto llega lo que tiene guardado a ese ritmo.", "Cash going out after costs and investment, and how long its reserves last at that pace."]],
  capex: [["Inversión", "Investment"], ["Lo que gasta en instalaciones, equipos y centros de datos por cada $100 de ventas.", "What it spends on plants, equipment and data centres for every $100 of sales."]],
  receivables: [["Lo que tardan en pagarle", "Time to get paid"], ["Días de ventas que aún no ha cobrado. Si suben, vende a crédito más largo o le pagan peor.", "Days of sales not yet collected. A rise means longer credit or slower-paying customers."]],
  inventory: [["Existencias", "Inventory"], ["Días que tardaría en vender lo que tiene en el almacén. Si suben sin que crezcan las ventas, puede acabar rebajando.", "Days it would take to sell what's in stock. A rise without matching sales can end in discounts."]],
  advances: [["Cobrado por adelantado", "Collected in advance"], ["Lo que los clientes ya han pagado y aún no cuenta como venta. Anticipa las ventas que vienen.", "What customers have already paid that doesn't count as sales yet. It points to future sales."]],
  debt: [["Deuda", "Debt"], ["Deuda menos efectivo, en años de beneficio operativo antes de amortizaciones (EBITDA). Una eléctrica o una inmobiliaria aguanta más que una empresa normal.", "Debt less cash, in years of operating profit before depreciation (EBITDA). Utilities and real estate can carry more than most."]],
  coverage: [["Intereses", "Interest"], ["Cuántas veces cubre el beneficio operativo los intereses. Por debajo de 1,5 queda poco margen para un mal año.", "How many times operating profit covers interest. Below 1.5 there is little room for a bad year."]],
  shares: [["Número de acciones", "Share count"], ["Si recompra acciones, cada una se lleva más beneficio. Si las emite, menos.", "When it buys back shares, each one gets more of the profit. When it issues them, less."]],
  sbc: [["Pago en acciones", "Pay in shares"], ["Sueldos que paga con acciones en lugar de dinero. No gasta caja, pero lo paga el accionista.", "Wages paid in shares instead of cash. It costs no cash, but shareholders bear it."]],
  payout: [["Dividendos y recompras", "Dividends and buybacks"], ["Lo que devuelve al accionista frente a lo que genera.", "What it returns to shareholders against what it generates."]],
  roic: [["Rentabilidad de lo invertido", "Return on invested capital"], ["Beneficio operativo tras impuestos por cada $100 metidos en el negocio, con dinero propio o prestado. Por encima del 10 % suele crear valor.", "Operating profit after tax for every $100 put into the business, its own or borrowed. Above 10% it usually creates value."]],
  funding: [["Paga sus inversiones", "Funding its investment"], ["Qué parte de la inversión en redes y centrales cubre con la caja de su negocio. El resto son deuda y acciones nuevas.", "How much of its investment in grids and plants its own cash covers. The rest is debt and new shares."]],
  ffo: [["FFO por acción", "FFO per share"], ["Beneficio más amortizaciones, por acción: una aproximación a lo que generan los alquileres para cada accionista.", "Profit plus depreciation, per share: a proxy for what the rents produce for each shareholder."]],
  efficiency: [["Eficiencia", "Efficiency ratio"], ["Lo que gasta en funcionar por cada $100 que ingresa. Cuanto más bajo, mejor.", "What it spends to run for every $100 of revenue. Lower is better."]],
  provisions: [["Impagos previstos", "Expected bad loans"], ["Lo que aparta por préstamos que no espera cobrar. Sube cuando ve venir problemas.", "What it sets aside for loans it doesn't expect to recover. It rises when trouble is in sight."]],
  roe: [["Rentabilidad del capital", "Return on equity"], ["Beneficio por cada $100 de los accionistas. En un banco, el listón suele estar en torno al 10 %.", "Profit for every $100 of shareholders' money. For a bank the bar is usually around 10%."]],
  capital: [["Capital propio", "Equity cushion"], ["Qué parte de su balance es dinero de los accionistas: el colchón que absorbe las pérdidas.", "How much of its balance sheet is shareholders' money: the cushion that absorbs losses."]],
  deposits: [["Préstamos y depósitos", "Loans and deposits"], ["Los depósitos son su dinero más barato. Si los préstamos crecen mucho más, tiene que buscarlo más caro.", "Deposits are its cheapest money. If loans grow much faster it has to find dearer funding."]],
  claims: [["Siniestralidad", "Claims ratio"], ["Lo que se va en siniestros por cada $100 de primas.", "What goes on claims for every $100 of premiums."]],
};
export const signalName = (id: SignalId, es: boolean) => pick(NAME[id][0], es);
export const signalWhat = (id: SignalId, es: boolean) => pick(NAME[id][1], es);
export const toneName = (t: Tone, es: boolean) => ({ good: es ? "Va bien" : "Good", watch: es ? "A vigilar" : "Watch", bad: es ? "Preocupa" : "Concern", info: es ? "A tener en cuenta" : "Worth knowing" })[t];

export function signalValue(s: Signal, es: boolean, v = s.value): string {
  if (s.unit === "money") return big(v);
  if (s.unit === "usd") return usd(v);
  if (s.unit === "times") return times(v);
  if (s.unit === "days") return es ? `${Math.round(v)} días` : `${Math.round(v)} days`;
  return ["pace", "advances", "shares", "deposits"].includes(s.id) ? sg(v) : p0(v);
}

/** Lo que dice cada señal, en una o dos frases. */
export function signalText(s: Signal, a: StatementAnalysis, es: boolean): string {
  const v = s.vars, t = (x: string, y: string) => (es ? x : y), when = ago(a, es), m = (x: number) => big(Math.abs(x));
  const per = a.lens === "quarter" ? t("en el trimestre", "in the quarter") : t("en un año", "in a year");
  const was = (x: number) => t(`${x >= 0 ? "crecían" : "caían"} un ${p0(Math.abs(x))}`, `${x >= 0 ? "grew" : "fell"} ${p0(Math.abs(x))}`);
  const S = isFin(a.template) || a.template === "reit" ? t("Los ingresos", "Revenue") : t("Las ventas", "Sales"), g = p0(Math.abs(s.value)), y = perYear(a, es);
  const sales = isFin(a.template) || a.template === "reit" ? t("los ingresos", "revenue") : t("las ventas", "sales");
  switch (`${s.id}.${s.state}`) {
    case "pace.faster": return a.lens === "years" ? t(`El último ejercicio crecieron un ${g}, más que la media de los últimos ${a.years} años (${p0(v.ref)}).`, `They grew ${g} in the last fiscal year, above the ${a.years}-year average (${p0(v.ref)}).`) : t(`${S} aceleran: crecen un ${g} y un año antes ${was(v.ref)}.`, `${S} growth is picking up: ${g} now; the year before it ${was(v.ref)}.`);
    case "pace.less_fall": return t(`${S} aún caen un ${g}, pero menos que antes (${sg(v.ref)}).`, `${S} still down ${g}, but by less than before (${sg(v.ref)}).`);
    case "pace.slower": return a.lens === "years" ? t(`El último ejercicio crecieron un ${g}, menos que la media de los últimos ${a.years} años (${p0(v.ref)}).`, `They grew ${g} in the last fiscal year, below the ${a.years}-year average (${p0(v.ref)}).`) : t(`${S} frenan: crecen un ${g} y un año antes ${was(v.ref)}.`, `${S} growth is slowing: ${g} now; the year before it ${was(v.ref)}.`);
    case "pace.falls": return a.lens === "years" ? t(`El último ejercicio cayeron un ${g}; la media de los últimos ${a.years} años es ${sg(v.ref)}.`, `They fell ${g} in the last fiscal year; the ${a.years}-year average is ${sg(v.ref)}.`) : t(`${S} caen un ${g}; un año antes ${was(v.ref)}.`, `${S} down ${g}; the year before it ${was(v.ref)}.`);
    case "split.yes": return t(`El ${p0(s.value)} de lo que vendía ya no es suyo. Las ventas y los gastos se comparan solo con los del negocio de hoy; el beneficio neto y la caja de antes eran de la empresa entera.`, `${p0(s.value)} of what it used to sell is no longer its own. Sales and costs are compared with today's business only; past net profit and cash were for the whole company.`);
    case "bought.yes": return t(`Lo pagado de más por empresas compradas sube ${m(s.value)}, un ${p0(v.pct)} de las ventas de entonces. Parte del crecimiento de ${sales} y de los gastos viene de ahí.`, `Goodwill from acquisitions is up ${m(s.value)}, ${p0(v.pct)} of sales at the time. Part of the growth in sales and costs comes from there.`);
    case "oneoff.gain": return t(`Publica ${m(v.net)} de beneficio, pero unos ${m(v.own)} salen de su actividad. El resto son inversiones, ventas de negocios o impuestos que no se repiten.`, `It reports ${m(v.net)} of profit, but about ${m(v.own)} comes from the business. The rest is investments, disposals or tax items that won't repeat.`);
    case "oneoff.all": return t(`Los ${m(v.net)} de beneficio vienen de fuera de su negocio (inversiones, ventas o impuestos), no de lo que vende.`, `Its ${m(v.net)} of profit comes from outside the business (investments, disposals or tax), not from what it sells.`);
    case "oneoff.loss": return t(`Publica ${m(v.net)} de beneficio, pero un gasto que no se repite lo baja: sin él serían unos ${m(v.own)}.`, `It reports ${m(v.net)} of profit, held down by a cost that won't repeat: without it, about ${m(v.own)}.`);
    case "oneoff.before": return t(`Un año antes el beneficio (${m(v.net)}) tenía un ingreso que no se repite; sin él eran unos ${m(v.own)}. Compara con esa cifra, no con la publicada.`, `The year before, profit (${m(v.net)}) included a one-time gain; without it, about ${m(v.own)}. Compare against that figure, not the reported one.`);
    case "oneoff.outside": return t(`Su negocio gana ${m(v.op)}, pero acaba en pérdidas (${m(v.net)}) por lo de fuera: ${v.interest > 0.5 * s.value ? "sobre todo, los intereses de su deuda" : "inversiones que valen menos u otros cargos ajenos a lo que vende"}.`, `The business earns ${m(v.op)}, yet it ends with a ${m(v.net)} loss because of outside items: ${v.interest > 0.5 * s.value ? "mainly interest on its debt" : "investments worth less or other charges unrelated to what it sells"}.`);
    case "cycle.high": return t(`Su margen (${p0(s.value)}) está entre los más altos de sus últimos ${v.n} ejercicios; lo normal en ella es ${p0(v.mid)}. No cuentes con que dure.`, `Its margin (${p0(s.value)}) is among the highest of its last ${v.n} fiscal years; ${p0(v.mid)} is normal for it. Don't count on it lasting.`);
    case "cycle.low": return t(`Su margen (${p0(s.value)}) está entre los más bajos de sus últimos ${v.n} ejercicios; lo normal en ella es ${p0(v.mid)}.`, `Its margin (${p0(s.value)}) is among the lowest of its last ${v.n} fiscal years; ${p0(v.mid)} is normal for it.`);
    case "cycle.mid": return t(`Su margen (${p0(s.value)}) está dentro de lo habitual en sus últimos ${v.n} ejercicios: la mitad de las veces pasó del ${p0(v.mid)}.`, `Its margin (${p0(s.value)}) is within its usual range over ${v.n} fiscal years: half the time it was above ${p0(v.mid)}.`);
    case "cash.strong": return t(`De cada $100 de beneficio entran ${cents(v.ratio)} en caja: ${m(v.fcf)} de caja libre. El beneficio es dinero de verdad.`, `Every $100 of profit brings in ${cents(v.ratio)} of cash: ${m(v.fcf)} of free cash flow. The profit is real money.`);
    case "cash.above": return t(`Genera ${m(v.fcf)} de caja libre, más que su beneficio (${m(v.net)}): parte de sus gastos no son dinero que salga hoy, o cobra antes de pagar.`, `It generates ${m(v.fcf)} of free cash flow, more than its profit (${m(v.net)}): some of its costs take no cash today, or it collects before it pays.`);
    case "cash.low_invest": return t(`De cada $100 de beneficio solo quedan ${cents(v.ratio)} en caja: invierte ${m(v.capex)}, ${times(v.capex / v.da)} lo que se desgasta. Tendrá que rendir más adelante.`, `Only ${cents(v.ratio)} of every $100 of profit is left as cash: it invests ${m(v.capex)}, ${times(v.capex / v.da)} what wears out. That has to pay off later.`);
    case "cash.low_working": return t(`De cada $100 de beneficio solo entran ${cents(v.ratio)} en caja: el resto está en facturas por cobrar, existencias, pagos adelantados o ganancias que aún no ha cobrado.`, `Only ${cents(v.ratio)} of every $100 of profit turns into cash: the rest is in unpaid invoices, inventory, prepayments or gains not yet collected.`);
    case "cash.low_plain": return t(`De cada $100 de beneficio quedan ${cents(v.ratio)} en caja tras invertir ${m(v.capex)}.`, `Of every $100 of profit, ${cents(v.ratio)} is left as cash after investing ${m(v.capex)}.`);
    case "cash.neg_invest": return t(`Gana ${m(v.net)}, pero le faltan ${m(v.fcf)} de caja: su negocio genera ${m(v.ocf)} e invierte ${m(v.capex)}. La diferencia sale de sus ahorros o de deuda.`, `It earns ${m(v.net)} but is ${m(v.fcf)} short of cash: the business brings in ${m(v.ocf)} and it invests ${m(v.capex)}. The gap comes from savings or debt.`);
    case "cash.neg_working": case "cash.neg_plain": return t(`Gana ${m(v.net)}, pero salen ${m(v.fcf)} de caja: el beneficio está en facturas por cobrar, existencias o pagos adelantados.`, `It earns ${m(v.net)} but ${m(v.fcf)} of cash goes out: the profit is tied up in unpaid invoices, inventory or prepayments.`);
    case "cash.loss_but_cash": return t(`Publica pérdidas de ${m(v.net)}, pero genera ${m(v.fcf)} de caja: buena parte de la pérdida es contable (amortizaciones, deterioros o pago en acciones).`, `It reports a ${m(v.net)} loss but generates ${m(v.fcf)} of cash: much of the loss is accounting (depreciation, write-downs or pay in shares).`);
    case "cash.even": return t(`Pierde ${m(v.net)}, pero casi no gasta caja: salen ${m(v.fcf)} ${per}.`, `It loses ${m(v.net)} but uses almost no cash: ${m(v.fcf)} out ${per}.`);
    case "burn.long": return t(`Salen ${m(s.value)} de caja ${per} y tiene ${m(v.cash)}: a este ritmo le llega para ${v.years > 9 ? "más de 9 años" : `unos ${v.years.toFixed(0)} años`}.`, `${m(s.value)} of cash goes out ${per} and it holds ${m(v.cash)}: at this pace that lasts ${v.years > 9 ? "more than 9 years" : `about ${v.years.toFixed(0)} years`}.`);
    case "burn.mid": case "burn.short": { const mo = Math.max(1, Math.round(v.years * 12)); return t(`Salen ${m(s.value)} de caja ${per} y tiene ${m(v.cash)}: a este ritmo le llega para ${mo === 1 ? "un mes" : `unos ${mo} meses`}. Necesitará deuda, acciones nuevas o gastar menos.`, `${m(s.value)} of cash goes out ${per} and it holds ${m(v.cash)}: at this pace that lasts ${mo === 1 ? "a month" : `about ${mo} months`}. It will need debt, new shares or lower spending.`); }
    case "capex.up": return t(`Invierte ${m(v.money)}: ${cents(s.value)} de cada $100 de ventas, frente a ${cents(s.before!)} ${when}. ${s.tone === "watch" ? "Es más de lo que genera su negocio." : "Hoy resta caja; el resultado se verá en las ventas de los próximos años."}`, `It invests ${m(v.money)}: ${cents(s.value)} of every $100 of sales, against ${cents(s.before!)} ${when}. ${s.tone === "watch" ? "That's more than the business brings in." : "It costs cash today; the payoff will show in sales over the coming years."}`);
    case "capex.down": return t(`Invierte ${m(v.money)}: ${cents(s.value)} de cada $100 de ventas, frente a ${cents(s.before!)} ${when}. Deja más caja libre${v.times < 0.8 && v.times > 0 ? ", aunque no repone todo lo que se desgasta" : ""}.`, `It invests ${m(v.money)}: ${cents(s.value)} of every $100 of sales, against ${cents(s.before!)} ${when}. That leaves more free cash${v.times < 0.8 && v.times > 0 ? ", though it isn't replacing all that wears out" : ""}.`);
    case "receivables.up": return t(`Le deben ${signalValue(s, es)} de ventas; ${when}, ${signalValue(s, es, s.before)}. Lo pendiente de cobro ${v.growth >= 0 ? "crece" : "baja"} un ${p0(Math.abs(v.growth))}${y} y las ventas, ${sg(v.sales)}.`, `Customers owe it ${signalValue(s, es)} of sales; ${when}, ${signalValue(s, es, s.before)}. Unpaid invoices are ${v.growth >= 0 ? "up" : "down"} ${p0(Math.abs(v.growth))}${y}; sales, ${sg(v.sales)}.`);
    case "receivables.down": return t(`Cobra antes: le deben ${signalValue(s, es)} de ventas; ${when}, ${signalValue(s, es, s.before)}.`, `It gets paid sooner: customers owe ${signalValue(s, es)} of sales; ${when}, ${signalValue(s, es, s.before)}.`);
    case "inventory.up": return t(`Tiene existencias para ${signalValue(s, es)}; ${when}, para ${signalValue(s, es, s.before)}. Crecen un ${p0(Math.abs(v.growth))}${y} y las ventas, ${sg(v.sales)}: o se prepara para vender más, o le cuesta dar salida.`, `It holds ${signalValue(s, es)} of inventory; ${when}, ${signalValue(s, es, s.before)}. Stock ${sg(v.growth)}${y}, sales ${sg(v.sales)}: either it expects to sell more, or goods are moving slowly.`);
    case "inventory.down": return t(`Le dura ${signalValue(s, es)} lo que tiene en el almacén; ${when}, ${signalValue(s, es, s.before)}. Vende más rápido lo que compra o fabrica.`, `Its stock lasts ${signalValue(s, es)}; ${when}, ${signalValue(s, es, s.before)}. It sells what it buys or makes faster.`);
    case "advances.faster": return t(`Los clientes le han adelantado ${m(v.money)}, y eso crece más que las ventas (${sg(v.sales)}): buena señal para los próximos trimestres.`, `Customers have paid ${m(v.money)} in advance, and that is growing faster than sales (${sg(v.sales)}): a good sign for the coming quarters.`);
    case "advances.slower": return t(`Los clientes le han adelantado ${m(v.money)}, pero eso crece menos que las ventas (${sg(v.sales)}): entra menos negocio nuevo por adelantado.`, `Customers have paid ${m(v.money)} in advance, but that is growing more slowly than sales (${sg(v.sales)}): less new business is being paid up front.`);
    case "debt.net_cash": return v.debt > 0 ? t(`Tiene más efectivo (${m(v.cash)}) que deuda (${m(v.debt)}): ${m(s.value)} de sobra.`, `It holds more cash (${m(v.cash)}) than debt (${m(v.debt)}): ${m(s.value)} to spare.`) : t(`Tiene ${m(v.cash)} en efectivo y no debe nada a los bancos.`, `It holds ${m(v.cash)} in cash and has no borrowings.`);
    case "debt.low": if (s.value < 0.1) return t(`Debe casi lo mismo que tiene en efectivo: ${m(v.money)} netos.`, `Its debt is about the same as its cash: ${m(v.money)} net.`); return t(`Debe ${m(v.money)} netos, ${times(s.value)} su EBITDA de un año: poca deuda para lo que gana.`, `Net debt is ${m(v.money)}, ${times(s.value)} a year's EBITDA: low for what it earns.`);
    case "debt.mid": return t(`Debe ${m(v.money)} netos, ${times(s.value)} su EBITDA de un año: manejable${a.template === "utility" || a.template === "reit" ? " en este tipo de empresa" : ""}.`, `Net debt is ${m(v.money)}, ${times(s.value)} a year's EBITDA: manageable${a.template === "utility" || a.template === "reit" ? " for this kind of company" : ""}.`);
    case "debt.rising": return t(`Debe ${m(v.money)} netos: ${times(s.value)} su EBITDA de un año, frente a ${times(s.before!)} ${when}.`, `Net debt is ${m(v.money)}: ${times(s.value)} a year's EBITDA, against ${times(s.before!)} ${when}.`);
    case "debt.high": return t(`Debe ${m(v.money)} netos, ${times(s.value)} su EBITDA de un año: mucho, y le deja poco margen si el negocio flojea.`, `Net debt is ${m(v.money)}, ${times(s.value)} a year's EBITDA: high, with little room if business weakens.`);
    case "debt.no_ebitda": return t(`Debe ${m(v.money)} más de lo que tiene en efectivo, y su negocio no gana dinero con que pagarlo.`, `It owes ${m(v.money)} more than it holds in cash, and the business isn't earning the money to repay it.`);
    case "coverage.none": return s.value <= 0 ? t(`Paga ${m(v.interest)} de intereses y su negocio no gana dinero para cubrirlos.`, `It pays ${m(v.interest)} of interest and the business makes no profit to cover it.`) : t(`Su beneficio operativo no llega para los ${m(v.interest)} de intereses: cubre ${times(s.value)}.`, `Operating profit doesn't cover its ${m(v.interest)} of interest: ${times(s.value)}.`);
    case "coverage.low": return t(`Su beneficio cubre ${times(s.value)} los ${m(v.interest)} de intereses: justo.`, `Profit covers its ${m(v.interest)} of interest ${times(s.value)}: tight.`);
    case "coverage.mid": return t(`Su beneficio cubre ${times(s.value)} los ${m(v.interest)} de intereses.`, `Profit covers its ${m(v.interest)} of interest ${times(s.value)}.`);
    case "shares.fewer": return t(`Hay un ${g} menos de acciones${y}: a cada una le toca más beneficio.`, `There are ${g} fewer shares${y}: each one gets more of the profit.`);
    case "shares.more": return t(`Hay un ${g} más de acciones${y}: el beneficio se reparte entre más.`, `There are ${g} more shares${y}: profit is split among more of them.`);
    case "sbc.cash": case "sbc.plain": return t(`Paga ${m(v.money)} a su plantilla en acciones: ${cents(s.value)} de cada $100 de ventas${v.ofFcf > 0 ? `, y equivale al ${p0(Math.min(v.ofFcf, 999))} de su caja libre` : ""}.`, `It pays staff ${m(v.money)} in shares: ${cents(s.value)} of every $100 of sales${v.ofFcf > 0 ? `, equal to ${p0(Math.min(v.ofFcf, 999))} of its free cash flow` : ""}.`);
    case "payout.covered": case "payout.more": case "payout.utility": case "payout.no_source": {
      const what = v.div > 0 && v.buy > 0 && a.template !== "reit" ? t(`${m(v.div)} en dividendos y ${m(v.buy)} en recompras`, `${m(v.div)} in dividends and ${m(v.buy)} in buybacks`) : v.div > 0 ? t(`${m(v.div)} en dividendos`, `${m(v.div)} in dividends`) : t(`${m(v.buy)} en recompras`, `${m(v.buy)} in buybacks`);
      const src = isFin(a.template) ? t("su beneficio", "its profit") : a.template === "reit" ? "FFO" : t("su caja libre", "its free cash flow");
      if (s.state === "covered") return t(`Devuelve ${what}: el ${p0(s.value)} de ${a.template === "reit" ? "su FFO" : src}. Se lo puede permitir.`, `It returns ${what}: ${p0(s.value)} of ${a.template === "reit" ? "its FFO" : src}. It can afford it.`);
      if (s.state === "more") return t(`Devuelve ${what}, más de lo que genera (${m(v.source)}). La diferencia sale de sus ahorros o de deuda${a.template === "utility" ? "; en una eléctrica que invierte en su red es habitual" : ""}.`, `It returns ${what}, more than it generates (${m(v.source)}). The gap comes from savings or debt${a.template === "utility" ? "; that's common for a utility investing in its grid" : ""}.`);
      if (s.state === "utility") return t(`Paga ${what} mientras invierte más de lo que genera: lo financia con deuda, como es habitual en su sector.`, `It pays ${what} while investing more than it generates: debt covers it, as is usual in the sector.`);
      return isFin(a.template) ? t(`Devuelve ${what} en un periodo sin beneficio.`, `It returns ${what} in a period without profit.`) : t(`Devuelve ${what} sin generar caja libre: sale de sus ahorros o de deuda.`, `It returns ${what} without generating free cash: it comes from savings or debt.`);
    }
    case "roic.high": return t(`Gana ${cents(s.value)} al año por cada $100 metidos en el negocio: muy por encima de lo que cuesta ese dinero.`, `It earns ${cents(s.value)} a year on every $100 put into the business: well above what that money costs.`);
    case "roic.mid": return t(`Gana ${cents(s.value)} al año por cada $100 metidos en el negocio: en torno a lo que cuesta ese dinero, o algo más.`, `It earns ${cents(s.value)} a year on every $100 put into the business: about what that money costs, or a little more.`);
    case "roic.low": return t(`Gana ${cents(s.value)} al año por cada $100 metidos en el negocio: menos de lo que suele costar ese dinero.`, `It earns ${cents(s.value)} a year on every $100 put into the business: less than that money usually costs.`);
    case "roic.neg": return t(`Hoy pierde dinero con lo que tiene invertido en el negocio.`, `Today it loses money on what is invested in the business.`);
    case "funding.full": return t(`Genera ${m(v.ocf)} e invierte ${m(v.capex)}: paga la inversión con su propia caja.`, `It generates ${m(v.ocf)} and invests ${m(v.capex)}: its own cash pays for it.`);
    case "funding.part": return t(`Genera ${m(v.ocf)} e invierte ${m(v.capex)}: cubre el ${p0(s.value)} y el resto lo pone con deuda o acciones nuevas.`, `It generates ${m(v.ocf)} and invests ${m(v.capex)}: that covers ${p0(s.value)}, with debt or new shares for the rest.`);
    case "ffo.up": case "ffo.flat": case "ffo.down": return t(`${s.state === "flat" ? "Casi no cambia" : s.state === "up" ? `Sube un ${p0(v.growth)}${y}` : `Baja un ${p0(Math.abs(v.growth))}${y}`} por acción${v.shares >= 1.5 ? `, después de repartirse entre un ${p0(v.shares)} más de acciones` : ""}.`, `${s.state === "flat" ? "Little changed" : `${s.state === "up" ? "Up" : "Down"} ${p0(Math.abs(v.growth))}${y}`} per share${v.shares >= 1.5 ? `, after being split among ${p0(v.shares)} more shares` : ""}.`);
    case "efficiency.worse": case "efficiency.better": case "efficiency.same": return t(`Gasta ${cents(s.value)} en funcionar por cada $100 que ingresa; ${when}, ${cents(s.before!)}.`, `It spends ${cents(s.value)} to run for every $100 of revenue; ${when}, ${cents(s.before!)}.`) + (s.state === "worse" ? t(" Sus gastos crecen más que sus ingresos.", " Costs are growing faster than revenue.") : s.value <= 57 ? t(" Es un banco barato de llevar.", " That makes it cheap to run.") : "");
    case "provisions.up": return t(`Aparta ${m(s.value)}: ${cents(v.share)} de cada $100 de ingresos, frente a ${cents(v.shareBefore)} ${when}. Espera más impagos o ha prestado más.`, `It sets aside ${m(s.value)}: ${cents(v.share)} of every $100 of revenue, against ${cents(v.shareBefore)} ${when}. It expects more bad loans or has lent more.`);
    case "provisions.down": return t(`Aparta ${m(s.value)}: ${cents(v.share)} de cada $100 de ingresos, frente a ${cents(v.shareBefore)} ${when}.`, `It sets aside ${m(s.value)}: ${cents(v.share)} of every $100 of revenue, against ${cents(v.shareBefore)} ${when}.`);
    case "roe.high": return t(`Gana ${cents(s.value)} al año por cada $100 de sus accionistas: por encima de lo que se suele pedir.`, `It earns ${cents(s.value)} a year on every $100 of shareholders' money: above the usual bar.`);
    case "roe.mid": return t(`Gana ${cents(s.value)} al año por cada $100 de sus accionistas: en torno a lo que se suele pedir.`, `It earns ${cents(s.value)} a year on every $100 of shareholders' money: around the usual bar.`);
    case "roe.low": return t(`Gana ${cents(s.value)} al año por cada $100 de sus accionistas: menos de lo que se suele pedir.`, `It earns ${cents(s.value)} a year on every $100 of shareholders' money: below the usual bar.`);
    case "roe.neg": return t("Pierde dinero de sus accionistas en este periodo.", "It lost shareholders' money in this period.");
    case "capital.up": return t(`El ${p0(s.value)} de su balance es dinero propio; ${when}, el ${p0(s.before!)}. Tiene más colchón.`, `${p0(s.value)} of its balance sheet is its own money; ${when}, ${p0(s.before!)}. The cushion is bigger.`);
    case "capital.down": return t(`El ${p0(s.value)} de su balance es dinero propio; ${when}, el ${p0(s.before!)}. Tiene menos colchón, por recompras, dividendos o porque el balance crece más.`, `${p0(s.value)} of its balance sheet is its own money; ${when}, ${p0(s.before!)}. The cushion is smaller, from buybacks, dividends or a faster-growing balance sheet.`);
    case "deposits.falling": return t(`Los depósitos bajan un ${g}${y} y los préstamos, ${sg(v.loans)}: se queda sin su dinero más barato.`, `Deposits are down ${g}${y}; loans, ${sg(v.loans)}: it is losing its cheapest money.`);
    case "deposits.loans_faster": return t(`Los préstamos (${sg(v.loans)}) crecen más que los depósitos (${sg(s.value)}). Presta ${cents(v.ld)} de cada $100 que tiene en depósitos${v.ld > 100 ? ": el resto lo pide prestado" : ", así que le sobra margen"}.`, `Loans (${sg(v.loans)}) are growing faster than deposits (${sg(s.value)}). It lends ${cents(v.ld)} for every $100 of deposits${v.ld > 100 ? ": it borrows the rest" : ", so it has room"}.`);
    case "deposits.growing": case "deposits.flat": return t(`Préstamos ${sg(v.loans)} y depósitos ${sg(s.value)}${y}. Presta ${cents(v.ld)} de cada $100 que tiene en depósitos.`, `Loans ${sg(v.loans)} and deposits ${sg(s.value)}${y}. It lends ${cents(v.ld)} for every $100 of deposits.`);
    case "claims.up": case "claims.down": case "claims.same": { const b = v.base ? t("de primas", "of premiums") : t("de ingresos", "of revenue"); return t(`Se le van ${cents(s.value)} en siniestros y prestaciones por cada $100 ${b}; ${when}, ${cents(s.before!)}.`, `${cents(s.value)} goes on claims and benefits for every $100 ${b}; ${when}, ${cents(s.before!)}.`); }
  }
  return "";
}

const SERIES: Record<string, L2> = {
  revenue: ["Ventas", "Sales"], net: ["Beneficio neto", "Net profit"], fcf: ["Caja libre", "Free cash flow"], op: ["Beneficio operativo", "Operating profit"], margin: ["Margen", "Margin"], growth: ["Crecimiento anual", "Annual growth"],
  goodwill: ["Fondo de comercio", "Goodwill"], capex: ["Inversión", "Investment"], receivables: ["Por cobrar", "Receivables"], inventory: ["Existencias", "Inventory"], advances: ["Cobrado por adelantado", "Collected in advance"], netCash: ["Efectivo menos deuda", "Cash minus debt"],
  leverage: ["Deuda neta ÷ EBITDA", "Net debt ÷ EBITDA"], coverage: ["Beneficio ÷ intereses", "Profit ÷ interest"], shares: ["Acciones (inicio = 100)", "Shares (start = 100)"], sbc: ["Pago en acciones ÷ ventas", "Pay in shares ÷ sales"], given: ["Dividendos y recompras", "Dividends and buybacks"], roic: ["Rentabilidad", "Return"],
  ocf: ["Caja de su negocio", "Operating cash flow"], ffo: ["FFO", "FFO"], efficiency: ["Gastos ÷ ingresos", "Costs ÷ revenue"], roe: ["Rentabilidad del capital", "Return on equity"], capital: ["Capital ÷ activos", "Equity ÷ assets"], loans: ["Préstamos", "Loans"], deposits: ["Depósitos", "Deposits"], claims: ["Siniestros ÷ primas", "Claims ÷ premiums"], provision: ["Provisión para impagos", "Provision for bad loans"],
};
export const seriesName = (id: string, es: boolean, t?: Template) =>
  id === "revenue" && t && (isFin(t) || t === "reit") ? (es ? "Ingresos" : "Revenue") : LINE[id as LineId] && !["net", "op", "claims", "provision"].includes(id) ? pick(LINE[id as LineId][0], es) : SERIES[id] ? pick(SERIES[id], es) : id;

/** Crecimiento que no se puede dar en %: cambio de signo. */
export const turn = (now: number, before: number, es: boolean) =>
  now >= 0 && before < 0 ? (es ? "Deja las pérdidas" : "Out of losses") : now < 0 && before >= 0 ? (es ? "Pasa a pérdidas" : "Into losses") : now < 0 ? (now > before ? (es ? "Pierde menos" : "Smaller loss") : es ? "Pierde más" : "Bigger loss") : "—";
