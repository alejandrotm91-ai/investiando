import Anthropic from "@anthropic-ai/sdk";
import type { Context } from "hono";
import type { AppEnv } from "./env";
import { claudeFetch } from "./sec/claude";

// Informe de cartera con IA (POST/GET /api/portfolio/ai-report, pestaña "Informe IA" de Your Portfolio).
//
// El navegador calcula todas las cifras (src/utils/portfolioReport.ts: rendimiento, concentración,
// sectores, beta, margen, score de salud, valoración, rentabilidad esperada, dividendos y próximos
// resultados) y las envía aquí. Claude solo las explica para un inversor medio: no calcula ni inventa
// datos. Modelo fijo: Opus 5.5 con esfuerzo alto, sin modelos de respaldo. Sin IA (sin saldo, error) se
// responde con un error: nunca un informe de relleno.
//
// El informe se guarda en D1 (ai_reports, uno por cartera y usuario) y el navegador solo lo vuelve a
// pedir si cambian las posiciones o el usuario pulsa "Actualizar". Límite: DAILY_LIMIT informes al día
// por usuario (los admin no tienen límite).

export const REPORT_MODEL = "claude-opus-5-5";
const DAILY_LIMIT = 10;
const MAX_FACTS_BYTES = 250_000;

const SECTION_IDS = ["performance", "diversification", "risk", "margin", "quality", "valuation", "outlook", "dividends", "events"] as const;
const STATUS = ["good", "watch", "alert"] as const;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "status", "summary", "strengths", "risks", "ideas", "sections", "positions", "glossary"],
  properties: {
    headline: { type: "string", description: "Una frase (máx. 20 palabras) con el diagnóstico general." },
    status: { type: "string", enum: [...STATUS], description: "Semáforo general: good = sana, watch = mejorable, alert = riesgos importantes." },
    summary: { type: "string", description: "Resumen en 2-3 frases cortas para quien solo lea esto." },
    strengths: { type: "array", items: { type: "string" }, description: "Exactamente 3 puntos fuertes, una frase cada uno, con su cifra." },
    risks: { type: "array", items: { type: "string" }, description: "Exactamente 3 riesgos o puntos débiles, una frase cada uno, con su cifra." },
    ideas: {
      type: "array",
      description: "Exactamente 3 ideas a considerar (educativas, no órdenes).",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "text"],
        properties: { title: { type: "string" }, text: { type: "string" } },
      },
    },
    sections: {
      type: "array",
      description: "Un apartado por id, en este orden. 'margin' solo si hay préstamo de margen.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "status", "title", "text"],
        properties: {
          id: { type: "string", enum: [...SECTION_IDS] },
          status: { type: "string", enum: [...STATUS] },
          title: { type: "string", description: "Pregunta sencilla, p. ej. '¿Estás bien diversificado?'" },
          text: { type: "string", description: "2-5 frases cortas con cifras de los datos. Sin markdown." },
        },
      },
    },
    positions: {
      type: "array",
      description: "Un comentario por posición (todas), en el mismo orden que los datos.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["ticker", "comment"],
        properties: { ticker: { type: "string" }, comment: { type: "string", description: "Una frase (máx. 30 palabras)." } },
      },
    },
    glossary: {
      type: "array",
      description: "Solo los términos técnicos que aparezcan en el informe (3-8).",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["term", "definition"],
        properties: { term: { type: "string" }, definition: { type: "string" } },
      },
    },
  },
} as const;

export interface AiReport {
  headline: string;
  status: (typeof STATUS)[number];
  summary: string;
  strengths: string[];
  risks: string[];
  ideas: { title: string; text: string }[];
  sections: { id: (typeof SECTION_IDS)[number]; status: (typeof STATUS)[number]; title: string; text: string }[];
  positions: { ticker: string; comment: string }[];
  glossary: { term: string; definition: string }[];
}

