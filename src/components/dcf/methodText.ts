// Textos (ES/EN) de los métodos del valor intrínseco. Un método o motivo nuevo necesita aquí su entrada.
import type { IntrinsicValue, SkipReason, ValueMethod, ValueMethodId } from "../../utils/intrinsicValue";
import { big, pc, usd } from "./dcfText";

const NAME: Record<ValueMethodId, [string, string]> = {
  dcf: ["Caja futura (DCF)", "Future cash (DCF)"],
  history: ["Su PER de siempre", "Its usual P/E"],
  book: ["Valor contable", "Book value"],
  peers: ["Empresas parecidas", "Similar companies"],
  earnings: ["Beneficio a 5 años", "Earnings in 5 years"],
  engines: ["Motores de retorno", "Engines of return"],
  dividends: ["Dividendos", "Dividends"],
};
export function methodName(m: ValueMethod, es: boolean): string {
  if (m.id === "history" && (m.v.cash || m.skip === "no_cash")) return es ? "Su múltiplo de siempre" : "Its usual multiple";
  return NAME[m.id][es ? 0 : 1];
}

const x = (v: number) => `${v.toFixed(1)}×`;

/** De dónde sale la cifra, con sus números. */
export function methodWhy(m: ValueMethod, iv: IntrinsicValue, isBank: boolean, es: boolean): string {
  const v = m.v, scen = iv.dcf.assumptions?.scenario;
  const shift = scen === "bear" ? (es ? " menos un 15%" : " less 15%") : scen === "bull" ? (es ? " más un 15%" : " plus 15%") : "";
  switch (m.id) {
    case "dcf":
      if (!m.value) return es ? "En este escenario la caja no cubre lo que debe: cuenta como cero." : "In this scenario the cash doesn't cover what it owes: it counts as zero.";
      return iv.dcf.equity
        ? es ? `El dinero que podrá repartir a sus dueños cada año, descontado al ${pc(v.rate)}. El detalle está debajo.` : `The money it will be able to pay its owners each year, discounted at ${pc(v.rate)}. Details below.`
        : es ? `La caja que generará el negocio, descontada al ${pc(v.rate)}, menos su deuda. El detalle está debajo.` : `The cash the business will generate, discounted at ${pc(v.rate)}, minus its debt. Details below.`;
    case "history":
      if (v.cash) return es ? `Genera ${usd(v.base)} de caja por acción y se suele pagar a ${x(v.multiple)} (mediana de 10 años${shift}).` : `It generates ${usd(v.base)} in cash per share and usually trades at ${x(v.multiple)} (10-year median${shift}).`;
      if (v.raw) return es ? `${earns(v, es)} × ${x(v.multiple)}. Su PER de siempre es ${x(v.raw)}, pero se limita a 40${shift}.` : `${earns(v, es)} × ${x(v.multiple)}. Its usual P/E is ${x(v.raw)}, but it is capped at 40${shift}.`;
      return es ? `${earns(v, es)} × ${x(v.multiple)}, su PER mediano de 10 años${shift}.` : `${earns(v, es)} × ${x(v.multiple)}, its 10-year median P/E${shift}.`;
    case "book":
      return es ? `Tiene ${usd(v.base)} de patrimonio por acción y se suele pagar a ${x(v.multiple)} (mediana de 10 años${shift}).` : `It has ${usd(v.base)} of equity per share and usually trades at ${x(v.multiple)} (10-year median${shift}).`;
    case "peers": {
      const who = v.near ? (es ? `entre la mediana de ${m.group} (${v.n} empresas) y la de su sector` : `between the median for ${m.group} (${v.n} companies) and its sector's`) : es ? `la mediana de ${v.n} empresas de su sector` : `the median of ${v.n} companies in its sector`;
      if (v.ev) return es ? `EBITDA de ${big(v.base)} × ${x(v.multiple)}, menos la deuda: ${who}${shift}.` : `EBITDA of ${big(v.base)} × ${x(v.multiple)}, minus debt: ${who}${shift}.`;
      return es ? `${usd(v.base)} de beneficio previsto por acción${v.norm ? ", ajustado al ciclo," : ""} × ${x(v.multiple)}: ${who}${shift}.` : `${usd(v.base)} of forecast earnings per share${v.norm ? ", adjusted for the cycle," : ""} × ${x(v.multiple)}: ${who}${shift}.`;
    }
    case "earnings":
      return es ? `${v.growth < 0 ? `Cayendo un ${pc(-v.growth)}` : `Creciendo un ${pc(v.growth)}`} al año ganaría ${usd(v.base)} por acción. A un PER de ${x(v.multiple)}, más los dividendos, descontado al ${pc(v.rate)}.` : `${v.growth < 0 ? `Shrinking ${pc(-v.growth)}` : `Growing ${pc(v.growth)}`} a year it would earn ${usd(v.base)} per share. At a P/E of ${x(v.multiple)}, plus dividends, discounted at ${pc(v.rate)}.`;
    case "engines": {
      const own = v.norm ? (es ? " Parte del beneficio de un año normal, por eso no coincide con su pestaña." : " It starts from a normal year's earnings, so it differs from its tab.")
        : v.capped ? (es ? " El crecimiento se limita al 12% por ser una financiera, por eso no coincide con su pestaña." : " Growth is capped at 12% because it is a financial company, so it differs from its tab.") : "";
      return es
        ? `Lo que podrías pagar hoy para ganar un ${pc(v.rate)} al año. En 5 años ganaría ${usd(v.base)} por acción y se vendería a un PER de ${x(v.multiple)} (hoy ${x(v.today)}, lo habitual ${x(v.usual)}), más los dividendos.${own}`
        : `What you could pay today to earn ${pc(v.rate)} a year. In 5 years it would earn ${usd(v.base)} per share and sell at a P/E of ${x(v.multiple)} (today ${x(v.today)}, usual ${x(v.usual)}), plus dividends.${own}`;
    }
    case "dividends":
      return es ? `Reparte ${usd(v.base)} al año, el ${pc(v.payout, 0)} de lo que ${isBank || !v.cash ? "gana" : "genera"}. ${v.growth < 0 ? `Bajarían un ${pc(-v.growth)}` : `Crecerían un ${pc(v.growth)}`} al año y se descuentan al ${pc(v.rate)}.` : `It pays ${usd(v.base)} a year, ${pc(v.payout, 0)} of what it ${isBank || !v.cash ? "earns" : "generates"}. They would ${v.growth < 0 ? `fall ${pc(-v.growth)}` : `grow ${pc(v.growth)}`} a year, discounted at ${pc(v.rate)}.`;
  }
}

