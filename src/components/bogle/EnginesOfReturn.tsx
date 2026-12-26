// Los motores de retorno dentro del valor intrínseco: cuánto se ganaría al año comprando hoy, de dónde sale y el precio
// justo, que es uno de los métodos de la media. El escenario es el de la página. Los supuestos van plegados en la misma
// tarjeta y mueven también la media. Cálculo: `iv.engines` (utils/intrinsicValue.ts, utils/bogleEngine.ts).
import { useId, useState, type CSSProperties } from "react";
import { AlertTriangle, ChevronDown, RotateCcw } from "lucide-react";
import { ENGINES_YEARS, EXIT_PE_CAP_BASE, EXIT_PE_CAP_BULL, growthNoteEN, type BogleInputs } from "../../utils/bogleEngine";
import type { EngineCustom, EnginesView } from "../../utils/intrinsicValue";
import { isNum, pc, usd } from "../dcf/dcfText";
import { skipWhy } from "../dcf/methodText";
import ReturnCard, { type Scenario } from "./ReturnCard";

const NONE: EngineCustom = { growth: null, hurdle: null, years: null, exit: null };
const times = (v: number) => `${v.toFixed(v < 100 ? 1 : 0)}×`;
/** Por encima de este PER el beneficio es casi nulo y el modelo no dice nada: se avisa. */
const THIN_PE = 100;

