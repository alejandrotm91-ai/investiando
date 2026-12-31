// Los métodos que forman el valor intrínseco: la cifra de cada uno y la media. Debajo, los que no sirven para esta
// empresa. La explicación de cada uno se abre al pulsar su nombre (ⓘ). Cálculo en utils/intrinsicValue.ts.
import { Info } from "lucide-react";
import type { IntrinsicValue } from "../../utils/intrinsicValue";
import Popover from "../desktop/Popover";
import { methodName, methodWhy, skipWhy } from "./methodText";
import { usd } from "./dcfText";

/** Cuánto queda por encima o por debajo del precio. */
export const change = (v: number, price: number) => { const p = Math.round((v / price - 1) * 100); return `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p)}%`; };

export default function Methods({ iv, price, isBank, es }: { iv: IntrinsicValue; price: number; isBank: boolean; es: boolean }) {
  const used = iv.methods.filter((m) => m.value !== null), out = iv.methods.filter((m) => m.value === null);
  if (!used.length) return null;
  const max = Math.max(...used.map((m) => m.value!), price) * 1.02;
  const x = (v: number) => (v / max) * 100;
  const row = (v: number, tone?: string) => (
    <div className="dv-track" aria-hidden="true">
      <i data-tone={tone} style={{ left: 0, width: `${Math.max(0.6, x(v))}%` }} />
      {price > 0 && <u style={{ left: `${x(price)}%` }} />}
    </div>
  );
  const cell = (v: number) => (
    <strong>{usd(v)}{price > 0 && <small data-tone={v >= price ? "up" : "down"}>{change(v, price)}</small>}</strong>
  );
  const info = (name: string, label: string, text: string) => (
    <Popover label={`${name}: ${label}`} trigger={<><b>{name}</b><Info size={15} aria-hidden="true" /></>} triggerClass="dv-info" width={300}>
      {() => <p>{text}</p>}
    </Popover>
  );
  return (
    <section className="dv-card dv-methods" id="intrinsic-methods">
      <header>
        <h3>{es ? "Cómo se calcula" : "How it's worked out"}</h3>
        <p>
          {es ? "Ningún método acierta siempre, así que se calcula el valor de varias formas y se hace la media. Todas pesan lo mismo." : "No single method is always right, so the value is worked out several ways and averaged. Each one counts the same."}
          {price > 0 && <> {es ? "La línea marca el precio de hoy." : "The line marks today's price."}</>}
        </p>
      </header>
      <ol className="dv-steps">
        {used.map((m) => (
          <li key={m.id}>
            <div className="dv-step-text">{info(methodName(m, es), es ? "de dónde sale" : "where it comes from", methodWhy(m, iv, isBank, es))}</div>
            {row(m.value!)}
            {cell(m.value!)}
          </li>
        ))}
        {iv.value !== null && (
          <li className="dv-step-total">
            <div className="dv-step-text"><b>{es ? `Media de los ${iv.used} métodos` : `Average of the ${iv.used} methods`}</b></div>
            {row(iv.value, "total")}
            {cell(iv.value)}
          </li>
        )}
      </ol>
      {out.length > 0 && (
        <div className="dv-unused">
          <h4>{es ? "No cuentan para esta empresa" : "Not used for this company"}</h4>
          <ul>{out.filter((m) => m.skip !== "debt_exceeds").map((m) => <li key={m.id}>{info(methodName(m, es), es ? "por qué no cuenta" : "why it isn't used", skipWhy(m, es))}</li>)}</ul>
          {/* Este cambia cómo se lee la media: se deja a la vista */}
          {out.filter((m) => m.skip === "debt_exceeds").map((m) => <p key={m.id}><b>{methodName(m, es)}.</b> {skipWhy(m, es)}</p>)}
        </div>
      )}
    </section>
  );
}
