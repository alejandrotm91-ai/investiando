// Cuándo un crecimiento en % no se puede leer: hace un año había pérdidas o casi nada de beneficio, o un
// trimestre de pérdidas puntual hundía la cifra de 12 meses. Kroger (nov. 2026): de −2,02 a 1,11 $ da "+155 %";
// sin partidas puntuales creció un 17 %. Reglas en AGENTS.md §14. Cálculo puro, sin textos: están en
// src/components/dip/growthText.ts.

export type GrowthKind =
  | "to_profit" // de pérdidas a beneficios
  | "less_loss"
  | "more_loss"
  | "to_loss" // de beneficios a pérdidas
  | "low_base" // hace un año casi no ganaba nada, frente a lo normal en la empresa
  | "one_loss" // 12 meses: un trimestre de pérdidas puntual en el año de comparación
  | "jump"; // se puede comparar, pero sube mucho más que las ventas: puede haber una partida puntual

export interface GrowthNote {
  k: GrowthKind;
  a: number; // hace un año
  b: number; // ahora
  n?: number; // one_loss: el año anterior si ese trimestre hubiera sido como los otros tres
}
export interface GrowthNotes { epsQ?: GrowthNote; niQ?: GrowthNote; epsTtm?: GrowthNote; fcfTtm?: GrowthNote }

const LOW_BASE = 0.3; // parte del trimestre normal por debajo de la cual la base es "casi nada"
const JUMP_SALES = 0.2;
const DAY = 864e5;

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Si no hay porcentaje que dar: con `jump` sí lo hay, pero con aviso; con `to_loss` es una caída de más del 100 %. */
export const noPercent = (g?: GrowthNote | null): boolean => !!g && g.k !== "jump";

/** `usual`: cifra normal de la empresa para un periodo así; `sales`: crecimiento de sus ventas (fracción). */
export function growthNote(now?: number, before?: number, usual?: number, sales?: number): GrowthNote | undefined {
  if (now === undefined || before === undefined || now === before) return undefined;
  const note = (k: GrowthKind): GrowthNote => ({ k, a: before, b: now });
  if (before <= 0) return note(now > 0 ? "to_profit" : now > before ? "less_loss" : "more_loss");
  if (now < 0) return note("to_loss");
  if (now <= before * 2) return undefined;
  if (usual !== undefined && before < usual * LOW_BASE) return note("low_base");
  return sales !== undefined && sales < JUMP_SALES ? note("jump") : undefined;
}

type Q = { d: string; eps: number };
const at = (q: Q) => Date.parse(q.d);
const yearBefore = (qs: Q[], i: number) => qs.slice(0, Math.max(0, i)).find((q) => Math.abs(at(qs[i]) - at(q) - 365 * DAY) < 45 * DAY);

/** BPA de un trimestre (`back` = 0, el último) frente al del año anterior. `qs`: del más antiguo al más reciente. */
export function epsQuarterNote(qs: Q[], back = 0, sales?: number): GrowthNote | undefined {
  const i = qs.length - 1 - back;
  const ya = i > 0 ? yearBefore(qs, i) : undefined;
  if (!ya) return undefined;
  const others = qs.filter((q) => q !== ya).map((q) => Math.abs(q.eps));
  return growthNote(qs[i].eps, ya.eps, others.length >= 4 ? median(others) : undefined, sales);
}

/** BPA de 12 meses frente a los 12 anteriores: necesita ocho trimestres seguidos. */
export function epsYearNote(qs: Q[], sales?: number): GrowthNote | undefined {
  if (qs.length !== 8) return undefined;
  const span = (at(qs[7]) - at(qs[0])) / DAY;
  if (span < 600 || span > 680) return undefined;
  const sum = (a: Q[]) => a.reduce((s, q) => s + q.eps, 0);
  const prev = qs.slice(0, 4), a = sum(prev), b = sum(qs.slice(4));
  // Una sola pérdida, grande y que no se repite en el mismo trimestre de este año (si no, es de temporada)
  const bad = prev.findIndex((q) => q.eps < 0);
  const rest = prev.filter((_, i) => i !== bad);
  const typical = bad >= 0 && rest.every((q) => q.eps > 0) ? sum(rest) / 3 : 0;
  if (b > 0 && typical > 0 && -prev[bad].eps >= typical / 2 && qs[bad + 4].eps > 0)
    return { k: "one_loss", a, b, n: typical * 4 };
  return growthNote(b, a, median(qs.map((q) => Math.abs(q.eps))) * 4, sales);
}
