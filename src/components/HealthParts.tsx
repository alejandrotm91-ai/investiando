import React from "react";
import { AlertTriangle } from "lucide-react";
import { DEBT_CAP, type DebtBrake, type Factor, type ScoredRow } from "../utils/engine";
import { scoreBadgeClass, scoreBand, scoreHex, scoreStyle, scoreTextClass } from "../utils/scoreScale";
import { ScoreRing } from "./mobile/Lists";
import type { ExplainTarget } from "./ScoreExplain";

// Piezas del score de salud que comparten Holdings, Watchlist, Simulation y Stock Explorer.

type Lang = "EN" | "ES" | string;

export const factorName = (f: Factor, language: Lang): string =>
  ({ quality: ["Calidad", "Quality"], stability: ["Estabilidad", "Stability"], growth: ["Crecimiento", "Growth"], valuation: ["Valoración", "Valuation"] })[f][language === "ES" ? 0 : 1];

/** La nota de un factor en una palabra (la valoración habla de precio, no de salud). */
export function factorWord(f: Factor | "health", v: number | null | undefined, language: Lang): string {
  if (typeof v !== "number") return "—";
  const es = language === "ES";
  if (f !== "valuation") return scoreStyle(v)[es ? "ES" : "EN"];
  return { strong: es ? "Barata" : "Cheap", solid: es ? "Razonable" : "Fair", watch: es ? "Exigente" : "Pricey", weak: es ? "Cara" : "Expensive" }[scoreBand(v)];
}

interface MetricLabel { key: string; label: string; suffix?: string }

/** Métricas de cada factor, en el orden de su peso. En bancos y aseguradoras algunas cambian de significado. */
export function factorMetrics(factor: Factor, language: Lang, raw?: any): MetricLabel[] {
  const es = language === "ES";
  const fin = !!raw?.balanceSheetFin;
  switch (factor) {
    case "growth":
      return [
        { key: "eps_cagr", label: es ? "BPA, anual a 3 años" : "EPS, 3-yr annual", suffix: "%" },
        { key: "revenue_cagr", label: es ? "Ventas, anual a 3 años" : "Revenue, 3-yr annual", suffix: "%" },
        ...(fin ? [] : [{ key: "fcf_cagr", label: es ? "Flujo libre, 3 años" : "Free cash flow, 3-yr", suffix: "%" }]),
      ];
    case "quality":
      return fin
        ? [
            { key: "roic", label: "ROE", suffix: "%" },
            { key: "operating_margin", label: es ? "Margen antes de imp." : "Pre-tax margin", suffix: "%" },
          ]
        : [
            { key: "roic", label: "ROIC", suffix: "%" },
            { key: "operating_margin", label: es ? "Margen operativo" : "Operating margin", suffix: "%" },
            { key: "fcf_margin", label: es ? "Margen de flujo libre" : "FCF margin", suffix: "%" },
            { key: "gross_margin", label: es ? "Margen bruto" : "Gross margin", suffix: "%" },
          ];
    case "stability":
      return [
        { key: "beta", label: "Beta" },
        { key: "rev_downside", label: es ? "Caídas de ventas" : "Revenue declines", suffix: "%" },
        { key: "margin_downside", label: es ? "Caídas de margen" : "Margin declines", suffix: "%" },
        ...(fin ? [] : [
          { key: "interest_cov", label: es ? "Cobertura intereses" : "Interest coverage", suffix: "x" },
          { key: "netDebtEbitda", label: es ? "Deuda neta/EBITDA" : "Net debt/EBITDA", suffix: "x" },
        ]),
      ];
    default:
      return [
        { key: "trailing_pe", label: es ? "PER" : "Trailing P/E", suffix: "x" },
        { key: "forward_pe", label: es ? "PER previsto" : "Forward P/E", suffix: "x" },
        ...(fin ? [] : [
          { key: "ev_ebitda", label: "EV/EBITDA", suffix: "x" },
          { key: "fcf_yield", label: es ? "Rent. flujo libre" : "FCF yield", suffix: "%" },
        ]),
      ];
  }
}

