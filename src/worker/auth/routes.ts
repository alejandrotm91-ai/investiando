import { Hono, type Context } from "hono";
import type { AppEnv } from "../env";
import { hashPassword, verifyPassword, sixDigitCode } from "./password";
import { createSession, clearSession, readSession, requireUser, forgetAccountState } from "./session";
import { deleteAccount } from "./account";
import { deliverEmail, sendEmail } from "../email";
import { hit, hitAll, peek, clear, clientIp, tooMany, MIN, HOUR, DAY } from "../security/rateLimit";
import { verifyTurnstile, captchaFailed, turnstileEnabled } from "../security/turnstile";
import { emailRejection } from "../security/emailCheck";
import { passwordRejection, PASSWORD_MIN, PASSWORD_MAX } from "../security/passwordPolicy";

// Registro, verificación, inicio de sesión, recuperación de contraseña y datos del usuario.
// Mismo contrato (rutas, cuerpos, respuestas y códigos de error) que server.ts, pero con
// usuarios en D1, contraseñas cifradas y sesión firmada.

interface UserRow {
  email: string;
  id: string;
  name: string;
  password_hash: string | null;
  email_verified: number;
  status: string;
  role: string;
  verification_code: string | null;
  reset_code: string | null;
  reset_expires: number | null;
  code_attempts: number;
  data: string;
  session_epoch: number;
  verification_expires: number | null;
  created_at: string;
  updated_at: string;
  verified_at: string | null;
  last_login: string | null;
}

const MAX_CODE_ATTEMPTS = 5;
const RESET_CODE_TTL_MS = 15 * 60 * 1000;
const VERIFY_CODE_TTL_MS = 24 * 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@<>"'(),;:\\]+@[a-z0-9.-]+\.[a-z0-9-]{2,}$/;
const NAME_MAX = 80;

const DEFAULT_COMPOUNDERS_HOLDINGS = [
  { ticker: "MSFT", shares: 31.82, avgCost: 440.0 },
  { ticker: "AAPL", shares: 53.33, avgCost: 225.0 },
  { ticker: "NVDA", shares: 88.0, avgCost: 125.0 },
  { ticker: "GOOGL", shares: 55.56, avgCost: 180.0 },
  { ticker: "META", shares: 19.23, avgCost: 520.0 },
  { ticker: "MA", shares: 16.49, avgCost: 485.0 },
  { ticker: "COST", shares: 9.04, avgCost: 885.0 },
  { ticker: "NFLX", shares: 10.29, avgCost: 680.0 },
  { ticker: "LLY", shares: 6.67, avgCost: 900.0 },
  { ticker: "MELI", shares: 2.56, avgCost: 1950.0 },
  { ticker: "UBER", shares: 66.67, avgCost: 75.0 },
  { ticker: "NU", shares: 275.86, avgCost: 14.5 },
];
const DEFAULT_WATCHLIST = ["MSFT", "AAPL", "NVDA", "GOOGL", "META", "MA", "COST", "NFLX", "LLY", "MELI", "UBER", "NU"];

// Campos de la app que se guardan en `data` (src/lib/cloudData.ts). El resto se ignora.
const CLOUD_KEYS = ["portfolios", "activePortfolioId", "holdings", "watchlist", "marginPositions"];
const MAX_DATA_CHARS = 1_500_000;

const now = () => new Date().toISOString();
const cleanEmailOf = (v: unknown) => String(v ?? "").toLowerCase().trim();

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
}

function parseData(row: UserRow): Record<string, any> {
  try { return JSON.parse(row.data || "{}"); } catch { return {}; }
}

/** Cartera y watchlist por defecto si el usuario aún no tiene (igual que server.ts). */
function withDefaults(data: Record<string, any>): { data: Record<string, any>; changed: boolean } {
  let changed = false;
  const out = { ...data };
  const firstHoldings = out.portfolios?.[0]?.holdings;
  if (!Array.isArray(out.portfolios) || out.portfolios.length === 0 || !Array.isArray(firstHoldings) || firstHoldings.length === 0) {
    out.portfolios = [{ id: "portfolio-1", name: "Compounders de Alta Calidad", holdings: DEFAULT_COMPOUNDERS_HOLDINGS, createdAt: now(), updatedAt: now() }];
    out.activePortfolioId = "portfolio-1";
    changed = true;
  }
  if (!Array.isArray(out.holdings) || out.holdings.length === 0) { out.holdings = DEFAULT_COMPOUNDERS_HOLDINGS; changed = true; }
  if (!Array.isArray(out.watchlist) || out.watchlist.length === 0) { out.watchlist = DEFAULT_WATCHLIST; changed = true; }
  if (!Array.isArray(out.marginPositions)) { out.marginPositions = []; changed = true; }
  return { data: out, changed };
}

