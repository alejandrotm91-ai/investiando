// Valor intrínseco de toda la cartera: la suma de sus posiciones, cada una con el valor que la app le da en su propia
// página (intrinsicValue.ts; en los ETF y fondos, fundValue.ts). El efectivo y lo que no se puede valorar cuentan a su
// precio de mercado: no suman ni restan. El préstamo del margen no se resta, igual que en el valor de Resumen.
import { useEffect, useMemo, useState } from "react";
import { LOCAL_CURRENCY_SCORE } from "../data/localCurrency";
import type { Position } from "../types";
import { getFinancials, getStock, getValuation } from "./financialsCache";
import type { CompanySkip } from "./fundValue";
import { intrinsicValue, needsPoints, type EngineScenario } from "./intrinsicValue";
import { useFundValues } from "./useFundValues";
import { useScoreBenchmarks } from "./useScoreBenchmarks";

type ByScenario = Record<EngineScenario, number>;
/** Por qué una posición cuenta a su precio. `fund`: un fondo sin valor (oro, bonos, apalancado, muy repartido…). */
export type PositionSkip = CompanySkip | "fund";
interface Loaded { fin: any; quote: any; points: any[] }
export interface PositionValue {
  ticker: string;
  /** Lo que vale hoy en bolsa y su peso en la cartera, en % */
  market: number;
  pct: number;
  /** Valor ÷ mercado, menos 1, y los dólares que suma o resta; null si cuenta a su precio */
  gap: ByScenario | null;
  adds: ByScenario | null;
  skip?: PositionSkip;
}
export interface PortfolioValue {
  loading: boolean;
  done: number;
  count: number;
  market: number;
  cash: number;
  value: ByScenario | null;
  /** De la que más mueve a la que menos; al final, las que cuentan a su precio */
  rows: PositionValue[];
  valuedPct: number;
}

const SCENARIOS: EngineScenario[] = ["bear", "base", "bull"];
const isForeign = (t: string) => LOCAL_CURRENCY_SCORE.has(t);
const PARALLEL = 5;
/** Con menos cartera valorada que esto la cifra sería casi el propio precio (mismo corte que en los fondos). */
const MIN_VALUED = 30;

async function load(ticker: string): Promise<Loaded> {
  if (isForeign(ticker)) return { fin: null, quote: null, points: [] };
  const [fin, quote] = await Promise.all([getFinancials(ticker), getStock(ticker)]);
  const points = fin?.annual?.length && quote && needsPoints(quote, fin) ? await getValuation(ticker) : null;
  return { fin, quote, points: Array.isArray(points?.points) ? points.points : [] };
}

export function usePortfolioValue(positions: Position[]): PortfolioValue {
  const peers = useScoreBenchmarks();
  const [data, setData] = useState<Record<string, Loaded>>({});
  // Una acción puede estar dos veces (con y sin margen)
  const held = useMemo(() => {
    const m = new Map<string, { market: number; price: number }>();
    for (const p of positions) {
      if (p.isCash || !(p.mktValue > 0)) continue;
      const t = p.ticker.toUpperCase(), have = m.get(t);
      m.set(t, { market: (have?.market ?? 0) + p.mktValue, price: p.price });
    }
    return m;
  }, [positions]);
  const key = [...held.keys()].sort().join(",");

  useEffect(() => {
    let on = true;
    // Primero las que más pesan
    const queue = [...held].sort((a, b) => b[1].market - a[1].market).map(([t]) => t);
    Promise.all(Array.from({ length: PARALLEL }, async () => {
      for (let t = queue.shift(); t && on; t = queue.shift()) {
        const ticker = t, d = await load(ticker).catch(() => ({ fin: null, quote: null, points: [] }));
        if (on) setData((prev) => ({ ...prev, [ticker]: d }));
      }
    }));
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]); // no con cada refresco de precios

  const tickers = key ? key.split(",") : [];
  const loaded = tickers.filter((t) => data[t]).length;
  const funds = tickers.filter((t) => data[t]?.fin && !data[t].fin.annual?.length);
  const fundValues = useFundValues(funds);
  const fundsDone = funds.filter((t) => fundValues[t] !== undefined).length;
  const ready = loaded === tickers.length;

  // Valor por acción de cada empresa: no depende del precio de la cartera, así que no se rehace al refrescarlo
  const perShare = useMemo(() => {
    const out: Record<string, ByScenario | PositionSkip> = {};
    if (!ready) return out;
    for (const t of tickers) {
      if (isForeign(t)) { out[t] = "foreign"; continue; }
      const { fin, quote, points } = data[t];
      if (!fin || !(Number(quote?.price) > 0)) { out[t] = "failed"; continue; }
      if (!fin.annual?.length) continue; // fondo
      out[t] = "few_methods";
      try {
        const all = SCENARIOS.map((s) => intrinsicValue(fin, quote, points, s));
        if (all.every((x) => x.value !== null)) out[t] = { bear: all[0].value!, base: all[1].value!, bull: all[2].value! };
        else if (all[1].dcf.block === "foreign") out[t] = "foreign";
      } catch { /* lo que no se puede calcular cuenta a su precio */ }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, data, ready, peers]);

  return useMemo(() => {
    const cash = positions.reduce((s, p) => s + (p.isCash ? p.mktValue || 0 : 0), 0);
    const market = cash + [...held.values()].reduce((s, h) => s + h.market, 0);
    const base = { market, cash, count: tickers.length, done: loaded - funds.length + fundsDone };
    if (!ready || fundsDone < funds.length || !(market > 0)) return { ...base, loading: tickers.length > 0, value: null, rows: [], valuedPct: 0 };
    const rows = [...held].map(([ticker, h]): PositionValue => {
      const row = { ticker, market: h.market, pct: (h.market / market) * 100 };
      const v = perShare[ticker], ratio = fundValues[ticker];
      const isFund = funds.includes(ticker), price = h.price > 0 ? h.price : Number(data[ticker]?.quote?.price) || 0;
      const skip = (why: PositionSkip): PositionValue => ({ ...row, gap: null, adds: null, skip: why });
      if (typeof v === "string") return skip(v as PositionSkip);
      if (isFund && !ratio) return skip(data[ticker].quote?.quoteType === "EQUITY" ? "no_data" : "fund");
      if (!isFund && (!v || !(price > 0))) return skip("failed");
      const by = (f: (s: EngineScenario) => number): ByScenario => ({ bear: f("bear"), base: f("base"), bull: f("bull") });
      const gap = by((s) => (isFund ? ratio![s] : (v as ByScenario)[s] / price) - 1);
      return { ...row, gap, adds: by((s) => h.market * gap[s]) };
    });
    rows.sort((a, b) => (a.adds && b.adds ? Math.abs(b.adds.base) - Math.abs(a.adds.base) : a.adds ? -1 : b.adds ? 1 : b.pct - a.pct));
    const ok = rows.filter((r) => r.adds), valuedPct = ok.reduce((s, r) => s + r.pct, 0);
    const at = (s: EngineScenario) => market + ok.reduce((x, r) => x + r.adds![s], 0);
    return { ...base, loading: false, rows, valuedPct, value: valuedPct >= MIN_VALUED ? { bear: at("bear"), base: at("base"), bull: at("bull") } : null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positions, held, perShare, fundValues, ready, loaded, fundsDone]);
}
