// Los 3 motores de retorno de un valor: tarjeta con el resultado (ReturnCard) y, al lado, los supuestos que lo mueven.
// Cálculo en utils/bogleEngine.ts. Se monta con `key` = ticker: al cambiar de valor se olvidan los supuestos tocados.
import { useId, useState, type CSSProperties } from "react";
import { AlertTriangle, ChevronDown, RotateCcw } from "lucide-react";
import { computeBogle, defaultHurdle, ENGINES_YEARS, EXIT_PE_CAP_BASE, EXIT_PE_CAP_BULL, growthNoteEN, type BogleInputs } from "../../utils/bogleEngine";
import { isNum, pc, scenarioName, usd } from "../dcf/dcfText";
import ReturnCard, { signed, type Scenario } from "./ReturnCard";

const NO_EXIT: Record<Scenario, number | null> = { bear: null, base: null, bull: null };
const times = (v: number) => `${v.toFixed(v < 100 ? 1 : 0)}×`;
/** Por encima de este PER el beneficio es casi nulo y el modelo no dice nada: se avisa. */
const THIN_PE = 100;

export default function EnginesOfReturn({ inputs, es }: { key?: string; inputs: BogleInputs; es: boolean }) {
  const hurdle0 = defaultHurdle(inputs.beta);
  const [scenario, setScenario] = useState<Scenario>("base");
  const [years, setYears] = useState(ENGINES_YEARS);
  const [hurdle, setHurdle] = useState(hurdle0);
  const [growth, setGrowth] = useState<number | null>(null);
  const [exit, setExit] = useState(NO_EXIT);
  const [more, setMore] = useState(false);

  const res = computeBogle(inputs, { horizon: years, hurdle, growth, peExitBear: exit.bear, peExitBase: exit.base, peExitBull: exit.bull });
  if (!res) return <Blocked inputs={inputs} es={es} />;

  const s = res[scenario], total = s.retorno_total, pe0 = inputs.pe0!, price = inputs.price!, eps0 = inputs.epsBase ?? inputs.epsTTM!;
  const edited = growth !== null || hurdle !== hurdle0 || years !== ENGINES_YEARS || Object.values(exit).some((v) => v !== null);
  const span = es ? `${years} ${years === 1 ? "año" : "años"}` : `${years} ${years === 1 ? "year" : "years"}`;

  // Qué parte del resultado depende de que cambie el PER (lo más incierto)
  const steady = res.g + res.DY >= hurdle, rises = s.contribE3 > 0.05, over = total >= hurdle;
  const thin = pe0 > THIN_PE;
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

  const notes = (es ? inputs.growthNotes : inputs.growthNotes.map(growthNoteEN)).join("; ");
  const mine = es ? "Lo has elegido tú." : "You chose this figure.";
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  const buyback = inputs.buybackYield > 0
    ? es ? ` Las recompras de acciones (${pc(inputs.buybackYield)} al año) ya están incluidas.` : ` Share buybacks (${pc(inputs.buybackYield)} a year) are already included.`
    : "";

  return (
    <div className="dv dv-grid" id="engines-of-return">
      <div className="dv-main">
        <ReturnCard
          es={es}
          title={es ? `Rentabilidad esperada al año · a ${span}` : `Expected return per year · over ${span}`}
          totals={{ bear: res.bear.retorno_total, base: res.base.retorno_total, bull: res.bull.retorno_total }}
          scenario={scenario}
          onScenario={setScenario}
          say={isNum(total) ? say : undefined}
          tone={thin ? "down" : Math.abs(total - hurdle) < 2 ? "flat" : over ? "up" : "down"}
          engines={[
            {
              name: es ? "Beneficio" : "Earnings", value: res.g, sub: `${usd(eps0)} → ${usd(s.EPS_H)}`,
              info: (es ? "Cuánto crece al año el beneficio por acción. " : "How much earnings per share grow each year. ") + (growth !== null ? mine : notes ? `${cap(notes)}.` : "") + buyback,
            },
            {
              name: es ? "Dividendo" : "Dividend", value: res.DY, digits: res.DY > 0 && res.DY < 1 ? 2 : res.DY > 0 ? 1 : 0, sub: res.DY > 0 ? (es ? `${usd((res.DY / 100) * price)} al año` : `${usd((res.DY / 100) * price)} a year`) : es ? "no reparte" : "none paid",
              info: es ? "Lo que reparte cada año frente al precio de hoy. Se supone que crece al ritmo del beneficio." : "What it pays each year relative to today's price. It is assumed to grow in line with earnings.",
            },
            { name: es ? "PER" : "P/E", value: s.contribE3, sub: `${times(pe0)} → ${times(s.peExit)}`, info: exit[scenario] !== null ? mine : exitWhy(inputs, scenario, es) },
          ]}
          facts={[
            { name: es ? "Precio hoy" : "Price today", value: usd(price) },
            { name: es ? `En ${span}` : `In ${span}`, value: usd(s.P_H) },
            {
              name: es ? "Precio justo" : "Fair price", value: usd(s.P_star), delta: s.upside,
              info: es ? `Lo máximo que podrías pagar hoy para ganar el ${pc(hurdle)} al año que exiges en este escenario.` : `The most you could pay today and still earn the ${pc(hurdle)} a year you require in this scenario.`,
            },
          ]}
        />
      </div>

      <aside className="dv-side">
        <section className="dv-card dv-assume">
          <header>
            <h3>{es ? "Cambia los supuestos" : "Change the assumptions"}</h3>
            {edited && <button type="button" className="dv-reset" onClick={() => { setGrowth(null); setHurdle(hurdle0); setYears(ENGINES_YEARS); setExit(NO_EXIT); }}><RotateCcw size={13} aria-hidden="true" />{es ? "Restablecer" : "Reset"}</button>}
          </header>
          <p className="dv-live"><b>{signed(total)}</b> {es ? `al año, escenario ${scenarioName(scenario, es).toLowerCase()}` : `a year, ${scenarioName(scenario, es).toLowerCase()} case`}</p>
          <Slider label={es ? "Crecimiento del beneficio" : "Earnings growth"} value={res.g} min={-10} max={40} step={0.5} show={pc} onChange={setGrowth}
            hint={[isNum(inputs.epsCagrHist) ? `${es ? "histórico" : "historical"}: ${pc(inputs.epsCagrHist)}` : "", isNum(inputs.epsGrowthFwd1Y) ? `${es ? "previsto a 1 año" : "1-year forecast"}: ${pc(inputs.epsGrowthFwd1Y)}` : ""].filter(Boolean).join(" · ")} />
          <Slider label={es ? "PER al vender" : "P/E when you sell"} value={s.peExit} min={5} max={60} step={0.5} show={times} onChange={(v) => setExit((e) => ({ ...e, [scenario]: v }))}
            hint={`${es ? "hoy" : "today"}: ${times(pe0)}${inputs.peMedianHist ? ` · ${es ? "habitual" : "usual"}: ${times(inputs.peMedianHist)}` : ""}`} />
          <button type="button" className="dv-more" aria-expanded={more} onClick={() => setMore((v) => !v)}>{es ? "Más supuestos" : "More assumptions"}<ChevronDown size={16} aria-hidden="true" /></button>
          {more && (
            <>
              <Slider label={es ? "Rentabilidad que exiges" : "Return you require"} value={hurdle} min={6} max={18} step={0.5} show={pc} onChange={setHurdle}
                hint={es ? `${pc(hurdle0)} por el riesgo de la acción${isNum(inputs.beta) ? ` (beta ${inputs.beta.toFixed(2)})` : ""}` : `${pc(hurdle0)} for the stock's risk${isNum(inputs.beta) ? ` (beta ${inputs.beta.toFixed(2)})` : ""}`} />
              <Slider label={es ? "Años que la mantienes" : "Years you hold it"} value={years} min={1} max={10} step={1} show={String} onChange={setYears} hint="" />
            </>
          )}
        </section>
        {(inputs.profileNotes.length > 0 || inputs.dataAsOf) && (
          <section className="dv-card dv-flags">
            <h3>{es ? "Antes de fiarte" : "Before you trust it"}</h3>
            <ul>
              {inputs.dataAsOf && <li><AlertTriangle size={15} aria-hidden="true" /><span>{es ? `Yahoo no respondió: son los últimos datos guardados (${new Date(inputs.dataAsOf).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" })}).` : `Yahoo did not respond: this is the last saved data (${new Date(inputs.dataAsOf).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}).`}</span></li>}
              {inputs.profileNotes.map((n) => <li key={n.en}><AlertTriangle size={15} aria-hidden="true" /><span>{es ? n.es : n.en}</span></li>)}
            </ul>
          </section>
        )}
      </aside>

      <div className="dv-details">
        {inputs.peHistory.length > 0 && (
          <details>
            <summary>{es ? "Su PER de cada año" : "Its P/E each year"}<ChevronDown size={18} aria-hidden="true" /></summary>
            <ul className="dv-pes">
              {inputs.peHistory.map((h, i) => <li key={`${h.year}-${i}`}><span>{h.isCurrentYear ? (es ? "Hoy" : "Today") : h.year}</span><b>{times(h.pe)}</b></li>)}
              {inputs.peMedianHist !== null && <li data-median=""><span>{es ? "Mediana" : "Median"}{inputs.peMedianSource === "yearEnd" ? "" : es ? " 10 años" : " 10 years"}</span><b>{times(inputs.peMedianHist)}</b></li>}
            </ul>
          </details>
        )}
        <details>
          <summary>{es ? "Cómo se calcula" : "How it's worked out"}<ChevronDown size={18} aria-hidden="true" /></summary>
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
      </div>
    </div>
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

function Blocked({ inputs: m, es }: { inputs: BogleInputs; es: boolean }) {
  const why = m.epsTTM !== null && m.epsTTM <= 0
    ? es ? "Ha perdido dinero en los últimos 12 meses, y este método parte de su beneficio por acción." : "It lost money over the last 12 months, and this method starts from earnings per share."
    : m.price === null || m.price <= 0
      ? es ? "Ahora mismo no hay precio de la acción. Vuelve a intentarlo en unos minutos." : "There is no share price right now. Try again in a few minutes."
      : m.epsTTM === null
        ? es ? "No hay beneficio por acción de los últimos 12 meses." : "There are no earnings per share for the last 12 months."
        : m.epsGrowthModel === null
          ? es ? "No hay historia ni previsiones con que estimar su crecimiento." : "There is no history or forecast to estimate its growth from."
          : es ? "Yahoo no respondió y el precio puede estar desfasado. Vuelve a intentarlo en unos minutos." : "Yahoo did not respond and the price may be out of date. Try again in a few minutes.";
  return (
    <div className="dv" id="engines-of-return">
      <section className="dv-hero dv-blocked">
        <h3>{es ? `No se pueden calcular los motores de ${m.symbol}` : `The engines can't be worked out for ${m.symbol}`}</h3>
        <p className="dv-say">{why}</p>
      </section>
    </div>
  );
}
