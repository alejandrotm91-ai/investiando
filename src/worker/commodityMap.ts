import { Hono } from "hono";
import type { AppEnv } from "./env";
import { rememberPayload, recallPayload } from "./quoteCache";

// Mapa de calor de materias primas (Market → Commodities & Crypto), al estilo del mapa de futuros de
// Finviz (la madera va con las blandas, como allí): un bloque por grupo y una baldosa del mismo tamaño por contrato (no hay capitalización que
// dé el tamaño). Futuros continuos del mes más próximo de Yahoo (=F) y dos criptomonedas.
// Todo sale del endpoint "spark" de Yahoo (cierres diarios de un año + precio actual en sus
// metadatos; no pide cookie ni crumb, así que responde desde Cloudflare) y el 1D del cierre anterior
// del contrato actual (spark de 1 día): 4 conexiones por refresco.

type Tf = "1D" | "1W" | "1M" | "YTD" | "1Y";

interface Item {
  symbol: string;
  label: string; // texto corto de la baldosa
  en: string;
  es: string;
  unit: string; // unidad de cotización
}

// blockWeight: área del bloque en nº de baldosas de materia prima (sin él, una por contrato). Cripto
// ocupa lo mismo que dos contratos aunque tenga seis monedas.
export const COMMODITY_GROUPS: { key: string; en: string; es: string; blockWeight?: number; items: Item[] }[] = [
  {
    key: "energy",
    en: "Energy",
    es: "Energía",
    items: [
      { symbol: "CL=F", label: "WTI", en: "Crude Oil WTI", es: "Petróleo WTI", unit: "USD/bbl" },
      { symbol: "BZ=F", label: "BRENT", en: "Brent Crude", es: "Petróleo Brent", unit: "USD/bbl" },
      { symbol: "NG=F", label: "NAT GAS", en: "Natural Gas", es: "Gas natural", unit: "USD/MMBtu" },
      { symbol: "HO=F", label: "HEAT OIL", en: "Heating Oil", es: "Gasóleo de calefacción", unit: "USD/gal" },
      { symbol: "RB=F", label: "GASOLINE", en: "RBOB Gasoline", es: "Gasolina RBOB", unit: "USD/gal" },
    ],
  },
  {
    key: "precious",
    en: "Precious metals",
    es: "Metales preciosos",
    items: [
      { symbol: "GC=F", label: "GOLD", en: "Gold", es: "Oro", unit: "USD/oz" },
      { symbol: "SI=F", label: "SILVER", en: "Silver", es: "Plata", unit: "USD/oz" },
      { symbol: "PL=F", label: "PLATINUM", en: "Platinum", es: "Platino", unit: "USD/oz" },
      { symbol: "PA=F", label: "PALLADIUM", en: "Palladium", es: "Paladio", unit: "USD/oz" },
    ],
  },
  {
    key: "industrial",
    en: "Industrial metals",
    es: "Metales industriales",
    items: [
      { symbol: "HG=F", label: "COPPER", en: "Copper", es: "Cobre", unit: "USD/lb" },
      { symbol: "ALI=F", label: "ALUMINUM", en: "Aluminum", es: "Aluminio", unit: "USD/t" },
    ],
  },
  {
    key: "grains",
    en: "Grains",
    es: "Granos",
    items: [
      { symbol: "ZC=F", label: "CORN", en: "Corn", es: "Maíz", unit: "¢/bu" },
      { symbol: "ZW=F", label: "WHEAT", en: "Wheat (Chicago SRW)", es: "Trigo (Chicago)", unit: "¢/bu" },
      { symbol: "KE=F", label: "KC WHEAT", en: "Wheat (KC HRW)", es: "Trigo (Kansas)", unit: "¢/bu" },
      { symbol: "ZS=F", label: "SOYBEAN", en: "Soybeans", es: "Soja", unit: "¢/bu" },
      { symbol: "ZM=F", label: "SOY MEAL", en: "Soybean Meal", es: "Harina de soja", unit: "USD/short ton" },
      { symbol: "ZL=F", label: "SOY OIL", en: "Soybean Oil", es: "Aceite de soja", unit: "¢/lb" },
      { symbol: "ZO=F", label: "OATS", en: "Oats", es: "Avena", unit: "¢/bu" },
      { symbol: "ZR=F", label: "RICE", en: "Rough Rice", es: "Arroz", unit: "USD/cwt" },
    ],
  },
  {
    key: "softs",
    en: "Softs",
    es: "Blandas",
    items: [
      { symbol: "KC=F", label: "COFFEE", en: "Coffee", es: "Café", unit: "¢/lb" },
      { symbol: "CC=F", label: "COCOA", en: "Cocoa", es: "Cacao", unit: "USD/t" },
      { symbol: "SB=F", label: "SUGAR", en: "Sugar #11", es: "Azúcar", unit: "¢/lb" },
      { symbol: "CT=F", label: "COTTON", en: "Cotton", es: "Algodón", unit: "¢/lb" },
      { symbol: "OJ=F", label: "ORANGE J", en: "Orange Juice", es: "Zumo de naranja", unit: "¢/lb" },
      { symbol: "LBR=F", label: "LUMBER", en: "Lumber", es: "Madera", unit: "USD/1000 board ft" },
    ],
  },
  {
    key: "livestock",
    en: "Livestock & dairy",
    es: "Ganadería y lácteos",
    items: [
      { symbol: "LE=F", label: "CATTLE", en: "Live Cattle", es: "Ganado vivo", unit: "¢/lb" },
      { symbol: "GF=F", label: "FEEDER", en: "Feeder Cattle", es: "Ganado de engorde", unit: "¢/lb" },
      { symbol: "HE=F", label: "HOGS", en: "Lean Hogs", es: "Cerdo magro", unit: "¢/lb" },
      { symbol: "DC=F", label: "MILK", en: "Class III Milk", es: "Leche (clase III)", unit: "USD/cwt" },
    ],
  },
  {
    key: "crypto",
    en: "Crypto",
    es: "Cripto",
    blockWeight: 2,
    items: [
      { symbol: "BTC-USD", label: "BTC", en: "Bitcoin", es: "Bitcoin", unit: "USD" },
      { symbol: "ETH-USD", label: "ETH", en: "Ethereum", es: "Ethereum", unit: "USD" },
      // Las 4 siguientes por capitalización sin contar stablecoins (diciembre de 2026; revisar de vez en cuando)
      { symbol: "BNB-USD", label: "BNB", en: "BNB", es: "BNB", unit: "USD" },
      { symbol: "XRP-USD", label: "XRP", en: "XRP", es: "XRP", unit: "USD" },
      { symbol: "SOL-USD", label: "SOL", en: "Solana", es: "Solana", unit: "USD" },
      { symbol: "TRX-USD", label: "TRX", en: "TRON", es: "TRON", unit: "USD" },
    ],
  },
];

