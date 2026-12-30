// Pestaña KPIs de Stock Explorer: Análisis (lo que dicen los negocios y las cifras de la empresa) o Histórico (todos los
// gráficos, con filtros). Datos: capa 2 (segmentos) y capa 5 (KPIs de los comunicados) de la SEC.
import { useEffect, useState } from "react";
import { getKpis, getSegments } from "../../utils/financialsCache";
import type { KpiData, SegmentData } from "../../utils/businessAnalysis";
import KpiPanel from "../KpiPanel";
import SegmentBreakdown from "../SegmentBreakdown";
import BusinessAnalysis from "./BusinessAnalysis";

interface Loaded { ticker: string; segments: SegmentData | null; kpis: KpiData | null; failed: boolean }

export default function CompanyKpis({ ticker, language, theme }: { ticker: string; language: "EN" | "ES"; theme: "dark" | "light" }) {
  const es = language === "ES";
  const [d, setD] = useState<Loaded | null>(null), [view, setView] = useState<"analysis" | "history">("analysis"), [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    Promise.allSettled([getSegments(ticker), getKpis(ticker)]).then(([s, k]) => {
      if (!live) return;
      const segments = s.status === "fulfilled" && s.value?.axes ? s.value : null, kpis = k.status === "fulfilled" && k.value?.charts ? k.value : null;
      setD({ ticker, segments, kpis, failed: s.status === "rejected" || k.status === "rejected" });
    });
    return () => { live = false; };
  }, [ticker, retry]);
  if (d?.ticker !== ticker) return <div className="dv dv-skel" aria-busy="true"><i /><i /></div>;
  const none = !d.segments && !d.kpis;
  const empty = (
    <div className="dv">
      <section className="dv-hero dv-blocked">
        <h3>{d.failed ? (es ? "No se han podido cargar los datos" : "The data couldn't be loaded") : es ? `${ticker} no publica cifras por negocio` : `${ticker} doesn't report figures by business`}</h3>
        <p className="dv-say">{d.failed ? (es ? "Suele ser algo pasajero." : "It is usually temporary.") : es ? "Ni sus informes a la SEC separan las ventas por negocio, producto o país, ni sus comunicados traen cifras propias que se puedan seguir. Pasa con fondos, algunas aseguradoras y empresas extranjeras." : "Its SEC filings don't split sales by business, product or country, and its releases carry no figures of its own to follow. This happens with funds, some insurers and foreign companies."}</p>
        {d.failed && <button type="button" className="dv-port-more" style={{ marginTop: 14 }} onClick={() => { setD(null); setRetry((n) => n + 1); }}>{es ? "Volver a intentarlo" : "Try again"}</button>}
      </section>
    </div>
  );
  if (none) return empty;
  // Con desglose pero sin dos periodos comparables ni cifras propias, no hay análisis: solo el histórico
  const early = (
    <div className="dv">
      <section className="dv-hero dv-blocked">
        <h3>{es ? `Aún no hay dos periodos comparables de ${ticker}` : `No two comparable periods for ${ticker} yet`}</h3>
        <p className="dv-say">{es ? "Pasa con las que acaban de salir a bolsa o han cambiado sus divisiones. Lo que ha publicado hasta ahora está en el histórico." : "This happens with recent listings or when a company changes its divisions. What it has reported so far is in the history."}</p>
        <button type="button" className="dv-port-more" style={{ marginTop: 14 }} onClick={() => setView("history")}>{es ? "Ver el histórico" : "See the history"}</button>
      </section>
    </div>
  );
  return (
    <div className="flex flex-col gap-5" id="company-kpis">
      <div className="fa-top">
        <div className="dv">
          <div className="dv-seg" role="group" aria-label={es ? "Vista" : "View"}>
            <button type="button" aria-pressed={view === "analysis"} onClick={() => setView("analysis")}>{es ? "Análisis" : "Analysis"}</button>
            <button type="button" aria-pressed={view === "history"} onClick={() => setView("history")}>{es ? "Histórico" : "History"}</button>
          </div>
        </div>
      </div>
      {view === "analysis" ? <BusinessAnalysis ticker={ticker} segments={d.segments} kpis={d.kpis} es={es} empty={early} /> : (
        <div className="dv fa kp-history">
          {d.segments && <SegmentBreakdown data={d.segments} ticker={ticker} language={language} theme={theme} />}
          {d.kpis && <KpiPanel data={d.kpis} language={language} theme={theme} />}
        </div>
      )}
    </div>
  );
}