export default function EnginesOfReturn({ view, average, onScenario, onCustom, es }: {
  view: EnginesView; average: number | null; onScenario: (s: Scenario) => void; onCustom: (c: EngineCustom | null) => void; es: boolean;
}) {
  const { result: res, hurdle0, scenario, skip } = view, custom = view.custom ?? NONE, m = res.inputs;
  const [open, setOpen] = useState(false);
  const s = res[scenario], total = s.retorno_total, pe0 = m.pe0!, price = m.price!, hurdle = res.r * 100, years = res.H;
  const set = (c: Partial<EngineCustom>) => onCustom({ ...custom, ...c });
  const span = es ? `${years} ${years === 1 ? "año" : "años"}` : `${years} ${years === 1 ? "year" : "years"}`;

  // Qué parte del resultado depende de que cambie el PER (lo más incierto)
  const steady = res.g + res.DY >= hurdle, rises = s.contribE3 > 0.05, over = total >= hurdle;
  const thin = pe0 > THIN_PE || skip === "thin_eps";
  const say = thin
    ? es
      ? <><b>No te fíes de esta cifra</b>: gana tan poco (PER de {times(pe0)}) que este método no sirve.</>
      : <><b>Don't rely on this figure</b>: it earns so little (P/E of {times(pe0)}) that this method doesn't work.</>
    : over
    ? es
      ? <><b>Supera</b> el {pc(hurdle)} que exiges{steady ? ", incluso si el PER no cambia." : rises ? ", pero solo si el PER sube." : "."}</>
      : <><b>Beats</b> the {pc(hurdle)} you require{steady ? ", even if the P/E doesn't change." : rises ? ", but only if the P/E rises." : "."}</>
    : es
      ? <><b>No llega</b> al {pc(hurdle)} que exiges{steady ? ", porque el PER bajaría." : rises ? ", aunque el PER suba." : "."}</>
      : <><b>Falls short</b> of the {pc(hurdle)} you require{steady ? " because the P/E would fall." : rises ? ", even with the P/E rising." : "."}</>;

  const notes = (es ? m.growthNotes : m.growthNotes.map(growthNoteEN)).join("; ");
  const mine = es ? "Lo has elegido tú." : "You chose this figure.";
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  const buyback = m.buybackYield > 0
    ? es ? ` Las recompras de acciones (${pc(m.buybackYield)} al año) ya están incluidas.` : ` Share buybacks (${pc(m.buybackYield)} a year) are already included.`
    : "";
  const warnings = [
    // Con el beneficio casi nulo ya lo dice la frase de arriba
    ...(skip && !thin ? [`${es ? "El precio justo no cuenta en la media." : "The fair price isn't part of the average."} ${skipWhy({ id: "engines", value: null, skip, v: {} }, es)}`] : []),
    ...m.profileNotes.map((n) => (es ? n.es : n.en)),
  ];

  return (
    <ReturnCard
      es={es}
      id="engines-of-return"
      heading={{
        title: es ? "Motores de retorno" : "Engines of return",
        text: es ? `Lo que ganarías al año si compras hoy y vendes dentro de ${span}, y de dónde sale.` : `What you would earn a year if you buy today and sell in ${span}, and where it comes from.`,
      }}
      totals={{ bear: res.bear.retorno_total, base: res.base.retorno_total, bull: res.bull.retorno_total }}
      scenario={scenario}
      onScenario={onScenario}
      say={isNum(total) ? say : undefined}
      tone={thin ? "down" : Math.abs(total - hurdle) < 2 ? "flat" : over ? "up" : "down"}
      engines={[
        {
          name: es ? "Beneficio" : "Earnings", value: res.g, sub: `${usd(m.epsBase)} → ${usd(s.EPS_H)}`,
          info: (es ? "Cuánto crece al año el beneficio por acción. " : "How much earnings per share grow each year. ") + (custom.growth !== null ? mine : notes ? `${cap(notes)}.` : "") + buyback,
        },
        {
          name: es ? "Dividendo" : "Dividend", value: res.DY, digits: res.DY > 0 && res.DY < 1 ? 2 : res.DY > 0 ? 1 : 0, sub: res.DY > 0 ? (es ? `${usd((res.DY / 100) * price)} al año` : `${usd((res.DY / 100) * price)} a year`) : es ? "no reparte" : "none paid",
          info: es ? "Lo que reparte cada año frente al precio de hoy. Se supone que crece al ritmo del beneficio." : "What it pays each year relative to today's price. It is assumed to grow in line with earnings.",
        },
        { name: es ? "PER" : "P/E", value: s.contribE3, sub: `${times(pe0)} → ${times(s.peExit)}`, info: custom.exit !== null ? mine : exitWhy(m, scenario, es) },
      ]}
      facts={[
        { name: es ? "Precio hoy" : "Price today", value: usd(price) },
        { name: es ? `En ${span}` : `In ${span}`, value: usd(s.P_H) },
        {
          name: es ? "Precio justo" : "Fair price", value: usd(s.P_star), delta: s.upside,
          info: (es ? `Lo máximo que podrías pagar hoy para ganar el ${pc(hurdle)} al año que exiges en este escenario.` : `The most you could pay today and still earn the ${pc(hurdle)} a year you require in this scenario.`) + (skip ? "" : es ? " Es la cifra de este método en la media." : " It is this method's figure in the average."),
        },
      ]}
    >
      {warnings.length > 0 && (
        <ul className="dv-warn">{warnings.map((w) => <li key={w}><AlertTriangle size={15} aria-hidden="true" /><span>{w}</span></li>)}</ul>
      )}
      <div className="dv-tune">
        <button type="button" className="dv-more" aria-expanded={open} onClick={() => setOpen(!open)}>{es ? "Cambia los supuestos" : "Change the assumptions"}<ChevronDown size={16} aria-hidden="true" /></button>
        {open && (
          <>
            <div className="dv-sliders">
              <Slider label={es ? "Crecimiento del beneficio" : "Earnings growth"} value={res.g} min={-10} max={40} step={0.5} show={pc} onChange={(growth) => set({ growth })}
                hint={[isNum(m.epsCagrHist) ? `${es ? "histórico" : "historical"}: ${pc(m.epsCagrHist)}` : "", isNum(m.epsGrowthFwd1Y) ? `${es ? "previsto a 1 año" : "1-year forecast"}: ${pc(m.epsGrowthFwd1Y)}` : ""].filter(Boolean).join(" · ")} />
              <Slider label={es ? "PER al vender" : "P/E when you sell"} value={s.peExit} min={5} max={60} step={0.5} show={times} onChange={(v) => set({ exit: v / res.defaults[scenario] })}
                hint={`${es ? "hoy" : "today"}: ${times(pe0)}${m.peMedianHist ? ` · ${es ? "habitual" : "usual"}: ${times(m.peMedianHist)}` : ""}`} />
              <Slider label={es ? "Rentabilidad que exiges" : "Return you require"} value={hurdle} min={6} max={18} step={0.5} show={pc} onChange={(v) => set({ hurdle: v })}
                hint={es ? `${pc(hurdle0)} por el riesgo de la acción${isNum(m.beta) ? ` (beta ${m.beta.toFixed(2)})` : ""}` : `${pc(hurdle0)} for the stock's risk${isNum(m.beta) ? ` (beta ${m.beta.toFixed(2)})` : ""}`} />
              <Slider label={es ? "Años que la mantienes" : "Years you hold it"} value={years} min={1} max={10} step={1} show={String} onChange={(v) => set({ years: v })} hint={es ? `de partida: ${ENGINES_YEARS}` : `starting point: ${ENGINES_YEARS}`} />
            </div>
            <p className="dv-tune-end">
              <span>{es ? "Precio justo:" : "Fair price:"} <b>{usd(s.P_star)}</b>{!skip && average !== null && <> · {es ? "valor intrínseco:" : "intrinsic value:"} <b>{usd(average)}</b></>}</span>
              {view.custom && <button type="button" className="dv-reset" onClick={() => onCustom(null)}><RotateCcw size={13} aria-hidden="true" />{es ? "Restablecer" : "Reset"}</button>}
            </p>
          </>
        )}
      </div>
    </ReturnCard>
  );
}

