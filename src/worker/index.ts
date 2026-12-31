import { Hono } from "hono";
import type { AppEnv } from "./env";
import { legacyApp } from "./legacy/express-shim";
import { registerLegacyRoutes } from "./legacy/routes";
import { authRoutes, userRoutes } from "./auth/routes";
import { requireUser } from "./auth/session";
import { adminRoutes, smtpRoutes } from "./admin/routes";
import { secRoutes } from "./sec/routes";
import { sectorMapRoutes } from "./sectorMap";
import { commodityMapRoutes } from "./commodityMap";
import { scoreRoutes } from "./scores";
import { etfRoutes } from "./etf";
import { apply13F, run13FCron } from "./sec/superinvestors13f";
import { superinvestorRoutes } from "./superinvestorRoutes";
import { earningsRoutes, warmEarnings } from "./earningsCalendar";
import { generateAiPortfolio } from "./aiPortfolio";
import { getAiReport, postAiReport } from "./aiReport";
import { billingRoutes, requirePro, requirePaidPro } from "./billing";
import { aiQuota } from "./security/aiQuota";
import { purgeExpired } from "./security/rateLimit";
import { runSecCron } from "./sec/sync";
import { runSegmentsCron } from "./sec/segmentSync";
import { runPreviewsCron } from "./sec/earnings";
import { runRecastsCron } from "./sec/recast";
import { runKpisCron } from "./sec/kpis";
import { runForeignCron } from "./sec/foreign";
import { startFetchBudget, endFetchBudget } from "./sec/client";
import { dipRoutes, runDipCron, DIP_CRON } from "./dipFinder";
import { estimatesRoutes, runEstimatesCron } from "./estimates";
import { securityHeaders, sameOrigin, limitBody, limitByIp, sessionGate, edgeCache, checkTickerParam } from "./security/http";

// API de investiando en Cloudflare Workers.
const app = new Hono<AppEnv>();

// Un fallo inesperado nunca enseña su mensaje interno: se registra con una referencia y se devuelve esa.
app.onError((e, c) => {
  const ref = crypto.randomUUID().slice(0, 8);
  console.error(`Error ${ref} ${c.req.method} ${c.req.path}`, e);
  return c.json({ error: "Error interno. Inténtalo de nuevo en unos minutos.", code: "INTERNAL", ref }, 500);
});

// Defensas de toda la API (security/http.ts), en este orden: cabeceras, origen (CSRF), límite por IP,
// tamaño del cuerpo y sesión. Una ruta nueva nace protegida; las públicas son las de PUBLIC en http.ts.
app.use("/api/*", securityHeaders, sameOrigin, limitByIp, limitBody, sessionGate);

// Rutas con el ticker en la dirección
for (const p of ["/api/stock/:t", "/api/chart/:t", "/api/valuation/:t", "/api/estimates/:t", "/api/etf/:t", "/api/sec/financials/:t", "/api/sec/segments/:t", "/api/sec/preview/:t", "/api/sec/kpis/:t", "/api/portfolio/financials/:t"]) app.use(p, checkTickerParam);

// Funciones Pro también en el servidor (la interfaz ya las oculta)
app.use("/api/sec/kpis/:t", requirePro);
app.use("/api/sec/segments/:t", requirePro);
app.use("/api/dipfinder", async (c, next) => (c.req.query("only") ? next() : requirePro(c, next)));

// Datos iguales para todos: una consulta a Yahoo o D1 por ventana aunque haya muchos usuarios a la vez
const MINUTE = 60;
app.use("/api/stock/:t", edgeCache(20));
app.use("/api/chart/:t", edgeCache((c) => (c.req.query("range") === "1D" ? MINUTE : 5 * MINUTE)));
app.use("/api/valuation/:t", edgeCache(15 * MINUTE));
app.use("/api/portfolio/financials/:t", edgeCache(20 * MINUTE));
app.use("/api/estimates/:t", edgeCache(60 * MINUTE));
app.use("/api/estimates", requirePro, edgeCache(60 * MINUTE)); // la usa el Stock Screener
app.use("/api/etf/:t", edgeCache(30 * MINUTE));
app.use("/api/dipfinder/etfs", requirePro, edgeCache(30 * MINUTE));
app.use("/api/sec/financials/:t", edgeCache(10 * MINUTE));
app.use("/api/sec/segments/:t", edgeCache(10 * MINUTE));
app.use("/api/sec/kpis/:t", edgeCache(10 * MINUTE));
app.use("/api/sec/preview/:t", edgeCache(10 * MINUTE));
app.use("/api/dipfinder", edgeCache((c) => (c.req.query("extra") || c.req.query("only") ? 0 : c.req.query("rest") ? 10 * MINUTE : 2 * MINUTE)));
app.use("/api/scores/benchmarks", edgeCache(30 * MINUTE));
app.use("/api/market/*", edgeCache(30));
app.use("/api/superinvestors/holdings", edgeCache(5 * MINUTE));
app.use("/api/superinvestors/stats", edgeCache(MINUTE));
app.use("/api/earnings/*", edgeCache(5 * MINUTE));
app.use("/api/search", edgeCache(10 * MINUTE));
app.use("/api/fx", edgeCache(5 * MINUTE));

