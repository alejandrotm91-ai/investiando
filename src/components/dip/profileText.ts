// Nombres y explicación de los perfiles de negocio del Dip Finder (utils/businessProfile.ts).
import type { Profile, ProfileId } from "../../utils/businessProfile";
import { cents, headlineText } from "../financials/analysisText";

type L2 = [string, string];
export const PROFILES: { id: ProfileId; name: L2; sub: L2; what: L2 }[] = [
  {
    id: "compounder", name: ["Compounders", "Compounders"], sub: ["Años creciendo con rentabilidad", "Years of profitable growth"],
    what: ["Venden al menos un 5 % más que hace un año y un 6 % más al año en sus tres últimos ejercicios, sin perder margen. Han ganado dinero todos esos años y sacan un 15 % o más de lo que invierten (bancos y aseguradoras, un 12 % de sus fondos propios).", "They sell at least 5% more than a year ago and 6% more a year over their last three fiscal years, without losing margin. They made money in every one of those years and earn 15% or more on what they invest (banks and insurers, 12% on equity)."],
  },
  {
    id: "hyper", name: ["Hipercrecimiento", "Hypergrowth"], sub: ["Ventas +25 % o más, con beneficio", "Sales up 25% or more, profitable"],
    what: ["Venden al menos un 25 % más que hace un año y un 20 % más al año en sus tres últimos ejercicios, ganan dinero y no pierden margen. Sin negocios cíclicos: un año de precios altos no es crecimiento.", "They sell at least 25% more than a year ago and 20% more a year over their last three fiscal years, make money and aren't losing margin. Cyclical businesses are left out: a year of high prices isn't growth."],
  },
  {
    id: "more", name: ["Crecen y ganan más", "Growing, keeping more"], sub: ["Más de cada venta", "More of each sale"],
    what: ["Venden más que hace un año y se quedan con una parte mayor de cada venta: los gastos crecen menos que las ventas.", "They sell more than a year ago and keep a bigger share of each sale: costs are growing more slowly than sales."],
  },
  {
    id: "same", name: ["Crecen al mismo margen", "Growing, same margin"], sub: ["Lo mismo de cada venta", "The same share of each sale"],
    what: ["Venden más que hace un año y se quedan con la misma parte de cada venta, pero les falta algo para ser compounders: crecer más años seguidos o sacar más de lo que invierten.", "They sell more than a year ago and keep the same share of each sale, but fall short of compounders: they need more years of growth or a higher return on what they invest."],
  },
  {
    id: "less", name: ["Crecen ganando menos", "Growing, keeping less"], sub: ["Menos de cada venta", "Less of each sale"],
    what: ["Venden más que hace un año, pero se quedan con menos de cada venta o pierden dinero. Puede ser una inversión que dará fruto o un negocio que se complica: mira qué gasto lo explica en Finanzas.", "They sell more than a year ago but keep less of each sale, or lose money. It may be investment that will pay off or a business getting harder: see which cost explains it in Financials."],
  },
  {
    id: "recovery", name: ["Recuperación", "Turning around"], sub: ["Dejan atrás las pérdidas", "Moving out of losses"],
    what: ["Hace un año perdían dinero con su negocio. Hoy ya ganan o pierden bastante menos en cada venta.", "A year ago the business was losing money. Today it makes a profit or loses much less on each sale."],
  },
  {
    id: "steady", name: ["Estables", "Steady"], sub: ["No crecen, aguantan el margen", "Flat sales, margin holds"],
    what: ["Venden casi lo mismo o menos que hace un año, pero mantienen o mejoran lo que les queda de cada venta.", "They sell about the same as a year ago, or less, but keep the same share of each sale or more."],
  },
  {
    id: "worse", name: ["En retroceso", "Slipping"], sub: ["Ni ventas ni margen", "Neither sales nor margin"],
    what: ["No venden más que hace un año y se quedan con menos de cada venta. Aquí un precio bajo suele tener un motivo.", "They aren't selling more than a year ago and keep less of each sale. A low price here usually has a reason."],
  },
];
export const profileOf = (id: string) => PROFILES.find((p) => p.id === id);

/** El titular de Finanzas y de dónde sale: "Vende un 22,2 % más… De cada $100 le quedan $33,3; hace un año, $32,2." */
export function profileSentence(p: Profile, es: boolean): string {
  const head = `${headlineText({ headline: p.h, template: p.t, years: 1, revenue: { growth: p.g } }, es)}.`;
  if (p.m === null || p.m0 === null) return head;
  const now = cents(Math.abs(p.m)), b = cents(Math.abs(p.m0));
  const tail = es
    ? `De cada $100 ${p.m < 0 ? "pierde" : "le quedan"} ${now}; hace un año${Math.sign(p.m) === Math.sign(p.m0) ? "" : p.m0 < 0 ? " perdía" : " ganaba"}${Math.sign(p.m) === Math.sign(p.m0) ? "," : ""} ${b}.`
    : `Out of every $100 it ${p.m < 0 ? "loses" : "keeps"} ${now}; a year ago it ${Math.sign(p.m) === Math.sign(p.m0) ? "was" : p.m0 < 0 ? "lost" : "made"} ${b}.`;
  return `${head} ${tail}${p.q ? (es ? " (Último trimestre: acaba de separarse de parte del negocio.)" : " (Latest quarter: it has just parted with some of its business.)") : ""}`;
}
