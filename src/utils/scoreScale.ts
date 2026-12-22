// Escala única del score de salud y de sus factores (0-100): cortes, colores, nota y texto. Todas las
// vistas (Holdings, Stock Explorer, Watchlist, Simulation, Summary, superinversores, móvil) la usan.

export type ScoreBand = "strong" | "solid" | "watch" | "weak";
export type ScoreGrade = "A" | "B" | "C" | "D";

export const BAND_CUTS = { strong: 65, solid: 50, watch: 35 } as const;

/** Banda del score tal como se muestra (redondeado: un 64,6 se ve como 65 y va en verde). */
export function scoreBand(score: number): ScoreBand {
  const s = Math.round(score);
  return s >= BAND_CUTS.strong ? "strong" : s >= BAND_CUTS.solid ? "solid" : s >= BAND_CUTS.watch ? "watch" : "weak";
}

const STYLE: Record<ScoreBand, { text: string; bg: string; border: string; hex: string; grade: ScoreGrade; EN: string; ES: string }> = {
  strong: { text: "text-emerald-400", bg: "bg-emerald-500/10", border: "border-emerald-500/20", hex: "#34d399", grade: "A", EN: "Strong", ES: "Fuerte" },
  solid: { text: "text-blue-400", bg: "bg-blue-500/10", border: "border-blue-500/20", hex: "#60a5fa", grade: "B", EN: "Solid", ES: "Bien" },
  watch: { text: "text-amber-400", bg: "bg-amber-500/10", border: "border-amber-500/20", hex: "#fbbf24", grade: "C", EN: "Watch", ES: "Vigilar" },
  weak: { text: "text-rose-400", bg: "bg-rose-500/10", border: "border-rose-500/20", hex: "#f87171", grade: "D", EN: "Weak", ES: "Débil" },
};

export const scoreStyle = (score: number) => STYLE[scoreBand(score)];

type MaybeScore = number | null | undefined;
const has = (s: MaybeScore): s is number => typeof s === "number" && Number.isFinite(s);

export const scoreTextClass = (s: MaybeScore): string => (has(s) ? scoreStyle(s).text : "text-slate-500");
export const scoreHex = (s: MaybeScore): string => (has(s) ? scoreStyle(s).hex : "#64748b");
export const scoreBadgeClass = (s: MaybeScore): string => {
  if (!has(s)) return "bg-slate-900 text-slate-500 border-slate-800";
  const c = scoreStyle(s);
  return `score-pill ${c.bg} ${c.text} ${c.border}`;
};
/** Color del anillo del móvil (data-tone de .mr-ring). */
export const scoreTone = (s: MaybeScore): string => (has(s) ? scoreBand(s) : "flat");