/** Los dos desplegables de los motores, al pie de la página junto a los del DCF. */
export function EnginesDetails({ inputs, es }: { inputs: BogleInputs; es: boolean }) {
  return (
    <>
      {inputs.peHistory.length > 0 && (
        <details>
          <summary>{es ? "Su PER de cada año" : "Its P/E each year"}<ChevronDown size={16} aria-hidden="true" /></summary>
          <ul className="dv-pes">
            {inputs.peHistory.map((h, i) => <li key={`${h.year}-${i}`}><span>{h.isCurrentYear ? (es ? "Hoy" : "Today") : h.year}</span><b>{times(h.pe)}</b></li>)}
            {inputs.peMedianHist !== null && <li data-median=""><span>{es ? "Mediana" : "Median"}{inputs.peMedianSource === "yearEnd" ? "" : es ? " 10 años" : " 10 years"}</span><b>{times(inputs.peMedianHist)}</b></li>}
          </ul>
        </details>
      )}
      <details>
        <summary>{es ? "Cómo se calculan los motores de retorno" : "How the engines of return are worked out"}<ChevronDown size={16} aria-hidden="true" /></summary>
        <dl className="dv-method">
          {(es ? [
            ["El total no es la suma exacta", "Los motores se multiplican entre sí, así que el total sale algo distinto de sumarlos. Es la rentabilidad anual (TIR) de comprar hoy, cobrar los dividendos y vender al final."],
            ["Las recompras no se suman", "Al haber menos acciones, ya suben el beneficio por acción: contarlas aparte sería contarlas dos veces."],
            ["La deuda no se resta", "El PER ya valora solo las acciones, y los intereses de la deuda ya bajan el beneficio."],
          ] : [
            ["The total isn't the exact sum", "The engines multiply each other, so the total differs slightly from adding them up. It is the annual return (IRR) of buying today, collecting the dividends and selling at the end."],
            ["Buybacks aren't added", "With fewer shares, they already raise earnings per share: counting them separately would count them twice."],
            ["Debt isn't deducted", "The P/E already values the shares alone, and interest on the debt already lowers earnings."],
          ]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      </details>
    </>
  );
}

/** Por qué ese PER al vender (defaultExitMultiples de bogleEngine.ts). */
function exitWhy(m: BogleInputs, s: Scenario, es: boolean): string {
  const now = times(m.pe0!), med = m.peMedianHist;
  if (!med) return es
    ? { bear: `Sin historia de su PER, se parte del de hoy (${now}) y se baja un 20%.`, base: `Sin historia de su PER, se mantiene el de hoy (${now}), con un máximo de ${EXIT_PE_CAP_BASE}×.`, bull: `Sin historia de su PER, se parte del de hoy (${now}) y se sube un 10%, con un máximo de ${EXIT_PE_CAP_BULL}×.` }[s]
    : { bear: `With no P/E history, it starts from today's (${now}) and takes off 20%.`, base: `With no P/E history, today's (${now}) is kept, up to ${EXIT_PE_CAP_BASE}×.`, bull: `With no P/E history, it starts from today's (${now}) and adds 10%, up to ${EXIT_PE_CAP_BULL}×.` }[s];
  const base = m.profile === "cyclical"
    ? es ? `El PER vuelve a su mediana histórica (${times(med)}), con un máximo de ${EXIT_PE_CAP_BASE}×.` : `The P/E returns to its historical median (${times(med)}), up to ${EXIT_PE_CAP_BASE}×.`
    : es ? `El PER acaba a medio camino entre el de hoy (${now}) y su mediana histórica (${times(med)}), con un máximo de ${EXIT_PE_CAP_BASE}×.` : `The P/E ends halfway between today's (${now}) and its historical median (${times(med)}), up to ${EXIT_PE_CAP_BASE}×.`;
  return {
    bear: es ? `Un 20% menos que el más bajo entre el PER de hoy (${now}) y su mediana histórica (${times(med)}).` : `20% below the lower of today's P/E (${now}) and its historical median (${times(med)}).`,
    base,
    bull: es ? `El más alto entre el PER de hoy (${now}) y su mediana histórica (${times(med)}), con un máximo de ${EXIT_PE_CAP_BULL}×.` : `The higher of today's P/E (${now}) and its historical median (${times(med)}), up to ${EXIT_PE_CAP_BULL}×.`,
  }[s];
}

function Slider({ label, value, min, max, step, show, onChange, hint }: { label: string; value: number; min: number; max: number; step: number; show: (v: number) => string; onChange: (v: number) => void; hint: string }) {
  const id = useId();
  const lo = Math.min(min, Math.floor(value)), hi = Math.max(max, Math.ceil(value));
  return (
    <div className="dv-slider">
      <label htmlFor={id}>{label}<b>{show(value)}</b></label>
      <input id={id} type="range" min={lo} max={hi} step={step} value={value} aria-valuetext={show(value)} onChange={(e) => onChange(Number(e.target.value))} style={{ "--p": `${((value - lo) / (hi - lo)) * 100}%` } as CSSProperties} />
      {hint && <p><span>{hint}</span></p>}
    </div>
  );
}
