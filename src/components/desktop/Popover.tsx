import React, { useEffect, useRef, useState } from "react";

/** Botón con panel flotante (menú de la cuenta, selector de cartera). Se cierra al pulsar fuera, con Escape o al elegir. */
export default function Popover({
  label, trigger, triggerClass = "", side = "bottom", align = "start", width = 280, children,
}: {
  label: string;
  trigger: React.ReactNode;
  triggerClass?: string;
  side?: "bottom" | "top";
  align?: "start" | "end";
  width?: number;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div className="dk-pop" ref={root}>
      <button ref={button} type="button" className={triggerClass} aria-haspopup="dialog" aria-expanded={open} aria-label={label} onClick={() => setOpen((v) => !v)}>{trigger}</button>
      {open && <div className="dk-pop-panel" role="dialog" aria-label={label} data-side={side} data-align={align} style={{ width }}>{children(() => setOpen(false))}</div>}
    </div>
  );
}
