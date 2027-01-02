import { Loader2 } from "lucide-react";

/** Espera mientras se calcula el valor de una acción o un fondo: "Cargando…" y, si se sabe, por dónde va. */
export default function Loading({ es, detail }: { es: boolean; detail?: string }) {
  return (
    <div className="dv-loading" role="status" aria-busy="true">
      <Loader2 size={22} className="animate-spin" aria-hidden="true" />
      <strong>{es ? "Cargando…" : "Loading…"}</strong>
      {detail && <span aria-hidden="true">{detail}</span>}
    </div>
  );
}
