// Rentabilidad esperada en una sola tarjeta: un escenario a la vez, los tres motores en tres líneas y adónde llega el
// precio. La usan el valor intrínseco (EnginesOfReturn, con título de sección) y el agregado de la cartera (BogleAnalysisDashboard).
import type { ReactNode } from "react";
import { Info } from "lucide-react";
import Popover from "../desktop/Popover";
import { isNum, scenarioName } from "../dcf/dcfText";

export type Scenario = "bear" | "base" | "bull";
export interface Engine { name: string; sub?: string; value: number; digits?: number; info: string }
export interface Fact { name: string; value: string; delta?: number; info?: string }

/** Porcentaje con signo: +25.0%, −3.1%. */
export const signed = (v: number, d = 1) => (isNum(v) ? `${v < 0 ? "−" : v > 0 ? "+" : ""}${Math.abs(v).toFixed(d)}%` : "—");

const Tip = ({ name, label, text }: { name: string; label: string; text: string }) => (
  <Popover label={`${name}: ${label}`} trigger={<><b>{name}</b><Info size={15} aria-hidden="true" /></>} triggerClass="dv-info" width={300}>
    {() => <p>{text}</p>}
  </Popover>
);

export default function ReturnCard({ id, title, heading, totals, scenario, onScenario, say, tone, engines, facts, children, es }: {
  id?: string; title?: string; heading?: { title: string; text: string }; totals: Record<Scenario, number>; scenario: Scenario; onScenario: (s: Scenario) => void;
  say?: ReactNode; tone?: "up" | "down" | "flat"; engines: Engine[]; facts: Fact[]; children?: ReactNode; es: boolean;
}) {
  // Cascada: cada barra empieza donde acaba la anterior
  let sum = 0;
  const bars = engines.map((e) => { const from = sum; sum += e.value; return { lo: Math.min(from, sum), hi: Math.max(from, sum) }; });
  const min = Math.min(0, ...bars.map((b) => b.lo)), span = Math.max(0, ...bars.map((b) => b.hi)) - min || 1;
  const why = es ? "de dónde sale" : "where it comes from";
  return (
    <section id={id} className={heading ? "dv-card dv-return" : "dv-hero dv-return"}>
      {heading ? <header><h3>{heading.title}</h3><p>{heading.text}</p></header> : <p className="dv-k">{title}</p>}
      <p className="dv-big" data-testid="bogle-return">{signed(totals[scenario])}</p>
      {say && <p className="dv-say" data-tone={tone}>{say}</p>}
      <div className="dv-scen" role="group" aria-label={es ? "Escenario" : "Scenario"}>
        {(["bear", "base", "bull"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={scenario === s} onClick={() => onScenario(s)}>
            <span>{scenarioName(s, es)}</span><b>{signed(totals[s])}</b>
          </button>
        ))}
      </div>
      <ul className="dv-engines">
        {engines.map((e, i) => (
          <li key={e.name}>
            <Tip name={e.name} label={why} text={e.info} />
            {e.sub && <small>{e.sub}</small>}
            <strong data-tone={e.value < 0 ? "down" : undefined}>{signed(e.value, e.digits)}</strong>
            <div className="dv-track" aria-hidden="true">
              {e.value !== 0 && <i data-tone={e.value < 0 ? "sub" : undefined} style={{ left: `${((bars[i].lo - min) / span) * 100}%`, width: `${Math.max(0.8, ((bars[i].hi - bars[i].lo) / span) * 100)}%` }} />}
            </div>
          </li>
        ))}
      </ul>
      {facts.length > 0 && (
        <dl className="dv-facts">
          {facts.map((f) => (
            <div key={f.name}>
              <dt>{f.info ? <Tip name={f.name} label={es ? "qué es" : "what it is"} text={f.info} /> : f.name}</dt>
              <dd>{f.value}{f.delta !== undefined && isNum(f.delta) && <small data-tone={f.delta >= 0 ? "up" : "down"}>{signed(f.delta, 0)}</small>}</dd>
            </div>
          ))}
        </dl>
      )}
      {children}
    </section>
  );
}