app.get("/api/health", async (c) => {
  // Comprueba también que la base D1 responde.
  const db = await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>().catch(() => null);
  // Desde dónde sale el proxy de Claude (debe ser EE. UU.)
  const claudeProxy = c.req.query("proxy") && c.env.CLAUDE_PROXY ? await c.env.CLAUDE_PROXY.fetch("https://proxy.internal/__trace").then((r) => r.text()).catch((e) => String(e)) : undefined;
  return c.json({ status: db?.ok === 1 ? "ok" : "degraded", d1: db?.ok === 1, ...(claudeProxy !== undefined ? { claudeProxy } : {}) });
});

// Fase 3: usuarios en D1 (registro, sesión, recuperación de contraseña y datos de la app).
app.route("/api/auth", authRoutes);
app.route("/api/user", userRoutes);

// Fase 5: administración, solo para usuarios con role = 'admin' en D1.
app.route("/api/admin", adminRoutes);
app.route("/api/smtp", smtpRoutes);

// Estados financieros oficiales de la SEC (10-K/10-Q), guardados en D1.
app.route("/api/sec", secRoutes);

// Mapa de calor por acciones de Market (unas 25-30 empresas por sector, tamaño = capitalización).
app.route("/api/market/sector-map", sectorMapRoutes);
app.route("/api/market/commodity-map", commodityMapRoutes);

// Referencia del score de salud (Holdings → Health): métricas reales de las empresas con estados de la SEC.
app.route("/api/scores", scoreRoutes);

// ETF y fondos: qué hay dentro (Yahoo + N-PORT de la SEC) y métricas mirando a través (etf.ts).
app.route("/api/etf", etfRoutes);

// Superinversores: carteras de sus 13F de la SEC (sec/superinvestors13f.ts). El middleware pone los
// datos de la SEC en SUPERINVESTORS antes de las rutas antiguas (/stats).
app.use("/api/superinvestors/*", async (c, next) => {
  await apply13F(c.env.DB);
  await next();
});
app.route("/api/superinvestors", superinvestorRoutes);
// Calendario de resultados de todo el mercado (pestaña Earnings).
app.route("/api/earnings", earningsRoutes);
// Dip Finder (botón Dip del Stock Screener): acciones por debajo de su valoración habitual (dipFinder.ts)
app.route("/api/dipfinder", dipRoutes);
// Previsiones de los analistas (estimates.ts)
app.route("/api/estimates", estimatesRoutes);

// Fase 4: cada consulta a Claude cuesta dinero, así que las rutas de IA exigen sesión.
const AI_ROUTES = [
  "/api/portfolio/generate-ai",
  "/api/portfolio/extract-from-image",
  "/api/portfolio/ai-report",
];
// Cupo diario por usuario y tope global (security/aiQuota.ts)
// Crear carteras con IA: solo Pro de verdad (suscripción o admin), también mientras Paddle no esté activo.
// Antes del cupo para que un rechazo no lo gaste.
app.use("/api/portfolio/generate-ai", requireUser, requirePaidPro);
for (const path of AI_ROUTES) app.use(path, requireUser, requirePro, aiQuota);

// Cobros con Paddle: configuración, estado del plan, portal de cliente y webhook (billing.ts)
app.route("/api/billing", billingRoutes);

// Crear portafolio con IA: universo y métricas reales (referencia del score) + Claude; sin IA, ranking
// cuantitativo (aiPortfolio.ts). Va antes de las rutas antiguas, que tenían su versión con listas fijas.
app.post("/api/portfolio/generate-ai", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  try {
    return c.json(await generateAiPortfolio(body, (p) => c.executionCtx.waitUntil(p)));
  } catch (e: any) {
    console.error("generate-ai", e);
    return c.json({ error: body?.language === "EN" ? "No market data available right now. Try again in a few minutes." : "No hay datos de mercado disponibles ahora mismo. Inténtalo de nuevo en unos minutos.", code: "NO_DATA" }, 503);
  }
});

// Informe de cartera con IA (pestaña "Informe IA"): cifras calculadas en el navegador + Opus 5.5 con
// esfuerzo alto; el último informe de cada cartera se guarda en D1 (aiReport.ts).
app.get("/api/portfolio/ai-report", getAiReport);
app.post("/api/portfolio/ai-report", postAiReport);

// Rutas de datos heredadas de la versión Express (mercado con Yahoo Finance e IA con Claude).
registerLegacyRoutes(legacyApp(app));

app.all("/api/*", (c) => c.json({ error: `API route ${c.req.method} ${c.req.path} not found` }, 404));