export interface CommodityTile {
  symbol: string;
  label: string;
  en: string;
  es: string;
  unit: string;
  price: number | null;
  high52: number | null;
  low52: number | null;
  returns: Partial<Record<Tf, number>>;
  spark: number[]; // últimos ~3 meses de cierres (para el detalle)
}
export interface CommodityGroup {
  key: string;
  en: string;
  es: string;
  blockWeight?: number;
  items: CommodityTile[];
}
interface Payload {
  groups: CommodityGroup[];
  updatedAt: string;
}

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TTL = 2 * 60 * 1000;
const PAYLOAD_KEY = "COMMODMAP";

let cache: { data: Payload; at: number } | null = null;
let inflight: Promise<void> | null = null;

const pct = (now: number | null | undefined, ref: number | null | undefined) =>
  now && ref && ref > 0 ? Number(((now / ref - 1) * 100).toFixed(2)) : undefined;
const round = (v: number) => Number(v.toPrecision(6));

async function fetchSpark(symbols: string[]): Promise<Record<string, { price: number; pts: [number, number][]; high?: number; low?: number }>> {
  const out: Record<string, { price: number; pts: [number, number][]; high?: number; low?: number }> = {};
  const chunks: string[][] = [];
  for (let i = 0; i < symbols.length; i += 20) chunks.push(symbols.slice(i, i + 20));
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const url = `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(chunk.join(","))}&range=1y&interval=1d`;
        const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
        if (!r.ok) return;
        const j: any = await r.json();
        for (const res of j?.spark?.result ?? []) {
          const resp = res?.response?.[0];
          const meta = resp?.meta ?? {};
          const ts: number[] = resp?.timestamp ?? [];
          const closes: (number | null)[] = resp?.indicators?.quote?.[0]?.close ?? [];
          const pts = ts.map((t, i) => [t, closes[i]] as [number, number | null]).filter(([, c]) => typeof c === "number" && c > 0) as [number, number][];
          if (pts.length < 2) continue;
          const price = typeof meta.regularMarketPrice === "number" && meta.regularMarketPrice > 0 ? meta.regularMarketPrice : pts[pts.length - 1][1];
          out[String(res.symbol).toUpperCase()] = {
            price,
            pts,
            high: typeof meta.fiftyTwoWeekHigh === "number" ? meta.fiftyTwoWeekHigh : undefined,
            low: typeof meta.fiftyTwoWeekLow === "number" ? meta.fiftyTwoWeekLow : undefined,
          };
        }
      } catch {
        // ese grupo queda con los datos anteriores
      }
    })
  );
  return out;
}

