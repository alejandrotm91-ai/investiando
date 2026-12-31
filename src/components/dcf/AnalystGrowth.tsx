// Valor intrínseco → DCF: nuestro crecimiento de las ventas junto al de los analistas, ejercicio a ejercicio. Solo se
// comparan: el cálculo sigue usando el nuestro (AGENTS.md §11.11).
import { useMemo } from "react";
import type { DcfModel } from "../../utils/threeStatementModel";
import { compareGrowth } from "../../utils/forecast";
import { analysts, dayOf, useEstimates } from "../financials/Forecast";
import { monthOf, sg } from "../financials/analysisText";
import { big, pc } from "./dcfText";

export default function AnalystGrowth({ ticker, model, kept, es }: { ticker: string; model: DcfModel; kept?: number; es: boolean }) {
  const e = useEstimates(ticker);
  const c = useMemo(() => (e ? compareGrowth(model, e, kept) : null), [e, model, kept]);
  if (!e || !c) return null;
  const last = c.rows.at(-1)!, max = Math.max(5, ...c.rows.flatMap((r) => [Math.abs(r.ours.growth!), Math.abs(r.theirs.growth!)]));
  const end = monthOf(last.end, es), gap = c.levels ? (last.theirs.rev! / last.ours.rev! - 1) * 100 : last.theirs.growth! - last.ours.growth!;
  const near = Math.abs(gap) < (c.levels ? 3 : 2), more = gap > 0;
  const say = c.levels
    ? near
      ? es ? `Para el ejercicio que cierra en ${end} suponemos ventas de ${big(last.ours.rev)}, muy cerca de los ${big(last.theirs.rev)} de los analistas.` : `For the fiscal year ending ${end} we assume sales of ${big(last.ours.rev)}, very close to the analysts' ${big(last.theirs.rev)}.`
      : es ? `Para el ejercicio que cierra en ${end} suponemos ventas de ${big(last.ours.rev)}. Los analistas esperan ${big(last.theirs.rev)}, un ${pc(Math.abs(gap), 0)} ${more ? "más" : "menos"}.` : `For the fiscal year ending ${end} we assume sales of ${big(last.ours.rev)}. Analysts expect ${big(last.theirs.rev)}, ${pc(Math.abs(gap), 0)} ${more ? "more" : "less"}.`
    : near
      ? es ? `Para el ejercicio que cierra en ${end} los analistas esperan un crecimiento parecido al que suponemos.` : `For the fiscal year ending ${end} analysts expect growth close to what we assume.`
      : es ? `Para el ejercicio que cierra en ${end} los analistas esperan ${more ? "más" : "menos"} crecimiento del que suponemos: ${sg(last.theirs.growth!)} frente a ${sg(last.ours.growth!)}.` : `For the fiscal year ending ${end} analysts expect ${more ? "more" : "less"} growth than we assume: ${sg(last.theirs.growth!)} against ${sg(last.ours.growth!)}.`;
  const bar = (v: number, tone: string) => <div className="dv-track" aria-hidden="true"><i data-tone={v < 0 ? "sub" : tone} style={{ left: 0, width: `${Math.max(0.8, (Math.abs(v) / max) * 100)}%` }} /></div>;
  return (
    <section className="dv-card" id="dcf-analysts">
      <header><h3>{es ? "Nuestro crecimiento y el de los analistas" : "Our growth and the analysts'"}</h3><p>{say}</p></header>
      {c.rows.map((r) => (
        <div key={r.end} className="fc-year">
          <h4>{es ? `Ejercicio que cierra en ${monthOf(r.end, es)}` : `Fiscal year ending ${monthOf(r.end, es)}`}</h4>
          <ul className="dv-imp">
            <li><span>{es ? "Lo que suponemos" : "What we assume"}{r.ours.rev !== null && <small>{big(r.ours.rev)}</small>}</span>{bar(r.ours.growth!, "total")}<strong>{sg(r.ours.growth!)}</strong></li>
            <li><span>{es ? "Los analistas" : "Analysts"}<small>{r.theirs.rev !== null ? big(r.theirs.rev) : analysts(r.theirs.n, es)}</small></span>{bar(r.theirs.growth!, "past")}<strong>{sg(r.theirs.growth!)}</strong></li>
          </ul>
        </div>
      ))}
      <p className="dv-note">{[
        model.equity
          ? es ? "En una entidad financiera suponemos el crecimiento de todo el negocio, y ellos estiman sus ingresos." : "For a financial company we assume growth for the whole business, and they forecast its revenue."
          : !c.levels && (e.fx.length ? (es ? "Solo se comparan los crecimientos: no publica sus cuentas en dólares y los importes dependen del cambio que se use." : "Only growth is compared: it doesn't report in dollars, so amounts depend on the exchange rate used.") : es ? "Solo se comparan los crecimientos, porque ellos cuentan las ventas de otra forma." : "Only growth is compared, because they count sales differently."),
        c.levels && kept && (es ? "Los dos crecimientos van sin el negocio del que se separó." : "Both growth rates leave out the business it separated from."),
        es ? "Sus previsiones no cambian el DCF. Si te convencen más, mueve el crecimiento en los supuestos." : "Their forecasts don't change the DCF. If you find them more convincing, move the growth in the assumptions.",
        e.asOf && `Yahoo Finance, ${dayOf(e.asOf, es)}.`,
      ].filter(Boolean).join(" ")}</p>
    </section>
  );
}
