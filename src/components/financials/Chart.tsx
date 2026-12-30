// Gráfico pequeño del análisis de cuentas: una o dos series con el mismo eje. Al pasar el dedo o el ratón, la leyenda da
// la cifra de ese periodo; en reposo, la del último. Sin leyenda (`bare`), la cifra sale en una etiqueta bajo la barra.
// Con el dedo, la cifra se queda hasta tocar fuera.
import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Chart as Data, Template, Unit } from "../../utils/statementAnalysis";
import { big, isNum, pc, usd } from "../dcf/dcfText";
import { monthOf, seriesName } from "./analysisText";

const show = (u: Unit, v: number | null) =>
  !isNum(v) ? "—" : u === "money" ? big(v) : u === "usd" ? usd(v) : u === "pct" ? pc(v, Math.abs(v) >= 100 ? 0 : 1) : u === "times" ? `${v.toFixed(1)}×` : u === "days" ? String(Math.round(v)) : v.toFixed(0);

export default function Chart({ data, es, template, height = 76, alert, signed, bare, name, fmt }: { data: Data; es: boolean; template?: Template; height?: number; alert?: boolean; /** Las barras bajo cero, en rojo: pérdidas, caja que falta, deuda. */ signed?: boolean; bare?: boolean; name?: (id: string) => string; fmt?: (v: number | null) => string }) {
  const [at, setAt] = useState<number | null>(null), plot = useRef<HTMLDivElement>(null), open = at !== null;
  useEffect(() => {
    if (!open) return;
    const out = (e: globalThis.PointerEvent) => { if (!plot.current?.contains(e.target as Node)) setAt(null); };
    document.addEventListener("pointerdown", out);
    return () => document.removeEventListener("pointerdown", out);
  }, [open]);
  const nameOf = (id: string) => (name ? name(id) : seriesName(id, es, template)), cell = (v: number | null) => (fmt ? fmt(v) : show(data.unit, v));
  const n = data.labels.length, all = data.series.flatMap((s) => s.values).filter(isNum);
  if (n < 2 || all.length < 2) return null;
  const two = data.series.length > 1, bars = data.kind === "bar";
  let lo = Math.min(...all), hi = Math.max(...all);
  if (bars) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  else { const pad = (hi - lo || Math.abs(hi) || 1) * 0.12; lo -= pad; hi += pad; }
  const span = hi - lo || 1, y = (v: number) => ((hi - v) / span) * 100, x = (i: number) => ((i + 0.5) / n) * 100;
  const last = Math.max(...data.series.map((s) => s.values.reduce((k: number, v, i) => (isNum(v) ? i : k), 0)));
  const i = at ?? last, color = (k: number, v?: number | null) => (two && k === 0 ? "base" : alert || (signed && bars && !two && isNum(v) && v < 0) ? "alert" : "main");
  const move = (e: PointerEvent<HTMLDivElement>) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n)))); };
  const ref = data.unit === "index" ? 100 : lo < 0 && hi > 0 ? 0 : null;
  const label = data.series.map((s) => { const f = s.values.findIndex(isNum); return `${nameOf(s.id)}: ${cell(s.values[f])} (${monthOf(data.labels[f], es)}) → ${cell(s.values[last])} (${monthOf(data.labels[last], es)})`; }).join("; ");
  return (
    <figure className="fa-chart" data-bare={bare || undefined}>
      <div ref={plot} className="fa-plot" style={{ height }} role="img" aria-label={label} onPointerMove={move} onPointerDown={move} onPointerCancel={() => setAt(null)} onPointerLeave={(e) => { if (e.pointerType !== "touch") setAt(null); }}>
        {ref !== null && <hr style={{ top: `${y(ref)}%` }} />}
        {!bare && at !== null && <s style={{ left: `${x(i)}%` }} />}
        {bars
          ? data.series.map((s, k) => s.values.map((v, j) => isNum(v) && v !== 0 && (
            <i key={`${k}-${j}`} data-c={color(k, v)} data-neg={v < 0 || undefined} data-dim={(at !== null && j !== at) || undefined}
              style={{ left: `${(j / n) * 100 + (two ? k * 0.42 + 0.08 : 0.14) * (100 / n)}%`, width: `${(two ? 0.4 : 0.72) * (100 / n)}%`, top: `${y(Math.max(0, v))}%`, height: `max(2px, ${(Math.abs(v) / span) * 100}%)` }} />
          )))
          : <>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {data.series.map((s, k) => {
                let d = "", on = false;
                s.values.forEach((v, j) => { if (!isNum(v)) { on = false; return; } d += `${on ? "L" : "M"}${x(j).toFixed(2)} ${y(v).toFixed(2)}`; on = true; });
                return <path key={k} d={d} data-c={color(k)} data-dash={(two && k === 0) || undefined} vectorEffect="non-scaling-stroke" />;
              })}
            </svg>
            {data.series.map((s, k) => isNum(s.values[i]) && <em key={k} data-c={color(k)} style={{ left: `${x(i)}%`, top: `${y(s.values[i]!)}%` }} />)}
          </>}
        {bare && at !== null && (
          <span className="fa-at" style={{ left: `${x(i)}%`, transform: `translateX(-${x(i)}%)` }}>
            {monthOf(data.labels[i], es)}
            {data.series.map((s, k) => <span key={k}>{two && nameOf(s.id)} <b>{cell(s.values[i])}</b></span>)}
          </span>
        )}
      </div>
      {!bare && (
        <figcaption>
          <span>{monthOf(data.labels[i], es)}</span>
          {data.series.map((s, k) => <span key={k}><i data-c={color(k, s.values[i])} data-line={!bars || undefined} data-dash={(!bars && two && k === 0) || undefined} />{nameOf(s.id)} <b>{cell(s.values[i])}</b></span>)}
        </figcaption>
      )}
    </figure>
  );
}