function publicUser(row: UserRow) {
  return { id: row.id, name: row.name, email: row.email, emailVerified: true, createdAt: row.created_at || null, isAdmin: row.role === "admin" };
}

async function getUser(c: Context<AppEnv>, email: string): Promise<UserRow | null> {
  if (!email) return null;
  return c.env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first<UserRow>();
}

function appUrl(c: Context<AppEnv>): string {
  return (c.env.APP_URL || new URL(c.req.url).origin).replace(/\/$/, "");
}

// --- Plantillas de correo (las mismas de server.ts) ---
function verificationEmail(name: string, code: string, verifyUrl: string, resend: boolean): string {
  const intro = resend
    ? `Has solicitado un nuevo código de verificación para completar tu registro:`
    : `Gracias por registrarte en investiando.app, tu terminal de simulación y análisis de portafolios de inversión de alta precisión.</p>
          <p style="font-size: 14px; line-height: 1.5; color: #cbd5e1;">Usa el siguiente código de verificación de 6 dígitos para activar tu cuenta en la terminal:`;
  return `
        <div style="font-family: sans-serif; max-width: 500px; margin: 0 auto; padding: 25px; border: 1px solid #1e293b; background-color: #0b0f19; color: #f8fafc; border-radius: 12px;">
          <h2 style="color: #10b981; font-family: monospace; border-bottom: 1px solid #1e293b; padding-bottom: 12px; margin-top: 0;">investiando.app</h2>
          <p style="font-size: 14px;">Hola <strong>${escapeHtml(name)}</strong>,</p>
          <p style="font-size: 14px; line-height: 1.5; color: #cbd5e1;">${intro}</p>
          <div style="background-color: #ffffff; color: #000000; font-family: monospace; font-size: 26px; font-weight: bold; text-align: center; padding: 15px; border-radius: 8px; letter-spacing: 5px; margin: 20px 0; border: 1px solid #e2e8f0;">${code}</div>
          <p style="font-size: 14px; line-height: 1.5; color: #cbd5e1;">O si lo prefieres, haz clic en el botón para verificar tu cuenta automáticamente:</p>
          <p style="text-align: center; margin: 25px 0;">
            <a href="${verifyUrl}" target="_blank" style="background-color: #10b981; color: #020617; text-decoration: none; padding: 12px 28px; font-weight: bold; border-radius: 8px; display: inline-block; font-size: 14px;">Verificar mi Cuenta</a>
          </p>
          <p style="font-size: 11px; color: #64748b; margin-top: 30px; border-top: 1px solid #1e293b; padding-top: 15px; text-align: center;">Si no creaste una cuenta en investiando.app, puedes ignorar este correo de forma segura.</p>
        </div>`;
}

function resetEmail(name: string, code: string): string {
  return `
      <div style="font-family: sans-serif; max-width: 500px; margin: 0 auto; padding: 25px; border: 1px solid #1e293b; background-color: #0b0f19; color: #f8fafc; border-radius: 12px;">
        <h2 style="color: #f43f5e; font-family: monospace; border-bottom: 1px solid #1e293b; padding-bottom: 12px; margin-top: 0;">Restablecer Contraseña</h2>
        <p style="font-size: 14px;">Hola <strong>${escapeHtml(name)}</strong>,</p>
        <p style="font-size: 14px; line-height: 1.5; color: #cbd5e1;">Has solicitado restablecer la contraseña de tu terminal en investiando.app. Usa el siguiente código de 6 dígitos:</p>
        <div style="background-color: #1e293b; color: #f43f5e; font-family: monospace; font-size: 26px; font-weight: bold; text-align: center; padding: 15px; border-radius: 8px; letter-spacing: 5px; margin: 20px 0; border: 1px solid #334155;">${code}</div>
        <p style="font-size: 12px; color: #64748b; margin-top: 25px; border-top: 1px solid #1e293b; padding-top: 15px;">Este código expirará en 15 minutos. Si no solicitaste este cambio, puedes ignorar este correo de forma segura.</p>
      </div>`;
}

function verifyLinkPage(title: string, message: string, ok: boolean, confirm?: { email: string; code: string }): string {
  const action = confirm
    ? `<form method="post" action="/api/auth/verify-link"><input type="hidden" name="email" value="${escapeHtml(confirm.email)}" /><input type="hidden" name="code" value="${escapeHtml(confirm.code)}" /><button type="submit">Verificar mi cuenta</button></form>`
    : ok ? `<a href="/">Ir a investiando.app</a>` : "";
  return `<!DOCTYPE html><html lang="es"><head><title>${title} - investiando.app</title><meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>body{background:#020617;color:#f1f5f9;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:16px}
.card{background:#0f172a;border:1px solid #1e293b;padding:40px;border-radius:16px;text-align:center;max-width:400px}
h2{color:${ok ? "#10b981" : "#ef4444"};margin-top:0}p{color:#94a3b8;font-size:14px;line-height:1.5}
a,button{border:0;cursor:pointer;font-family:inherit;font-size:16px;background:#10b981;color:#020617;text-decoration:none;padding:12px 24px;font-weight:bold;border-radius:8px;display:inline-block;margin-top:20px}</style></head>
<body><div class="card"><h2>${title}</h2><p>${message}</p>${action}</div></body></html>`;
}

