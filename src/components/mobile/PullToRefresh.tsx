import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, RefreshCw, WifiOff } from "lucide-react";
import { hasNewVersion, refreshApp } from "../../lib/appRefresh";

// Deslizar hacia abajo desde el principio de la página para actualizar. Es propio porque la app instalada
// en iPhone no trae el gesto y el del navegador recarga la página entera. Actualiza los datos de la
// pantalla y, si hay una versión nueva publicada, recarga la app. Estilos en src/mobile.css (.ptr).

const TRIGGER = 64; // px que baja el indicador para que se actualice al soltar
const REACH = 118; // hasta dónde llega por mucho que se arrastre
const LIMIT = 20_000; // sin respuesta en este tiempo se da por fallido
const SLOP = 10; // movimiento mínimo antes de decidir si el gesto es vertical
const damp = (dy: number) => REACH * (1 - Math.exp(-dy / 150));

/** El gesto no es de la página: ventana, hoja o barra fija encima, control deslizante o lista propia ya desplazada. */
function ownsTouch(target: EventTarget | null): boolean {
  let el = target instanceof Element ? target : null;
  if (el?.closest('input[type="range"], textarea, select')) return true;
  for (; el && el !== document.body; el = el.parentElement) {
    if (el.scrollTop > 0 || getComputedStyle(el).position === "fixed") return true;
  }
  return false;
}

export default function PullToRefresh({ language }: { language: "EN" | "ES" }) {
  const es = language === "ES";
  const box = useRef<HTMLDivElement>(null);
  const icon = useRef<HTMLSpanElement>(null);
  const [armed, setArmed] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "offline">("idle");

  useEffect(() => {
    let start: { x: number; y: number; id: number } | null = null;
    let pulling = false;
    let pull = 0;
    let busy = false;
    let alive = true;
    let timer = 0;

    const place = (y: number, smooth: boolean) => {
      if (!box.current || !icon.current) return;
      box.current.style.transition = smooth ? "" : "none";
      box.current.style.transform = `translate(-50%, ${y}px)`;
      box.current.style.opacity = String(Math.min(1, y / 28));
      icon.current.style.transform = `rotate(${Math.min(1, y / TRIGGER) * 180}deg)`;
    };
    const rest = () => {
      pull = 0;
      setArmed(false);
      place(0, true);
    };

    const run = async () => {
      busy = true;
      setState("busy");
      place(TRIGGER - 6, true);
      const minimum = new Promise((r) => setTimeout(r, 600)); // que se vea que ha hecho algo
      const data = Promise.race([refreshApp(), new Promise<boolean>((r) => setTimeout(() => r(false), LIMIT))]);
      const online = await hasNewVersion().then(
        (fresh) => {
          if (fresh) window.location.reload();
          return true;
        },
        () => false // sin conexión
      );
      const ok = online && (await data);
      await minimum;
      if (!alive) return;
      if (!ok) {
        setState("offline");
        await new Promise((r) => { timer = window.setTimeout(r, 2200); });
        if (!alive) return;
      }
      rest();
      timer = window.setTimeout(() => {
        busy = false;
        if (alive) setState("idle");
      }, 220);
    };

    const onStart = (e: TouchEvent) => {
      // Un segundo dedo (ampliar) anula el gesto
      if (start || e.touches.length > 1) {
        if (pulling) rest();
        start = null;
        pulling = false;
        return;
      }
      if (busy || window.scrollY > 0 || ownsTouch(e.target)) return;
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY, id: t.identifier };
    };
    const onMove = (e: TouchEvent) => {
      if (!start) return;
      const t = e.touches[0];
      if (!t || t.identifier !== start.id) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (!pulling) {
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
        if (dy <= Math.abs(dx) || window.scrollY > 0) {
          start = null; // horizontal o hacia arriba: no es este gesto
          return;
        }
        pulling = true;
      }
      if (window.scrollY > 0) {
        start = null;
        pulling = false;
        rest();
        return;
      }
      pull = damp(Math.max(0, dy - SLOP));
      place(pull, false);
      setArmed(pull >= TRIGGER);
    };
    const onEnd = (e: TouchEvent) => {
      if (!pulling) {
        start = null;
        return;
      }
      start = null;
      pulling = false;
      if (e.type === "touchend" && pull >= TRIGGER) void run();
      else rest();
    };

    // Pasivos: no frenan el desplazamiento. El rebote del navegador lo quita overscroll-behavior.
    const opts = { passive: true } as const;
    document.addEventListener("touchstart", onStart, opts);
    document.addEventListener("touchmove", onMove, opts);
    document.addEventListener("touchend", onEnd, opts);
    document.addEventListener("touchcancel", onEnd, opts);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
    };
  }, []);

  const text = state === "busy" ? (es ? "Actualizando…" : "Refreshing…") : state === "offline" ? (es ? "No se pudo actualizar" : "Couldn't refresh") : "";
  return (
    <div className="ptr" ref={box} data-state={state} data-armed={armed || undefined}>
      <span className="ptr-icon" ref={icon} aria-hidden="true">
        {state === "busy" ? <RefreshCw size={18} strokeWidth={2.4} /> : state === "offline" ? <WifiOff size={17} strokeWidth={2.2} /> : <ArrowDown size={18} strokeWidth={2.4} />}
      </span>
      <span role="status" className={state === "offline" ? "ptr-text" : "sr-only"}>{text}</span>
    </div>
  );
}
