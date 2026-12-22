import React, { useEffect, useState } from "react";
import { pollWhileVisible } from "../utils/market";

export interface TickerItem {
  symbol: string;
  price: number;
  changePct: number;
}


export const TopTickersMarquee: React.FC<{ onPick?: (ticker: string) => void }> = ({ onPick }) => {
  // Empieza vacía: no se muestran precios fijos mientras llegan los reales.
  const [tickers, setTickers] = useState<TickerItem[]>([]);

  useEffect(() => {
    let isMounted = true;
    const fetchTopTickers = async () => {
      try {
        const res = await fetch("/api/market/top50");
        if (res.ok) {
          const contentType = res.headers.get("content-type");
          if (contentType && contentType.includes("application/json")) {
            const data = await res.json();
            if (Array.isArray(data) && data.length > 0 && isMounted) {
              setTickers(data);
            }
          }
        }
      } catch {
        // Sin respuesta: se mantienen los últimos precios mostrados
      }
    };

    fetchTopTickers();
    const stop = pollWhileVisible(fetchTopTickers, 60_000);
    return () => {
      isMounted = false;
      stop();
    };
  }, []);

  // Dos copias seguidas para que el bucle no tenga corte; la segunda no existe para el teclado ni los lectores
  const list = (copy: boolean) => (
    <div className="dk-tape-set" aria-hidden={copy || undefined}>
      {tickers.map((t) => (
        <button key={t.symbol} type="button" tabIndex={copy ? -1 : undefined} onClick={() => onPick?.(t.symbol)}>
          <b>{t.symbol}</b>
          <span>{t.price.toFixed(2)}</span>
          <em data-tone={t.changePct >= 0 ? "up" : "down"}>{t.changePct >= 0 ? "+" : ""}{t.changePct.toFixed(2)}%</em>
        </button>
      ))}
    </div>
  );

  return (
    <div className="dk-tape">
      <div className="dk-tape-run">{list(false)}{list(true)}</div>
    </div>
  );
};
