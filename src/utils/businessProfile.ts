/**
 * Perfil de negocio: en qué grupo cae una empresa según el análisis de sus cuentas (statementAnalysis.ts), con la
 * misma lectura que el titular de Finanzas ("vende más y se queda con la misma parte de cada venta"). Cada empresa
 * tiene uno solo. Lo guarda la base del Dip Finder y sirve para elegir qué empresas se ven en su mapa. Sin textos:
 * nombres y explicaciones en components/dip/profileText.ts. Reglas y umbrales en AGENTS.md §14.
 */
import { analyzeStatements, type StatementAnalysis } from "./statementAnalysis";

export type ProfileId = "compounder" | "hyper" | "more" | "same" | "less" | "recovery" | "steady" | "worse";
export interface Profile {
  id: ProfileId;
  /** Titular del análisis de las cuentas y plantilla: con ellos se escribe la misma frase que en Finanzas. */
  h: StatementAnalysis["headline"];
  t: StatementAnalysis["template"];
  /** Compara el último trimestre con el de hace un año (acaba de separarse de parte del negocio) en lugar de 12 meses. */
  q?: true;
  /** Ventas frente a un año antes (%). */
  g: number;
  /** Margen de lo que hace, hoy y hace un año (de cada 100 $). */
  m: number | null;
  m0: number | null;
}

/** Umbrales en %. Los terminados en 3 se miden en los tres últimos ejercicios; margin3 es la parte del margen que conserva. */
export const PROFILE_RULES = { hyper: 25, hyper3: 20, sales: 5, sales3: 6, margin3: 0.9, roic: 15, roic3: 10, roe: 12 };

const signal = (a: StatementAnalysis, id: string) => a.signals.find((s) => s.id === id);

/** Crece desde hace años, conserva el margen, gana todos los años y saca mucho de lo que invierte. */
function compounds(a: StatementAnalysis, y: StatementAnalysis | null, last: any): boolean {
  const R = PROFILE_RULES, fin = a.template === "bank" || a.template === "insurer" || a.template === "manager";
  if (!y || y.years < 3 || !["general", "software", "bank", "insurer", "manager"].includes(a.template)) return false;
  if (a.headline.margin === "down" || a.revenue.growth < R.sales || y.revenue.growth < R.sales3) return false;
  if (!a.margin || !y.margin || y.margin.before <= 0 || y.margin.now < y.margin.before * R.margin3) return false;
  if ((y.net.chart.series[0]?.values.slice(-4) ?? []).some((v) => v === null || v <= 0) || a.net.now <= 0) return false;
  if (fin) return (signal(a, "roe")?.value ?? 0) >= R.roe;
  const roic = signal(a, "roic"), cash = signal(a, "cash"), debt = signal(a, "debt"), cover = signal(a, "coverage");
  if (roic && roic.value < R.roic) return false;
  // Sin beneficio operativo publicado (KLA, Emerson), beneficio neto sobre fondos propios y deuda. Sin fondos propios por
  // las recompras (Booking, O'Reilly) no hay rentabilidad que medir: basta con lo demás
  if (!roic && last?.stockholdersEquity > 0) {
    const owed = Math.max(0, (last.totalDebt ?? last.debtOther ?? 0) - (last.cashAndCashEquivalents ?? 0) - (last.shortTermInvestments ?? 0));
    if ((a.net.now / (last.stockholdersEquity + owed)) * 100 < R.roic) return false;
  }
  // Y tres años antes ya la tenía: si no, es un buen momento y no un negocio que compone (Ciena)
  if ((signal(y, "roic")?.before ?? R.roic3) < R.roic3) return false;
  if (debt?.tone === "bad" || cover?.tone === "bad" || cover?.tone === "watch") return false;
  // El beneficio tiene que llegar a caja, salvo que se quede por el camino en inversiones (Alphabet, Microsoft)
  return !!cash && !cash.state.startsWith("neg") && (cash.value >= 50 || cash.state === "low_invest");
}

export function businessProfile(ticker: string, fin: any): Profile | null {
  const a = analyzeStatements(ticker, fin, undefined, "ttm");
  if (!a || a.lens === "years") return null;
  const last = [...(fin.quarterlyAll?.length ? fin.quarterlyAll : fin.quarterly ?? [])].sort((p, q) => String(q.date).localeCompare(String(p.date)))[0];
  const y3 = analyzeStatements(ticker, fin, undefined, "years"), y = y3?.lens === "years" ? y3 : null;
  const { sales, margin, loss } = a.headline, R = PROFILE_RULES, r1 = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
  const id: ProfileId =
    loss === "ended" || loss === "narrower" ? "recovery"
    : loss ? (sales === "up" ? "less" : "worse")
    : sales === "up"
      // Un salto de ventas en un negocio cíclico es el ciclo, no hipercrecimiento
      ? a.lens === "ttm" && !["cyclical", "reit", "utility"].includes(a.template) && a.revenue.growth >= R.hyper && (y?.revenue.growth ?? 0) >= R.hyper3 && margin !== "down" ? "hyper"
      : a.lens === "ttm" && compounds(a, y, last) ? "compounder"
      : margin === "up" ? "more" : margin === "flat" ? "same" : "less"
    : margin === "down" ? "worse" : "steady";
  return {
    id, h: a.headline, t: a.template, ...(a.lens === "quarter" ? { q: true as const } : {}), g: r1(a.revenue.growth)!, m: r1(a.margin?.now), m0: r1(a.margin?.before),
  };
}
