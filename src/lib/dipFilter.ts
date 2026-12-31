// Abrir el Stock Screener con el botón Dip puesto, desde fuera de él (buscador Ctrl K, enlaces antiguos #/dipfinder).

export const SCREENER_KEY = "investiando_screener";
export const DIP_EVENT = "investiando:dips";

export function showOnlyDips() {
  try {
    const s = JSON.parse(localStorage.getItem(SCREENER_KEY) || "null") ?? {};
    localStorage.setItem(SCREENER_KEY, JSON.stringify({ ...s, f: { range: {}, list: { signals: ["dip"] } }, sort: { id: "dip", dir: -1 } }));
  } catch {
    // sin almacenamiento: se abre sin el filtro
  }
  window.dispatchEvent(new Event(DIP_EVENT)); // si ya está abierto
}
