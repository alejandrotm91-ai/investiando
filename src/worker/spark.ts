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
