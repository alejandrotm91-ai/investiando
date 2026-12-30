// Valor intrínseco de toda la cartera (Análisis → Valor intrínseco), encima de la fila de acciones: la cifra, frente a lo
// que vale hoy en bolsa, los tres escenarios y, plegado, lo que suma o resta cada posición. Cálculo: usePortfolioValue.ts.
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Position } from "../../types";
import type { EngineScenario } from "../../utils/intrinsicValue";
import { usePortfolioValue, type PositionSkip, type PositionValue } from "../../utils/usePortfolioValue";
import { CompanyLogo } from "../HoldingsTable";
import { big, scenarioName } from "./dcfText";
import { COMPANY_SKIP } from "./FundValue";

const TOP = 10;
const SKIP: Record<PositionSkip, [string, string]> = { ...COMPANY_SKIP, fund: ["no se puede valorar lo que lleva dentro", "what it holds can't be valued"] };
const money = (v: number) => (Math.abs(v) >= 1e8 ? big(v) : `${v < 0 ? "−" : ""}$${Math.round(Math.abs(v)).toLocaleString("en-US")}`);
const signed = (v: number) => `${v < 0 ? "−" : "+"}${money(Math.abs(v))}`;
const gapPct = (g: number) => { const p = Math.round(g * 100); return `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p)}%`; };

