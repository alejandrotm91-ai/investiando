import React, { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

// Cloudflare Turnstile en el navegador. La clave pública sale de /api/auth/config (null si el servidor
// no lo tiene configurado: entonces no se pinta nada y `onEnabled(false)`). Modo "interaction-only": el
// widget solo se ve si Cloudflare necesita que la persona haga clic; casi siempre resuelve solo.
// Cada token vale para una sola petición: tras usarlo hay que llamar a reset().

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      reset: (id: string) => void;
      remove: (id: string) => void;
    };
  }
}

let siteKeyPromise: Promise<string | null> | null = null;
function loadSiteKey(): Promise<string | null> {
  siteKeyPromise ??= fetch("/api/auth/config")
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (typeof j?.turnstileSiteKey === "string" && j.turnstileSiteKey ? j.turnstileSiteKey : null))
    .catch(() => {
      siteKeyPromise = null;
      return null;
    });
  return siteKeyPromise;
}

let scriptPromise: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error("turnstile"));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export interface TurnstileHandle {
  /** Pide un token nuevo (el anterior ya se gastó o caducó). */
  reset: () => void;
}

interface Props {
  theme: "light" | "dark";
  language: "EN" | "ES";
  onToken: (token: string | null) => void;
  onEnabled?: (enabled: boolean) => void;
}

export const Turnstile = forwardRef<TurnstileHandle, Props>(function Turnstile({ theme, language, onToken, onEnabled }, ref) {
  const boxRef = useRef<HTMLDivElement>(null);
  const idRef = useRef<string | null>(null);
  const cbRef = useRef({ onToken, onEnabled });
  cbRef.current = { onToken, onEnabled };

  useImperativeHandle(ref, () => ({
    reset: () => {
      cbRef.current.onToken(null);
      if (idRef.current && window.turnstile) window.turnstile.reset(idRef.current);
    },
  }));

  useEffect(() => {
    let alive = true;
    loadSiteKey().then((key) => {
      if (!alive) return;
      cbRef.current.onEnabled?.(!!key);
      if (!key) return;
      loadScript()
        .then(() => {
          if (!alive || !boxRef.current || !window.turnstile) return;
          idRef.current = window.turnstile.render(boxRef.current, {
            sitekey: key,
            theme,
            language: language === "ES" ? "es" : "en",
            appearance: "interaction-only",
            size: "flexible",
            callback: (t: string) => cbRef.current.onToken(t),
            "expired-callback": () => cbRef.current.onToken(null),
            "error-callback": () => cbRef.current.onToken(null),
          });
        })
        .catch(() => alive && cbRef.current.onToken(null));
    });
    return () => {
      alive = false;
      if (idRef.current && window.turnstile) window.turnstile.remove(idRef.current);
      idRef.current = null;
    };
    // El widget se crea una vez por montaje; cambiar de tema o idioma no lo rehace
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={boxRef} className="w-full flex justify-center empty:hidden" />;
});