const earns = (v: Record<string, number>, es: boolean) =>
  v.norm ? (es ? `${usd(v.base)} de beneficio por acción en un año normal` : `${usd(v.base)} of earnings per share in a normal year`) : es ? `${usd(v.base)} de beneficio por acción` : `${usd(v.base)} of earnings per share`;

/** Por qué un método no cuenta. */
export function skipWhy(m: ValueMethod, es: boolean): string {
  const T: Record<SkipReason, [string, string]> = {
    financial: ["No tiene beneficios o patrimonio con que calcularla.", "It has no profit or equity to work it out from."],
    reit: ["En una inmobiliaria la inversión depende de los edificios que compra y vende cada año.", "In real estate, investment depends on the buildings bought and sold each year."],
    no_profit: ["Todavía no gana dinero con su negocio.", "It doesn't make an operating profit yet."],
    no_capex: ["No publica cuánto invierte en sus instalaciones.", "It doesn't report its capital spending."],
    no_shares: ["No hay un número de acciones fiable.", "There is no reliable share count."],
    no_data: ["Aún no hay estados financieros.", "There are no financial statements yet."],
    debt_exceeds: ["Lo que vale el negocio no cubre su deuda. Sin este método el valor sale más alto: tenlo en cuenta.", "The business isn't worth enough to cover its debt. Without this method the value looks higher, so keep it in mind."],
    burns_capital: ["Necesita retener más de lo que gana.", "It has to retain more than it earns."],
    foreign: ["Publica sus cuentas en otra moneda.", "It reports in another currency."],
    no_eps: ["No tiene beneficio en los últimos 12 meses.", "It made no profit in the last 12 months."],
    thin_eps: ["Gana muy poco frente a lo previsto: un múltiplo sobre casi nada no dice nada.", "It earns very little compared with forecasts: a multiple of almost nothing says nothing."],
    no_history: ["No hay historia suficiente.", "There isn't enough history."],
    no_forward: ["No hay una previsión de beneficio positiva.", "There is no positive earnings forecast."],
    no_peers: ["No hay suficientes empresas con que compararla.", "There aren't enough companies to compare it with."],
    no_growth: ["No hay datos para estimar su crecimiento.", "There is no data to estimate its growth."],
    no_cash: ["No genera caja en los últimos 12 meses.", "It generated no cash in the last 12 months."],
    reit_eps: ["En una inmobiliaria el beneficio contable no refleja lo que gana.", "In real estate, accounting profit doesn't reflect what it earns."],
    no_dividend: ["No reparte dividendo.", "It pays no dividend."],
    low_payout: [`Reparte solo el ${pc(m.v.payout, 0)} de lo que gana: el dividendo no refleja lo que vale.`, `It pays out only ${pc(m.v.payout, 0)} of what it earns: the dividend doesn't reflect its worth.`],
    high_payout: [`Reparte más de lo que gana (${pc(m.v.payout, 0)}): ese dividendo puede no durar.`, `It pays out more than it earns (${pc(m.v.payout, 0)}): that dividend may not last.`],
    no_book: ["No hay historia de su valor contable.", "There is no book value history."],
  };
  return T[m.skip!][es ? 0 : 1];
}
