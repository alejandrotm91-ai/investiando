import { UserPortfolio } from "../types";

// Datos de la app del usuario (carteras, posiciones, watchlist, margen) guardados en el servidor
// (Cloudflare D1) mediante /api/user/*. La sesión viaja en una cookie.
//
// - Cada cambio se aplica al instante en memoria y en localStorage, y se envía al servidor.
// - Si el envío falla (sin conexión, error), queda pendiente y se reintenta cada 30 s. Se apunta qué
//   campos faltan por enviar y se envían siempre de uno en uno, el más reciente el último.
// - Las suscripciones consultan el servidor cada 5 minutos y al volver a la pestaña, para ver
//   cambios hechos desde otro dispositivo.

export interface UserCloudData {
  email: string;
  holdings?: any[];
  portfolios?: UserPortfolio[];
  activePortfolioId?: string;
  watchlist?: string[];
  marginPositions?: any[];
  updatedAt?: string;
}

const POLL_MS = 5 * 60 * 1000; // además, al volver a la pestaña
const RETRY_MS = 30 * 1000;
const PENDING_SYNC_PREFIX = "investiando_pending_sync_";

const memoryCache = new Map<string, UserCloudData>();

const clean = (email: string) => email.toLowerCase().trim();
const cacheKey = (cleanEmail: string) => `cloud_user_cache_${cleanEmail}`;

function getStoredLocalData(cleanEmail: string): UserCloudData | null {
  try {
    const cached = localStorage.getItem(cacheKey(cleanEmail));
    return cached ? (JSON.parse(cached) as UserCloudData) : null;
  } catch {
    return null;
  }
}

function setStoredLocalData(cleanEmail: string, data: UserCloudData): void {
  try {
    localStorage.setItem(cacheKey(cleanEmail), JSON.stringify(data));
  } catch {
    // almacenamiento lleno o bloqueado
  }
}

// Cambios por enviar, por campo ("portfolios", "watchlist"…). La lista vive también en localStorage para
// sobrevivir a un cierre; el número de versión distingue un cambio hecho mientras se enviaba el anterior.
const ALL_KEYS = ["portfolios", "activePortfolioId", "holdings", "watchlist", "marginPositions"];
const versions = new Map<string, number>();
let versionSeq = 0;

function pendingKeys(cleanEmail: string): string[] {
  try {
    const raw = localStorage.getItem(PENDING_SYNC_PREFIX + cleanEmail);
    if (raw) {
      if (raw === "1") return ALL_KEYS; // formato anterior
      const list = JSON.parse(raw);
      if (Array.isArray(list)) return list.filter((k) => ALL_KEYS.includes(k));
    }
  } catch {
    // sin almacenamiento: queda lo que haya en memoria
  }
  return ALL_KEYS.filter((k) => versions.has(`${cleanEmail}|${k}`));
}

function storePending(cleanEmail: string, keys: string[]) {
  try {
    if (keys.length) localStorage.setItem(PENDING_SYNC_PREFIX + cleanEmail, JSON.stringify(keys));
    else localStorage.removeItem(PENDING_SYNC_PREFIX + cleanEmail);
  } catch {
    // sin almacenamiento
  }
}

function markPending(cleanEmail: string, keys: string[]) {
  for (const k of keys) versions.set(`${cleanEmail}|${k}`, ++versionSeq);
  storePending(cleanEmail, Array.from(new Set([...pendingKeys(cleanEmail), ...keys])));
}

export const hasPendingSync = (email: string) => pendingKeys(clean(email)).length > 0;

// Persona con la sesión abierta: solo se envía lo suyo (sin sesión, o con otra, el servidor lo rechaza)
let currentEmail: string | null = null;
export function setSyncUser(email: string | null) {
  currentEmail = email ? clean(email) : null;
  if (currentEmail) void flushPendingSync(currentEmail);
}

// --- Suscriptores ---
interface EmailSubscription {
  listeners: Set<(data: UserCloudData) => void>;
  pollTimer: ReturnType<typeof setInterval> | null;
  teardownTimer: ReturnType<typeof setTimeout> | null;
}
const activeSubscriptions = new Map<string, EmailSubscription>();

function notifySubscribers(cleanEmail: string, data: UserCloudData) {
  memoryCache.set(cleanEmail, data);
  setStoredLocalData(cleanEmail, data);
  activeSubscriptions.get(cleanEmail)?.listeners.forEach((callback) => {
    try {
      callback(data);
    } catch (e) {
      console.error("Error in user data listener callback:", e);
    }
  });
}

async function fetchFromServer(cleanEmail: string): Promise<UserCloudData | null> {
  try {
    const res = await fetch(`/api/user/get-cloud-data?email=${encodeURIComponent(cleanEmail)}`, { credentials: "same-origin" });
    if (!res.ok) return null;
    const json = await res.json();
    return (json?.data as UserCloudData) || null;
  } catch {
    return null;
  }
}

/** Trae la versión del servidor y avisa a los suscriptores si cambió. No pisa cambios locales pendientes. */
async function refreshFromServer(cleanEmail: string) {
  if (hasPendingSync(cleanEmail)) return;
  const data = await fetchFromServer(cleanEmail);
  // Un cambio hecho mientras llegaba la respuesta manda sobre ella
  if (!data || hasPendingSync(cleanEmail)) return;
  const current = memoryCache.get(cleanEmail) || getStoredLocalData(cleanEmail);
  if (current && JSON.stringify(current) === JSON.stringify(data)) return;
  notifySubscribers(cleanEmail, data);
}

