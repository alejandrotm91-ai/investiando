import React, { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { Position } from "../../types";
import { CompanyLogo } from "../HoldingsTable";
import Popover from "../desktop/Popover";
import { money, pct, toneOf, type Lang } from "./Lists";

/** Cabecera del Resumen (teléfono y ordenador): el valor en grande, el día, las cifras clave y qué mueve hoy la cartera. */
export default function PortfolioHero({
  value, day, dayPct, total, totalPct, cost, cash, dividends, margin, marginMonthly = 0, positions, language, onPick,
}: {
  value: number; day: number; dayPct: number; total: number; totalPct: number; cost: number; cash: number; dividends: number; margin: number; marginMonthly?: number;
  positions: Position[];
  language: Lang;
  onPick: (ticker: string) => void;
}) {
  const es = language === "ES";
  const movers = positions.filter((p) => !p.isCash && p.dailyPnL !== 0).sort((a, b) => Math.abs(b.dailyPnL) - Math.abs(a.dailyPnL));
  const up = movers.filter((p) => p.dailyPnL > 0);
  const down = movers.filter((p) => p.dailyPnL < 0);
  const sum = (l: Position[]) => l.reduce((a, p) => a + p.dailyPnL, 0);
  const gains = sum(up);
  const losses = sum(down);
  // Flechas: solo las que suben o bajan, de mayor a menor importe; pulsar otra vez la activa vuelve a todas
  const [show, setShow] = useState<"all" | "up" | "down">("all");
  const side = show === "up" && up.length ? "up" : show === "down" && down.length ? "down" : "all";
  const shown = side === "up" ? up : side === "down" ? down : movers.slice(0, 12);
  const [int, cents] = value < 1e6 ? value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).split(".") : [money(value).slice(1), null];
  const stats: [string, string, string?][] = [
    [es ? "Dividendos/año" : "Dividends/yr", money(dividends)],
    [es ? "Efectivo" : "Cash", money(cash), value > 0 && cash > 0 ? `${((cash / value) * 100).toFixed(0)}%` : undefined],
  ];
  return (
    <section className="hero" id="portfolio-hero">
      <div className="hero-top">
        <div>
          <p className="hero-value"><small>$</small>{int}{cents && <small>.{cents}</small>}</p>
          <p className="hero-day">
            <span className="mr-pill" data-tone={toneOf(day)}>{money(day, { sign: true, cents: Math.abs(day) < 1000 })} · {pct(dayPct)}</span>
            <span>{es ? "hoy" : "today"}</span>
          </p>
        </div>
        <dl>
          <div>
            <dt>{es ? "Ganancia" : "Return"}</dt>
            <dd data-tone={toneOf(total)}>{money(total, { sign: true })}<em>{pct(totalPct, 1)}</em></dd>
          </div>
          <div>
            <dt>{es ? "Invertido" : "Invested"}</dt>
            <dd>{money(cost)}</dd>
          </div>
        </dl>
      </div>
      <dl className="hero-stats">
        {stats.map(([l, v, note]) => (
          <div key={l}>
            <dt>{l}</dt>
            <dd>{v}{note && <em className="hero-note">{note}</em>}</dd>
          </div>
        ))}
        {margin > 0 && (
          <div>
            <dt>{es ? "Margen" : "Margin"}</dt>
            <dd>
              {marginMonthly > 0 ? (
                <Popover label={es ? `Margen ${money(margin)}: ver el pago mensual` : `Margin ${money(margin)}: see the monthly payment`} trigger={money(margin)} triggerClass="hero-more" align="end" width={220}>
                  {() => <p className="hero-pop">{es ? "Pago mensual estimado (solo intereses)" : "Estimated monthly payment (interest only)"}<b>≈ {money(marginMonthly)}</b></p>}
                </Popover>
              ) : money(margin)}
            </dd>
          </div>
        )}
      </dl>
      {movers.length > 0 && (
        <>
          <div className="hero-day-head">
            <h2 className="m-h">{es ? "Lo que mueve la cartera hoy" : "Moving the portfolio today"}</h2>
            <div className="hero-arrows">
              {([["up", up.length, ArrowUp, es ? "Solo las que suben, de mayor a menor" : "Only gainers, largest first"], ["down", down.length, ArrowDown, es ? "Solo las que bajan, de mayor a menor" : "Only losers, largest first"]] as const).map(([id, n, Icon, label]) => (
                <button key={id} type="button" data-tone={id} aria-pressed={side === id} aria-label={label} title={label} disabled={!n} onClick={() => setShow(side === id ? "all" : id)}><Icon size={17} strokeWidth={2.5} aria-hidden="true" /></button>
              ))}
            </div>
            <p className="hero-balance">
              <span data-tone="up">{up.length} {es ? (up.length === 1 ? "sube" : "suben") : "up"} <b>{money(gains, { sign: true, cents: false })}</b></span>
              <i aria-hidden="true"><i style={{ width: `${(gains / (gains - losses || 1)) * 100}%` }} /></i>
              <span data-tone="down">{down.length} {es ? (down.length === 1 ? "baja" : "bajan") : "down"} <b>{money(losses, { cents: false })}</b></span>
            </p>
          </div>
          <div className="hero-movers" key={side} data-few={shown.length < 6 || undefined}>
            {shown.map((p, i) => (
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
