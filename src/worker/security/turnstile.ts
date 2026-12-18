import type { Context } from "hono";
import type { AppEnv, Env } from "../env";
import { clientIp } from "./rateLimit";

// Cloudflare Turnstile (CAPTCHA casi siempre invisible). El navegador obtiene un token con la clave
// pública (TURNSTILE_SITE_KEY) y aquí se comprueba con la secreta (TURNSTILE_SECRET_KEY). Sin las dos
// claves no se exige (desarrollo local o antes de crear el widget).

export function turnstileEnabled(env: Env): boolean {
  return !!(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY);
}

/** true si el token es válido (o si Turnstile no está configurado). */
export async function verifyTurnstile(c: Context<AppEnv>, token: unknown): Promise<boolean> {
  if (!turnstileEnabled(c.env)) return true;
  if (typeof token !== "string" || !token || token.length > 4096) return false;
  const form = new FormData();
  form.append("secret", c.env.TURNSTILE_SECRET_KEY!);
  form.append("response", token);
  const ip = clientIp(c);
  if (ip !== "unknown") form.append("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (!data.success) console.warn("Turnstile rechazado:", data["error-codes"]);
    return !!data.success;
  } catch (e) {
    // Si Cloudflare no responde no se deja pasar: los límites por IP siguen activos y el usuario puede reintentar
    console.warn("Turnstile no respondió:", e);
    return false;
  }
}

export function captchaFailed(c: Context<AppEnv>) {
  return c.json(
    { error: "No pudimos comprobar que no eres un robot. Completa la verificación e inténtalo de nuevo.", code: "CAPTCHA_REQUIRED" },
    403
  );
}