/** Marca el correo como verificado y completa la cartera por defecto. */
async function markVerified(c: Context<AppEnv>, row: UserRow) {
  const { data } = withDefaults(parseData(row));
  forgetAccountState(row.email);
  await c.env.DB.prepare(
    `UPDATE users SET email_verified = 1, status = CASE WHEN status = 'suspended' THEN status ELSE 'active' END,
       verification_code = NULL, verification_expires = NULL, code_attempts = 0, verified_at = ?, updated_at = ?, data = ? WHERE email = ?`
  ).bind(now(), now(), JSON.stringify(data), row.email).run();
}

/** Compara dos códigos sin que el tiempo de respuesta delate cuántos dígitos coinciden. */
function sameCode(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Aviso de seguridad cuando cambia la contraseña (en segundo plano: no retrasa ni bloquea el cambio). */
function notifyPasswordChanged(c: Context<AppEnv>, row: UserRow) {
  const html = `
      <div style="font-family: sans-serif; max-width: 500px; margin: 0 auto; padding: 25px; border: 1px solid #1e293b; background-color: #0b0f19; color: #f8fafc; border-radius: 12px;">
        <h2 style="color: #10b981; font-family: monospace; border-bottom: 1px solid #1e293b; padding-bottom: 12px; margin-top: 0;">Contraseña actualizada</h2>
        <p style="font-size: 14px;">Hola <strong>${escapeHtml(row.name)}</strong>,</p>
        <p style="font-size: 14px; line-height: 1.5; color: #cbd5e1;">La contraseña de tu cuenta de investiando.app acaba de cambiar y se han cerrado las sesiones abiertas en otros dispositivos.</p>
        <p style="font-size: 12px; color: #94a3b8; margin-top: 25px; border-top: 1px solid #1e293b; padding-top: 15px;">Si no has sido tú, restablécela cuanto antes con "¿Olvidaste tu contraseña?" y escribe a hola@investiando.app.</p>
      </div>`;
  c.executionCtx.waitUntil(sendEmail(c.env, row.email, "🔐 Tu contraseña ha cambiado - investiando.app", html));
}

/**
 * Gasta uno de los intentos del código vigente antes de comprobarlo. Es un único UPDATE condicionado, así
 * que muchas peticiones a la vez tampoco consiguen más de MAX_CODE_ATTEMPTS. Pedir otro código lo reinicia.
 */
async function claimCodeAttempt(c: Context<AppEnv>, email: string): Promise<boolean> {
  const res = await c.env.DB.prepare("UPDATE users SET code_attempts = code_attempts + 1 WHERE email = ? AND code_attempts < ?")
    .bind(email, MAX_CODE_ATTEMPTS).run();
  return !!res.meta.changes;
}

type CodeCheck = { ok: true; row: UserRow } | { ok: false; error: string };
/** Comprueba un código de verificación o de recuperación. No distingue "no existe la cuenta" de "código incorrecto". */
async function checkCode(c: Context<AppEnv>, kind: "verification" | "reset", email: string, input: unknown): Promise<CodeCheck> {
  const wrong = { ok: false as const, error: kind === "reset" ? "El código de restablecimiento es incorrecto o ha caducado" : "El código de verificación es incorrecto o ha caducado" };
  const row = await getUser(c, email);
  const code = kind === "reset" ? row?.reset_code : row?.verification_code;
  if (!row || !code) return wrong;
  if (!(await claimCodeAttempt(c, row.email))) return { ok: false, error: TOO_MANY };
  if (!sameCode(code, String(input).trim())) return wrong;
  const expires = kind === "reset" ? row.reset_expires : row.verification_expires;
  if (!expires || expires < Date.now()) return { ok: false, error: "El código ha caducado. Solicita uno nuevo." };
  return { ok: true, row };
}

// Hash con formato válido que no corresponde a ninguna contraseña (inicio de sesión sin cuenta)
const DUMMY_HASH = `pbkdf2-sha256$100000$${btoa("0".repeat(16))}$${btoa("0".repeat(32))}`;
const TOO_MANY = "Demasiados intentos con este código. Solicita uno nuevo.";

export const authRoutes = new Hono<AppEnv>();

// Límites contra bots y abuso (security/rateLimit.ts). Los correos salen del Gmail de la app (unos 500
// al día como máximo), así que también se limitan por dirección y en total.
const LIMITS = {
  signupPerHour: 5, // registros por IP
  signupPerDay: 20,
  mailPerHour: 3, // correos (registro, reenvío, recuperación) a una misma dirección
  mailPerDay: 10,
  mailGlobalPerDay: 300, // todos los correos de la app
  mailRequestsPerHour: 10, // reenvíos y recuperaciones por IP
  signinPerWindow: 30, // inicios de sesión por IP cada 15 min
  signinFailsCaptcha: 3, // fallos con un correo a partir de los que se exige Turnstile
  signinFailsIpCaptcha: 5, // fallos desde una IP (con cualquier correo) a partir de los que se exige
  signinFailsLock: 10, // fallos con un correo que bloquean ese correo 15 min
  signupTriesPerHour: 30, // intentos de registro por IP (también los que no crean cuenta)
  codeTriesPerWindow: 30, // comprobaciones de código por IP cada 15 min
};

/** Límite de correos a una dirección. Cuenta también las que no tienen cuenta, para no revelarlo. */
async function addressBlocked(c: Context<AppEnv>, email: string) {
  const over = await hitAll(c.env.DB, [
    [`mail:${email}`, LIMITS.mailPerHour, HOUR],
    [`mail-day:${email}`, LIMITS.mailPerDay, DAY],
  ]);
  if (over) {
    const mins = Math.ceil(over.retryAfter / 60);
    return tooMany(c, over.retryAfter, `Ya enviamos varios correos a esta dirección. Espera ${mins} minuto${mins === 1 ? "" : "s"} antes de pedir otro.`);
  }
  return null;
}

/** Tope de correos de toda la app: solo cuenta los que de verdad se van a enviar. */
async function globalMailBlocked(c: Context<AppEnv>) {
  const all = await hit(c.env.DB, "mail-global", LIMITS.mailGlobalPerDay, DAY);
  if (!all.ok) return tooMany(c, all.retryAfter, "Hoy no podemos enviar más correos. Inténtalo de nuevo mañana o escribe a hola@investiando.app.");
  return null;
}

/** Límite de comprobaciones de código (verificación y recuperación) por IP. */
async function codeTriesBlocked(c: Context<AppEnv>) {
  const r = await hit(c.env.DB, `code-ip:${clientIp(c)}`, LIMITS.codeTriesPerWindow, 15 * MIN);
  return r.ok ? null : tooMany(c, r.retryAfter);
}

/** Configuración pública para la pantalla de acceso (clave de Turnstile). */
authRoutes.get("/config", (c) => c.json({ turnstileSiteKey: turnstileEnabled(c.env) ? c.env.TURNSTILE_SITE_KEY : null }));

const EMAIL_FAILED = "No pudimos enviar el correo en este momento. Inténtalo de nuevo en unos minutos o escribe al soporte.";

authRoutes.post("/signup", async (c) => {
  const { name, email, password, turnstileToken } = await c.req.json().catch(() => ({} as any));
  if (typeof name !== "string" || !name.trim() || !email || typeof password !== "string" || !password) return c.json({ error: "Todos los campos son obligatorios" }, 400);
  const cleanName = name.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, NAME_MAX);
  const cleanEmail = cleanEmailOf(email);
  if (cleanEmail.length > 254 || !EMAIL_RE.test(cleanEmail)) return c.json({ error: "El correo electrónico no es válido", code: "EMAIL_NOT_ALLOWED" }, 400);
  if (String(password).length < PASSWORD_MIN) return c.json({ error: `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres`, code: "WEAK_PASSWORD" }, 400);
  const ip = clientIp(c);
  // Solo cuentan los registros que crean cuenta (equivocarse de contraseña o de correo no penaliza),
  // pero se mira antes de nada si la IP ya llegó al límite
  const [perHour, perDay] = await Promise.all([peek(c.env.DB, `signup-ip:${ip}`), peek(c.env.DB, `signup-ip-day:${ip}`)]);
  if (perHour.count >= LIMITS.signupPerHour) return tooMany(c, perHour.retryAfter);
  if (perDay.count >= LIMITS.signupPerDay) return tooMany(c, perDay.retryAfter);
  const tries = await hit(c.env.DB, `signup-try:${ip}`, LIMITS.signupTriesPerHour, HOUR);
  if (!tries.ok) return tooMany(c, tries.retryAfter);
  if (!(await verifyTurnstile(c, turnstileToken))) return captchaFailed(c);
  // Correo desechable o dominio sin correo, y contraseña débil o filtrada (DNS y HIBP en paralelo)
  const [badEmail, weak] = await Promise.all([emailRejection(cleanEmail), passwordRejection(String(password), cleanEmail)]);
  if (badEmail) return c.json({ error: badEmail, code: "EMAIL_NOT_ALLOWED" }, 400);
  if (weak) return c.json({ error: weak, code: "WEAK_PASSWORD" }, 400);
  if (await getUser(c, cleanEmail)) return c.json({ error: "El correo electrónico ya está registrado", code: "ALREADY_REGISTERED" }, 400);
  const mailOver = (await addressBlocked(c, cleanEmail)) ?? (await globalMailBlocked(c));
  if (mailOver) return mailOver;
  await Promise.all([
    hit(c.env.DB, `signup-ip:${ip}`, LIMITS.signupPerHour, HOUR),
    hit(c.env.DB, `signup-ip-day:${ip}`, LIMITS.signupPerDay, DAY),
  ]);

  const code = sixDigitCode();
  const id = "user_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const { data } = withDefaults({});
  await c.env.DB.prepare(
    `INSERT INTO users (email, id, name, password_hash, email_verified, status, verification_code, verification_expires, data, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, 'active', ?, ?, ?, ?, ?)`
  ).bind(cleanEmail, id, cleanName, await hashPassword(password), code, Date.now() + VERIFY_CODE_TTL_MS, JSON.stringify(data), now(), now()).run();
  forgetAccountState(cleanEmail);

  const verifyUrl = `${appUrl(c)}/api/auth/verify-link?email=${encodeURIComponent(cleanEmail)}&code=${code}`;
  // Se espera al envío para que la pantalla sepa si el correo salió (la cuenta queda creada igualmente
  // y el código se puede reenviar)
  const sent = await deliverEmail(c.env, cleanEmail, "🔑 Verifica tu cuenta en investiando.app", verificationEmail(cleanName, code, verifyUrl, false));
  return c.json({ success: true, email: cleanEmail, emailSent: sent.ok });
});

