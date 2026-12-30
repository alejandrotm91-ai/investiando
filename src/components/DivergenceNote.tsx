// Lectura de las divergencias entre precio y RSI bajo el gráfico de Stock Explorer. Las reglas están en
// src/worker/divergence.ts; las cifras históricas, en AGENTS.md §17 (si cambian las reglas, rehacerlas).
import { ChevronLeft, ChevronRight, Info } from "lucide-react";
import Popover from "./desktop/Popover";
import type { Divergence } from "../worker/divergence";

// Diferencia media con las 300 empresas 20 sesiones después de confirmarse: +0,2 % las alcistas y −0,2 % las
// bajistas, igual que el mismo dibujo sin divergencia
const HISTORY = { bull: "0.2", bear: "0.2" };

const usd = (v: number) => `$${v.toFixed(2)}`;

export default function DivergenceNote({ list, index, onIndex, shown, onShown, closeOn, es }: {
  list: Divergence[];
  index: number;
  onIndex: (i: number) => void;
  shown: boolean;
  onShown: (v: boolean) => void;
  closeOn: (date: string) => number | undefined;
  es: boolean;
}) {
  const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(es ? "es-ES" : "en-US", { day: "numeric", month: "short", timeZone: "UTC" });
  const about = (
    <Popover
      label={es ? "Divergencias: qué son" : "Divergences: what they are"}
      trigger={<><b>{!list.length ? (es ? "Divergencias" : "Divergences") : list[index].type === "bull" ? (es ? "Divergencia alcista" : "Bullish divergence") : (es ? "Divergencia bajista" : "Bearish divergence")}</b><Info size={14} aria-hidden="true" /></>}
      triggerClass="dv-info"
      side="top"
      width={310}
    >
      {() => (
        <p>
          {es
            ? "Alcista: la acción cae dos veces a un precio parecido o más bajo, pero el RSI cae menos la segunda. Bajista: sube dos veces a un precio parecido o más alto, pero el RSI sube menos. Indica que el movimiento pierde fuerza, no que vaya a girar. Se comparan cierres separados entre 10 y 60 sesiones, y cada suelo o techo tarda 5 sesiones en confirmarse, así que siempre llega tarde."
            : "Bullish: the stock falls twice to a similar or lower price, but the RSI falls less the second time. Bearish: it rises twice to a similar or higher price, but the RSI rises less. It says the move is losing force, not that it will turn. It compares closes 10 to 60 sessions apart, and each low or high takes 5 sessions to confirm, so it always arrives late."}
        </p>
      )}
    </Popover>
  );
  if (!list.length) {
    return (
      <section className="rsi div-note" id="explorer-divergence">
        <header>{about}<span>{es ? "Ninguna en este rango" : "None in this range"}</span></header>
      </section>
    );
  }

  const d = list[index], bull = d.type === "bull";
  const beyond = bull ? d.c2 < d.c1 * 0.995 : d.c2 > d.c1 * 1.005;
  const prices = `${usd(d.c1)} → ${usd(d.c2)}`, rsis = `${d.r1.toFixed(0)} → ${d.r2.toFixed(0)}`;
  const vol = d.vol === undefined ? null : Math.round((d.vol - 1) * 100);
  const confirmedAt = closeOn(d.confirmed);
  const volume = vol === null ? "" : Math.abs(vol) < 15
    ? (es ? ", con un volumen parecido" : ", on similar volume")
    : es ? `, con un ${Math.abs(vol)}\u00a0% ${vol < 0 ? "menos" : "más"} de volumen` : `, on ${Math.abs(vol)}% ${vol < 0 ? "less" : "more"} volume`;
  const what = es
    ? `${beyond ? `La segunda vez cerró más ${bull ? "bajo" : "alto"} (${prices}), pero el RSI no` : `Volvió a un precio parecido (${prices}), pero el RSI quedó más ${bull ? "alto" : "bajo"}`} (${rsis})${volume}. La segunda ${bull ? "caída" : "subida"} tuvo menos fuerza${vol !== null && vol >= 15 ? " según el RSI, pero no según el volumen" : ""}.`
    : `${beyond ? `The second time it closed ${bull ? "lower" : "higher"} (${prices}), but the RSI didn't` : `It came back to a similar price (${prices}), but the RSI stayed ${bull ? "higher" : "lower"}`} (${rsis})${volume}. The second ${bull ? "fall" : "rise"} had less force${vol !== null && vol >= 15 ? " by the RSI, though not by volume" : ""}.`;
  const since = es
    ? `Se confirmó el ${day(d.confirmed)}${confirmedAt ? `, a ${usd(confirmedAt)}` : ""}. ${d.broken ? `El ${day(d.broken)} cerró por ${bull ? "debajo de ese suelo" : "encima de ese techo"}.` : `Desde entonces no ha cerrado por ${bull ? "debajo de ese suelo" : "encima de ese techo"}.`}`
    : `Confirmed on ${day(d.confirmed)}${confirmedAt ? ` at ${usd(confirmedAt)}` : ""}. ${d.broken ? `On ${day(d.broken)} it closed ${bull ? "below that low" : "above that high"}.` : `It hasn't closed ${bull ? "below that low" : "above that high"} since.`}`;
  const pct = HISTORY[d.type];
  const history = es
    ? `No sirve para anticipar el precio: en 10 años y 300 empresas, 20 sesiones después la acción iba de media un ${pct}\u00a0% por ${bull ? "encima" : "debajo"} del resto, lo mismo que tras dos ${bull ? "caídas" : "subidas"} sin divergencia.`
    : `It doesn't predict the price: over 10 years and 300 companies, 20 sessions later the stock was on average ${pct}% ${bull ? "ahead of" : "behind"} the rest, the same as after two ${bull ? "falls" : "rises"} without a divergence.`;
  return (
    <section className="rsi div-note" id="explorer-divergence">
      <header>
        {about}
        <span className="div-dates">{day(d.from)} → {day(d.to)}</span>
        <div className="div-tools">
          {list.length > 1 && (
            <div className="div-step">
              <button type="button" disabled={index === 0} onClick={() => onIndex(index - 1)} aria-label={es ? "Divergencia anterior" : "Previous divergence"}><ChevronLeft size={16} /></button>
              <span aria-live="polite">{index + 1}/{list.length}</span>
              <button type="button" disabled={index === list.length - 1} onClick={() => onIndex(index + 1)} aria-label={es ? "Divergencia siguiente" : "Next divergence"}><ChevronRight size={16} /></button>
            </div>
          )}
          <button type="button" className="div-lines" onClick={() => onShown(!shown)} aria-label={shown ? (es ? "Ocultar las líneas del gráfico" : "Hide the lines on the chart") : (es ? "Mostrar las líneas en el gráfico" : "Show the lines on the chart")}>{shown ? (es ? "Ocultar" : "Hide") : (es ? "Mostrar" : "Show")}</button>
        </div>
      </header>
      <p>{what} {since}</p>
      <p className="div-history">{history}</p>
    </section>
  );
}
