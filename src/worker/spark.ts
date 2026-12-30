// Cotización sustituta con el endpoint "spark" de Yahoo (cierres diarios de un año + metadatos con
// precio, % del día, máximo de 52 semanas). Yahoo rechaza a menudo la consulta de cotizaciones
// (yahoo-finance2 quote) desde las IP de Cloudflare; spark no pide cookie ni "crumb" y responde.
// Devuelve objetos con los mismos nombres de campo que quote() para usarlos como sustituto.

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export interface SparkQuote {
  symbol: string;
  regularMarketPrice: number;
  regularMarketChange?: number;
  regularMarketChangePercent?: number;
  fiftyTwoWeekHigh?: number;
  closes: number[]; // cierres diarios (el último es el de hoy si hay sesión)
}

/** Hasta 20 símbolos por llamada; los que fallen no aparecen en el resultado. */
export async function sparkQuotes(symbols: string[], range = "1y"): Promise<Record<string, SparkQuote>> {
  const out: Record<string, SparkQuote> = {};
  const chunks: string[][] = [];
  for (let i = 0; i < symbols.length; i += 20) chunks.push(symbols.slice(i, i + 20));
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const url = `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(chunk.join(","))}&range=${range}&interval=1d`;
        const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
        if (!r.ok) return;
        const j: any = await r.json();
        for (const res of j?.spark?.result ?? []) {
          const resp = res?.response?.[0];
          const meta = resp?.meta ?? {};
          const closes: number[] = (resp?.indicators?.quote?.[0]?.close ?? []).filter((c: any) => typeof c === "number" && c > 0);
          const price = typeof meta.regularMarketPrice === "number" && meta.regularMarketPrice > 0 ? meta.regularMarketPrice : closes[closes.length - 1];
          if (!(price > 0)) continue;
          const prev = closes.length >= 2 ? closes[closes.length - 2] : undefined;
          const pct = typeof meta.regularMarketChangePercent === "number" ? meta.regularMarketChangePercent : prev ? (price / prev - 1) * 100 : undefined;
          const change = typeof meta.fulldayChange === "number" ? meta.fulldayChange : pct !== undefined ? price - price / (1 + pct / 100) : undefined;
          out[String(res.symbol).toUpperCase()] = {
            symbol: String(res.symbol).toUpperCase(),
            regularMarketPrice: price,
            regularMarketChange: change,
            regularMarketChangePercent: pct,
            fiftyTwoWeekHigh: typeof meta.fiftyTwoWeekHigh === "number" ? meta.fiftyTwoWeekHigh : closes.length ? Math.max(...closes) : undefined,
            closes,
          };
        }
      } catch {
        // ese grupo queda sin dato
      }
    })
  );
  return out;
}

/** Cierres diarios con su fecha (sesión de Nueva York), del más antiguo al más reciente. Vacío si Yahoo no responde. */
export async function dailyCloses(symbol: string, range: "2y" | "10y"): Promise<[date: string, close: number][]> {
  try {
    const url = `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(symbol)}&range=${range}&interval=1d`;
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (!r.ok) return [];
    const resp = ((await r.json()) as any)?.spark?.result?.[0]?.response?.[0];
    const time: number[] = resp?.timestamp ?? [], close: any[] = resp?.indicators?.quote?.[0]?.close ?? [];
    const out: [string, number][] = [];
    for (let i = 0; i < time.length; i++) {
      if (!(typeof close[i] === "number" && close[i] > 0)) continue;
      const day = new Date(time[i] * 1000).toISOString().slice(0, 10);
      // La sesión en curso puede venir dos veces (la barra del día y el último precio)
      if (out.length && out[out.length - 1][0] === day) out[out.length - 1][1] = close[i];
      else out.push([day, close[i]]);
    }
    return out;
  } catch {
    return [];
  }
}

export type LiveSession = "PRE" | "REGULAR" | "POST" | "CLOSED";

export interface LiveQuote {
  price: number;
  previousClose: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  volume: number | null;
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  /** Sesión de la bolsa ahora mismo, según los horarios que da Yahoo para el día. */
  session: LiveSession;
  marketTime: string | null;
  regularStart: number | null; // inicio de la sesión regular (ms)
  regularEnd: number | null; // fin de la sesión regular (ms)
}

/**
 * Precio de la sesión regular de un valor con spark de 1 día (sin cookie ni crumb, responde desde
 * Cloudflare cuando quote() falla). previousClose es el cierre anterior del día en curso.
 */
export async function liveQuote(symbol: string): Promise<LiveQuote | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(symbol)}&range=1d&interval=5m`;
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (!r.ok) return null;
    const j: any = await r.json();
    const meta = j?.spark?.result?.[0]?.response?.[0]?.meta;
    const price = meta?.regularMarketPrice;
    if (!(typeof price === "number" && price > 0)) return null;
    const num = (v: any) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
    const tp = meta.currentTradingPeriod ?? {};
    const now = Date.now() / 1000;
    const inside = (p: any) => p && typeof p.start === "number" && typeof p.end === "number" && now >= p.start && now < p.end;
    const session: LiveSession = inside(tp.regular) ? "REGULAR" : inside(tp.pre) ? "PRE" : inside(tp.post) ? "POST" : "CLOSED";
    return {
      price,
      previousClose: num(meta.previousClose) ?? num(meta.chartPreviousClose),
      dayHigh: num(meta.regularMarketDayHigh),
      dayLow: num(meta.regularMarketDayLow),
      volume: num(meta.regularMarketVolume),
      fiftyTwoWeekHigh: num(meta.fiftyTwoWeekHigh),
      fiftyTwoWeekLow: num(meta.fiftyTwoWeekLow),
      session,
      marketTime: typeof meta.regularMarketTime === "number" ? new Date(meta.regularMarketTime * 1000).toISOString() : null,
      regularStart: typeof tp.regular?.start === "number" ? tp.regular.start * 1000 : null,
      regularEnd: typeof tp.regular?.end === "number" ? tp.regular.end * 1000 : null,
    };
  } catch {
    return null;
  }
}

let treasury: { value: number; at: number } | null = null;

/** Rentabilidad del bono de EE. UU. a 10 años (%), en memoria una hora. null si Yahoo no la da: el DCF usa entonces la suya. */
export async function treasury10y(): Promise<number | null> {
  if (treasury && Date.now() - treasury.at < 3600_000) return treasury.value;
  const v = (await sparkQuotes(["^TNX"], "5d"))["^TNX"]?.regularMarketPrice;
  if (v !== undefined && v > 0.3 && v < 15) treasury = { value: Number(v.toFixed(2)), at: Date.now() };
  return treasury?.value ?? null;
}