const metricText = (raw: any, m: MetricLabel, es: boolean): string => {
  const v = raw[m.key];
  if (typeof v === "number") return m.key === "interest_cov" && v >= 100 ? "> 100x" : `${v.toFixed(1)}${m.suffix || ""}`;
  // Sin cifra porque hay pérdidas: puntúa como la peor de su grupo
  return raw.worst?.includes(m.key) ? (es ? "pérdidas" : "losses") : "—";
};

export const HealthMetricsTooltip = ({
  title,
  factor,
  raw,
  language,
  placement = "top",
  align = "center",
  hint,
}: {
  title: string;
  factor: Factor;
  raw?: any;
  language: Lang;
  placement?: "top" | "bottom";
  // "right": anclado al borde derecho de la celda (columnas junto al borde de la tabla, para no desbordarla)
  align?: "center" | "right";
  /** Línea final: qué pasa al hacer clic */
  hint?: string;
}) => {
  if (!raw) return null;
  const isBottom = placement === "bottom";
  const es = language === "ES";
  return (
    <div className={`health-metrics-tooltip absolute z-[100] invisible group-hover:visible opacity-0 group-hover:opacity-100 transition-all duration-200 ${align === "right" ? "right-0" : "left-1/2 -translate-x-1/2"} w-52 border rounded-xl p-3 text-left pointer-events-none ${
      isBottom ? "top-full mt-2" : "bottom-full mb-2"
    }`}>
      <div className="tooltip-title text-[10px] font-bold uppercase mb-2 border-b pb-1.5">
        {title}
        {factor === "valuation" && <span className="font-normal normal-case"> · {es ? "no cuenta en la salud" : "not in the health score"}</span>}
      </div>
      <div className="space-y-1.5">
        {factorMetrics(factor, language, raw).map((m) => (
          <div key={m.key} className="flex justify-between items-center gap-2">
            <span className="tooltip-label text-[10px] truncate">{m.label}</span>
            <span className="tooltip-val text-[10px] font-mono font-bold shrink-0">{metricText(raw, m, es)}</span>
          </div>
        ))}
      </div>
      {hint && <div className="tooltip-label text-[10px] mt-2">{hint}</div>}
      <div className={`absolute ${align === "right" ? "right-6" : "left-1/2 -translate-x-1/2"} border-[5px] border-transparent ${
        isBottom ? "arrow-top bottom-full -mb-[1px]" : "arrow-bottom top-full -mt-[1px]"
      }`} />
    </div>
  );
};

/** Orden de las notas en tablas y tarjetas; la valoración va la última porque no cuenta en la salud. */
export const HEALTH_COLUMNS: Factor[] = ["growth", "quality", "stability", "valuation"];

type Explain = (t: ExplainTarget) => void;
const whyLabel = (what: string, v: number, es: boolean) => (es ? `${what} ${Math.round(v)}: ver por qué` : `${what} ${Math.round(v)}: see why`);

/** Aviso sobre las listas del teléfono en modo Salud. */
export const tapHint = (language: Lang) => (language === "ES" ? "Toca una acción para ver por qué tiene esa nota." : "Tap a stock to see why it scores what it does.");

