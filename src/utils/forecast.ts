// Previsiones de los analistas junto a lo ya publicado y frente al crecimiento de nuestro DCF. Cálculo puro: las cifras
// vienen de GET /api/estimates/:ticker (worker/estimates.ts) en dólares. Ningún cálculo las usa (AGENTS.md §11.11).
import { growthPath, type DcfModel } from "./threeStatementModel";

/** avg/low/high: media y extremos; n: cuántos analistas; ago: la misma cifra un año antes; was: la media de hace 90 días. */
export interface Figure { avg: number; low: number | null; high: number | null; n: number; ago: number | null; was: number | null }
/** gaap: BPA contable, como el de la SEC; adj: sin partidas puntuales. */
export interface EstimatePeriod { end: string; rev: Figure | null; gaap: Figure | null; adj: Figure | null }
export interface Estimates { ticker: string; asOf: string | null; years: EstimatePeriod[]; quarters: EstimatePeriod[]; /** Monedas pasadas a dólares al cambio de hoy. */ fx: string[] }

const DAY = 86400000;
const time = (d: string) => Date.parse(d.slice(0, 10));
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export interface Point { date: string; v: number; est?: Figure; growth?: number | null }
/** Una cifra (ventas o BPA): últimos periodos publicados y los previstos. */
export interface Series {
  id: "rev" | "eps";
  points: Point[];
  /** BPA: si las barras previstas son contables o ajustadas (cuando casi nadie estima el contable) */
  kind?: "gaap" | "adj";
  /** La otra versión del BPA, si no coincide */
  other?: { kind: "gaap" | "adj"; points: { date: string; est: Figure; growth?: number | null }[] };
  /** Los analistas parten de una cifra distinta de la publicada: otra definición o, con `fx`, otro tipo de cambio */
  base?: { theirs: number; published: number; date: string; fx: boolean };
}

const PUBLISHED = 4;
const growthOf = (v: number, from: number | null) => (from !== null && from > 0 && v > 0 ? (v / from - 1) * 100 : null);

/** Ventas y BPA publicados y previstos, por ejercicios ("y") o trimestres ("q"). */
export function forecastSeries(e: Estimates, fin: any, by: "y" | "q"): Series[] {
  const rows: any[] = (by === "y" ? fin?.annualAll ?? fin?.annual : fin?.quarterlyAll ?? fin?.quarterly) ?? [];
  const build = (id: "rev" | "eps", get: (r: any) => number | null, fig: (p: EstimatePeriod) => Figure | null): Series | null => {
    const past = rows.filter((r) => r?.date && get(r) !== null).map((r) => ({ date: String(r.date).slice(0, 10), v: get(r)! })).sort((a, b) => time(a.date) - time(b.date));
    const last = past.at(-1);
    const next = (by === "y" ? e.years : e.quarters).filter((p) => fig(p) && (!last || time(p.end) > time(last.date) + 20 * DAY)).map((p) => ({ date: p.end, f: fig(p)! }));
    if (!next.length) return null;
    // La cifra publicada de un año antes de la primera previsión: la misma que usan ellos, salvo otra definición
    const same = past.find((p) => Math.abs(time(next[0].date) - time(p.date) - 365 * DAY) < 20 * DAY), ago = next[0].f.ago;
    return {
      id,
      points: [...past.slice(-PUBLISHED), ...next.map(({ date, f }) => ({ date, v: f.avg, est: f, growth: growthOf(f.avg, f.ago) }))],
      ...(same && ago !== null && Math.abs(ago - same.v) > Math.max(0.05 * Math.abs(same.v), id === "eps" ? 0.03 : 0) ? { base: { theirs: ago, published: same.v, date: same.date, fx: !!fin?.fx } } : {}),
    };
  };
  const rev = build("rev", (r) => { const v = num(r.totalRevenue); return v && v > 0 ? v : null; }, (p) => p.rev);
  const epsOf = (k: "gaap" | "adj") => build("eps", (r) => num(r.dilutedEPS) ?? num(r.basicEPS), (p) => p[k]);
  const gaap = epsOf("gaap"), adj = epsOf("adj");
  const enough = (s: Series | null) => !!s && s.points.filter((p) => p.est).every((p) => p.est!.n >= 3);
  const kind = gaap && (enough(gaap) || !adj) ? "gaap" : "adj";
  let eps = kind === "gaap" ? gaap : adj;
  const alt = kind === "gaap" ? adj : gaap;
  // Con cuentas en otra moneda, un BPA previsto por acción y no por ADR (o al revés) no se puede enseñar al lado
  if (eps && fin?.fx && eps.base && (eps.base.theirs / eps.base.published < 0.5 || eps.base.theirs / eps.base.published > 2)) eps = null;
  if (eps) {
    eps.kind = kind;
    const o = alt?.points.filter((p) => p.est).map((p) => ({ date: p.date, est: p.est!, growth: p.growth })) ?? [];
    const mine = new Map(eps.points.filter((p) => p.est).map((p) => [p.date, p.v]));
    if (o.length && o.some((p) => mine.has(p.date) && Math.abs(p.est.avg - mine.get(p.date)!) > 0.02 * Math.abs(mine.get(p.date)!))) eps.other = { kind: kind === "gaap" ? "adj" : "gaap", points: o };
  }
  return [rev, eps].filter((s): s is Series => !!s);
}

