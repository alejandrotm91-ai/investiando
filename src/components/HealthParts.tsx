import React from "react";
import { AlertTriangle } from "lucide-react";
import { DEBT_CAP, type DebtBrake, type Factor } from "../utils/engine";
import { scoreBand, scoreStyle } from "../utils/scoreScale";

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
}: {
  title: string;
  factor: Factor;
  raw?: any;
  language: Lang;
  placement?: "top" | "bottom";
  // "right": anclado al borde derecho de la celda (columnas junto al borde de la tabla, para no desbordarla)
  align?: "center" | "right";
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
      <div className={`absolute ${align === "right" ? "right-6" : "left-1/2 -translate-x-1/2"} border-[5px] border-transparent ${
        isBottom ? "arrow-top bottom-full -mb-[1px]" : "arrow-bottom top-full -mt-[1px]"
      }`} />
    </div>
  );
};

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