authRoutes.post("/verify", async (c) => {
  const { email, code } = await c.req.json().catch(() => ({} as any));
  if (!email || !code) return c.json({ error: "El correo y el código son obligatorios" }, 400);
  const blockedIp = await codeTriesBlocked(c);
  if (blockedIp) return blockedIp;
  const check = await checkCode(c, "verification", cleanEmailOf(email), code);
  if ("error" in check) return c.json({ error: check.error, code: "BAD_CODE" }, 400);
  const row = check.row;
  if (row.status === "suspended") return c.json({ error: "Acceso suspendido. Comunícate con el administrador.", code: "ACCOUNT_SUSPENDED" }, 403);
  await markVerified(c, row);
  await createSession(c, { email: row.email, id: row.id, epoch: row.session_epoch });
  return c.json({ success: true, user: publicUser(row) });
});

// Enlace del correo. Abrirlo solo muestra un botón: muchos servidores de correo visitan los enlaces para
// analizarlos y verificarían la cuenta sin que nadie la haya pedido.
const htmlPage = (c: Context<AppEnv>, html: string, status: 200 | 400 | 429 = 200) => {
  c.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  c.header("Referrer-Policy", "same-origin"); // la dirección lleva el código
  return c.html(html, status);
};

authRoutes.get("/verify-link", (c) => {
  const email = cleanEmailOf(c.req.query("email"));
  const code = String(c.req.query("code") ?? "").trim();
  if (!email || !code) return htmlPage(c, verifyLinkPage("Error de verificación", "Faltan parámetros requeridos.", false), 400);
  return htmlPage(c, verifyLinkPage("Verifica tu cuenta", `Confirma que <strong>${escapeHtml(email)}</strong> es tu correo para activar tu cuenta de investiando.app.`, true, { email, code }));
});