export interface GrowthRow { end: string; ours: { rev: number | null; growth: number | null }; theirs: { rev: number | null; growth: number | null; n: number } }
export interface GrowthCompare { rows: GrowthRow[]; /** Las ventas se pueden comparar en dólares, no solo en crecimiento */ levels: boolean }

/**
 * Nuestras ventas en los ejercicios que estiman los analistas. El DCF parte de los últimos 12 meses, que acaban en otra
 * fecha: se avanza por su senda de crecimiento hasta el cierre de cada ejercicio.
 */
export function compareGrowth(model: DcfModel, e: Estimates): GrowthCompare | null {
  const a = model.assumptions, anchor = model.anchor;
  if (model.block || !a || !anchor?.date || !(anchor.revenue > 0)) return null;
  const path = model.equity ? null : growthPath(a), flat = a.revenueGrowthRate / 100;
  const last = [...model.history].filter((h) => h.date && h.revenue > 0).sort((x, y) => time(x.date!) - time(y.date!)).at(-1);
  const at = (t: number) => {
    let r = anchor.revenue;
    for (let i = 0, left = t; left > 0; i++, left--) r *= Math.pow(1 + (path ? path[Math.min(i, path.length - 1)] : flat), Math.min(1, left));
    return r;
  };
  const next = e.years.filter((p) => p.rev && (!last || time(p.end) > time(last.date!) + 20 * DAY));
  if (!next.length) return null;
  const yearBefore = (end: string) => !!last && Math.abs(time(end) - time(last.date!) - 365 * DAY) < 20 * DAY;
  const base = next[0].rev!.ago;
  const levels = !model.equity && !!last && yearBefore(next[0].end) && base !== null && Math.abs(base / last.revenue - 1) <= 0.03;
  const rows = next.map((p, i): GrowthRow | null => {
    const t = (time(p.end) - time(anchor.date!)) / (365.25 * DAY);
    if (t < -0.05 || t > 3) return null;
    const mine = at(t), from = i ? at((time(next[i - 1].end) - time(anchor.date!)) / (365.25 * DAY)) : yearBefore(p.end) ? last!.revenue : null;
    return {
      end: p.end,
      ours: { rev: levels ? mine : null, growth: path ? (from ? (mine / from - 1) * 100 : null) : flat * 100 },
      theirs: { rev: levels ? p.rev!.avg : null, growth: growthOf(p.rev!.avg, p.rev!.ago), n: p.rev!.n },
    };
  }).filter((r): r is GrowthRow => !!r && r.theirs.growth !== null && r.ours.growth !== null);
  return rows.length ? { rows, levels } : null;
}
