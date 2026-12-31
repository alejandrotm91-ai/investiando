import { useEffect, useRef } from "react";
import type { SidebarTabType, TabType } from "../types";
import { showOnlyDips } from "./dipFilter";

// Navegación de la app en el historial del navegador: el gesto o botón "atrás" vuelve a la pantalla
// anterior (antes salía de la app) y al recargar se sigue donde se estaba. La pantalla va en el # de la
// dirección (#/market, #/portfolio/holdings, #/investor/buffett, #/stock/NVDA…).

export interface AppPlace {
  tab: SidebarTabType;
  portfolio: string; // "user", "superinvestors" o la clave de un superinversor
  view: TabType;
  ticker: string;
}

const SIMPLE: SidebarTabType[] = ["market", "screener", "watchlist", "earnings", "support", "account"];
const VIEWS: TabType[] = ["summary", "holdings", "whatif", "analysis", "aireport"];

export function placeToHash(p: AppPlace): string {
  if (p.tab === "stocks") return `#/stock/${encodeURIComponent(p.ticker)}`;
  if (p.tab !== "portfolios") return `#/${p.tab}`;
  const view = p.view === "summary" ? "" : `/${p.view}`;
  if (p.portfolio === "superinvestors") return "#/investors";
  return p.portfolio === "user" ? `#/portfolio${view}` : `#/investor/${encodeURIComponent(p.portfolio)}${view}`;
}

export function placeFromHash(hash: string): Partial<AppPlace> | null {
  const [a, b, c] = hash.replace(/^#\/?/, "").split("/").map((s) => { try { return decodeURIComponent(s); } catch { return ""; } });
  const view = (v?: string) => (VIEWS.includes(v as TabType) ? (v as TabType) : "summary");
  if (SIMPLE.includes(a as SidebarTabType)) return { tab: a as SidebarTabType };
  if (a === "dipfinder") { showOnlyDips(); return { tab: "screener" }; } // enlace de cuando era una pantalla aparte
  if (a === "stock" && /^[A-Z0-9^][A-Z0-9.^=-]{0,14}$/i.test(b || "")) return { tab: "stocks", ticker: b.toUpperCase() };
  if (a === "portfolio") return { tab: "portfolios", portfolio: "user", view: view(b) };
  if (a === "investors") return { tab: "portfolios", portfolio: "superinvestors", view: "summary" };
  if (a === "investor" && b) return { tab: "portfolios", portfolio: b, view: view(c) };
  return null;
}

const desktop = () => window.matchMedia("(min-width: 1024px)").matches;
const scrollBox = () => (desktop() ? document.getElementById("main-content-scroll-container") : null);
const getY = () => scrollBox()?.scrollTop ?? window.scrollY;
export const scrollAppTo = (top: number, smooth = false) => (scrollBox() ?? window).scrollTo({ top, behavior: smooth ? "smooth" : "auto" });

/** Refleja la pantalla actual en el historial y vuelve a ella (con su desplazamiento) al ir atrás. */
export function useAppHistory(active: boolean, place: AppPlace, apply: (p: Partial<AppPlace>) => void) {
  const hash = placeToHash(place);
  const current = useRef<string | null>(null); // dirección de la última entrada escrita o restaurada
  const pushedAt = useRef(0);
  const y = useRef(0);
  const saved = useRef(new Map<string, number>());
  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    if (!active) return;
    try {
      history.scrollRestoration = "manual";
    } catch {
      // navegador antiguo
    }
    const onScroll = () => { y.current = getY(); };
    const onPop = () => {
      const p = placeFromHash(location.hash);
      if (!p) return;
      const target = location.hash;
      if (target === current.current) return; // solo se cerró una hoja
      if (current.current) saved.current.set(current.current, y.current);
      current.current = target;
      applyRef.current(p);
      const top = saved.current.get(target) ?? 0;
      requestAnimationFrame(() => scrollAppTo(top));
      if (top) [150, 500].forEach((ms) => setTimeout(() => location.hash === target && Math.abs(getY() - top) > 4 && scrollAppTo(top), ms));
    };
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true } as EventListenerOptions);
      window.removeEventListener("popstate", onPop);
    };
  }, [active]);

  useEffect(() => {
    if (!active || current.current === hash) return;
    const first = current.current === null;
    if (!first) saved.current.set(current.current!, y.current);
    current.current = hash;
    // Un cambio encadenado (la vista que se ajusta sola) o hecho desde una hoja abierta no añade otra entrada
    const replace = first || Date.now() - pushedAt.current < 250 || history.state?.sheet;
    history[replace ? "replaceState" : "pushState"]({ app: 1 }, "", hash);
    pushedAt.current = Date.now();
    if (!first) scrollAppTo(0);
  }, [active, hash]);
}