authRoutes.post("/verify-link", async (c) => {
  const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
  const email = cleanEmailOf(form.email);
  if (await codeTriesBlocked(c)) {
    return htmlPage(c, verifyLinkPage("Demasiados intentos", "Espera unos minutos y vuelve a abrir el enlace.", false), 429);
  }
  const check = await checkCode(c, "verification", email, form.code ?? "");
  if ("error" in check) {
    return htmlPage(c, verifyLinkPage("Enlace de verificación no válido", "El enlace ya se usó o ha caducado. Inicia sesión en investiando.app: si tu cuenta sigue pendiente, podrás pedir otro.", false), 400);
  }
  await markVerified(c, check.row);
  return htmlPage(c, verifyLinkPage("¡Cuenta verificada!", `Tu correo <strong>${escapeHtml(email)}</strong> ha sido verificado. Ya puedes iniciar sesión.`, true));
});

/** Espera parecida a la de enviar un correo, para que el tiempo de respuesta no delate si la cuenta existe. */
const mailDelay = () => new Promise((r) => setTimeout(r, 900 + (crypto.getRandomValues(new Uint8Array(1))[0] / 255) * 900));

authRoutes.post("/resend", async (c) => {
  const { email, turnstileToken } = await c.req.json().catch(() => ({} as any));
  if (!email) return c.json({ error: "El correo es obligatorio" }, 400);
  const r = await hit(c.env.DB, `mailreq-ip:${clientIp(c)}`, LIMITS.mailRequestsPerHour, HOUR);
  if (!r.ok) return tooMany(c, r.retryAfter);
  if (!(await verifyTurnstile(c, turnstileToken))) return captchaFailed(c);
  const cleanEmail = cleanEmailOf(email);
  const over = await addressBlocked(c, cleanEmail);
  if (over) return over;
  const row = await getUser(c, cleanEmail);
  // Misma respuesta si no hay cuenta o ya está verificada
  if (!row || row.email_verified) {
    await mailDelay();
    return c.json({ success: true, message: "Si la cuenta está pendiente de verificar, te hemos enviado un código." });
  }
  const mailOver = await globalMailBlocked(c);
  if (mailOver) return mailOver;

  const code = sixDigitCode();
  await c.env.DB.prepare("UPDATE users SET verification_code = ?, verification_expires = ?, code_attempts = 0, updated_at = ? WHERE email = ?").bind(code, Date.now() + VERIFY_CODE_TTL_MS, now(), row.email).run();
  const verifyUrl = `${appUrl(c)}/api/auth/verify-link?email=${encodeURIComponent(row.email)}&code=${code}`;
  const sent = await deliverEmail(c.env, row.email, "🔑 [Nuevo Código] Verifica tu cuenta en investiando.app", verificationEmail(row.name, code, verifyUrl, true));
  if (!sent.ok) return c.json({ error: EMAIL_FAILED, code: "EMAIL_NOT_SENT" }, 502);
  return c.json({ success: true, message: "Si la cuenta está pendiente de verificar, te hemos enviado un código." });
});