/** Celda (tabla) o casilla (tarjeta) con la nota de un factor; al pulsarla se abre su explicación. */
export function FactorCell({ factor, row, language, placement, onExplain, className = "", as: Tag = "td" }: {
  factor: Factor;
  row?: ScoredRow;
  language: Lang;
  placement: "top" | "bottom";
  onExplain: Explain;
  className?: string;
  as?: "td" | "div";
  key?: React.Key;
}) {
  const es = language === "ES";
  const v = row?.factors[factor] ?? null;
  const name = factorName(factor, language);
  const card = Tag === "div";
  const num = <span className={`text-xs font-bold ${scoreTextClass(v)}`}>{v === null ? "—" : v.toFixed(0)}</span>;
  if (!row || v === null)
    return <Tag className={`${className} text-center`}>{card && <p className="text-[10px] text-slate-500 font-semibold">{name}</p>}{num}</Tag>;
  return (
    // El clic vale en toda la celda; sin parar aquí, abriría la ficha de la posición
    <Tag className={`${className} text-center group relative cursor-pointer`} onClick={(e: React.MouseEvent) => { e.stopPropagation(); onExplain(factor); }}>
      <HealthMetricsTooltip title={name} align={factor === "valuation" ? "right" : "center"} factor={factor} raw={row.raw} language={language} placement={placement} hint={es ? "Clic para ver por qué" : "Click to see why"} />
      <button type="button" className="sx-cell" aria-label={whyLabel(name, v, es)}>
        {card && <span className="text-[10px] text-slate-500 font-semibold">{name}</span>}
        {num}
        {!card && (
          <span className="block w-9 xl:w-12 h-1 bg-slate-950 rounded-full overflow-hidden mt-1">
            <span className="block h-full rounded-full" style={{ width: `${v}%`, backgroundColor: scoreHex(v) }} />
          </span>
        )}
      </button>
    </Tag>
  );
}

/** Nota de salud en su etiqueta de color; al pulsarla se abre la explicación. */
export function ScoreBadge({ row, language, onExplain, className }: { row?: ScoredRow; language: Lang; onExplain: Explain; className: string }) {
  const v = row?.scores.balanced ?? null;
  const cls = `${className} ${scoreBadgeClass(v)}`;
  if (v === null) return <span className={cls}>—</span>;
  const label = whyLabel(language === "ES" ? "Salud" : "Health", v, language === "ES");
  return (
    <button type="button" className={`${cls} sx-badge`} aria-label={label} title={language === "ES" ? "Ver por qué" : "See why"} onClick={(e) => { e.stopPropagation(); onExplain("health"); }}>
      {v.toFixed(0)}
    </button>
  );
}

/** Anillo de la ficha de una posición, con "¿Por qué?" debajo. */
export function ScoreWhy({ score, size, language, onClick }: { score: number; size: number; language: Lang; onClick?: () => void }) {
  if (!onClick) return <ScoreRing score={score} size={size} />;
  const es = language === "ES";
  return (
    <button type="button" className="sx-ring" onClick={onClick} aria-label={whyLabel(es ? "Salud" : "Health", score, es)}>
      <ScoreRing score={score} size={size} />
      <span>{es ? "¿Por qué?" : "Why?"}</span>
    </button>
  );
}

/** Motivo del freno por deuda, en una frase. */
export function debtBrakeText(b: DebtBrake, language: Lang): string {
  const es = language === "ES";
  const parts = [
    b.netDebtEbitda !== null &&
      (es ? `deuda neta de ${b.netDebtEbitda.toFixed(1)}× EBITDA (límite ${b.limits.leverage}×)` : `net debt is ${b.netDebtEbitda.toFixed(1)}× EBITDA (limit ${b.limits.leverage}×)`),
    b.interestCov !== null &&
      (b.interestCov <= 0
        ? es ? "el beneficio operativo no cubre los intereses" : "operating profit does not cover interest"
        : es ? `el beneficio cubre los intereses solo ${b.interestCov.toFixed(1)}× (mínimo ${b.limits.coverage}×)` : `profit covers interest only ${b.interestCov.toFixed(1)}× (minimum ${b.limits.coverage}×)`),
  ].filter(Boolean);
  return es
    ? `Deuda alta: ${parts.join(" y ")}. La salud no puede pasar de ${DEBT_CAP}.`
    : `High debt: ${parts.join(" and ")}. Health cannot go above ${DEBT_CAP}.`;
}

/** Aviso de deuda alta junto al score. */
export function DebtBrakeMark({ brake, language, size = 12 }: { brake?: DebtBrake | null; language: Lang; size?: number }) {
  if (!brake) return null;
  const text = debtBrakeText(brake, language);
  return (
    <span className="debt-mark inline-flex align-middle ml-1 text-amber-400 cursor-help" title={text} role="img" aria-label={text}>
      <AlertTriangle size={size} aria-hidden />
    </span>
  );
}
