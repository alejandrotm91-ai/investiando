import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { SignJWT, jwtVerify } from "jose";
import type { AppEnv, Env } from "../env";

// Sesión firmada (JWT HS256 con SESSION_SECRET) en una cookie httpOnly: el JavaScript de la página nunca
// la ve. Además de la firma se comprueba en D1 que la cuenta siga existiendo, verificada y sin suspender,
// y que el session_epoch coincida (sube al cambiar la contraseña, lo que cierra las sesiones anteriores).
const COOKIE = "investiando_session";
const SESSION_DAYS = 30;

export interface SessionUser { email: string; id: string; role?: string }
interface Claims { email: string; id: string; epoch: number }

function secretKey(env: Env) {
  if (!env.SESSION_SECRET) throw new Error("Falta el secreto SESSION_SECRET.");
  return new TextEncoder().encode(env.SESSION_SECRET);
}

export async function createSession(c: Context<AppEnv>, user: { email: string; id: string; epoch: number }): Promise<void> {
  const token = await new SignJWT({ uid: user.id, ep: user.epoch })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.email)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(secretKey(c.env));
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export function clearSession(c: Context<AppEnv>) {
  deleteCookie(c, COOKIE, { path: "/", secure: true });
}

async function verifyToken(env: Env, token: string | undefined | null): Promise<Claims | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secretKey(env), { algorithms: ["HS256"] });
    if (typeof payload.sub !== "string" || typeof payload.uid !== "string") return null;
    // Sesiones anteriores a session_epoch: 0, el valor inicial de la columna
    return { email: payload.sub, id: payload.uid, epoch: typeof payload.ep === "number" ? payload.ep : 0 };
  } catch {
    return null;
  }
}

// Estado de la cuenta en memoria 30 s: cada pantalla hace decenas de peticiones y no hace falta una
// lectura de D1 por cada una. Una suspensión o un cierre de sesión tarda como mucho eso en aplicarse.
const STATE_TTL_MS = 30_000;
const STATE_MAX = 2000;
interface AccountState { id: string; role: string; status: string; email_verified: number; session_epoch: number }
const states = new Map<string, { at: number; row: AccountState | null }>();

/** Olvida el estado en memoria de una cuenta (tras cambiar su contraseña, suspenderla o borrarla). */
export function forgetAccountState(email: string) {
  states.delete(email);
}

async function accountState(db: D1Database, email: string): Promise<AccountState | null> {
  const hit = states.get(email);
  if (hit && Date.now() - hit.at < STATE_TTL_MS) return hit.row;
  const row = await db.prepare("SELECT id, role, status, email_verified, session_epoch FROM users WHERE email = ?").bind(email).first<AccountState>();
  if (states.size >= STATE_MAX) states.clear();
  states.set(email, { at: Date.now(), row });
  return row;
}

/** Usuario de la sesión (cookie o, para scripts, Authorization: Bearer), o null si no es válida. */
export async function readSession(c: Context<AppEnv>): Promise<SessionUser | null> {
  const auth = c.req.header("Authorization");
  const claims =
    (await verifyToken(c.env, getCookie(c, COOKIE))) ?? (auth?.startsWith("Bearer ") ? await verifyToken(c.env, auth.slice(7)) : null);
  if (!claims) return null;
  let row = await accountState(c.env.DB, claims.email);
  // La sesión es más nueva que lo guardado en memoria: la contraseña se acaba de cambiar (o la cuenta de
  // crear) en otro servidor de Cloudflare. Se vuelve a leer; una sesión antigua se rechaza sin leer.
  if (!row || row.id !== claims.id || claims.epoch > row.session_epoch) {
    forgetAccountState(claims.email);
    row = await accountState(c.env.DB, claims.email);
  }
  if (!row || row.id !== claims.id || row.status === "suspended" || !row.email_verified || row.session_epoch !== claims.epoch) return null;
  return { email: claims.email, id: claims.id, role: row.role };
}

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  // La puerta común (index.ts) ya lo ha podido comprobar
  const user = c.get("user") ?? (await readSession(c));
  if (!user) return c.json({ error: "Sesión no iniciada o vencida.", code: "SESSION_EXPIRED" }, 401);
  c.set("user", user);
  await next();
};
