// KPIs → Análisis: qué negocios tiene la empresa, cuál la hace crecer, cuál gana el dinero y cómo van las cifras que ella
// misma publica. Cálculo puro y con reglas fijas, sin IA: devuelve códigos y cifras; las frases ES/EN están en
// components/kpis/kpiText.ts. Metodología en AGENTS.md §16.
import type { Tone } from "./statementAnalysis";

// ------------------------------------------------------------------ datos de entrada
export type AxisKey = "segment" | "product" | "geography";
export type CostKey = "cogs" | "sga" | "rnd" | "sm" | "ga" | "da" | "capex";
export interface SegPeriod {
  date: string; start: string; kind: "Q" | "FY"; fiscalYear: number; fiscalQuarter: number | null;
  revenue: Record<string, number>; operatingIncome: Record<string, number>; total: number | null; matched: boolean;
  recast?: boolean; asReported?: boolean; costs?: Partial<Record<CostKey | "base", Record<string, number>>>;
}
export interface SegAxis { tag: string; members: { id: string; label: string }[]; periods: SegPeriod[]; recast?: { filed: string; accn: string; url: string | null } }
export interface SegmentData { asOf: string | null; axes: Partial<Record<AxisKey, SegAxis>>; single?: { id: string; label: string; periods: SegPeriod[] } }

export type KpiUnit = "M" | "$M" | "$" | "%" | "share" | "n" | "GWh" | "d" | "kbd" | "mmcfd";
export interface KpiMeta { key: string; en: string; es: string; unit: KpiUnit; kind: "flow" | "stock" | "avg" }
export interface KpiChart {
  id: string; en: string; es: string; type: "bar" | "stack" | "line"; keys: string[];
  derived?: "per_user_month" | "take_rate" | "margins" | "guidance";
  series?: { key: string; en: string; es: string; rev: string; cost: string }[];
  total?: string; newLines?: boolean;
}
export interface KpiPoint { date: string; values: Record<string, number>; confirmed: Record<string, boolean> }
export interface KpiData {
  ticker: string; kpis: KpiMeta[]; charts: KpiChart[]; note: { en: string; es: string } | null; points: KpiPoint[];
  releases: Record<string, number>; latestRelease: { filed: string; url: string | null } | null;
}

// ------------------------------------------------------------------ resultado: negocios
export type BizLens = "ttm" | "quarter" | "years";
export interface Series { labels: string[]; values: (number | null)[] }
export interface BizLine {
  id: string; label: string; rest?: number; // rest: cuántas líneas pequeñas agrupa
  now: number; before: number | null; delta: number | null; growth: number | null; // % anual
  share: number; shareBefore: number | null;
  profit: number | null; profitBefore: number | null; margin: number | null; marginBefore: number | null; profitShare: number | null;
  costs: { key: CostKey | "other"; share: number }[];
  history: Series; margins: Series;
}
export type BizHead = "up.one" | "up.most" | "up.many" | "down.one" | "down.many" | "flat.mix" | "flat.none" | "single";
export interface Business {
  axis: AxisKey; axes: AxisKey[]; lens: BizLens; lenses: BizLens[]; yearly: boolean; years: number; from: string; to: string;
  total: { now: number; before: number; growth: number; history: Series }; lines: BizLine[];
  /** Lo que no está en las líneas: ventas entre segmentos, partidas de la matriz, líneas que cambiaron. */
  gap: { now: number; before: number } | null;
  head: BizHead; lead: BizLine | null; lag: BizLine | null; shift: BizLine | null; engine: BizLine | null;
  signals: BizSignal[]; recast: boolean; asReported: boolean;
}
export type BizSignalId = "loss" | "margin_down" | "margin_up" | "falling" | "concentrated" | "china";
export interface BizSignal { id: BizSignalId; tone: Tone; line: string; value: number; before?: number | null; unit: "pct" | "pts" | "money"; vars: Record<string, number>; series: Series; seriesUnit: "pct" | "money" }

const DAY = 86400000;
const ms = (d: string) => new Date(d).getTime();
const days = (a: string, b: string) => (ms(b) - ms(a)) / DAY;
const has = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const grow = (now: number, before: number | null | undefined, years = 1) =>
  !has(before) || before === 0 || Math.sign(before) !== Math.sign(now || before) ? null : ((now / before) ** (1 / years) - 1) * 100;

interface Frame { date: string; revenue: Record<string, number>; oi: Record<string, number>; costs: Partial<Record<CostKey | "base", Record<string, number>>>; total: number; recast: boolean; asReported: boolean }