// Aquí solo llega lo que no es un archivo de dist/ (esos los sirve Cloudflare sin pasar por el Worker).
// Un archivo que no existe es un 404 sin caché: si se respondiera con la página, un navegador que entrara
// mientras se publica una versión guardaría HTML en lugar del código. El resto de direcciones son de la app.
app.all("*", (c) => {
  const { pathname } = new URL(c.req.url);
  if (pathname.startsWith("/static/") || pathname.startsWith("/.") || /\.[a-z0-9]{1,8}$/i.test(pathname)) {
    return c.text("Not found", 404, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  }
  if (c.req.method !== "GET" && c.req.method !== "HEAD") return c.text("Method not allowed", 405, { Allow: "GET, HEAD" });
  return c.env.ASSETS.fetch(new Request(new URL("/", c.req.url), { method: c.req.method, headers: c.req.raw.headers }));
});

export default {
  fetch: app.fetch,
  // Cron (wrangler.jsonc): mantiene al día los 10-K/10-Q de la SEC.
  async scheduled(controller: ScheduledController, env: AppEnv["Bindings"], ctx: ExecutionContext) {
    // Segunda tarea programada (5 minutos después): solo la base del Dip Finder, con sus propias 50 conexiones
    if (controller.cron === DIP_CRON) {
      ctx.waitUntil(
        runDipCron(env.DB)
          .then((r) => { console.log("Dip Finder", JSON.stringify(r)); return Number(r.checked) || 0; }, (e) => { console.error("Dip Finder error", e); return 30; })
          // Previsiones de los analistas, con las conexiones que deja libres (como mucho 2 por empresa)
          .then((used) => runEstimatesCron(env.DB, Math.min(10, Math.floor((44 - used) / 2))))
          .then((r) => console.log("Previsiones", JSON.stringify(r)), (e) => console.error("Previsiones error", e)),
      );
      return;
    }
    // Límite de Cloudflare por ejecución: 50 conexiones salientes. Se reservan 45 para la SEC y
    // Claude; cada paso deja de empezar empresas nuevas cuando no le quedan suficientes.
    startFetchBudget(45);
    // Calendario de resultados: hoy y mañana se guardan antes de pasar (después, Nasdaq y Yahoo ya
    // no dan la hora BMO/AMC ni el nombre del evento). 2-3 conexiones como mucho.
    // Contadores de límites de peticiones ya vencidos (D1, no gasta conexiones)
    ctx.waitUntil(purgeExpired(env.DB).catch((e) => console.error("Límites: limpieza", e)));
    ctx.waitUntil(warmEarnings().then((r) => r && console.log("Earnings", r), (e) => console.error("Earnings error", e)));
    ctx.waitUntil(
      runSecCron(env.DB, env.SEC_USER_AGENT)
        .then((r) => console.log("SEC cron", JSON.stringify(r)), (e) => console.error("SEC cron error", e))
        // Avances de resultados de los 8-K (capa 3): antes que los segmentos, que descargan mucho
        .then(() => runPreviewsCron(env.DB, env))
        .then((r) => console.log("SEC avances", JSON.stringify(r)), (e) => console.error("SEC avances error", e))
        // 13F de los superinversores: cada gestora cada 12 h (1 conexión si no hay informe nuevo)
        .then(() => run13FCron(env.DB, env.SEC_USER_AGENT))
        .then((r) => Object.keys(r).length && console.log("SEC 13F", JSON.stringify(r)), (e) => console.error("SEC 13F error", e))
        // Extranjeras (20-F + 6-K): sus estados trimestrales de los 6-K con Claude, 3 por ejecución
        .then(() => runForeignCron(env.DB, env, 3))
        .then((r) => ((r.processed as string[])?.length || Object.keys(r.enqueued as object).length) && console.log("SEC extranjeras", JSON.stringify(r)), (e) => console.error("SEC extranjeras error", e))
        // KPIs operativos de los comunicados (capa 5): pocos comunicados por ejecución
        .then(() => runKpisCron(env.DB, env))
        .then((r) => Object.keys(r).length && console.log("SEC KPIs", JSON.stringify(r)), (e) => console.error("SEC KPIs error", e))
        // Histórico rehecho tras reorganizaciones (capa 4): pocas y baratas, antes que los segmentos
        // para que una recarga grande de segmentos no las deje sin conexiones
        .then(() => runRecastsCron(env.DB, env))
        .then((r) => Object.keys(r).length && console.log("SEC reorganizaciones", JSON.stringify(r)), (e) => console.error("SEC reorganizaciones error", e))
        // Segmentos (capa 2) de las empresas recargadas o pendientes
        .then(() => runSegmentsCron(env.DB, env.SEC_USER_AGENT))
        .then((r) => console.log("SEC segmentos", JSON.stringify(r)), (e) => console.error("SEC segmentos error", e))
        .finally(() => endFetchBudget())
    );
  },
} satisfies ExportedHandler<AppEnv["Bindings"]>;
