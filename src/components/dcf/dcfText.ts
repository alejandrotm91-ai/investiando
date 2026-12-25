// Textos (ES/EN) y formatos de la pantalla del DCF. El motor (utils/threeStatementModel.ts) solo da códigos y cifras.
import type { DCFFlag, DcfBlock, DcfModel, DcfScenarioId } from "../../utils/threeStatementModel";

export const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** Por acción: con céntimos hasta 1.000 $. */
export const usd = (v: number | null | undefined) => {
  if (!isNum(v)) return "—";
  const d = Math.abs(v) >= 1000 ? 0 : 2;
  return `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
};
/** Importes de la empresa: $12.3B. */
export const big = (v: number | null | undefined) => {
  if (!isNum(v)) return "—";
  const a = Math.abs(v), s = v < 0 ? "−\u2060" : ""; // el signo no se separa de la cifra al partir la línea
  return a >= 1e12 ? `${s}$${(a / 1e12).toFixed(2)}T` : a >= 1e9 ? `${s}$${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(0)}M` : `${s}$${Math.round(a).toLocaleString("en-US")}`;
};
export const pc = (v: number | null | undefined, d = 1) => (isNum(v) ? `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%` : "—");

export const scenarioName = (s: DcfScenarioId, es: boolean) =>
  ({ bear: es ? "Bajista" : "Bear", base: "Base", bull: es ? "Alcista" : "Bull", custom: es ? "Tuyo" : "Yours" })[s];

/** Etiquetas de periodo del motor (meses en español, trimestres "Q"): en ES, T1…T4; en EN, meses en inglés. */
const EN_MONTH: Record<string, string> = { Ene: "Jan", Abr: "Apr", Ago: "Aug", Dic: "Dec" };
export function localizePeriod(label: string, es: boolean): string {
  if (!label) return label;
  const est = label.match(/^Y\+\d+ \((\d{4})E\)$/); // la cabecera ya dice "previsto"
  if (est) return est[1];
  if (!es) return label.replace(/\b(Ene|Abr|Ago|Dic)\b/g, (m) => EN_MONTH[m] || m);
  return label.replace(/\bQ(\d)(?=['\s])/g, "T$1").replace(/\bQ\+(\d)/g, "T+$1");
}

/** Por qué no se valora con un DCF: título y explicación. */
export function blockText(b: DcfBlock, t: string, es: boolean): { title: string; text: string } {
  const T: Record<DcfBlock, [string, string, string, string]> = {
    financial: [
      `Un DCF no sirve para ${t}`, "En un banco, una aseguradora o una gestora el dinero de los clientes pasa por el balance: no se puede separar la deuda del negocio ni medir su caja libre. Se valoran mejor por múltiplos (PER y precio sobre valor contable) o con los tres motores de rentabilidad.",
      `A DCF doesn't work for ${t}`, "At a bank, insurer or asset manager, customers' money runs through the balance sheet, so debt can't be separated from the business and free cash flow has no meaning. Multiples (P/E and price-to-book) or the three engines of return fit better."],
    reit: [
      `Un DCF no sirve para ${t}`, "En las inmobiliarias la amortización contable no refleja el valor de los edificios y la inversión depende de lo que compran y venden cada año. Se valoran por FFO y por dividendo.",
      `A DCF doesn't work for ${t}`, "In real estate, depreciation says little about what the buildings are worth, and investment depends on what is bought and sold each year. FFO and dividend yield fit better."],
    no_profit: [
      `${t} todavía no gana dinero con su negocio`, "Sin beneficio operativo no hay caja que descontar: cualquier valor saldría de inventarse un margen futuro. Si tienes una idea de cuál será, ponla abajo y verás qué valor da.",
      `${t} doesn't make an operating profit yet`, "Without operating profit there is no cash to discount: any value would come from making up a future margin. If you have a view on it, set it below and see the value it gives."],
    no_capex: [
      `Falta un dato para valorar ${t}`, "La empresa no publica por separado cuánto invierte en sus instalaciones, y sin eso no se puede calcular su caja libre. Si conoces la cifra, ponla abajo en «Inversión».",
      `One figure is missing to value ${t}`, "The company doesn't report its capital spending separately, and free cash flow can't be worked out without it. If you know the figure, set it below under “Investment”."],
    no_shares: [
      `Falta un dato para valorar ${t}`, "No hay un número de acciones fiable.", `One figure is missing to value ${t}`, "There is no reliable share count."],
    no_data: [
      `Aún no hay estados financieros de ${t}`, "Los fondos y los ETF no tienen; en una empresa recién añadida pueden tardar unos minutos en llegar.",
      `No financial statements for ${t} yet`, "Funds and ETFs don't have any; for a newly added company they can take a few minutes to arrive."],
    debt_exceeds: [
      `La deuda de ${t} supera lo que valen sus flujos`, "Con estos supuestos, la caja que generaría no alcanza para pagar lo que debe, así que no queda valor para el accionista. No significa que valga cero: significa que el resultado depende casi por completo de que mejore. Prueba otros supuestos abajo.",
      `${t}'s debt is larger than its cash flows are worth`, "With these assumptions the cash it would generate doesn't cover what it owes, leaving nothing for shareholders. That doesn't mean it is worth zero; it means the result depends almost entirely on things improving. Try other assumptions below."],
    foreign: [
      `Sin DCF para ${t}`, "Publica sus cuentas en otra moneda, y mezclarlas con el precio en dólares daría una cifra falsa.",
      `No DCF for ${t}`, "It reports in another currency, and mixing that with a dollar price would give a false figure."],
  };
  const [a, x, c, d] = T[b];
  return es ? { title: a, text: x } : { title: c, text: d };
}