/** Cierre anterior del contrato actual (spark de 1 día). Los cierres diarios de un año mezclan
 *  contratos: el día del cambio de vencimiento la barra anterior es de otro contrato y el 1D saldría
 *  con un salto falso (maíz +3,5 % en lugar de −0,05 %). */
async function fetchPrevClose(symbols: string[]): Promise<Record<string, { price?: number; prev: number }>> {
  const out: Record<string, { price?: number; prev: number }> = {};
  const chunks: string[][] = [];
  for (let i = 0; i < symbols.length; i += 20) chunks.push(symbols.slice(i, i + 20));
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const url = `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(chunk.join(","))}&range=1d&interval=1d`;
        const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
        if (!r.ok) return;
        const j: any = await r.json();
        for (const res of j?.spark?.result ?? []) {
          const meta = res?.response?.[0]?.meta ?? {};
          const prev = meta.previousClose ?? meta.chartPreviousClose;
          if (typeof prev === "number" && prev > 0)
            out[String(res.symbol).toUpperCase()] = { prev, price: typeof meta.regularMarketPrice === "number" && meta.regularMarketPrice > 0 ? meta.regularMarketPrice : undefined };
        }
      } catch {
        // sin cierre anterior, el 1D sale de los cierres diarios
      }
    })
  );
  return out;
}

async function refresh(): Promise<void> {
  const all = COMMODITY_GROUPS.flatMap((g) => g.items.map((i) => i.symbol));
  const [fresh, day] = await Promise.all([fetchSpark(all), fetchPrevClose(all)]);
  const prevBySym = new Map((cache?.data.groups ?? []).flatMap((g) => g.items).map((i) => [i.symbol, i]));
  const startOfYear = Date.UTC(new Date().getUTCFullYear(), 0, 1) / 1000;
  let live = 0;
  const groups: CommodityGroup[] = COMMODITY_GROUPS.map((g) => ({
    key: g.key,
    en: g.en,
    es: g.es,
    blockWeight: g.blockWeight,
    items: g.items.map((it) => {
      const s = fresh[it.symbol.toUpperCase()];
      if (!s) {
        // Sin dato nuevo: lo anterior (nunca cifras fijas)
        const old = prevBySym.get(it.symbol);
        return old ? { ...old, ...it } : { ...it, price: null, high52: null, low52: null, returns: {}, spark: [] };
      }
      live++;
      const { pts } = s;
      const d = day[it.symbol.toUpperCase()];
      const price = d?.price ?? s.price;
      const n = pts.length;
      // La última barra es la de la sesión en curso (o la última cerrada): el 1D es frente a la anterior
      const last = pts[n - 1][1];
      const prevYear = [...pts].reverse().find(([t]) => t < startOfYear)?.[1] ?? null;
      const closes = pts.map((p) => p[1]);
      const hi = Math.max(s.high ?? 0, ...closes, price);
      const lo = Math.min(...(s.low && s.low > 0 ? [s.low] : []), ...closes, price);
      return {
        ...it,
        price: round(price),
        high52: round(hi),
        low52: round(lo),
        returns: {
          "1D": d ? pct(price, d.prev) : pct(price, Math.abs(price - last) / last < 1e-9 ? pts[n - 2][1] : last),
          "1W": pct(price, pts[Math.max(0, n - 6)][1]),
          "1M": pct(price, pts[Math.max(0, n - 22)][1]),
          YTD: pct(price, prevYear),
          "1Y": pct(price, pts[0][1]),
        },
        spark: closes.slice(-63).map(round),
      };
    }),
  }));
  const data: Payload = { groups, updatedAt: new Date().toISOString() };
  cache = { data, at: Date.now() };
  if (live > all.length / 2) await rememberPayload(PAYLOAD_KEY, data).catch(() => {});
}

function refreshOnce(): Promise<void> {
  if (!inflight) inflight = refresh().finally(() => (inflight = null));
  return inflight;
}

export const commodityMapRoutes = new Hono<AppEnv>();

commodityMapRoutes.get("/", async (c) => {
  if (!cache) {
    const saved = await recallPayload<Payload>(PAYLOAD_KEY);
    if (saved?.data?.groups) {
      cache = { data: saved.data, at: 0 };
      c.executionCtx.waitUntil(refreshOnce());
    } else {
      await refreshOnce();
    }
  } else if (Date.now() - cache.at > TTL) {
    c.executionCtx.waitUntil(refreshOnce());
  }
  c.header("Cache-Control", "public, max-age=60");
  return c.json(cache?.data ?? { groups: [], updatedAt: null });
});
