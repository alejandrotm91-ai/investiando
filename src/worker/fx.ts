// Tipos de cambio (unidades por dólar) del endpoint spark de Yahoo, con la historia mensual de 10 años.
import { rememberPayload, recallPayload } from "./quoteCache";
import type { FxHistory } from "./foreignUsd";

export interface FxRate { rate: number; hist: FxHistory }
const TTL = 60 * 60 * 1000;
const memory = new Map<string, { at: number; data: FxRate }>();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/** Cambio de hoy e historia mensual, o null. Si Yahoo falla, el último guardado (D1). */
export async function fxRate(currency: string): Promise<FxRate | null> {
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  if (currency === "USD") return { rate: 1, hist: [] };
  const hit = memory.get(currency);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  try {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${currency}%3DX?range=10y&interval=1mo`, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (r.ok) {
      const x: any = ((await r.json()) as any)?.chart?.result?.[0];
      const rate = x?.meta?.regularMarketPrice, close: any[] = x?.indicators?.quote?.[0]?.close ?? [];
      // Barras mensuales: la fecha es el día 1 y el cierre, el de fin de mes
      const hist: FxHistory = (x?.timestamp ?? []).map((t: number, i: number) => [t * 1000 + 30 * 86400000, close[i]] as [number, number]).filter(([, v]: [number, any]) => typeof v === "number" && v > 0);
      if (typeof rate === "number" && rate > 0) {
        const data = { rate, hist };
        memory.set(currency, { at: Date.now(), data });
        await rememberPayload(`FX:${currency}`, data, 24 * 60 * 60 * 1000).catch(() => {});
        return data;
      }
    } else await r.body?.cancel();
  } catch {
    // se usa el guardado
  }
  const saved = await recallPayload<FxRate>(`FX:${currency}`);
  return saved && saved.data.rate > 0 ? saved.data : null;
}
