import React, { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

// Hueco a la derecha del título de la pantalla (cabecera de escritorio y del teléfono). La cabecera lo pinta y la
// pantalla pone dentro su botón: así el botón vive con los datos de su pantalla, no en App.tsx.

let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();
const set = (n: HTMLElement | null) => { slot = n; listeners.forEach((f) => f()); };
const attach = (n: HTMLSpanElement | null) => {
  if (!n) return;
  set(n);
  return () => { if (slot === n) set(null); };
};

export const HeadSlot = () => <span className="head-slot" ref={attach} />;

export function HeadAction({ children }: { children: React.ReactNode }) {
  const node = useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => slot);
  return node ? createPortal(children, node) : null;
}
