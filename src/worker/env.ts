import type { SessionUser } from "./auth/session";

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  // Límite de peticiones por IP (security/http.ts): toda la API y las rutas costosas
  RL_API?: RateLimit;
  RL_COSTLY?: RateLimit;
  CLAUDE_PROXY?: Fetcher; // proxy de la API de Claude ubicado en EE. UU. (workers/claude-proxy)
  // Secretos (npx wrangler secret put NOMBRE)
  SESSION_SECRET: string;
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_WORKSPACE_ID?: string; // solo si la clave es de organización, no de un workspace
  // Correo por SMTP (como el servidor antiguo; p. ej. Gmail con contraseña de aplicación)
  SMTP_HOST?: string;
  SMTP_PORT?: string; // 465 (TLS directo, por defecto) o 587 (STARTTLS)
  SMTP_USER?: string;
  SMTP_PASS?: string;
  SMTP_FROM?: string; // "investiando <cuenta@gmail.com>"; por defecto, SMTP_USER
  // Alternativa: Resend (si no hay SMTP)
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  SEC_USER_AGENT?: string; // identificación ante la SEC, p. ej. "investiando.app contacto@dominio.com"
  // Cobros con Paddle (billing.ts). Públicas: entorno, client token y los dos precios; secretas: API key y
  // secreto del webhook
  PADDLE_ENV?: string; // "sandbox" | "production"
  PADDLE_CLIENT_TOKEN?: string;
  PADDLE_PRICE_MONTHLY?: string;
  PADDLE_PRICE_ANNUAL?: string;
  PADDLE_API_KEY?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  // Cloudflare Turnstile (security/turnstile.ts): clave pública y secreta del widget. Sin las dos no se exige
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  // Informe IA: "true" lo abre a todos los usuarios Pro; si no, solo lo generan los admin (aiReport.ts)
  AI_REPORT_ENABLED?: string;
  // Variables opcionales
  APP_URL?: string;
}

export type AppEnv = { Bindings: Env; Variables: { user: SessionUser } };