authRoutes.post("/signin", async (c) => {
  const { email, password, turnstileToken } = await c.req.json().catch(() => ({} as any));
  if (!email || !password) return c.json({ error: "El correo y la contraseña son obligatorios" }, 400);
  const db = c.env.DB;
  const ip = clientIp(c);
  const cleanEmail = cleanEmailOf(email);
  const r = await hit(db, `signin-ip:${ip}`, LIMITS.signinPerWindow, 15 * MIN);
  if (!r.ok) return tooMany(c, r.retryAfter);
  const [fails, ipFails] = await Promise.all([peek(db, `signin-fail:${cleanEmail}`), peek(db, `signin-fail-ip:${ip}`)]);
  if (fails.count >= LIMITS.signinFailsLock) {
    const mins = Math.ceil(fails.retryAfter / 60);
    return tooMany(c, fails.retryAfter, `Demasiados intentos fallidos con esta cuenta. Espera ${mins} minuto${mins === 1 ? "" : "s"} o usa "¿Olvidaste tu contraseña?".`);
  }
  // Tras varios fallos se exige Turnstile (antes de comprobar nada, para no dar pistas)
  if ((fails.count >= LIMITS.signinFailsCaptcha || ipFails.count >= LIMITS.signinFailsIpCaptcha) && !(await verifyTurnstile(c, turnstileToken))) {
    return captchaFailed(c);
  }
  const failed = () =>
    Promise.all([hit(db, `signin-fail:${cleanEmail}`, 1e9, 15 * MIN), hit(db, `signin-fail-ip:${ip}`, 1e9, 15 * MIN)]);
  const row = await getUser(c, cleanEmail);
  const pass = String(password);
  // Sin cuenta se calcula igualmente un hash: ni la respuesta ni el tiempo dicen si el correo está registrado
  const stored = row?.password_hash ?? DUMMY_HASH;
  const ok =
    pass.length <= PASSWORD_MAX &&
    ((await verifyPassword(pass, stored)) || (pass.trim() !== pass && (await verifyPassword(pass.trim(), stored)))) &&
    !!row?.password_hash;
  if (!row || !ok) {
    await failed();
    return c.json({ error: "Correo o contraseña incorrectos.", code: "BAD_CREDENTIALS" }, 401);
  }
  await clear(db, `signin-fail:${cleanEmail}`);
  // La contraseña se comprueba antes que el estado para no revelar datos de la cuenta a quien no la conoce.
  if (!row.email_verified) {
    return c.json({ error: "Tu cuenta está pendiente de verificación. Revisa tu correo y haz clic en el enlace de activación.", code: "EMAIL_NOT_VERIFIED", needsVerification: true }, 403);
  }
  if (row.status === "suspended") {
    return c.json({ error: "Acceso suspendido. Comunícate con el administrador.", code: "ACCOUNT_SUSPENDED" }, 403);
  }

  const { data, changed } = withDefaults(parseData(row));
  await c.env.DB.prepare(
    changed ? "UPDATE users SET last_login = ?, data = ? WHERE email = ?" : "UPDATE users SET last_login = ? WHERE email = ?"
  ).bind(...(changed ? [now(), JSON.stringify(data), row.email] : [now(), row.email])).run();

  await createSession(c, { email: row.email, id: row.id, epoch: row.session_epoch });
  return c.json({ success: true, user: publicUser(row) });
});

