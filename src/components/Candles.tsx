import React from "react";

// Velas japonesas para los gráficos de Recharts (Benchmark y Stock Explorer). Cada fila lleva apertura,
// máximo, mínimo y cierre en las claves que se indiquen; la barra se dibuja con dataKey "candleRange"
// ([mínimo, máximo]) y esta forma pinta la mecha y el cuerpo.

export type CandleKeys = { o: string; h: string; l: string; c: string };

/** Forma de una vela: la barra trae el rango [mínimo, máximo] en píxeles (y, height). */
export function CandleShape(props: any) {
  const { x, y, width, height, payload, light, keys } = props;
  const k: CandleKeys = keys;
  const o = payload?.[k.o], c = payload?.[k.c], h = payload?.[k.h], l = payload?.[k.l];
  if (![o, c, h, l].every((v) => typeof v === "number" && isFinite(v)) || !isFinite(y) || !isFinite(height)) return null;
  const top = Math.min(y, y + height), bottom = Math.max(y, y + height);
  const span = h - l;
  const yOf = (v: number) => (span > 0 ? top + ((h - v) / span) * (bottom - top) : top);
  const up = c >= o;
  const color = up ? (light ? "#0e8a5f" : "#10b981") : (light ? "#d0453d" : "#f43f5e");
  const cx = x + width / 2;
  const bw = Math.max(1.5, Math.min(width, 12));
  const bTop = yOf(Math.max(o, c)), bBot = yOf(Math.min(o, c));
  return (
    <g>
      <line x1={cx} x2={cx} y1={top} y2={bottom} stroke={color} strokeWidth={1} />
      <rect x={cx - bw / 2} y={bTop} width={bw} height={Math.max(1, bBot - bTop)} fill={color} rx={bw > 4 ? 1 : 0} />
    </g>
  );
}

/**
 * Prepara las filas para dibujar velas: añade `candleRange` y, con más de `maxBars` barras diarias o
 * mensuales, las agrupa (diarias → semanales desde el lunes, mensuales → trimestrales): apertura de la
 * primera, máximo y mínimo del grupo, cierre y demás campos de la última, y `from` = primera fecha.
 * Las barras intradía (fecha con hora) no se agrupan. Los campos de `sumKeys` (volumen) se suman.
 */
export function toCandleRows<T extends { date: string }>(rows: T[], keys: CandleKeys, monthly: boolean, maxBars = 90, sumKeys: string[] = []): (T & { candleRange: [number, number] | null; from?: string })[] {
  const withRange = (p: any) => ({
    ...p,
    candleRange: typeof p[keys.l] === "number" && typeof p[keys.h] === "number" && typeof p[keys.c] === "number" ? [p[keys.l], p[keys.h]] : null,
  });
  if (rows.length <= maxBars || rows[0]?.date?.includes("T")) return rows.map(withRange);
  const keyOf = (date: string) => {
    const d = new Date(date + "T00:00:00Z");
    if (monthly) return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3)}`;
    const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000);
    return monday.toISOString().slice(0, 10);
  };
  const groups: T[][] = [];
  let lastKey = "";
  for (const p of rows) {
    const k = keyOf(p.date);
    if (k !== lastKey) { groups.push([]); lastKey = k; }
    groups[groups.length - 1].push(p);
  }
  return groups.map((g) => {
    const first: any = g[0], last: any = g[g.length - 1];
    const nums = (key: string) => g.map((p: any) => p[key]).filter((v): v is number => typeof v === "number");
    const highs = nums(keys.h), lows = nums(keys.l);
    // Campos que se suman en el grupo (volumen y su media): solo si todas las barras los tienen
    const sums: Record<string, number | undefined> = {};
    for (const k of sumKeys) {
      const v = nums(k);
      sums[k] = v.length === g.length ? v.reduce((a, b) => a + b, 0) : undefined;
    }
    return withRange({
      ...last,
      ...sums,
      from: first.date,
      [keys.o]: first[keys.o],
      [keys.h]: highs.length ? Math.max(...highs) : undefined,
      [keys.l]: lows.length ? Math.min(...lows) : undefined,
    });
  });
}

/** Línea / Velas, recordado en el navegador con la clave indicada. */
export function useChartMode(storageKey: string) {
  const [mode, setMode] = React.useState<"line" | "candles">(() => {
    try { return localStorage.getItem(storageKey) === "candles" ? "candles" : "line"; } catch { return "line"; }
  });
  const change = (m: "line" | "candles") => {
    setMode(m);
    try { localStorage.setItem(storageKey, m); } catch { /* sin almacenamiento */ }
  };
  return [mode, change] as const;
}