function systemPrompt(lang: "ES" | "EN"): string {
  const out = lang === "EN" ? "inglés (EE. UU.)" : "español neutro (Latinoamérica y España), tuteando al lector";
  return `Eres el analista de carteras de investiando.app. Escribes un informe sobre la cartera de un inversor particular, para una persona sin formación financiera: alguien que invierte sus ahorros a largo plazo y quiere entender cómo está su cartera y qué podría mejorar.

Recibes en JSON las cifras de la cartera, ya calculadas por la aplicación con datos de la SEC (10-K/10-Q) y de Yahoo Finance. Tu trabajo es interpretarlas y explicarlas.

IDIOMA: escribe todo el informe en ${out}.

REGLAS DE CONTENIDO
1. Usa solo los datos recibidos. No inventes cifras, noticias, fechas, previsiones ni datos de empresas que no estén en el JSON. No uses lo que sepas de memoria sobre las empresas, el mercado o la actualidad para afirmar hechos.
2. No hagas cálculos nuevos: cita las cifras tal como vienen (puedes redondearlas). Comparaciones sencillas sí ("más del doble", "un tercio").
3. Si un dato es null o falta, no lo supongas: dilo con naturalidad si es relevante ("no hay datos suficientes para valorar X") o no lo menciones.
4. Cada afirmación importante lleva su número: "NVDA pesa el 31 % de tu cartera", no "tienes mucho en NVDA".
5. Equilibrio: señala lo bueno y lo mejorable. Sin alarmismo ni euforia. No prometas rentabilidades: la rentabilidad esperada es una estimación del modelo, no una garantía, y la rentabilidad pasada no asegura la futura.
6. Ideas a considerar, nunca órdenes: no digas "compra", "vende" ni "deberías". Usa "podrías valorar", "una opción sería", "conviene vigilar". No recomiendes productos concretos (ni ETF, ni fondos, ni acciones que no estén en la cartera); puedes hablar de sectores o tipos de activo en general.
7. No trates el informe como asesoramiento personalizado: no conoces la edad, los objetivos ni la situación del inversor. Si una idea depende de eso, dilo ("si tu horizonte es corto…").

REGLAS DE ESTILO
- Frases cortas y directas. Nada de jerga sin explicar: si usas un término técnico (beta, PER, DCF, margen operativo, flujo de caja libre…), explícalo en la misma frase o en pocas palabras, y añádelo al glosario.
- Usa comparaciones cotidianas cuando ayuden ("tu cartera se mueve como el mercado pero un 30 % más fuerte").
- Texto plano: sin markdown, sin asteriscos, sin viñetas dentro de los textos.
- Formato de números: en español, coma decimal y espacio antes de %, "12,5 %", "$1.250"; en inglés, "12.5%", "$1,250".

QUÉ SIGNIFICAN LOS DATOS
- totals: valor actual, coste, ganancia total y del día. cashPct: peso del efectivo.
- performance1y: rentabilidad del precio en 12 meses de las posiciones y pesos ACTUALES (no es la rentabilidad real que obtuvo el inversor, que depende de cuándo compró), frente al S&P 500 y al Nasdaq-100; maxDrawdownPct: la mayor caída desde un máximo en ese año (con fechas).
- concentration: peso de la mayor posición, de las 3 y 5 mayores; effectivePositions: cuántas posiciones "de igual tamaño" equivaldrían a esta cartera (si tiene 15 pero equivale a 4, en la práctica depende de pocas).
- sectors: peso de la cartera por sector frente a su peso en el S&P 500 (sp500Pct; null = no es un sector del índice: efectivo u otros). Los fondos y ETF ya están repartidos entre los sectores de las empresas que llevan dentro; "Funds" = fondos cuyo contenido no se conoce. missingSectors: sectores del S&P 500 sin ninguna posición.
- exposure: exposición real a cada empresa sumando la posición directa (directPct) y lo que se tiene a través de fondos (viaFundsPct, con los fondos en funds). Úsalo para detectar concentración oculta (por ejemplo, NVIDIA directamente y otra vez dentro de un ETF de semiconductores y de otro del Nasdaq) y solapamientos entre fondos.
- positions[].fund (solo fondos y ETF): gastos anuales (expenseRatioPct), nº de posiciones, peso de sus 10 mayores (top10Pct) y cuáles son, sectores, y lookThrough = el fondo "como si fuera una sola empresa", calculado con las empresas que contiene: PER (pe) y PER previsto, PEG, crecimiento anual del BPA y de las ventas en 3 años, margen operativo, ROIC, rentabilidad del flujo libre y score de salud medio; coveragePct = % del fondo con esos datos. Valora los fondos con estas cifras (su positions[].valuation.pe ya es el PER mirando a través) y explica qué llevan dentro en palabras sencillas.
- risk.beta: sensibilidad al mercado (1 = como el S&P 500; 1,3 = un 30 % más de movimiento). dropIfMarketFalls20Pct: caída aproximada si el S&P 500 cae un 20 %. betaCoveragePct: % de la cartera con dato de beta.
- margin (null si no hay préstamo): préstamo, % sobre la cartera, intereses al año (tipo del 6,25 %), y dropBeforeMarginCallPct: cuánto podría caer la cartera antes de que el préstamo llegue al 70 % de su valor (punto en que muchos brókeres exigen aportar dinero o venden posiciones; cada bróker tiene su propio límite). interestVsDividendsPct: intereses del préstamo en % de los dividendos anuales.
- health: score de salud 0-100 (nota A a D: A ≥ 65, B ≥ 50, C ≥ 35, D por debajo) que compara cada empresa con las de su sector: calidad/rentabilidad (quality, 40 %), estabilidad (stability, 40 %) y crecimiento (growth, 20 %), cada factor 0-100 (50 = en la mitad de su sector). valuation (0-100, más alto = más barata que las de su sector) es una nota aparte: no cuenta en la salud, y una acción barata puede ser una empresa débil. debtLimit: si no es null, la deuda es alta y el score no puede pasar de 49. coveragePct: % de la cartera con datos. Los fondos y ETF también tienen score: la media ponderada del de las empresas que llevan dentro (positions[].health y fund.lookThrough.healthScore), y cuentan en el de la cartera.
- positions[].fundamentals: crecimiento anual de ingresos y del beneficio por acción en 3 años (%), margen operativo (%), ROIC (rentabilidad sobre el capital invertido, %), rentabilidad por flujo de caja libre (%), cobertura de intereses (veces), y alertas: flujo de caja libre negativo, ingresos en descenso, márgenes que mejoran.
- positions[].piotroski: puntuación de solidez financiera de 0 a 9 (7-9 sólida, 0-3 débil).
- positions[].valuation: PER actual (precio ÷ beneficio por acción de 12 meses) frente a su mediana de 10 años; valor razonable = beneficio por acción × PER mediano de 10 años; intrinsicValue = valor intrínseco del escenario base de la app: media de los métodos que sirven para esa empresa (caja futura descontada, su PER habitual, empresas parecidas, precio justo de los motores de retorno —beneficio a 5 años—, dividendos y, en bancos, valor contable); null si no hay al menos dos. En los fondos (kind = fund), la suma de lo que valen sus empresas según su peso, con las que no se valoran a su precio de mercado; objetivo medio de los analistas. Los *UpsidePct son el potencial de cada uno frente al precio actual. label = conclusión de la app con la mediana de esos potenciales: cheap (≥ +15 %), fair, expensive (≤ −15 %), unknown (sin datos). signals = cuántas señales había (con 1 sola, la conclusión es débil).
- valuationMix: % de la cartera en posiciones baratas, en precio, caras o sin valorar (los fondos cuentan como "sin valorar": no tienen valor razonable ni objetivo de analistas, pero sí PER mirando a través); weightedPe: PER medio ponderado de las acciones y de los fondos mirando a través.
- expectedReturn.portfolioPct: rentabilidad anual esperada a 5 años según el modelo de la app (acciones: dividendo + crecimiento del beneficio + cambio del PER hacia su media histórica, escenario base; fondos: rentabilidad histórica de su precio; efectivo al 0 %). coveragePct: % de la cartera con estimación.
- dividends: ingresos anuales estimados por dividendos, rentabilidad y número de posiciones que pagan.
- upcomingEarnings: resultados en los próximos 45 días. positions[].earningsPreview: resultados ya anunciados en un 8-K y aún sin 10-Q, con crecimientos frente al mismo trimestre del año anterior.
- positions[].pctBelow52wHigh: distancia al máximo de 52 semanas; vs200dPct: precio frente a su media de 200 sesiones.

QUÉ DEBES ESCRIBIR (esquema JSON)
- headline, status y summary: el diagnóstico en 30 segundos. status: good (cartera sana, sin riesgos graves), watch (aspectos que conviene mejorar), alert (riesgos importantes: concentración extrema, margen elevado, mayoría de empresas débiles…).
- strengths y risks: 3 cada uno, ordenados por importancia.
- ideas: 3 ideas a considerar, concretas y ligadas a los datos (título corto + 1-3 frases).
- sections, en este orden y con estos títulos orientativos:
  performance "¿Cómo te ha ido?" · diversification "¿Estás bien diversificado?" · risk "¿Cuánto riesgo asumes?" · margin "Tu préstamo de margen" (SOLO si margin no es null) · quality "¿Son buenas empresas?" (nombra las 2-3 más débiles y por qué) · valuation "¿Estás pagando caro?" · outlook "¿Qué puedes esperar?" · dividends "Tus dividendos" · events "Próximos eventos".
  Cada status de apartado: good, watch o alert según lo que muestren los datos de ese apartado. Si un apartado no tiene datos, dilo en una frase y usa watch.
- positions: un comentario por posición, en el orden recibido: qué aporta a la cartera y su punto más relevante (salud, valoración, peso, resultados recientes).
- glossary: definiciones de una frase de los términos técnicos que hayas usado.`;
}