const COSTS: (CostKey | "base")[] = ["cogs", "sga", "rnd", "sm", "ga", "da", "capex", "base"];
function frameOf(ps: SegPeriod[], ids: string[]): Frame {
  // Una línea que falta en un trimestre que cuadra con el total es que entonces no existía (0); si no cuadra, no se sabe
  const sum = (get: (p: SegPeriod) => Record<string, number> | undefined, zero: boolean) => {
    const out: Record<string, number> = {};
    for (const id of ids) {
      const vs = ps.map((p) => get(p)?.[id]);
      if (vs.every((v) => !has(v))) continue;
      if (vs.some((v, i) => !has(v) && !(zero && ps[i].matched))) continue;
      out[id] = vs.reduce((a: number, v) => a + (v ?? 0), 0);
    }
    return out;
  };
  const revenue = sum((p) => p.revenue, true);
  const lines = Object.values(revenue).reduce((a, b) => a + b, 0);
  const costs: Frame["costs"] = {};
  for (const k of COSTS) { const c = sum((p) => p.costs?.[k], false); if (Object.keys(c).length) costs[k] = c; }
  return {
    date: ps[ps.length - 1].date, revenue, oi: sum((p) => p.operatingIncome, false), costs,
    total: ps.every((p) => has(p.total)) ? ps.reduce((a, p) => a + p.total!, 0) : lines,
    recast: ps.some((p) => !!p.recast), asReported: ps.some((p) => !!p.asReported),
  };
}

/** Los dos periodos que se comparan y la serie que llega hasta hoy. */
function windows(axis: SegAxis, lens: BizLens): { all: Frame[]; before: number; years: number; yearly: boolean } | null {
  const ids = axis.members.map((m) => m.id), by = (k: "Q" | "FY") => axis.periods.filter((p) => p.kind === k).sort((a, b) => a.date.localeCompare(b.date));
  const fy = by("FY"), q = by("Q");
  const find = (fs: Frame[], years: number) => {
    const last = fs[fs.length - 1];
    return last ? fs.findIndex((f) => Math.abs(days(f.date, last.date) - 365.25 * years) < 20) : -1;
  };
  const yearsBack = (n: number[]) => {
    const all = fy.map((p) => frameOf([p], ids));
    for (const y of n) { const i = find(all, y); if (i >= 0 && comparable(all[all.length - 1], all[i])) return { all, before: i, years: y, yearly: true }; }
    return null;
  };
  if (lens === "years") return yearsBack([3, 2]);
  if (lens === "quarter") {
    const all = q.map((p) => frameOf([p], ids)), i = find(all, 1);
    return i >= 0 && comparable(all[all.length - 1], all[i]) ? { all, before: i, years: 1, yearly: false } : null;
  }
  const roll: Frame[] = [];
  for (let i = 3; i < q.length; i++) {
    const w = q.slice(i - 3, i + 1);
    if (w.every((p, k) => !k || (days(w[k - 1].date, p.date) > 75 && days(w[k - 1].date, p.date) < 110))) roll.push(frameOf(w, ids));
  }
  const i = find(roll, 1), fresh = roll.length && (!fy.length || roll[roll.length - 1].date >= fy[fy.length - 1].date);
  if (fresh && i >= 0 && comparable(roll[roll.length - 1], roll[i])) return { all: roll, before: i, years: 1, yearly: false };
  return yearsBack([1]);
}

/** Las líneas presentes en los dos periodos cubren casi todo: si no, se compararían estructuras distintas. */
function comparable(now: Frame, before: Frame) {
  const size = (f: Frame, ids: string[]) => ids.reduce((a, id) => a + Math.abs(f.revenue[id] ?? 0), 0);
  const a = Object.keys(now.revenue), b = Object.keys(before.revenue), both = a.filter((id) => b.includes(id));
  return both.length > 0 && now.total > 0 && before.total > 0 && size(now, both) >= 0.75 * size(now, a) && size(before, both) >= 0.75 * size(before, b);
}

const GEO = /americas?\b|europe|emea|asia|pacific|china|japan|africa|middle east|latin|canada|united states|\bu\.?s\.?a?\b|international|rest of|worldwide|global|north|south|domestic|foreign|countries|kingdom|germany|apac|apla|developed|emerging/i;
/** Segmentos que son países o regiones (Apple, Coca-Cola): dicen menos del negocio que sus productos. */
const byRegion = (a?: SegAxis) => { const m = a?.members ?? []; return m.length > 1 && m.filter((x) => GEO.test(x.label)).length >= m.length * 0.6; };

