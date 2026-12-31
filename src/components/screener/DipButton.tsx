import { TrendingDown, X } from "lucide-react";

/** Deja solo las empresas en dip. Va a la derecha del título; `compact`, en la barra del teléfono. */
export default function DipButton({ on, n, onToggle, es, compact }: { on: boolean; n: number; onToggle: () => void; es: boolean; compact: boolean }) {
  return (
    <button
      type="button" className="dip-btn" aria-pressed={on} data-compact={compact || undefined} onClick={onToggle}
      title={es ? "Un 10 % o más bajo su máximo de 52 semanas y baratas frente a sus múltiplos habituales" : "10% or more below their 52-week high and cheap against their usual multiples"}
    >
      <i aria-hidden="true"><TrendingDown size={compact ? 14 : 18} strokeWidth={2.4} /></i>
      <span><b>Dip</b>{!compact && <small>{on ? (es ? "Viendo solo las que están en dip" : "Showing only those in a dip") : es ? "Más baratas de lo habitual" : "Cheaper than usual"}</small>}</span>
      <em>{n}</em>
      {!compact && <X size={15} strokeWidth={2.4} aria-hidden="true" data-off={!on || undefined} />}
    </button>
  );
}
