// Sesión en el navegador. La sesión de verdad es una cookie httpOnly que este código no puede leer; aquí
// solo se guarda una marca ("en este navegador hay una sesión") para saber si merece la pena preguntar al
// servidor al arrancar. Antes se guardaba el token en localStorage, al alcance de cualquier script.

const FLAG = "investiando_signed_in";
const OLD_TOKEN = "stock_tracker_user_token";
const PENDING_LOGOUT = "investiando_pending_logout";
export const SESSION_EXPIRED_EVENT = "investiando:session-expired";

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };
const del = (k: string) => { try { localStorage.removeItem(k); } catch { /* sin almacenamiento */ } };

/** ¿Hay que preguntar al servidor por la sesión? Convierte la marca antigua (el token) y lo borra. */
export function hasSessionHint(): boolean {
  if (get(OLD_TOKEN)) {
    del(OLD_TOKEN);
    put(FLAG, "1");
  }
  return get(FLAG) === "1";
}

export function markSignedIn() {
  del(PENDING_LOGOUT);
  put(FLAG, "1");
}

export function clearSignedIn() {
  del(OLD_TOKEN);
  del(FLAG);
}

export interface SessionUserInfo { id: string; name: string; email: string; isAdmin?: boolean; createdAt?: string | null }

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Usuario de la sesión, o null si no hay. Sin red o con el servidor caído lo reintenta dos veces. */
export async function fetchSessionUser(): Promise<SessionUserInfo | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await wait(800 * attempt);
    try {
      const res = await fetch("/api/auth/me", { method: "POST", credentials: "same-origin" });
      if (res.ok) return ((await res.json())?.user as SessionUserInfo) ?? null;
      if (res.status === 401) {
        clearSignedIn();
        return null;
      }
    } catch {
      // sin red: se reintenta
    }
  }
  return null;
}

/** Cierra la sesión en el servidor. Sin red queda anotado y se hace al volver a abrir la app. */
export async function serverLogout(): Promise<void> {
  try {
    const r = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(String(r.status));
    del(PENDING_LOGOUT);
  } catch {
    put(PENDING_LOGOUT, "1");
  }
}

export async function finishPendingLogout(): Promise<void> {
  if (get(PENDING_LOGOUT) === "1") await serverLogout();
}

// Datos de una persona que se guardan sin su correo en la clave
const SHARED_USER_KEYS = [
  "stock_tracker_user_portfolios",
  "stock_tracker_active_portfolio_id",
  "stock_tracker_user_holdings",
  "whatif_margin_positions",
  "whatif_custom_margin_active",
  "investiando_recent_searches",
  "investiando_watchlist",
  "stock_tracker_dcf_assumptions", // supuestos del antiguo Modelo DCF (quitado)
];

/** Borra de este navegador los datos de la persona que sale (carteras, lista de seguimiento, simulación…). */
export function clearLocalUserData(email: string) {
  const mail = email.toLowerCase().trim();
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) || "");
    for (const k of keys) if (mail && k.toLowerCase().includes(mail)) localStorage.removeItem(k);
    for (const k of SHARED_USER_KEYS) localStorage.removeItem(k);
    sessionStorage.clear();
  } catch {
    // sin almacenamiento: no hay nada que borrar
  }
}

let installed = false;
/** Un 401 SESSION_EXPIRED de la API avisa a la app, que vuelve a la pantalla de acceso. */
export function installSessionInterceptor() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const orig = window.fetch.bind(window);
  window.fetch = async (...args: Parameters<typeof fetch>) => {
    const res = await orig(...args);
    if (res.status === 401) {
      const url = typeof args[0] === "string" ? args[0] : args[0] instanceof URL ? args[0].href : args[0].url;
      const path = new URL(url, window.location.origin).pathname;
      if (path.startsWith("/api/") && !path.startsWith("/api/auth/")) {
        res.clone().json().then((j) => {
          if (j?.code === "SESSION_EXPIRED") window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
        }).catch(() => {});
      }
    }
    return res;
  };
}
