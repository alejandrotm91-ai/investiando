// Divergencias entre precio y RSI (Stock Explorer): dos caídas a un precio parecido o más bajo en las que el
// RSI no baja tanto (alcista), o dos subidas en las que el RSI no sube tanto (bajista). Es una lectura del
// gráfico, no una señal: en 10 años y 300 empresas no se adelantó al precio (AGENTS.md §17).

export interface DivBar { date: string; close: number; volume?: number }

export interface Divergence {
  type: "bull" | "bear";
  from: string; to: string; // sesiones de los dos suelos (o techos)
  c1: number; c2: number; // cierres
  r1: number; r2: number; // RSI
  /** Volumen medio de 3 sesiones alrededor del segundo ÷ el del primero. */
  vol?: number;
  confirmed: string; // sesión en la que se confirma: 5 después
  /** Primera sesión posterior que cierra por debajo del segundo suelo (por encima del segundo techo). */
  broken?: string;
}

const W = 5; // un suelo es el cierre más bajo de las 5 sesiones de antes y las 5 de después
const MIN_GAP = 10, MAX_GAP = 60; // sesiones entre los dos
const SIMILAR = 0.02; // el segundo puede quedar hasta un 2 % por encima del primero
const MAX_DROP = 0.2; // más allá ya no son dos caídas comparables
const RSI_DIFF = 3;
const WEAK = 40; // la primera caída tuvo que ser de verdad (RSI ≤ 40; ≥ 60 en los techos)

/** Pares de suelos (o techos) comparables, con divergencia o sin ella. `bars` = solo sesiones terminadas. */
export function comparePivots(bars: DivBar[], rsi: Map<string, number>, type: "bull" | "bear"): { i: number; j: number; diverges: boolean | null }[] {
  const sign = type === "bull" ? 1 : -1, n = bars.length;
  const s = bars.map((b) => sign * b.close), r = bars.map((b) => rsi.get(b.date));
  // En los techos se mira 100 − RSI: así las dos búsquedas son la misma
  const weak = (k: number) => (type === "bull" ? r[k]! : 100 - r[k]!);
  const pivots: number[] = [];
  const out: { i: number; j: number; diverges: boolean | null }[] = [];
  for (let j = W; j < n - W; j++) {
    if (r[j] === undefined) continue;
    let low = true;
    for (let k = j - W; k <= j + W && low; k++) if (s[k] < s[j] || (k < j && s[k] === s[j])) low = false;
    if (!low) continue;
    // Se compara con el peor cierre de los suelos anteriores de las últimas 60 sesiones
    let i = -1;
    for (const p of pivots) if (j - p >= MIN_GAP && j - p <= MAX_GAP && (i < 0 || s[p] < s[i])) i = p;
    pivots.push(j);
    if (i < 0 || weak(i) > WEAK) continue;
    const drop = type === "bull" ? bars[j].close / bars[i].close - 1 : bars[i].close / bars[j].close - 1;
    if (drop > SIMILAR || drop < -MAX_DROP) continue;
    const gain = weak(j) - weak(i);
    out.push({ i, j, diverges: gain >= RSI_DIFF ? true : gain <= 0 ? false : null });
  }
  return out;
}

export function findDivergences(bars: DivBar[], rsi: Map<string, number>): Divergence[] {
  const vol = (k: number) => {
    const v = [bars[k - 1], bars[k], bars[k + 1]].map((b) => b?.volume).filter((x): x is number => typeof x === "number" && x > 0);
    return v.length === 3 ? (v[0] + v[1] + v[2]) / 3 : undefined;
  };
  const out: Divergence[] = [];
  for (const type of ["bull", "bear"] as const) {
    const found = comparePivots(bars, rsi, type).filter((p) => p.diverges);
    // Varios seguidos contra el mismo primer suelo son la misma divergencia: vale el último
    for (const { i, j } of found.filter((p, k) => found[k + 1]?.i !== p.i)) {
      const a = bars[i], b = bars[j], v1 = vol(i), v2 = vol(j);
      const broken = bars.slice(j + W + 1).find((x) => (type === "bull" ? x.close < b.close : x.close > b.close));
      out.push({
        type, from: a.date, to: b.date, c1: a.close, c2: b.close, r1: rsi.get(a.date)!, r2: rsi.get(b.date)!,
        vol: v1 && v2 ? Math.round((100 * v2) / v1) / 100 : undefined,
        confirmed: bars[j + W].date, broken: broken?.date,
      });
    }
  }
  return out.sort((x, y) => (x.to < y.to ? -1 : 1));
}
