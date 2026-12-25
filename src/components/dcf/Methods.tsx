// Los métodos que forman el valor intrínseco: la cifra de cada uno, de dónde sale y la media. Debajo, los que no
// sirven para esta empresa y por qué. Cálculo en utils/intrinsicValue.ts.
import type { IntrinsicValue } from "../../utils/intrinsicValue";
import { methodName, methodWhy, skipWhy } from "./methodText";
import { usd } from "./dcfText";

const change = (v: number, price: number) => { const p = Math.round((v / price - 1) * 100); return `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p)}%`; };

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
            <div className="dv-step-text"><b>{methodName(m, es)}</b><small>{methodWhy(m, iv, isBank, es)}</small></div>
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
          <ul>{out.map((m) => <li key={m.id}><b>{methodName(m, es)}.</b> {skipWhy(m, es)}</li>)}</ul>
        </div>
      )}
    </section>
  );
}