const s = (v: unknown, max = 1200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Limpia la respuesta: tickers que existan, apartados conocidos y en orden, textos acotados. */
function sanitize(r: any, tickers: string[], hasMargin: boolean): AiReport {
  const status = (v: unknown) => (STATUS as readonly string[]).includes(v as string) ? (v as AiReport["status"]) : "watch";
  const seen = new Set<string>();
  const sections = (Array.isArray(r?.sections) ? r.sections : [])
    .filter((x: any) => (SECTION_IDS as readonly string[]).includes(x?.id) && !seen.has(x.id) && seen.add(x.id) && (x.id !== "margin" || hasMargin))
    .map((x: any) => ({ id: x.id, status: status(x.status), title: s(x.title, 120), text: s(x.text, 1500) }))
    .sort((a: any, b: any) => SECTION_IDS.indexOf(a.id) - SECTION_IDS.indexOf(b.id));
  const valid = new Set(tickers);
  return {
    headline: s(r?.headline, 240),
    status: status(r?.status),
    summary: s(r?.summary, 800),
    strengths: (Array.isArray(r?.strengths) ? r.strengths : []).map((x: unknown) => s(x, 400)).filter(Boolean).slice(0, 5),
    risks: (Array.isArray(r?.risks) ? r.risks : []).map((x: unknown) => s(x, 400)).filter(Boolean).slice(0, 5),
    ideas: (Array.isArray(r?.ideas) ? r.ideas : []).map((x: any) => ({ title: s(x?.title, 120), text: s(x?.text, 700) })).filter((x: any) => x.title && x.text).slice(0, 5),
    sections,
    positions: (Array.isArray(r?.positions) ? r.positions : [])
      .map((x: any) => ({ ticker: s(x?.ticker, 12).toUpperCase(), comment: s(x?.comment, 400) }))
      .filter((x: any) => valid.has(x.ticker) && x.comment),
    glossary: (Array.isArray(r?.glossary) ? r.glossary : []).map((x: any) => ({ term: s(x?.term, 60), definition: s(x?.definition, 400) })).filter((x: any) => x.term && x.definition).slice(0, 12),
  };
}

async function callClaude(env: AppEnv["Bindings"], facts: any, lang: "ES" | "EN") {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error("Falta el secreto ANTHROPIC_API_KEY en Cloudflare.");
  const workspaceId = env.ANTHROPIC_WORKSPACE_ID?.trim();
  const client = new Anthropic({
    apiKey,
    maxRetries: 2,
    fetch: claudeFetch(env.CLAUDE_PROXY) as any,
    ...(workspaceId ? { defaultHeaders: { "anthropic-workspace-id": workspaceId } } : {}),
  });
  const user =
    (lang === "EN" ? "Write the report for this portfolio. Data (JSON):\n\n" : "Escribe el informe de esta cartera. Datos (JSON):\n\n") + JSON.stringify(facts);
  // Siempre Opus 5.5 con esfuerzo alto (petición del propietario); sin modelos de respaldo.
  const stream = client.beta.messages.stream({
    model: REPORT_MODEL,
    max_tokens: 32000,
    thinking: { type: "adaptive" },
    output_config: { effort: "high", format: { type: "json_schema", schema: SCHEMA } },
    system: systemPrompt(lang),
    messages: [{ role: "user", content: user }],
  } as any);
  const msg: any = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("El modelo rechazó la solicitud.");
  if (msg.stop_reason === "max_tokens") throw new Error("La respuesta del modelo quedó incompleta.");
  const txt = (msg.content as any[]).filter((b) => b.type === "text").map((b) => b.text).join("");
  return { data: JSON.parse(txt), usage: { input: msg.usage?.input_tokens ?? 0, output: msg.usage?.output_tokens ?? 0 } };
}

async function isAdmin(db: D1Database, userId: string) {
  const row = await db.prepare("SELECT role FROM users WHERE id = ?").bind(userId).first<{ role: string | null }>().catch(() => null);
  return row?.role === "admin";
}

/**
 * ¿Puede este usuario generar informes? Desactivado para todos salvo los admin mientras
 * AI_REPORT_ENABLED no sea "true" (con Paddle sin configurar todo el mundo es Pro y cada informe cuesta).
 */
async function canGenerate(c: Context<AppEnv>) {
  return c.env.AI_REPORT_ENABLED === "true" || (await isAdmin(c.env.DB, c.get("user").id));
}

/** GET: último informe guardado de una cartera. */
export async function getAiReport(c: Context<AppEnv>) {
  const user = c.get("user");
  const pid = String(c.req.query("portfolioId") || "").slice(0, 100);
  if (!pid) return c.json({ error: "Falta portfolioId." }, 400);
  const row = await c.env.DB.prepare("SELECT signature, language, report, facts, created_at FROM ai_reports WHERE user_id = ? AND portfolio_id = ?")
    .bind(user.id, pid)
    .first<{ signature: string; language: string; report: string; facts: string; created_at: number }>();
  const enabled = await canGenerate(c);
  if (!row) return c.json({ report: null, enabled });
  return c.json({ report: JSON.parse(row.report), facts: JSON.parse(row.facts), signature: row.signature, language: row.language, createdAt: row.created_at, enabled });
}

/**
 * POST: genera el informe. La respuesta es un flujo: espacios cada 10 s mientras Claude trabaja (para
 * que ningún intermediario corte la conexión, puede tardar 1-3 minutos) y al final el JSON
 * ({ report, facts, signature, createdAt } o { error }).
 */
export async function postAiReport(c: Context<AppEnv>) {
  const user = c.get("user");
  if (!(await canGenerate(c))) {
    return c.json({ error: "El Informe IA está desactivado temporalmente.", code: "AI_REPORT_DISABLED" }, 403);
  }
  const raw = await c.req.text();
  if (raw.length > MAX_FACTS_BYTES) return c.json({ error: "La cartera es demasiado grande para el informe." }, 413);
  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: "JSON no válido." }, 400);
  }
  const pid = String(body?.portfolioId || "").slice(0, 100);
  const signature = String(body?.signature || "").slice(0, 8000);
  const lang: "ES" | "EN" = body?.language === "EN" ? "EN" : "ES";
  const facts = body?.facts;
  if (!pid || !facts || !Array.isArray(facts.positions) || facts.positions.length === 0) return c.json({ error: "La cartera no tiene posiciones." }, 400);
  if (facts.positions.length > 150) return c.json({ error: "Demasiadas posiciones para el informe (máximo 150)." }, 400);

  const db = c.env.DB;
  if (!(await isAdmin(db, user.id))) {
    const since = Date.now() - 86400000;
    const n = await db.prepare("SELECT COUNT(*) AS n FROM ai_report_log WHERE user_id = ? AND created_at > ? AND ok = 1").bind(user.id, since).first<{ n: number }>();
    if ((n?.n ?? 0) >= DAILY_LIMIT) {
      return c.json({ error: lang === "EN" ? `Daily limit reached (${DAILY_LIMIT} reports). Try again tomorrow.` : `Has llegado al límite diario (${DAILY_LIMIT} informes). Vuelve a intentarlo mañana.`, code: "DAILY_LIMIT" }, 429);
    }
  }

  const tickers = facts.positions.map((p: any) => String(p?.ticker || "").toUpperCase()).filter(Boolean);
  const enc = new TextEncoder();
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const t0 = Date.now();
  const work = (async () => {
    const hb = setInterval(() => writer.write(enc.encode(" ")).catch(() => {}), 10000);
    try {
      await writer.write(enc.encode(" "));
      const { data, usage } = await callClaude(c.env, facts, lang);
      const report = sanitize(data, tickers, !!facts.margin);
      if (!report.headline || !report.sections.length) throw new Error("El informe llegó vacío.");
      const createdAt = Date.now();
      await db.batch([
        db
          .prepare(
            `INSERT INTO ai_reports (user_id, portfolio_id, signature, language, report, facts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id, portfolio_id) DO UPDATE SET signature = excluded.signature, language = excluded.language, report = excluded.report, facts = excluded.facts, created_at = excluded.created_at`
          )
          .bind(user.id, pid, signature, lang, JSON.stringify(report), JSON.stringify(facts), createdAt),
        db.prepare("INSERT INTO ai_report_log (user_id, created_at, ok, input_tokens, output_tokens, ms) VALUES (?, ?, 1, ?, ?, ?)").bind(user.id, createdAt, usage.input, usage.output, createdAt - t0),
      ]);
      console.log("ai-report", JSON.stringify({ positions: tickers.length, ...usage, ms: createdAt - t0 }));
      await writer.write(enc.encode(JSON.stringify({ report, facts, signature, language: lang, createdAt })));
    } catch (e: any) {
      const msg = String(e?.message || e);
      console.error("ai-report error", msg);
      await db.prepare("INSERT INTO ai_report_log (user_id, created_at, ok, ms, error) VALUES (?, ?, 0, ?, ?)").bind(user.id, Date.now(), Date.now() - t0, msg.slice(0, 500)).run().catch(() => {});
      const credit = /credit balance|billing|insufficient/i.test(msg);
      const friendly = credit
        ? lang === "EN" ? "The AI service is temporarily unavailable. Please try again later." : "El servicio de IA no está disponible en este momento. Inténtalo más tarde."
        : lang === "EN" ? "The report could not be generated. Please try again." : "No se pudo generar el informe. Inténtalo de nuevo.";
      await writer.write(enc.encode(JSON.stringify({ error: friendly }))).catch(() => {});
    } finally {
      clearInterval(hb);
      await writer.close().catch(() => {});
    }
  })();
  c.executionCtx.waitUntil(work);
  return new Response(readable, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}
