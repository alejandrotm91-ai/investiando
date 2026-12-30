// Traducciones de etiquetas que el motor de puntuación y Yahoo dan en inglés (tipos de empresa, métodos de
// valoración, recomendaciones de analistas, países). Sin traducción conocida se devuelve el texto original.

import type { FxInfo } from "../data/localCurrency";

type Lang = "EN" | "ES";

const TYPE_ES: Record<string, string> = {
  "Mature Compounder": "Calidad madura",
  "Growth Compounder": "Crecimiento de calidad",
  Hypergrowth: "Hipercrecimiento",
  "Financial / Fintech": "Financiera / Fintech",
  Speculative: "Especulativa",
  Cyclical: "Cíclica",
  "Infrastructure / Utility": "Infraestructura / Eléctrica",
  Turnaround: "Recuperación",
  Compounder: "Calidad",
  "ETF / Fund": "ETF / Fondo",
};

const METHOD_ES: Record<string, string> = {
  "DCF + Dividend Discount": "DCF + descuento de dividendos",
  "DCF + PEG": "DCF + PEG",
  "DCF + PEG + Revenue Multiple": "DCF + PEG + múltiplo de ventas",
  "P/B + Earnings Power": "P/VC + capacidad de beneficios",
  "Revenue Multiple + Scenario Analysis": "Múltiplo de ventas + escenarios",
  "Normalized Earnings + EV/EBITDA": "Beneficio normalizado + EV/EBITDA",
  "EV/EBITDA + FCF": "EV/EBITDA + flujo libre",
  "Normalized DCF + Sum of Parts": "DCF normalizado + suma de partes",
};

const REC_ES: Record<string, string> = {
  strong_buy: "compra fuerte",
  "strong buy": "compra fuerte",
  buy: "compra",
  hold: "mantener",
  underperform: "infraponderar",
  sell: "venta",
  strong_sell: "venta fuerte",
  none: "sin recomendación",
};

const COUNTRY_ES: Record<string, string> = {
  "United States": "Estados Unidos",
  "United Kingdom": "Reino Unido",
  Netherlands: "Países Bajos",
  Germany: "Alemania",
  France: "Francia",
  Switzerland: "Suiza",
  Ireland: "Irlanda",
  Canada: "Canadá",
  Japan: "Japón",
  China: "China",
  Taiwan: "Taiwán",
  Brazil: "Brasil",
  Mexico: "México",
  Spain: "España",
  Italy: "Italia",
  Denmark: "Dinamarca",
  Sweden: "Suecia",
  Israel: "Israel",
  Bermuda: "Bermudas",
  "Cayman Islands": "Islas Caimán",
  Uruguay: "Uruguay",
  Argentina: "Argentina",
  "South Korea": "Corea del Sur",
  India: "India",
  Singapore: "Singapur",
  "Hong Kong": "Hong Kong",
  Luxembourg: "Luxemburgo",
  Belgium: "Bélgica",
  Australia: "Australia",
};

export const typeLabel = (type: string | null | undefined, lang: Lang): string =>
  !type ? "" : lang === "ES" ? TYPE_ES[type] || type : type;

export const methodLabel = (method: string | null | undefined, lang: Lang): string =>
  !method ? "" : lang === "ES" ? METHOD_ES[method] || method : method;

/** Texto del título de la etiqueta de tipo: "Tipo\nMétodo: …" */
export const typeTitle = (type: string | null | undefined, method: string | null | undefined, lang: Lang): string =>
  !type ? "" : method ? `${typeLabel(type, lang)}\n${lang === "ES" ? "Método:" : "Method:"} ${methodLabel(method, lang)}` : typeLabel(type, lang);

export const recommendationLabel = (rec: string | null | undefined, lang: Lang): string => {
  if (!rec) return "";
  return lang === "ES" ? REC_ES[rec.toLowerCase()] || rec : rec;
};

export const countryLabel = (country: string | null | undefined, lang: Lang): string =>
  !country ? "" : lang === "ES" ? COUNTRY_ES[country] || country : country;

/** Cómo se han pasado a dólares las cuentas de una extranjera (`fin.fx`); vacío si ya venían en dólares por acción. */
export function fxNote(fx: FxInfo | null | undefined, ticker: string, es: boolean, valuing = false): string {
  if (!fx) return "";
  const n = (v: number) => v.toLocaleString(es ? "es-ES" : "en-US", { maximumFractionDigits: v < 10 ? 3 : 2 });
  const parts: string[] = [];
  if (fx.currency !== "USD") parts.push(es ? `Publica sus cuentas en ${fx.currency}: están pasadas a dólares al cambio de hoy (${n(fx.rate)} por dólar).` : `It reports in ${fx.currency}: figures are converted to dollars at today's rate (${n(fx.rate)} per dollar).`);
  const r = fx.ratio;
  if (r && r !== 1) {
    const many = Math.round(r > 1 ? r : 1 / r);
    parts.push(r > 1
      ? es ? `Cada título de ${ticker} en EE. UU. equivale a ${many} acciones de la empresa.` : `Each US-listed ${ticker} share stands for ${many} shares of the company.`
      : es ? `Una acción de la empresa equivale a ${many} títulos de ${ticker} en EE. UU.` : `One share of the company equals ${many} US-listed ${ticker} shares.`);
  }
  if (valuing) parts.push(es ? "El valor no descuenta el riesgo de su país ni el de la moneda." : "The value doesn't allow for country or currency risk.");
  return parts.join(" ");
}