/** true si el servidor lo guardó; "rejected" si no lo aceptará aunque se reintente (datos demasiado grandes). */
async function pushToServer(cleanEmail: string, partial: Partial<UserCloudData>): Promise<true | false | "rejected"> {
  try {
    const res = await fetch("/api/user/save-cloud-data", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: cleanEmail, data: partial }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 400 || res.status === 413) return "rejected";
    const json = await res.json().catch(() => null);
    return res.ok && !!json?.success;
  } catch {
    return false;
  }
}

const flushing = new Map<string, Promise<boolean>>();
const rejectedAt = new Map<string, number>(); // versión con la que el servidor rechazó los datos

/**
 * Envía los cambios pendientes, de uno en uno por persona: así un envío lento no puede llegar después de
 * otro más nuevo y pisarlo. Devuelve true si no queda nada por enviar.
 */
export function flushPendingSync(email: string): Promise<boolean> {
  const cleanEmail = clean(email);
  const running = flushing.get(cleanEmail);
  if (running) return running;
  const run = (async () => {
    for (let round = 0; round < 5; round++) {
      const keys = pendingKeys(cleanEmail);
      if (!keys.length) return true;
      if (cleanEmail !== currentEmail || rejectedAt.get(cleanEmail) === versionSeq) return false;
      const local = (getStoredLocalData(cleanEmail) || memoryCache.get(cleanEmail)) as Record<string, any> | null;
      const send = keys.filter((k) => local && local[k] !== undefined);
      const sent = new Map(keys.map((k) => [k, versions.get(`${cleanEmail}|${k}`)]));
      const seq = versionSeq;
      const ok = send.length ? await pushToServer(cleanEmail, Object.fromEntries(send.map((k) => [k, local![k]]))) : true;
      if (ok !== true) {
        if (ok === "rejected") rejectedAt.set(cleanEmail, seq);
        console.warn("Could not sync user data with the server; will retry automatically.");
        return false;
      }
      // Lo que cambió mientras se enviaba sigue pendiente
      const left = pendingKeys(cleanEmail).filter((k) => {
        const v = versions.get(`${cleanEmail}|${k}`);
        const done = keys.includes(k) && v === sent.get(k);
        if (done) versions.delete(`${cleanEmail}|${k}`);
        return !done;
      });
      storePending(cleanEmail, left);
    }
    return !hasPendingSync(cleanEmail);
  })().finally(() => flushing.delete(cleanEmail));
  flushing.set(cleanEmail, run);
  return run;
}

export async function saveUserCloudData(email: string, data: Partial<UserCloudData>): Promise<void> {
  if (!email) return;
  const cleanEmail = clean(email);

  // 1. Al instante en memoria y localStorage, y aviso a los suscriptores locales.
  const existing = memoryCache.get(cleanEmail) || getStoredLocalData(cleanEmail) || { email: cleanEmail };
  const merged: UserCloudData = { ...existing, ...data, email: cleanEmail, updatedAt: new Date().toISOString() };
  markPending(cleanEmail, Object.keys(data).filter((k) => ALL_KEYS.includes(k)));
  notifySubscribers(cleanEmail, merged);

  // 2. Al servidor (D1). Si falla, queda pendiente y se reintenta. No se espera más de 8 s.
  await Promise.race([flushPendingSync(cleanEmail), new Promise<void>((resolve) => setTimeout(resolve, 8000))]);
}

/** Olvida los datos en memoria (al cerrar sesión). */
export function forgetCloudData() {
  memoryCache.clear();
  versions.clear();
}

if (typeof window !== "undefined") {
  setInterval(() => currentEmail && void flushPendingSync(currentEmail), RETRY_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !currentEmail) return;
    void flushPendingSync(currentEmail);
    activeSubscriptions.forEach((_sub, cleanEmail) => refreshFromServer(cleanEmail));
  });
}

export function subscribeUserCloudData(email: string, onData: (data: UserCloudData) => void): () => void {
  if (!email) return () => {};
  const cleanEmail = clean(email);

  // 1. Datos en caché de inmediato.
  const initialData = memoryCache.get(cleanEmail) || getStoredLocalData(cleanEmail);
  if (initialData) {
    try {
      onData(initialData);
    } catch (e) {
      console.error("Error in initial onData handler:", e);
    }
  }

  let sub = activeSubscriptions.get(cleanEmail);
  if (!sub) {
    sub = { listeners: new Set(), pollTimer: null, teardownTimer: null };
    activeSubscriptions.set(cleanEmail, sub);
  }
  if (sub.teardownTimer) {
    clearTimeout(sub.teardownTimer);
    sub.teardownTimer = null;
  }
  sub.listeners.add(onData);

  // 2. Una sola consulta periódica por usuario, compartida por todos los suscriptores.
  if (!sub.pollTimer) {
    refreshFromServer(cleanEmail);
    sub.pollTimer = setInterval(() => document.visibilityState === "visible" && refreshFromServer(cleanEmail), POLL_MS);
  }

  return () => {
    const currentSub = activeSubscriptions.get(cleanEmail);
    if (!currentSub) return;
    currentSub.listeners.delete(onData);
    if (currentSub.listeners.size === 0) {
      // Espera un poco para no reiniciar la consulta en cada re-render.
      currentSub.teardownTimer = setTimeout(() => {
        if (currentSub.listeners.size === 0) {
          if (currentSub.pollTimer) clearInterval(currentSub.pollTimer);
          activeSubscriptions.delete(cleanEmail);
        }
      }, 5000);
    }
  };
}
