// RSI de 14 sesiones (Wilder) para el gráfico de precio de Stock Explorer. Siempre sobre cierres diarios,
// sea cual sea el rango: así la última cifra es la misma en 1D, 1M o 5Y y coincide con la de otras páginas.

export type DailyClose = [date: string, close: number]; // "AAAA-MM-DD"

const N = 14;
// El suavizado arrastra la media de las 14 primeras sesiones: hasta la 40.ª la cifra aún depende de dónde empieza la serie
const WARMUP = 40;

interface State { gain: number; loss: number; close: number; n: number }

const step = (s: State, close: number): State => {
  const d = close - s.close, up = Math.max(d, 0), down = Math.max(-d, 0), n = s.n + 1;
  // Las 14 primeras variaciones se promedian; después, media suavizada de Wilder
  const k = Math.min(n, N);
  return { gain: s.gain + (up - s.gain) / k, loss: s.loss + (down - s.loss) / k, close, n };
};

const value = (s: State): number | undefined => {
  if (s.n < WARMUP) return undefined;
  if (s.gain + s.loss === 0) return 50; // precio inmóvil
  return Math.round((1000 * s.gain) / (s.gain + s.loss)) / 10;
};

/** Añade a `closes` las sesiones que le faltan y sí están en `bars` (solo dentro de su periodo). */
export function withMissing(closes: DailyClose[], bars: DailyClose[]): DailyClose[] {
  const have = new Set(closes.map(([d]) => d)), first = closes[0]?.[0] ?? "";
  const extra = bars.filter(([d, c]) => d > first && !have.has(d) && c > 0);
  return extra.length ? [...closes, ...extra].sort((a, b) => (a[0] < b[0] ? -1 : 1)) : closes;
}

/** RSI al cierre de cada sesión, por fecha. */
export function dailyRsi(closes: DailyClose[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!closes.length) return out;
  let s: State = { gain: 0, loss: 0, close: closes[0][1], n: 0 };
  for (let i = 1; i < closes.length; i++) {
    s = step(s, closes[i][1]);
    const v = value(s);
    if (v !== undefined) out.set(closes[i][0], v);
  }
  return out;
}

/** RSI a lo largo de la sesión `day`: el de las sesiones anteriores con cada precio como si fuera el cierre de hoy. */
export function intradayRsi(closes: DailyClose[], day: string, prices: number[]): (number | undefined)[] {
  const before = closes.filter(([d]) => d < day);
  if (!before.length) return prices.map(() => undefined);
  let s: State = { gain: 0, loss: 0, close: before[0][1], n: 0 };
  for (let i = 1; i < before.length; i++) s = step(s, before[i][1]);
  return prices.map((p) => value(step(s, p)));
}

/** Última cifra de cada mes ("AAAA-MM"), para los gráficos de barras mensuales. */
export function monthEndRsi(byDay: Map<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [d, v] of byDay) out.set(d.slice(0, 7), v);
  return out;
}
