import React from "react";
import type { Position } from "../../types";
import { CompanyLogo } from "../HoldingsTable";
import { money, pct, toneOf, type Lang } from "./Lists";

/** Cabecera del Resumen en el teléfono: el valor en grande, el día, las cifras clave y qué mueve hoy la cartera. */
export default function PortfolioHero({
  value, day, dayPct, total, totalPct, cost, cash, dividends, margin, positions, language, onPick,
}: {
  value: number; day: number; dayPct: number; total: number; totalPct: number; cost: number; cash: number; dividends: number; margin: number;
  positions: Position[];
  language: Lang;
  onPick: (ticker: string) => void;
}) {
  const es = language === "ES";
  const movers = positions.filter((p) => !p.isCash && p.dailyPnL !== 0).sort((a, b) => Math.abs(b.dailyPnL) - Math.abs(a.dailyPnL)).slice(0, 12);
  const [int, cents] = value < 1e6 ? value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).split(".") : [money(value).slice(1), null];
  const stats: [string, string, number?][] = [
    [es ? "Ganancia" : "Return", `${money(total, { sign: true })}`, total],
    [es ? "Invertido" : "Invested", money(cost)],
    [es ? "Dividendos/año" : "Dividends/yr", money(dividends)],
    [es ? "Efectivo" : "Cash", money(cash)],
    ...(margin > 0 ? [[es ? "Margen" : "Margin", money(margin)] as [string, string]] : []),
  ];
  return (
    <section className="hero md:hidden" id="mobile-portfolio-hero">
      <p className="hero-value"><small>$</small>{int}{cents && <small>.{cents}</small>}</p>
      <p className="hero-day">
        <span className="mr-pill" data-tone={toneOf(day)}>{money(day, { sign: true, cents: true })} · {pct(dayPct)}</span>
        <span>{es ? "hoy" : "today"}</span>
      </p>
      <dl className="hero-stats">
        {stats.map(([l, v, t]) => (
          <div key={l}>
            <dt>{l}</dt>
            <dd data-tone={t === undefined ? undefined : toneOf(t)}>{v}{t !== undefined && <em>{pct(totalPct, 1)}</em>}</dd>
          </div>
        ))}
      </dl>
      {movers.length > 0 && (
        <>
          <h2 className="m-h">{es ? "Lo que mueve la cartera hoy" : "Moving the portfolio today"}</h2>
          <div className="hero-movers">
            {movers.map((p, i) => (
              <button key={`${p.ticker}-${i}`} type="button" onClick={() => onPick(p.ticker)}>
                <span><CompanyLogo ticker={p.ticker} name={p.name} size="sm" /><b>{p.ticker}</b></span>
                <strong data-tone={toneOf(p.dailyPnL)}>{money(p.dailyPnL, { sign: true, cents: false })}</strong>
                <em>{pct(p.chgPct)}</em>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
