// Rutas de los superinversores con datos de sus 13F de la SEC (sincronización en sec/superinvestors13f.ts).
import { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireAdmin } from "./admin/routes";
import { latest13F, sync13F, FILERS } from "./sec/superinvestors13f";

export const superinvestorRoutes = new Hono<AppEnv>();

// Carteras de la SEC para el navegador (público: la pantalla de superinversores no exige sesión)
superinvestorRoutes.get("/holdings", async (c) => {
  const investors = await latest13F(c.env.DB);
  return c.json({ investors }, 200, { "Cache-Control": "public, max-age=300" });
});

// Sincronización manual (admin): { investor?, force? }
superinvestorRoutes.post("/sync", requireAdmin, async (c) => {
  const body: any = await c.req.json().catch(() => ({}));
  const list = body.investor ? [String(body.investor)] : Object.keys(FILERS);
  const out: Record<string, unknown> = {};
  for (const k of list) {
    try {
      out[k] = await sync13F(c.env.DB, k, c.env.SEC_USER_AGENT, !!body.force);
    } catch (e) {
      out[k] = { error: String((e as Error)?.message || e) };
    }
  }
  return c.json(out);
});