authRoutes.post("/forgot-request", async (c) => {
  const { email, turnstileToken } = await c.req.json().catch(() => ({} as any));
  if (!email) return c.json({ error: "El correo es obligatorio" }, 400);
  const r = await hit(c.env.DB, `mailreq-ip:${clientIp(c)}`, LIMITS.mailRequestsPerHour, HOUR);
  if (!r.ok) return tooMany(c, r.retryAfter);
  if (!(await verifyTurnstile(c, turnstileToken))) return captchaFailed(c);
  const cleanEmail = cleanEmailOf(email);
  const over = await addressBlocked(c, cleanEmail);
  if (over) return over;
  const generic = { success: true, email: cleanEmail, message: "Si hay una cuenta con ese correo, te hemos enviado un código." };
  const row = await getUser(c, cleanEmail);
  if (!row) {
    await mailDelay();
    return c.json(generic);
  }
  const mailOver = await globalMailBlocked(c);
  if (mailOver) return mailOver;

  const code = sixDigitCode();
  await c.env.DB.prepare("UPDATE users SET reset_code = ?, reset_expires = ?, code_attempts = 0, updated_at = ? WHERE email = ?")
    .bind(code, Date.now() + RESET_CODE_TTL_MS, now(), row.email).run();
  const sent = await deliverEmail(c.env, row.email, "🔒 Restablecer Contraseña - investiando.app", resetEmail(row.name, code));
  if (!sent.ok) return c.json({ error: EMAIL_FAILED, code: "EMAIL_NOT_SENT" }, 502);
  return c.json(generic);
});

authRoutes.post("/forgot-reset", async (c) => {
  const { email, code, newPassword } = await c.req.json().catch(() => ({} as any));
  if (!email || !code || !newPassword) return c.json({ error: "Todos los campos son obligatorios" }, 400);
  if (String(newPassword).length < PASSWORD_MIN) return c.json({ error: `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres`, code: "WEAK_PASSWORD" }, 400);
  const blockedIp = await codeTriesBlocked(c);
  if (blockedIp) return blockedIp;
  const check = await checkCode(c, "reset", cleanEmailOf(email), code);
  if ("error" in check) return c.json({ error: check.error, code: "BAD_CODE" }, 400);
  const row = check.row;
  // El código sigue valiendo si se rechaza la contraseña: se puede probar con otra (sin gastar intentos)
  const weak = await passwordRejection(String(newPassword), row.email);
  if (weak) await c.env.DB.prepare("UPDATE users SET code_attempts = 0 WHERE email = ?").bind(row.email).run();
  if (weak) return c.json({ error: weak, code: "WEAK_PASSWORD" }, 400);
  // El código prueba que controla el correo, así que también queda verificado.
  await c.env.DB.prepare(
    `UPDATE users SET password_hash = ?, reset_code = NULL, reset_expires = NULL, code_attempts = 0,
       session_epoch = session_epoch + 1, email_verified = 1, verified_at = COALESCE(verified_at, ?), updated_at = ? WHERE email = ?`
  ).bind(await hashPassword(String(newPassword)), now(), now(), row.email).run();
  // Las sesiones abiertas con la contraseña anterior dejan de valer (session_epoch)
  forgetAccountState(row.email);
  notifyPasswordChanged(c, row);
  // Quien controla el correo levanta el bloqueo por intentos fallidos (que un tercero pudo provocar)
  await clear(c.env.DB, `signin-fail:${row.email}`);
  return c.json({ success: true, message: "Contraseña actualizada exitosamente." });
});

authRoutes.post("/me", async (c) => {
  const session = await readSession(c);
  const row = session && (await getUser(c, session.email));
  if (!row) return c.json({ error: "No autorizado", code: "SESSION_EXPIRED" }, 401);
  return c.json({ success: true, user: publicUser(row) });
});

authRoutes.post("/logout", (c) => {
  clearSession(c);
  return c.json({ success: true });
});

// --- Datos de la app del usuario (carteras, posiciones, watchlist, margen) ---
export const userRoutes = new Hono<AppEnv>();

userRoutes.use("*", requireUser);

userRoutes.get("/get-cloud-data", async (c) => {
  const session = c.get("user");
  const asked = cleanEmailOf(c.req.query("email"));
  if (asked && asked !== session.email) return c.json({ error: "No autorizado" }, 403);
  const row = await getUser(c, session.email);
  if (!row) return c.json({ success: true, data: null });
  return c.json({ success: true, data: { ...parseData(row), email: row.email, name: row.name, updatedAt: row.updated_at } });
});

