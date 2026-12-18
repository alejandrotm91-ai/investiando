import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../env";
import { hit, tooMany, DAY } from "./rateLimit";

// Cupo diario de IA (cada llamada a Claude cuesta dinero). Solo cuentan las peticiones POST (las que
// llaman a Claude); los admin no tienen cupo. Además hay un tope diario para toda la app, por si muchas
// cuentas (p. ej. bots con correos desechables) se reparten el gasto.
export const AI_DAILY_LIMITS: Record<string, number> = {
  "/api/chat": 30,
  "/api/financials-analysis": 15,
  "/api/news": 10,
  "/api/portfolio/generate-ai": 5,
  "/api/portfolio/extract-from-image": 5,
  "/api/watchlist/scan-sector": 5,
  "/api/portfolio/ai-report": 10,
};
export const AI_GLOBAL_DAILY_LIMIT = 400;

export const aiQuota: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method !== "POST") return next();
  const user = c.get("user");
  const db = c.env.DB;
  const role = await db.prepare("SELECT role FROM users WHERE id = ?").bind(user.id).first<{ role: string | null }>().catch(() => null);
  if (role?.role === "admin") return next();
  const path = c.req.path;
  // Informe IA desactivado (AI_REPORT_ENABLED): se rechaza antes de contar
  if (path === "/api/portfolio/ai-report" && c.env.AI_REPORT_ENABLED !== "true") {
    return c.json({ error: "El Informe IA está desactivado temporalmente.", code: "AI_REPORT_DISABLED" }, 403);
  }
  const limit = AI_DAILY_LIMITS[path] ?? 10;
  // Primero el cupo del usuario y solo si cabe el global: quien ya agotó el suyo no gasta el de todos
  const mine = await hit(db, `ai:${path}:${user.id}`, limit, DAY);
  const over = mine.ok ? await hit(db, "ai:global", AI_GLOBAL_DAILY_LIMIT, DAY) : mine;
  if (!over.ok) {
    const hours = Math.ceil(over.retryAfter / 3600);
    return tooMany(
      c,
      over.retryAfter,
      mine.ok
        ? "La IA ha llegado a su límite diario de uso. Vuelve a intentarlo más tarde."
        : `Has llegado al límite diario de esta función de IA. Vuelve a intentarlo en ${hours} hora${hours === 1 ? "" : "s"}.`
    );
  }
  return next();
};