export function flagText(f: DCFFlag, es: boolean): string {
  const v = f.v ?? {};
  const n = (k: string, d = 1) => pc(v[k], d);
  switch (f.code) {
    case "stale_quote": return es ? "No hay precio de hoy: la comparación usa el último guardado." : "No live price: the comparison uses the last one saved.";
    case "terminal_growth_capped": return es ? `El crecimiento a perpetuidad se ha limitado al ${n("g")}: tiene que quedar 3 puntos por debajo de la rentabilidad exigida.` : `Perpetual growth was capped at ${n("g")}: it must stay 3 points below the required return.`;
    case "negative_fcff": return es ? `Quema caja ${v.n === 1 ? "un año" : `${v.n} años`} de los próximos cinco: todo el valor depende de lo que llegue después.` : `It burns cash in ${v.n} of the next five years: all the value depends on what comes later.`;
    case "terminal_heavy": return es ? `El ${n("pct", 0)} del valor viene de después del año 10, lo más difícil de prever.` : `${n("pct", 0)} of the value comes from after year 10, the hardest part to predict.`;
    case "low_margin": return es ? `Trabaja con márgenes muy finos (${n("m")}): medio punto más o menos cambia mucho el resultado.` : `Its margins are very thin (${n("m")}): half a point either way changes the result a lot.`;
    case "margin_reset": return es ? `Hoy gana un ${n("now")} de sus ventas, lejos de lo habitual. El modelo lo lleva al ${n("target")} en cinco años.` : `It earns ${n("now")} of sales today, far from its usual level. The model moves it to ${n("target")} over five years.`;
    case "one_off": return es ? `El último año incluye un cargo puntual: su margen fue del ${n("reported")}. El modelo parte del ${n("clean")}, el de un trimestre normal.` : `The last year includes a one-off charge: its margin was ${n("reported")}. The model starts from ${n("clean")}, that of a normal quarter.`;
    case "acquisition": return es ? "Compró otra empresa hace poco. El salto de ventas no se repetirá, así que el crecimiento sale de los años anteriores." : "It bought another company recently. That jump in sales won't repeat, so growth comes from earlier years.";
    case "leverage": return es ? "Tiene mucha deuda para lo que vale el negocio: un cambio pequeño en los supuestos mueve mucho el valor por acción." : "It carries a lot of debt for what the business is worth: small changes in the assumptions move the value per share a lot.";
    case "wacc_capped": return es ? `La rentabilidad exigida calculada era del ${n("raw")}; se usa el ${n("used")} para no salir de lo razonable (7-14%).` : `The required return came out at ${n("raw")}; ${n("used")} is used to stay in a sensible range (7-14%).`;
    case "beta_missing": return es ? "Sin beta publicada: se le supone el riesgo medio del mercado." : "No published beta: average market risk is assumed.";
    case "beta_odd": return es ? `Su beta (${(v.b ?? 0).toFixed(2)}) es poco habitual. Se acerca a la media: ${(v.a ?? 0).toFixed(2)}.` : `Its beta (${(v.b ?? 0).toFixed(2)}) is unusual. It is pulled towards the average: ${(v.a ?? 0).toFixed(2)}.`;
    case "terminal_multiple": return es ? `Equivale a venderla en el año 10 a ${(v.x ?? 0).toFixed(0)} veces su EBITDA: es optimista.` : `It amounts to selling it in year 10 at ${(v.x ?? 0).toFixed(0)}× EBITDA: that is optimistic.`;
    case "history_negative_fcf": return es ? "Algún año reciente quemó caja: su historial no es estable." : "It burned cash in some recent year: its record isn't steady.";
    case "float_cash": return es ? "Su caja responde de los siniestros pendientes de pago, así que no se suma al valor." : "Its cash backs unpaid medical claims, so it isn't added to the value.";
    case "captive_finance": return es ? "Su deuda incluye los préstamos que concede a sus clientes. El modelo la resta entera, así que el valor sale más bajo de lo real." : "Its debt includes the loans it makes to customers. The model subtracts all of it, so the value comes out too low.";
    case "capex_assumed": return es ? "No publica cuánto invierte en instalaciones; como tiene muy pocas, se toma lo mismo que amortiza." : "It doesn't report capital spending; since it owns very little equipment, depreciation is used instead.";
    case "da_missing": return es ? "No publica sus amortizaciones por separado: se estiman a partir de lo que invierte." : "It doesn't report depreciation separately: it is estimated from what it invests.";
    default: return "";
  }
}

