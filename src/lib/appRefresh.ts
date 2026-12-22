import { useEffect, useRef } from "react";

// "Actualizar" de la app: botón de la cabecera y gesto de deslizar hacia abajo en el teléfono
// (components/mobile/PullToRefresh.tsx). Cada pantalla se apunta con useAppRefresh u onAppRefresh y
// devuelve su promesa, para que el indicador gire hasta que han llegado los datos. Resolver con `false`
// significa que no se pudo actualizar.

const EVENT = "investiando:refresh";
type Job = () => Promise<unknown> | void;

export function onAppRefresh(fn: Job): () => void {
  const on = (e: Event) => {
    const p = fn();
    if (p) (e as CustomEvent<Promise<unknown>[]>).detail?.push(p);
  };
  window.addEventListener(EVENT, on);
  return () => window.removeEventListener(EVENT, on);
}

export function useAppRefresh(fn: Job) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => onAppRefresh(() => ref.current()), []);
}

/** Pide a la pantalla actual que recargue sus datos. false si alguno falló. */
export async function refreshApp(): Promise<boolean> {
  const jobs: Promise<unknown>[] = [];
  window.dispatchEvent(new CustomEvent(EVENT, { detail: jobs }));
  const done = await Promise.allSettled(jobs);
  return done.every((d) => d.status === "fulfilled" && d.value !== false);
}

/**
 * ¿Hay una versión publicada más nueva que la abierta? La app instalada puede llevar días en memoria. Se
 * compara el archivo principal de la página publicada con el que se está ejecutando. Sin red, lanza error.
 */
export async function hasNewVersion(): Promise<boolean> {
  const running = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/static/"]');
  const r = await fetch("/", { cache: "no-store" });
  if (!running || !r.ok) return false;
  const latest = (await r.text()).match(/src="(\/static\/[^"]+\.js)"/)?.[1];
  return !!latest && latest !== new URL(running.src).pathname;
}
