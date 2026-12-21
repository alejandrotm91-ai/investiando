// Mensajes de error de la API en los dos idiomas: el servidor manda un código (`code`) y su texto en
// español; en inglés se traduce por código y, si no hay, por el tipo de respuesta.

type Lang = "EN" | "ES";
interface ApiErrorBody { error?: string; code?: string; retryAfter?: number }

const EN: Record<string, string> = {
  ACCOUNT_SUSPENDED: "Account suspended. Contact the administrator.",
  ACTIVE_SUBSCRIPTION: "You have an active subscription. Cancel it first from \"Manage subscription\" and try again.",
  ADMIN_ACCOUNT: "The administrator account can't be deleted from here.",
  AI_REPORT_DISABLED: "The AI Report is temporarily disabled.",
  AI_UNAVAILABLE: "The AI service isn't available right now. Try again in a few minutes.",
  ALREADY_REGISTERED: "That email is already registered.",
  BAD_CODE: "That code is wrong or has expired. Request a new one.",
  BAD_CREDENTIALS: "Wrong email or password.",
  BAD_IMAGE: "We couldn't read that image. Use a PNG, JPG, WEBP or GIF screenshot of up to 5 MB.",
  BAD_TICKER: "That ticker isn't valid.",
  CAPTCHA_REQUIRED: "We couldn't confirm you're not a robot. Complete the check and try again.",
  EMAIL_NOT_ALLOWED: "That email address can't be used. Use a personal or work address that receives email.",
  EMAIL_NOT_SENT: "We couldn't send the email. Try again in a few minutes.",
  EMAIL_NOT_VERIFIED: "Account pending verification. Check your email, including Spam.",
  NO_DATA: "No market data available right now. Try again in a few minutes.",
  SESSION_EXPIRED: "Your session has expired. Sign in again.",
  TOO_LARGE: "The data sent is too large.",
  WEAK_PASSWORD: "That password isn't safe: use at least 8 characters, don't include your email and avoid passwords that have appeared in data leaks.",
  WRONG_PASSWORD: "Your current password isn't correct.",
};

// Códigos cuyo texto del servidor no está en español
const ES: Record<string, string> = {
  AI_UNAVAILABLE: "La IA no está disponible ahora mismo. Inténtalo de nuevo en unos minutos.",
  BAD_IMAGE: "No hemos podido leer esa imagen. Usa una captura PNG, JPG, WEBP o GIF de hasta 5 MB.",
  NO_DATA: "No hay datos de mercado disponibles ahora mismo. Inténtalo de nuevo en unos minutos.",
};

export function apiErrorMessage(body: ApiErrorBody | null | undefined, status: number, language: Lang, fallback?: { EN: string; ES: string }): string {
  const code = body?.code ?? "";
  if (language === "ES") {
    if (ES[code]) return ES[code];
    if (body?.error && (status < 500 || code)) return body.error;
    return fallback?.ES ?? (status === 429 ? "Demasiadas solicitudes. Espera un momento e inténtalo de nuevo." : "Algo ha fallado. Inténtalo de nuevo en unos minutos.");
  }
  if (code === "RATE_LIMITED" || status === 429) {
    const s = Number(body?.retryAfter) || 0;
    if (s > 5400) return `Too many requests. Try again in about ${Math.round(s / 3600)} hours.`;
    const m = Math.max(1, Math.ceil(s / 60));
    return s ? `Too many requests. Try again in ${m} minute${m === 1 ? "" : "s"}.` : "Too many requests. Wait a moment and try again.";
  }
  return EN[code] ?? fallback?.EN ?? "Something went wrong. Try again in a few minutes.";
}

/** Cuerpo JSON de una respuesta, o null (p. ej. una página de error de la red). */
export const readJson = (res: Response): Promise<any> => res.json().catch(() => null);