/** Memoria de cálculo en texto, para copiar y pegar. */
export function memoText(t: string, m: DcfModel, s: DcfScenarioId, es: boolean): string {
  const v = m.valuation!, c = m.calibration!, a = m.assumptions!, k = m.anchor!;
  const L = (x: string, y: string) => (es ? x : y);
  const row = (l: string, x: string) => `  ${l.padEnd(38)}${x}`;
  return [
    `DCF — ${t} | ${L("Precio", "Price")} ${usd(v.currentPrice)} | ${new Date().toISOString().slice(0, 10)} | ${L("Escenario", "Scenario")}: ${scenarioName(s, es)}`,
    "", L("PUNTO DE PARTIDA", "STARTING POINT") + ` (${k.isTTM ? L("últimos 12 meses", "last 12 months") : k.yearLabel})`,
    row(L("Ventas", "Revenue"), big(k.revenue)),
    row(L("Beneficio operativo (EBIT)", "Operating income (EBIT)"), `${big(k.operatingIncome)} (${pc(k.operatingMargin * 100)})`),
    row(L("Amortizaciones / capex", "D&A / capex"), `${big(k.depreciationAmortization)} / ${big(k.capitalExpenditures)}`),
    row(L("Deuda / caja", "Debt / cash"), `${big(v.totalDebt)} / ${big(v.totalCash)}`),
    row(L("Acciones diluidas", "Diluted shares"), `${(v.shares / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })}M`),
    "", L("SUPUESTOS", "ASSUMPTIONS"),
    row(L("Crecimiento de ventas, años 1-5", "Revenue growth, years 1-5"), pc(a.revenueGrowthRate)),
    row(L("Margen operativo en el año 5", "Operating margin in year 5"), pc(a.operatingMarginTarget)),
    row(L("Capex / amortizaciones en el año 5", "Capex / D&A in year 5"), `${pc(a.capexPercentRevenue)} / ${pc(a.deprecPercentRevenue)}`),
    row(L("Impuestos", "Tax rate"), pc(a.taxRateTarget)),
    row(L("Crecimiento a perpetuidad", "Perpetual growth"), pc(v.terminalGrowthUsed)),
    row("WACC", `${pc(a.discountRateWacc)} = ${pc(c.weightEquity)} × ${pc(c.costOfEquity)} + ${pc(c.weightDebt)} × ${pc(c.costOfDebtNet)}`),
    row(L("Coste del capital propio", "Cost of equity"), `${pc(c.riskFreeRate, 2)} + ${c.betaAdjusted.toFixed(2)} × ${pc(c.equityRiskPremium)}`),
    row("RONIC", pc(v.ronic * 100)),
    "", L("FLUJOS (después de impuestos, antes de intereses)", "CASH FLOWS (after tax, before interest)"),
    ...v.years.map((y) => `  ${String(y.year).padStart(2)}  g ${pc(y.growth * 100).padEnd(7)} FCFF ${big(y.fcf).padEnd(10)} × ${y.discountFactor.toFixed(3)} = ${big(y.pv)}`),
    "", L("DEL FLUJO A LA ACCIÓN", "FROM CASH FLOW TO SHARE"),
    row(L("Años 1-10", "Years 1-10"), big(v.sumPvFcf)),
    row(L("Desde el año 11", "From year 11"), `${big(v.pvTerminalValue)} (${pc(v.pctTerminalValue, 0)})`),
    row(L("Valor de la empresa", "Enterprise value"), big(v.enterpriseValue)),
    row(L("− Deuda neta", "− Net debt"), big(v.netDebt)),
    ...(v.minorityInterest ? [row(L("− Minoritarios", "− Minority interest"), big(v.minorityInterest))] : []),
    row(L("= Valor por acción", "= Value per share"), `${usd(v.fairValuePerShare)} (${v.upsideDownsidePct >= 0 ? "+" : ""}${v.upsideDownsidePct.toFixed(1)}%)`),
    "", ...v.flags.map((f) => `  ! ${flagText(f, es)}`),
    "", L("No es una recomendación de inversión.", "Not investment advice."),
  ].join("\n");
}
