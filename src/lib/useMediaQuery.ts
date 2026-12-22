import { useSyncExternalStore } from "react";

const lists = new Map<string, MediaQueryList>();
const list = (q: string) => {
  if (!lists.has(q)) lists.set(q, window.matchMedia(q));
  return lists.get(q)!;
};

/** ¿Se cumple la consulta de medios? Se actualiza sola al girar el móvil o cambiar el tamaño de la ventana. */
export function useMediaQuery(q: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = list(q);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => list(q).matches,
    () => false
  );
}

/** Sin barra lateral (móvil y tableta en vertical): cabecera compacta y barra de pestañas abajo. */
export const useAppShell = () => useMediaQuery("(max-width: 1023px)");
/** Pantalla de teléfono: listas en lugar de tablas. */
export const usePhone = () => useMediaQuery("(max-width: 767px)");
