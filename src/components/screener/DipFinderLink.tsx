import { ArrowRight, TrendingDown } from "lucide-react";

/** Acceso al Dip Finder desde la cabecera del Stock Screener. `compact`: en la barra del teléfono. */
export default function DipFinderLink({ onClick, language, compact }: { onClick: () => void; language: "EN" | "ES"; compact?: boolean }) {
  return (
    <button type="button" className="dip-link" data-compact={compact || undefined} onClick={onClick}>
      <i aria-hidden="true"><TrendingDown size={compact ? 14 : 18} strokeWidth={2.4} /></i>
      <span><b>Dip Finder</b>{!compact && <small>{language === "ES" ? "Buenas empresas más baratas de lo habitual" : "Good companies cheaper than usual"}</small>}</span>
      {!compact && <ArrowRight size={16} strokeWidth={2.2} aria-hidden="true" />}
    </button>
  );
}
