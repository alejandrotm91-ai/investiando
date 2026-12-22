import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// Hoja inferior al estilo de las apps nativas: sube desde abajo, se cierra arrastrando la cabecera hacia
// abajo, tocando fuera, con Escape o con el gesto "atrás". Puede haber una encima de otra (la explicación del
// score sobre la ficha de una posición): solo responde la de arriba.
//
// Cada hoja añade al historial una entrada con su altura en la pila ({ sheet: 1 }, { sheet: 2 }…); así, al
// cerrarla de otra forma, se sabe qué entradas sobran.

const stack: symbol[] = [];
let ownBack = false; // "atrás" lanzado aquí para quitar una entrada, no por el usuario

if (typeof window !== "undefined")
  window.addEventListener("popstate", () => {
    // Entrada de una hoja que ya no está (se salió a otra pantalla con dos abiertas): se pasa de largo
    if (!stack.length && history.state?.sheet) history.back();
  });

interface Props {
  onClose: () => void;
  title?: React.ReactNode;
  label: string;
  children: React.ReactNode;
}

export default function Sheet({ onClose, title, label, children }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  const drag = useRef<{ y: number; t: number; dy: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const close = useCallback(() => {
    setClosing((c) => {
      if (!c) setTimeout(() => closeRef.current(), 220);
      return true;
    });
  }, []);

  // "Atrás" cierra la hoja: se añade una entrada al historial mientras está abierta
  useEffect(() => {
    const me = Symbol();
    const top = () => stack[stack.length - 1] === me;
    stack.push(me);
    history.pushState({ ...history.state, sheet: stack.length }, "");
    const onPop = () => {
      if (!top()) return;
      if (ownBack) ownBack = false;
      else close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && top() && close();
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);
    const root = document.documentElement;
    root.style.overflow = "hidden";
    const back = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
      stack.splice(stack.indexOf(me), 1);
      if (!stack.length) root.style.overflow = "";
      back?.focus?.({ preventScroll: true });
      // Si la hoja llevó a otra pantalla, la navegación ya reutilizó su entrada
      setTimeout(() => {
        if (!(history.state?.sheet > stack.length)) return;
        ownBack = stack.length > 0;
        history.back();
      }, 0);
    };
  }, [close]);

  const down = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button, a, input")) return;
    drag.current = { y: e.clientY, t: e.timeStamp, dy: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (panel.current) panel.current.style.transition = "none";
  };
  const move = (e: React.PointerEvent) => {
    if (!drag.current || !panel.current) return;
    const raw = e.clientY - drag.current.y;
    drag.current.dy = raw;
    // Hacia arriba ofrece resistencia
    panel.current.style.transform = `translateY(${raw > 0 ? raw : -Math.sqrt(-raw) * 1.5}px)`;
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !panel.current) return;
    const speed = d.dy / Math.max(1, e.timeStamp - d.t);
    panel.current.style.transition = "";
    panel.current.style.transform = "";
    if (d.dy > panel.current.offsetHeight * 0.3 || speed > 0.5) close();
  };

  return createPortal(
    <section className="ms-root" data-closing={closing || undefined} role="dialog" aria-modal="true" aria-label={label}>
      <div className="ms-dim" onClick={close} />
      <div className="ms-panel" ref={panel} tabIndex={-1}>
        <div className="ms-grab" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <span className="ms-handle" />
          {title && <div className="ms-title">{title}</div>}
        </div>
        <div className="ms-body">{children}</div>
      </div>
    </section>,
    document.body
  );
}