export default function PortfolioValue({ positions, onSelect, es }: { positions: Position[]; onSelect: (ticker: string) => void; es: boolean }) {
  const pv = usePortfolioValue(positions);
  const [s, setScenario] = useState<EngineScenario>("base");
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  if (!pv.count) return null;

  const label = es ? "Valor intrínseco de la cartera" : "Intrinsic value of the portfolio";
  if (pv.loading)
    return (
      <section className="dv-card dv-port" aria-busy="true" id="portfolio-value">
        <div className="dv-port-wait">
          <p className="dv-k">{label}</p>
          <p role="status">{es ? `Valorando sus posiciones: ${pv.done} de ${pv.count}` : `Valuing its holdings: ${pv.done} of ${pv.count}`}</p>
          <span className="dv-track" aria-hidden="true"><i style={{ left: 0, width: `${Math.max(3, (pv.done / pv.count) * 100)}%` }} /></span>
        </div>
      </section>
    );

  const ok = pv.rows.filter((r) => r.adds), out = pv.rows.filter((r) => !r.adds);
  if (!pv.value)
    return (
      <section className="dv-card dv-port" id="portfolio-value">
        <div>
          <p className="dv-k">{label}</p>
          <p className="dv-say">{!ok.length ? (es ? "Ninguna de sus posiciones se puede valorar." : "None of its holdings can be valued.") : es ? `Solo se puede valorar el ${pv.valuedPct.toFixed(0)}% de la cartera: la cifra saldría casi igual a lo que vale en bolsa.` : `Only ${pv.valuedPct.toFixed(0)}% of the portfolio can be valued: the figure would come out almost equal to its market value.`}</p>
        </div>
      </section>
    );

  const value = pv.value[s], change = value - pv.market, pct = (change / pv.market) * 100;
  const near = Math.abs(pct) < 5, tone = near ? "flat" : pct > 0 ? "up" : "down";
  const one = [...ok].sort((a, b) => Math.abs(b.adds![s]) - Math.abs(a.adds![s]))[0];
  const alone = ok.length > 1 && !near && one.adds![s] / change > 0.5;
  const fold = ok.length > TOP + 2 && !all, shown = fold ? ok.slice(0, TOP) : ok, folded = fold ? ok.slice(TOP) : [];
  const foldedAdds = folded.reduce((x, r) => x + r.adds![s], 0);
  const max = Math.max(...ok.map((r) => Math.abs(r.adds![s])), Math.abs(foldedAdds), 1);
  const bar = (v: number) => (
    <span className="dv-both" aria-hidden="true"><i data-tone={v < 0 ? "down" : "up"} style={v < 0 ? { right: "50%", width: `${(-v / max) * 50}%` } : { left: "50%", width: `${(v / max) * 50}%` }} /></span>
  );
  const row = (r: PositionValue) => (
    <li key={r.ticker}>
      <button type="button" className="dv-co" onClick={() => onSelect(r.ticker)} aria-label={es ? `Ver ${r.ticker}: ${signed(r.adds![s])}` : `Open ${r.ticker}: ${signed(r.adds![s])}`}>
        <CompanyLogo ticker={r.ticker} size="sm" />
        <span><b>{r.ticker}</b><small>{es ? "Pesa" : "Weighs"} {r.pct.toFixed(1)}% · {es ? "valor" : "value"} {gapPct(r.gap![s])}</small></span>
        {bar(r.adds![s])}
        <strong data-tone={r.adds![s] < 0 ? "down" : "up"}>{signed(r.adds![s])}</strong>
      </button>
    </li>
  );

  return (
    <section className="dv-card dv-port" id="portfolio-value">
      <div>
        <p className="dv-k">{label}</p>
        <p className="dv-big" data-testid="portfolio-intrinsic">{money(value)}</p>
        <p className="dv-say" data-tone={tone}>
          {es ? <>Hoy vale {money(pv.market)} en bolsa, </> : <>It's worth {money(pv.market)} at market prices today, </>}
          {near
            ? <b>{es ? "cerca de su valor intrínseco" : "close to its intrinsic value"}</b>
            : es ? <>y su valor intrínseco está <b>un {Math.abs(pct).toFixed(0)}% por {pct > 0 ? "encima" : "debajo"}</b></> : <>and its intrinsic value is <b>{Math.abs(pct).toFixed(0)}% {pct > 0 ? "above that" : "below that"}</b></>}.
        </p>
      </div>
      <div className="dv-port-side">
        <div className="dv-scen" role="group" aria-label={es ? "Escenario de la cartera" : "Portfolio scenario"}>
          {(["bear", "base", "bull"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={s === k} onClick={() => setScenario(k)}><span>{scenarioName(k, es)}</span><b>{money(pv.value![k])}</b></button>
          ))}
        </div>
        <p className="dv-note">
          {alone && (es ? `La mayor parte de la diferencia viene de ${one.ticker}: sin contarla, el valor sería de ${money(value - one.adds![s])}. ` : `Most of the gap comes from ${one.ticker}: without it, the value would be ${money(value - one.adds![s])}. `)}
          {es ? `Posiciones valoradas: ${ok.length} de ${pv.count}, el ${pv.valuedPct.toFixed(0)}% de la cartera.` : `Holdings valued: ${ok.length} of ${pv.count}, ${pv.valuedPct.toFixed(0)}% of the portfolio.`}
          {(out.length > 0 || pv.cash > 0) && (es ? ` ${out.length && pv.cash > 0 ? "El resto y el efectivo cuentan" : out.length ? "El resto cuenta" : "El efectivo cuenta"} por lo que ${out.length && pv.cash > 0 ? "valen" : "vale"} hoy.` : ` ${out.length && pv.cash > 0 ? "The rest and the cash count" : out.length ? "The rest counts" : "Cash counts"} at today's value.`)}
        </p>
      </div>
      {pv.count > 1 && <button type="button" className="dv-port-more" aria-expanded={open} aria-controls="portfolio-value-rows" onClick={() => setOpen(!open)}>
        {es ? "Ver posición por posición" : "See it holding by holding"}<ChevronDown size={16} aria-hidden="true" />
      </button>}
      {open && (
        <div className="dv-port-rows" id="portfolio-value-rows">
          <ol className="dv-cos">
            <li className="dv-co" data-plain=""><span><b>{es ? "En bolsa hoy" : "At market prices today"}</b></span><strong>{money(pv.market)}</strong></li>
            {shown.map(row)}
            {fold && (
              <li>
                <button type="button" className="dv-co" onClick={() => setAll(true)} aria-expanded="false">
                  <em><ChevronDown size={16} aria-hidden="true" /></em>
                  <span><b>{es ? `Otras ${folded.length} posiciones` : `${folded.length} more holdings`}</b><small>{es ? "Pesan" : "They weigh"} {folded.reduce((x, r) => x + r.pct, 0).toFixed(1)}%</small></span>
                  {bar(foldedAdds)}
                  <strong data-tone={foldedAdds < 0 ? "down" : "up"}>{signed(foldedAdds)}</strong>
                </button>
              </li>
            )}
            <li className="dv-co" data-plain="" data-total=""><span><b>{es ? "Valor intrínseco" : "Intrinsic value"}</b></span><strong>{money(value)}</strong></li>
          </ol>
          {(out.length > 0 || pv.cash > 0) && (
            <div className="dv-unused">
              <h4>{es ? "Cuenta por lo que vale hoy" : "Counted at today's value"}</h4>
              <ul className="dv-outs">
                {pv.cash > 0 && <li><b>{es ? "Efectivo" : "Cash"}</b> {((pv.cash / pv.market) * 100).toFixed(1)}%</li>}
                {out.map((r) => <li key={r.ticker}><b>{r.ticker}</b> {r.pct.toFixed(1)}% · {SKIP[r.skip!][es ? 0 : 1]}</li>)}
              </ul>
            </div>
          )}
          <p className="dv-note">{es ? "El préstamo del margen no se resta. Es una estimación, no una recomendación." : "The margin loan isn't subtracted. This is an estimate, not advice."}</p>
        </div>
      )}
    </section>
  );
}
