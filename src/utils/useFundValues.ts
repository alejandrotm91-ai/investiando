import { useEffect, useMemo, useRef, useState } from "react";
import { loadFund, valueFund, type FundData } from "./fundValue";
import type { EngineScenario } from "./intrinsicValue";
import { useScoreBenchmarks } from "./useScoreBenchmarks";

/**
 * Valor intrínseco de varios fondos como múltiplo de su precio, por escenario: undefined mientras carga y null si no se
 * puede valorar. En proporción, no en dólares, para no rehacer la cuenta con cada refresco de precios.
 */
export function useFundValues(tickers: string[], enabled = true): Record<string, Record<EngineScenario, number> | null | undefined> {
  const [data, setData] = useState<Record<string, FundData | null>>({});
  const asked = useRef(new Set<string>());
  const peers = useScoreBenchmarks();
  const key = tickers.join(",");
  useEffect(() => {
    if (!enabled) return;
    const todo = tickers.filter((t) => !asked.current.has(t));
    todo.forEach((t) => asked.current.add(t));
    // De uno en uno: cada fondo ya pide sus empresas en paralelo, y muchas se repiten entre fondos
    (async () => {
      for (const t of todo) {
        const d = await loadFund(t).catch(() => null);
        setData((p) => ({ ...p, [t]: d }));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return useMemo(() => Object.fromEntries(Object.entries(data).map(([t, d]) => [t, d ? valueFund(d as FundData, 1).value : null])), [data, peers]);
}