/** Etiquetas de la SEC con restos de la tabla: "UNITED STATES", "MedSurg:". Las siglas (CDBU) se dejan. */
const cleanLabel = (s: string) => {
  const t = s.trim().replace(/[:;,]+$/, "");
  return (t === t.toUpperCase() && /[A-Z]{6}/.test(t) ? t.toLowerCase().replace(/(^|[\s(-])([a-z])/g, (_, a, b) => a + b.toUpperCase()) : t).replace(/ (And|Of|The) /g, (x) => x.toLowerCase());
};
const MAX_LINES = 8;
export function analyzeBusiness(data: SegmentData | null | undefined, want: { axis?: AxisKey; lens: BizLens }): Business | null {
  if (!data?.axes) return null;
  const LENS: BizLens[] = ["ttm", "quarter", "years"];
  const order: AxisKey[] = byRegion(data.axes.segment) ? ["product", "segment", "geography"] : ["segment", "product", "geography"];
  const ok = order.map((k) => ({ k, lenses: data.axes[k] ? LENS.filter((l) => windows(data.axes[k]!, l)) : [] })).filter((x) => x.lenses.length);
  if (!ok.length) return null;
  const pick = ok.find((x) => x.k === want.axis) ?? ok[0], lens = pick.lenses.includes(want.lens) ? want.lens : pick.lenses[0];
  const axis = data.axes[pick.k]!, w = windows(axis, lens)!;
  const now = w.all[w.all.length - 1], before = w.all[w.before], years = w.years;
  const shown = w.all.slice(lens === "years" ? -11 : -13), labels = shown.map((f) => f.date);
  const T1 = now.total, T0 = before.total;

  // Líneas, de mayor a menor; las pequeñas que no caben se agrupan
  const ids = axis.members.map((m) => m.id).filter((id) => has(now.revenue[id]) || has(before.revenue[id]));
  ids.sort((a, b) => Math.abs(now.revenue[b] ?? 0) - Math.abs(now.revenue[a] ?? 0));
  const top = ids.slice(0, ids.length > MAX_LINES ? MAX_LINES - 1 : MAX_LINES), rest = ids.slice(top.length);
  const known = (f: Frame, id: string) => { // costes identificados (con SG&A, sus partes no se suman otra vez)
    const c = (k: CostKey) => f.costs[k]?.[id], keys: CostKey[] = has(c("sga")) ? ["cogs", "rnd", "sga"] : ["cogs", "rnd", "sm", "ga"];
    return keys.filter((k) => has(c(k))).map((k) => ({ key: k as CostKey | "other", v: c(k)! }));
  };
  const marginOf = (f: Frame, id: string) => {
    const r = f.costs.base?.[id] ?? f.revenue[id], oi = f.oi[id];
    // Un segmento diminuto, o que pierde más de lo que vende, no tiene un margen con sentido: se da en dólares
    return has(r) && has(oi) && r > Math.max(0, f.total * 0.02) && Math.abs(oi) <= r ? (oi / r) * 100 : null;
  };
  const line = (id: string): BizLine => {
    const n = now.revenue[id] ?? 0, b = has(before.revenue[id]) ? before.revenue[id] : before.revenue[id] ?? null;
    const m = marginOf(now, id), base = now.costs.base?.[id] ?? now.revenue[id], parts = m === null ? [] : known(now, id).map((x) => ({ key: x.key, share: (x.v / base!) * 100 }));
    const left = m === null ? 0 : 100 - m - parts.reduce((a, x) => a + x.share, 0);
    return {
      id, label: cleanLabel(axis.members.find((x) => x.id === id)!.label), now: n, before: b, delta: b === null ? null : n - b, growth: grow(n, b, years),
      share: (n / T1) * 100, shareBefore: b === null ? null : (b / T0) * 100,
      profit: now.oi[id] ?? null, profitBefore: before.oi[id] ?? null, margin: m, marginBefore: marginOf(before, id), profitShare: null,
      costs: parts.length && left > -0.5 ? [...parts, ...(left > 0.5 ? [{ key: "other" as const, share: left }] : [])] : [],
      history: { labels, values: shown.map((f) => f.revenue[id] ?? null) }, margins: { labels, values: shown.map((f) => marginOf(f, id)) },
    };
  };
  const lines = top.map(line);
  if (rest.length) {
    const s = (f: Frame) => rest.reduce((a, id) => a + (f.revenue[id] ?? 0), 0), n = s(now), b = s(before);
    lines.push({
      id: "__rest", label: "", rest: rest.length, now: n, before: b, delta: n - b, growth: grow(n, b, years), share: (n / T1) * 100, shareBefore: (b / T0) * 100,
      profit: null, profitBefore: null, margin: null, marginBefore: null, profitShare: null, costs: [], history: { labels, values: shown.map(s) }, margins: { labels, values: labels.map(() => null) },
    });
  }
  const earned = lines.reduce((a, l) => a + Math.max(0, l.profit ?? 0), 0), withProfit = lines.filter((l) => l.profit !== null);
  if (withProfit.length > 1 && earned > 0) for (const l of withProfit) l.profitShare = (l.profit! / earned) * 100;
  const sumNow = lines.reduce((a, l) => a + l.now, 0), sumBefore = lines.reduce((a, l) => a + (l.before ?? 0), 0);
  const gap = Math.abs(T1 - sumNow) > T1 * 0.004 || Math.abs(T0 - sumBefore) > T0 * 0.004 ? { now: T1 - sumNow, before: T0 - sumBefore } : null;

  // Titular: quién pone el cambio
  const g = grow(T1, T0, years) ?? 0, real = lines.filter((l) => !l.rest && l.delta !== null);
  const ups = real.filter((l) => l.delta! > 0).sort((a, b) => b.delta! - a.delta!), downs = real.filter((l) => l.delta! < 0).sort((a, b) => a.delta! - b.delta!);
  const plus = lines.reduce((a, l) => a + Math.max(0, l.delta ?? 0), 0), minus = lines.reduce((a, l) => a + Math.min(0, l.delta ?? 0), 0);
  const big = (l?: BizLine) => !!l && Math.abs(l.delta!) >= T0 * 0.01;
  let head: BizHead, lead: BizLine | null = null, lag: BizLine | null = null;
  if (real.length < 2) { head = "single"; lead = real[0] ?? null; }
  else if (g >= 1.5 && ups.length) { lead = ups[0]; const s = lead.delta! / plus; head = s >= 0.8 ? "up.one" : s >= 0.5 ? "up.most" : "up.many"; lag = big(downs[0]) ? downs[0] : null; }
  else if (g <= -1.5 && downs.length) { lag = downs[0]; head = lag.delta! / minus >= 0.5 ? "down.one" : "down.many"; lead = big(ups[0]) ? ups[0] : null; }
  else { lead = big(ups[0]) ? ups[0] : null; lag = big(downs[0]) ? downs[0] : null; head = lead && lag ? "flat.mix" : "flat.none"; }
  const shift = real.filter((l) => l.shareBefore !== null && l.now > 0 && Math.abs(l.share - l.shareBefore) >= 1.5).sort((a, b) => b.share - b.shareBefore! - (a.share - a.shareBefore!))[0] ?? null;
  const engine = lines.filter((l) => l.profitShare !== null && l.profitShare - l.share >= 10).sort((a, b) => b.profitShare! - a.profitShare!)[0] ?? null;

  // Señales de los negocios
  const signals: BizSignal[] = [], marg = lines.filter((l) => l.margin !== null && l.marginBefore !== null && l.share >= 8);
  for (const l of withProfit.filter((x) => x.profit! < 0 && x.now >= 0)) {
    const better = l.profitBefore !== null && l.profit! > l.profitBefore;
    signals.push({ id: "loss", tone: better ? "info" : -l.profit! >= earned * 0.15 ? "bad" : "watch", line: l.id, value: l.profit!, before: l.profitBefore, unit: "money", vars: { eaten: earned > 0 ? (-l.profit! / earned) * 100 : 0, better: better ? 1 : 0 }, series: { labels, values: shown.map((f) => f.oi[l.id] ?? null) }, seriesUnit: "money" });
  }
  const sorted = [...marg].sort((a, b) => a.margin! - a.marginBefore! - (b.margin! - b.marginBefore!)), worst = sorted[0], best = sorted[sorted.length - 1];
  const step = (l: BizLine) => l.margin! - l.marginBefore!;
  if (worst && step(worst) <= -2 && worst.profit! >= 0) signals.push({ id: "margin_down", tone: step(worst) <= -6 ? "bad" : "watch", line: worst.id, value: worst.margin!, before: worst.marginBefore, unit: "pct", vars: { d: step(worst), share: worst.share }, series: worst.margins, seriesUnit: "pct" });
  if (best && step(best) >= 2 && best.profit! >= 0) signals.push({ id: "margin_up", tone: "good", line: best.id, value: best.margin!, before: best.marginBefore, unit: "pct", vars: { d: step(best), share: best.share }, series: best.margins, seriesUnit: "pct" });
  const falling = real.filter((l) => l.now > 0 && l.share >= 5 && l.growth !== null && l.growth <= -4).sort((a, b) => a.delta! - b.delta!)[0];
  if (falling) signals.push({ id: "falling", tone: falling.growth! <= -15 ? "bad" : "watch", line: falling.id, value: falling.growth!, unit: "pct", vars: { share: falling.share, now: falling.now }, series: falling.history, seriesUnit: "money" });
  const main = real.find((l) => l.share >= 70 && l.share <= 101);
  if (main && real.length > 1 && pick.k !== "geography") signals.push({ id: "concentrated", tone: "info", line: main.id, value: main.share, before: main.shareBefore, unit: "pct", vars: {}, series: { labels, values: shown.map((f) => (has(f.revenue[main.id]) ? (f.revenue[main.id] / f.total) * 100 : null)) }, seriesUnit: "pct" });
  const china = chinaOf(data, lens);
  if (china) signals.push(china);

  return {
    axis: pick.k, axes: ok.map((x) => x.k), lens, lenses: pick.lenses, yearly: w.yearly, years, from: before.date, to: now.date,
    total: { now: T1, before: T0, growth: g, history: { labels, values: shown.map((f) => f.total) } }, lines, gap, head, lead, lag, shift, engine, signals, recast: now.recast || before.recast, asReported: now.asReported || before.asReported,
  };
}

/** Cuánto vende en China, si lo da por separado y pesa. */
function chinaOf(data: SegmentData, lens: BizLens): BizSignal | null {
  for (const k of ["geography", "segment"] as AxisKey[]) {
    const a = data.axes[k], m = a?.members.find((x) => /china/i.test(x.label) && !/ex|exclud|other than/i.test(x.label));
    if (!a || !m) continue;
    const w = windows(a, lens) ?? windows(a, "ttm");
    if (!w) continue;
    const now = w.all[w.all.length - 1], b = w.all[w.before], v = now.revenue[m.id];
    if (!has(v) || v / now.total < 0.08) continue;
    const shown = w.all.slice(-13), g = grow(v, b.revenue[m.id], w.years), s = (f: Frame) => (has(f.revenue[m.id]) ? (f.revenue[m.id] / f.total) * 100 : null);
    return { id: "china", tone: "info", line: m.id, value: (v / now.total) * 100, before: s(b), unit: "pct", vars: { now: v, ...(g === null ? {} : { g }) }, series: { labels: shown.map((f) => f.date), values: shown.map(s) }, seriesUnit: "pct" };
  }
  return null;
}

// ------------------------------------------------------------------ resultado: cifras propias
export type KpiTone = Tone | "flat";
/** Cómo se lee un cambio: porcentaje de una cantidad, puntos de un ratio, o un crecimiento que ya viene dado. */
export type KpiMode = "level" | "points" | "rate" | "ratio";
export interface KpiSeries { id: string; values: (number | null)[] }
export interface KpiItem {
  id: string; kind: "one" | "group" | "guidance" | "mix"; chart?: KpiChart; key?: string; mode: KpiMode; unit: KpiUnit | "x";
  tone: KpiTone; lower: boolean; value: number | null; before: number | null; change: number | null; changeBefore: number | null;
  record: number | null; // nº de trimestres con dato, si el último es el máximo
  stale: string | null; date: string; labels: string[]; series: KpiSeries[]; rows: KpiItem[]; vars: Record<string, number>;
}
export interface KpiAnalysis { date: string; from: string | null; items: KpiItem[]; good: number; watch: number; stale: boolean }

/** En estas cifras, menos es mejor (bajas de clientes, impagos, siniestros, costes por unidad). */
const LOWER = /churn|(^|_)nco(_|$)|write_off|^efficiency$|operating_ratio|combined|_cr$|^cr_|^mcr$|^mbr$|benefit_ratio|benefit_expense|aisc|unit_cost|refining_cost|refining_opex|cash_opex|casm|ncc_ex|inventory_days|top_customers|^tac$/;
/** Ni bueno ni malo por sí solo: se muestra el cambio sin juzgarlo. */
const NEUTRAL = /capex|employees|headcount|shipping|_cost$|fuel_price|cet1|^inventory$|investment_gains|^capacity$|client_funds$|copper_price|gold_price|^investment$|crpo_share|seller_mix|^mix$|top_customers/;

/** Cantidad frente a precio: dos crecimientos publicados, o las ventas entre lo que vende. */
const MIX: Record<string, { vol: string; price: string[] } | { units: string }> = {
  KO: { vol: "unit_case_growth", price: ["price_mix"] }, PG: { vol: "volume", price: ["price", "mix"] }, CL: { vol: "volume", price: ["price"] }, KMB: { vol: "volume", price: ["price"] },
  HSY: { vol: "volume", price: ["price"] }, KDP: { vol: "vol_mix", price: ["price"] },
  HD: { vol: "comp_transactions", price: ["comp_ticket"] }, LOW: { vol: "comp_transactions", price: ["comp_ticket"] }, WMT: { vol: "us_transactions", price: ["us_ticket"] },
  SBUX: { vol: "transactions", price: ["ticket"] }, META: { vol: "impressions_growth", price: ["price_growth"] }, LLY: { vol: "volume_effect", price: ["price_effect"] },
  HCA: { vol: "same_facility_admissions", price: ["same_facility_rev_per_adm"] }, ODFL: { vol: "lts_per_day", price: ["revenue_per_cwt"] }, CRH: { vol: "aggregates_volume", price: ["aggregates_price"] },
  UBER: { units: "trips" }, ABNB: { units: "nights" }, BKNG: { units: "room_nights" }, DASH: { units: "orders" }, HIMS: { units: "subscribers" }, V: { units: "processed_tx" }, MA: { units: "purchase_tx" },
  CVNA: { units: "retail_units" }, DHI: { units: "closings" }, HOOD: { units: "funded" }, UNP: { units: "carloads" }, LYV: { units: "fans" }, RCL: { units: "passengers" }, TJX: { units: "stores" }, ROST: { units: "stores" }, ORLY: { units: "stores" },
};

export function analyzeKpis(data: KpiData | null | undefined): KpiAnalysis | null {
  if (!data?.points?.length) return null;
  const pts = [...data.points].sort((a, b) => a.date.localeCompare(b.date)), end = pts[pts.length - 1].date;
  const meta = new Map(data.kpis.map((k) => [k.key, k]));
  // Un KPI entre dos trimestres: el mismo de hace un año (340-390 días)
  const yearBefore = (d: string) => pts.findIndex((p) => { const n = days(p.date, d); return n >= 340 && n <= 390; });
  const shown = pts.slice(-13), off = pts.length - shown.length;

  const modeOf = (k: KpiMeta): KpiMode => (/\(pts\)|\(%\)/.test(k.en) || k.unit === "%" ? "rate" : k.unit === "share" ? "points" : /book_to_bill|coverage/.test(k.key) ? "ratio" : "level");
  const one = (id: string, values: (number | null)[], mode: KpiMode, unit: KpiItem["unit"], lower: boolean, neutral: boolean): KpiItem | null => {
    let i = values.length - 1;
    while (i >= 0 && !has(values[i])) i--;
    if (i < 0 || days(pts[i].date, end) > 800) return null;
    const v = values[i]!, j = yearBefore(pts[i].date), b = j >= 0 ? values[j] : null, jj = j >= 0 ? yearBefore(pts[j].date) : -1, bb = jj >= 0 ? values[jj] : null;
    const diff = (x: number | null, y: number | null) => (!has(x) || !has(y) ? null : mode === "level" ? grow(x, y) : x - y);
    const change = diff(v, b), changeBefore = diff(b, bb), known = values.slice(0, i + 1).filter(has);
    // Cuánto tiene que moverse para contar: un 2 % en cantidades; en ratios, 0,1-1 puntos según su tamaño
    const least = mode === "level" ? 2 : mode === "ratio" ? 0.03 : mode === "points" ? Math.min(1, Math.max(0.1, Math.abs(b ?? v) * 0.05)) : 1;
    const sign = mode === "rate" ? (v >= 1 ? 1 : v <= -0.5 ? -1 : 0) : change === null ? (has(b) && b !== v ? Math.sign(v - b) : 0) : change >= least ? 1 : change <= -least ? -1 : 0;
    const strong = mode === "level" ? (change ?? 0) <= -15 || (has(b) && b > 0 && v < 0) : mode === "rate" ? v <= -5 : false;
    const slowing = mode === "rate" && has(b) && v > 0 && b - v >= Math.max(6, b * 0.5);
    const dir = lower ? -sign : sign, none = mode !== "rate" && b === null;
    const tone: KpiTone = none || neutral ? "info" : dir > 0 ? (slowing ? "watch" : "good") : dir < 0 ? (strong && !lower ? "bad" : "watch") : "flat";
    const record = !lower && !neutral && mode !== "rate" && known.length >= 8 && v > 0 && v >= Math.max(...known) && sign > 0 ? known.length : null;
    return {
      id, kind: "one", key: id, mode, unit, tone, lower, value: v, before: b, change, changeBefore, record, stale: days(pts[i].date, end) > 45 ? pts[i].date : null, date: pts[i].date,
      labels: shown.map((p) => p.date), series: [{ id, values: values.slice(off) }], rows: [], vars: {},
    };
  };
  const byKey = (k: string) => { const m = meta.get(k); return m ? one(k, pts.map((p) => p.values[k] ?? null), modeOf(m), m.unit, LOWER.test(k), NEUTRAL.test(k)) : null; };

  const items: KpiItem[] = [], used = new Set<string>();
  const mix = mixOf();
  if (mix) items.push(mix);
  for (const c of data.charts) {
    if (c.derived === "guidance") { const g = guidance(c); if (g) items.push(g); continue; }
    if (c.derived === "take_rate" || c.derived === "per_user_month") {
      const rate = c.derived === "take_rate", vs = pts.map((p) => {
        const a = p.values[rate ? c.keys[0] : "trips"], b = p.values[rate ? c.keys[1] : "mapcs"];
        return has(a) && has(b) && b > 0 ? (rate ? (a / b) * 100 : a / (b * 3)) : null;
      });
      const it = one(c.id, vs, rate ? "points" : "level", rate ? "share" : "x", /tac/.test(c.keys[0]), false);
      if (it) items.push({ ...it, chart: c });
      continue;
    }
    const rows = c.derived === "margins"
      ? (c.series ?? []).map((s) => one(s.key, pts.map((p) => { const r = p.values[s.rev], k = p.values[s.cost]; return has(r) && has(k) && r > 0 ? ((r - k) / r) * 100 : null; }), "points", "share", false, false))
      : c.keys.filter((k) => !used.has(k)).map(byKey);
    const list = rows.filter((r): r is KpiItem => !!r);
    if (!list.length) continue;
    if (!c.derived) c.keys.forEach((k) => used.add(k));
    if (list.length === 1) { items.push({ ...list[0], chart: c.keys.length > 1 || c.derived ? undefined : c }); continue; }
    items.push(group(c, list));
  }

  /** Varias líneas del mismo gráfico (medicamentos, regiones, márgenes): cada una con su cambio y, si se suman, el total. */
  function group(c: KpiChart, rows: KpiItem[]): KpiItem {
    const live = rows.filter((r) => !r.stale), base = live.length ? live : rows, date = base.reduce((a, r) => (r.date > a ? r.date : a), base[0].date);
    let total: KpiItem | null = null;
    if (c.type === "stack") {
      const u = rows[0].unit, declared = c.total && meta.get(c.total);
      total = one(c.id, pts.map((p) => (declared && has(p.values[c.total!]) ? p.values[c.total!] : c.keys.every((k) => has(p.values[k])) ? c.keys.reduce((a, k) => a + p.values[k], 0) : null)), "level", u, false, false);
    }
    const n = (...t: KpiTone[]) => base.filter((r) => t.includes(r.tone)).length, good = n("good"), bad = n("bad", "watch");
    const tone: KpiTone = total ? total.tone : bad && !good ? (n("bad") ? "bad" : "watch") : good && !bad ? "good" : bad > good ? "watch" : good || bad ? "info" : base.every((r) => r.tone === "info") ? "info" : "flat";
    if (rows[0].mode === "level") rows.sort((a, b) => Number(!!a.stale) - Number(!!b.stale) || (b.value ?? 0) - (a.value ?? 0));
    return { ...(total ?? { ...rows[0], value: null, before: null, change: null, changeBefore: null, record: null, series: [] }), id: c.id, key: undefined, kind: "group", chart: c, tone, rows, date, stale: live.length ? null : date };
  }

  /** Lo que ingresó frente a lo que había previsto tres meses antes, y lo que prevé para el siguiente. */
  function guidance(c: KpiChart): KpiItem | null {
    const act = pts.map((p) => p.values[c.keys[0]] ?? null), next = pts.map((p) => p.values[c.keys[1]] ?? null);
    const told = pts.map((p, i) => (i && days(pts[i - 1].date, p.date) < 120 ? next[i - 1] : null));
    const beats = pts.map((_, i) => (has(act[i]) && has(told[i]) && told[i]! > 0 ? (act[i]! / told[i]! - 1) * 100 : null)), done = beats.map((b, i) => ({ b, i })).filter((x): x is { b: number; i: number } => has(x.b));
    if (!done.length) return null;
    const lastDone = done[done.length - 1], recent = done.slice(-8), i = pts.length - 1, vars: Record<string, number> = { beaten: recent.filter((x) => x.b > 0).length, of: recent.length, actual: act[lastDone.i]!, told: told[lastDone.i]! };
    if (has(next[i])) { // el trimestre siguiente, frente al mismo de hace un año
      vars.next = next[i]!;
      const y = pts.findIndex((p) => { const d = days(p.date, pts[i].date); return d >= 255 && d <= 290; });
      if (y >= 0 && has(act[y]) && act[y]! > 0) { vars.nextGrowth = (next[i]! / act[y]! - 1) * 100; const z = yearBefore(pts[i].date); if (has(act[i]) && z >= 0 && has(act[z]) && act[z]! > 0) vars.growth = (act[i]! / act[z]! - 1) * 100; }
    }
    if (days(pts[lastDone.i].date, end) > 400) return null;
    return {
      id: c.id, kind: "guidance", chart: c, mode: "points", unit: "$M", tone: lastDone.b >= 0.5 ? "good" : lastDone.b <= -0.5 ? "watch" : "flat", lower: false, value: lastDone.b, before: null, change: null, changeBefore: null, record: null,
      stale: days(pts[lastDone.i].date, end) > 45 ? pts[lastDone.i].date : null, date: pts[lastDone.i].date, labels: shown.map((p) => p.date), series: [{ id: "guided", values: told.slice(off) }, { id: "actual", values: act.slice(off) }], rows: [], vars,
    };
  }

  /** Crece porque vende más cantidad o porque cobra más. */
  function mixOf(): KpiItem | null {
    const m = MIX[data!.ticker];
    if (!m) return null;
    let vol: (number | null)[], price: (number | null)[];
    const yoy = (f: (p: KpiPoint) => number | null) => pts.map((p) => { const j = yearBefore(p.date), a = f(p), b = j >= 0 ? f(pts[j]) : null; return has(a) && has(b) && b > 0 ? (a / b - 1) * 100 : null; });
    if ("units" in m) {
      const u = (p: KpiPoint) => p.values[m.units] ?? null;
      vol = yoy(u); price = yoy((p) => (has(p.values.revenue) && has(u(p)) && u(p)! > 0 ? p.values.revenue / u(p)! : null));
    } else {
      vol = pts.map((p) => p.values[m.vol] ?? null);
      price = pts.map((p) => { const xs = m.price.map((k) => p.values[k]).filter(has); return xs.length ? xs.reduce((a, b) => a + b, 0) : null; });
      if (!meta.has(m.vol) || !m.price.some((k) => meta.has(k))) return null;
    }
    let i = pts.length - 1;
    while (i >= 0 && !(has(vol[i]) && has(price[i]))) i--;
    if (i < 0 || days(pts[i].date, end) > 200) return null;
    if (!("units" in m)) [m.vol, ...m.price].forEach((k) => used.add(k));
    const v = vol[i]!, p = price[i]!, up = (x: number) => x >= 0.5, down = (x: number) => x <= -0.5;
    const code = up(v) && up(p) ? 0 : up(p) && down(v) ? 1 : up(v) && down(p) ? 2 : down(v) || down(p) ? 3 : 4;
    return {
      id: "mix", kind: "mix", key: "units" in m ? m.units : undefined, mode: "rate", unit: "%", tone: code === 0 ? "good" : code === 1 ? "watch" : code === 2 ? "info" : code === 3 ? "watch" : up(v) ? "good" : up(p) ? "info" : "flat", lower: false,
      value: ((1 + v / 100) * (1 + p / 100) - 1) * 100, before: null, change: null, changeBefore: null, record: null, stale: days(pts[i].date, end) > 45 ? pts[i].date : null, date: pts[i].date,
      labels: shown.map((x) => x.date), series: [{ id: "price", values: price.slice(off) }, { id: "volume", values: vol.slice(off) }], rows: [], vars: { v, p, code, units: "units" in m ? 1 : 0 },
    };
  }

  if (!items.length) return null;
  const rank: Record<KpiTone, number> = { bad: 0, watch: 1, good: 2, info: 3, flat: 4 };
  items.sort((a, b) => Number(!!a.stale) - Number(!!b.stale) || (a.kind === "mix" ? -1 : b.kind === "mix" ? 1 : 0) || rank[a.tone] - rank[b.tone]);
  const live = items.filter((x) => !x.stale), y = yearBefore(end);
  return { date: end, from: y >= 0 ? pts[y].date : null, items, good: live.filter((x) => x.tone === "good").length, watch: live.filter((x) => x.tone === "watch" || x.tone === "bad").length, stale: !live.length };
}