userRoutes.post("/save-cloud-data", async (c) => {
  const session = c.get("user");
  const { email, data } = await c.req.json().catch(() => ({} as any));
  if (!data || typeof data !== "object" || Array.isArray(data)) return c.json({ error: "Datos requeridos" }, 400);
  if (email && cleanEmailOf(email) !== session.email) return c.json({ error: "No autorizado" }, 403);

  // Solo los campos que usa la app: `data` no es un almacén libre
  const patch: Record<string, unknown> = {};
  for (const k of CLOUD_KEYS) if (k in data) patch[k] = data[k];
  if (Object.keys(patch).length === 0) return c.json({ success: true });
  patch.updatedAt = now();
  const json = JSON.stringify(patch);

  // json_patch mezcla en el servidor (como el merge de Firestore) sin leer y reescribir todo. El tope se
  // aplica al resultado, no solo a lo que llega.
  const res = await c.env.DB.prepare("UPDATE users SET data = json_patch(data, ?1), updated_at = ?2 WHERE email = ?3 AND length(json_patch(data, ?1)) <= ?4")
    .bind(json, now(), session.email, MAX_DATA_CHARS).run();
  if (!res.meta.changes) return c.json({ error: "Datos demasiado grandes", code: "TOO_LARGE" }, 413);
  return c.json({ success: true });
});

/** Pide la contraseña actual para las operaciones delicadas. Devuelve la fila o la respuesta de error. */
async function confirmPassword(c: Context<AppEnv>, password: unknown): Promise<{ row: UserRow } | { fail: Response }> {
  const session = c.get("user");
  const r = await hit(c.env.DB, `pwd:${session.id}`, 10, HOUR);
  if (!r.ok) return { fail: tooMany(c, r.retryAfter) };
  const row = await getUser(c, session.email);
  if (!row || typeof password !== "string" || password.length > PASSWORD_MAX || !(await verifyPassword(password, row.password_hash))) {
    return { fail: c.json({ error: "La contraseña actual no es correcta.", code: "WRONG_PASSWORD" }, 403) };
  }
  return { row };
}

// Cambiar la contraseña: cierra las sesiones de los demás dispositivos y mantiene esta
userRoutes.post("/change-password", async (c) => {
  const { currentPassword, newPassword } = await c.req.json().catch(() => ({} as any));
  const check = await confirmPassword(c, currentPassword);
  if ("fail" in check) return check.fail;
  const { row } = check;
  const weak = await passwordRejection(String(newPassword ?? ""), row.email);
  if (weak) return c.json({ error: weak, code: "WEAK_PASSWORD" }, 400);
  const epoch = row.session_epoch + 1;
  await c.env.DB.prepare("UPDATE users SET password_hash = ?, session_epoch = ?, reset_code = NULL, reset_expires = NULL, updated_at = ? WHERE email = ?")
    .bind(await hashPassword(String(newPassword)), epoch, now(), row.email).run();
  forgetAccountState(row.email);
  notifyPasswordChanged(c, row);
  await createSession(c, { email: row.email, id: row.id, epoch });
  return c.json({ success: true });
});

userRoutes.post("/logout-others", async (c) => {
  const session = c.get("user");
  const row = await c.env.DB.prepare("UPDATE users SET session_epoch = session_epoch + 1 WHERE email = ? RETURNING session_epoch")
    .bind(session.email).first<{ session_epoch: number }>();
  if (!row) return c.json({ error: "Usuario no encontrado" }, 404);
  forgetAccountState(session.email);
  await createSession(c, { email: session.email, id: session.id, epoch: row.session_epoch });
  return c.json({ success: true });
});

// Baja definitiva (derecho de supresión). Con una suscripción que se va a renovar hay que cancelarla antes:
// borrar la cuenta no detiene los cobros de Paddle.
userRoutes.post("/delete-account", async (c) => {
  const { password } = await c.req.json().catch(() => ({} as any));
  const check = await confirmPassword(c, password);
  if ("fail" in check) return check.fail;
  const { row } = check;
  if (row.role === "admin") return c.json({ error: "La cuenta de administrador no se puede eliminar desde aquí.", code: "ADMIN_ACCOUNT" }, 400);
  const sub = await c.env.DB.prepare(
    "SELECT 1 AS x FROM subscriptions WHERE (user_id = ? OR (user_id IS NULL AND lower(email) = ?)) AND status IN ('trialing','active','past_due') AND cancel_at IS NULL"
  ).bind(row.id, row.email).first();
  if (sub) return c.json({ error: "Tienes una suscripción activa. Cancélala primero en \"Gestionar suscripción\" y vuelve a intentarlo.", code: "ACTIVE_SUBSCRIPTION" }, 409);
  await deleteAccount(c.env.DB, row);
  forgetAccountState(row.email);
  clearSession(c);
  return c.json({ success: true });
});
