import React from "react";
import { Check, Plus } from "lucide-react";
import { CompanyLogo } from "../HoldingsTable";
import { money, pct, toneOf, type Lang } from "./Lists";

/** Ficha de un valor en el teléfono: quién es, precio y cambio, y dónde está en su rango de 52 semanas. */
export default function StockHead({ data, sector, following, onFollow, language }: {
  data: any;
  sector: string | null;
  following: boolean;
  onFollow: () => void;
  language: Lang;
}) {
  const es = language === "ES";
  const { price, fiftyTwoWeekLow: lo, fiftyTwoWeekHigh: hi } = data;
  const pos = typeof lo === "number" && typeof hi === "number" && hi > lo ? Math.max(0, Math.min(1, (price - lo) / (hi - lo))) : null;
  const live = !data.marketState || data.marketState === "REGULAR";
  return (
    <>
      <div className="sh-id">
        <CompanyLogo ticker={data.symbol} name={data.name} size="lg" />
        <div>
          <h1>{data.symbol}</h1>
          <p>{data.name}{sector ? ` · ${sector}` : ""}</p>
        </div>
        <button type="button" className="sh-follow" aria-pressed={following} onClick={onFollow} aria-label={following ? (es ? "Quitar de Seguimiento" : "Remove from watchlist") : es ? "Añadir a Seguimiento" : "Add to watchlist"}>
          {following ? <Check size={16} strokeWidth={2.6} /> : <Plus size={16} strokeWidth={2.6} />}
          {following ? (es ? "Siguiendo" : "Following") : es ? "Seguir" : "Follow"}
        </button>
      </div>
      <p className="hero-value sh-price"><small>$</small>{price?.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
      <p className="hero-day">
        <span className="mr-pill" data-tone={toneOf(data.changePct)}>{money(data.change, { sign: true, cents: true })} · {pct(data.changePct)}</span>
        <span>
          {data.stale && data.quoteAsOf
            ? `${es ? "guardado" : "saved"} ${new Date(data.quoteAsOf).toLocaleTimeString(es ? "es-ES" : "en-US", { hour: "2-digit", minute: "2-digit" })}`
            : live ? (es ? "hoy" : "today") : es ? "al cierre" : "at close"}
        </span>
      </p>
      {typeof data.extendedPrice === "number" && data.extendedPrice > 0 && (
        <p className="sh-ext">
          {data.extendedSession === "pre" ? (es ? "Pre-mercado" : "Pre-market") : es ? "Post-mercado" : "After hours"} <b>{money(data.extendedPrice, { cents: true })}</b>
          {typeof data.extendedChangePct === "number" && <span data-tone={toneOf(data.extendedChangePct)}> {pct(data.extendedChangePct)}</span>}
        </p>
      )}
      {pos !== null && (
        <div className="sh-range">
          <div className="sh-track"><i style={{ left: `${pos * 100}%` }} /></div>
          <p>
            <span>{money(lo, { cents: true })}</span>
            <span>{es ? "Rango de 52 semanas" : "52-week range"}</span>
            <span>{money(hi, { cents: true })}</span>
          </p>
        </div>
      )}
    </>
  );
}
