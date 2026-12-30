import { usePhone } from "../lib/useMediaQuery";
import React, { useState, useEffect, useMemo } from "react";
import { fetchFinancialsForTickers, getStock } from "../utils/financialsCache";
import { tickersKey } from "../utils/market";
import { computeBogle, defaultHurdle, BogleInputs, growthNoteEN } from "../utils/bogleEngine";
import { engineInputs } from "../utils/intrinsicValue";
import { PortfolioData, Position } from "../types";
import { Compass, Layers, Briefcase, FileSpreadsheet } from "lucide-react";
import { classificationOf } from "../data/tickerClassification";
import ThreeStatementModel from "./ThreeStatementModel";
import ReturnCard from "./bogle/ReturnCard";

interface BogleAnalysisDashboardProps {
  portfolio?: PortfolioData;
  /** De quién es la cartera, si no es la del usuario (superinversores) */
  owner?: string;
  language?: "EN" | "ES";
  theme?: "dark" | "light";
}


/* Pestaña Analysis: valor intrínseco de cada acción (ThreeStatementModel, con sus motores de retorno) y, aquí, los motores de toda la cartera. */
export default function BogleAnalysisDashboard({
  portfolio: portfolioProp,
  owner,
  language = "ES",
  theme = "dark"
}: BogleAnalysisDashboardProps) {
  const portfolio: PortfolioData = portfolioProp ?? ({ positions: [] } as unknown as PortfolioData);
  const es = language === "ES";
  const phone = usePhone();
  const [viewMode, setViewMode] = useState<"three-statement" | "portfolio">("three-statement");

  const initialTicker = portfolio.positions.find(p => !p.isCash)?.ticker || "NVDA";
  const [selectedTicker, setSelectedTicker] = useState<string>(initialTicker);
  const [activeScenario, setActiveScenario] = useState<"bear" | "base" | "bull">("base");

  // Multi-stock cache for portfolio rollup
  const [portfolioMetricsMap, setPortfolioMetricsMap] = useState<Record<string, BogleInputs>>({});
  const [loadingPortfolioMap, setLoadingPortfolioMap] = useState<boolean>(false);

  // Load all portfolio holdings for rollup
  useEffect(() => {
    let isMounted = true;
    async function loadPortfolioData() {
      const activePositions = portfolio.positions.filter(p => !p.isCash && p.shares > 0);
      if (activePositions.length === 0) return;

      setLoadingPortfolioMap(true);
      const tickers = activePositions.map(p => p.ticker);

      try {
        // 1. Fetch financials and single stock endpoints in parallel for all holdings
        const [fins, stockDataList] = await Promise.all([
          fetchFinancialsForTickers(tickers) as Promise<Record<string, any>>,
          // Si alguna cotización falla (Yahoo o red), se reintenta una vez antes de excluirla.
          Promise.all(activePositions.map(async (pos) => (await getStock(pos.ticker)) ?? (await getStock(pos.ticker)))),
        ]);

        const map: Record<string, BogleInputs> = {};
        activePositions.forEach((pos, idx) => {
          const sData = stockDataList[idx];
          const sym = pos.ticker.toUpperCase();
          const finData = fins[pos.ticker] || fins[sym] || fins[pos.ticker.replace(/\./g, "-")] || null;
          const inputs = engineInputs(pos.ticker, sData, finData, pos.price || null);
          if (!inputs.sector) inputs.sector = classificationOf(sym)?.sector || "";
          if (!inputs.industry) inputs.industry = classificationOf(sym)?.subsector || "";
          if (!sData?.name && pos.name) inputs.name = pos.name;
          map[pos.ticker] = inputs;
        });

        if (isMounted) setPortfolioMetricsMap(map);
      } catch (err) {
        console.error("Error loading portfolio metrics for Bogle rollup:", err);
      } finally {
        if (isMounted) setLoadingPortfolioMap(false);
      }
    }

    if (viewMode === "portfolio") {
      loadPortfolioData();
    }
  }, [tickersKey(portfolio.positions.filter(p => p.shares > 0)), viewMode]); // no con cada refresco de precios

  // Agregado de cartera: mismo motor y mismos criterios por posición (sin datos → se excluye)
  const portfolioRollup = useMemo(() => {
    const activePositions = portfolio.positions.filter(p => !p.isCash && p.shares > 0);
    const excluded: { ticker: string; reason: string }[] = [];

    const computed = activePositions.map(pos => {
      const m = portfolioMetricsMap[pos.ticker];
      const mktVal = pos.mktValue || (pos.shares * (pos.price || pos.avgCost));
      if (!m) return null;
      const res = computeBogle(m, { horizon: 5, hurdle: defaultHurdle(m.beta) });
      if (!res) {
        excluded.push({ ticker: pos.ticker, reason: m.issues.join(", ") || "sin datos" });
        return null;
      }
      const sc = (x: typeof res.base) => ({ e3: x.contribE3, totalReturn: x.retorno_total, fairValue: x.P_star, upside: x.upside });
      return {
        ticker: pos.ticker,
        name: m.name,
        mktVal,
        weight: 0,
        e1: res.g,
        rawE1: m.epsCagrHist ?? res.g,
        isE1Capped: m.growthNotes.some(n => n.includes("recorte") || n.includes("tope") || n.includes("descartado")),
        growthNotes: m.growthNotes,
        hurdle: res.r * 100,
        e2: res.DY,
        avgPe: m.peMedianHist ?? (m.pe0 as number),
        peTrailing: Number((m.pe0 as number).toFixed(1)),
        peHistory: m.peHistory || [],
        scenarios: { bear: sc(res.bear), base: sc(res.base), bull: sc(res.bull) }
      };
    });
    const rows = computed.filter((r): r is NonNullable<typeof r> => r !== null);
    const totalInvested = rows.reduce((acc, r) => acc + r.mktVal, 0) || 1;
    rows.forEach(r => { r.weight = (r.mktVal / totalInvested) * 100; });

    const wavg = (f: (r: typeof rows[number]) => number) => rows.reduce((acc, r) => acc + (r.weight / 100) * f(r), 0);
    const scen = (k: "bear" | "base" | "bull") => ({
      e3: wavg(r => r.scenarios[k].e3),
      totalReturn: wavg(r => r.scenarios[k].totalReturn),
      upside: wavg(r => r.scenarios[k].upside),
    });

    return {
      totalInvested,
      weightedE1: wavg(r => r.e1),
      weightedE2: wavg(r => r.e2),
      weightedAvgPe: wavg(r => r.avgPe),
      weightedCurrentPe: wavg(r => r.peTrailing),
      weightedScenarios: { bear: scen("bear"), base: scen("base"), bull: scen("bull") },
      hasCappedHoldings: rows.some(r => r.isE1Capped),
      rows,
      excluded
    };
  }, [portfolio, portfolioMetricsMap]);

  return (
    <div className="space-y-6 w-full max-w-[1580px] mx-auto pb-12">
      {/* Top Banner Header */}
      <div id="bogle-header-card" className="m-bare bg-[#0f111a]/70 border border-slate-900/60 p-6 sm:p-8 rounded-3xl flex flex-col md:flex-row md:items-center md:justify-between gap-6 shadow-xl backdrop-blur-md relative overflow-hidden">
        <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-emerald-500/20 via-emerald-500/70 to-emerald-500/20" />
        
        <div className="max-md:hidden space-y-2">
          <div className="flex items-center gap-2 text-emerald-400 text-xs font-mono font-bold uppercase tracking-wider">
            <Compass size={16} className="animate-spin-slow" />
            <span>{language === "EN" ? "John Bogle valuation framework" : "Framework de valoración John Bogle"}</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-display font-extrabold text-white tracking-wide flex items-center gap-3">
            {viewMode === "three-statement"
              ? language === "EN" ? "Intrinsic value and 3 statements" : "Valor intrínseco y los 3 estados"
              : language === "EN" ? `${owner ? `${owner}'s portfolio:` : "Your portfolio's"} engines of return` : `Motores de retorno de ${owner ? `la cartera de ${owner}` : "tu cartera"}`}
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 max-w-2xl">
            {viewMode === "three-statement"
              ? language === "EN" ? "What the portfolio and each of its shares are worth, what you would earn a year buying today, and where those figures come from." : "Cuánto valen la cartera y cada una de sus acciones, cuánto ganarías al año comprándolas hoy y de dónde salen esas cifras."
              : language === "EN"
              ? "Decompose long-term expected returns into earnings growth (per share, buybacks included), dividend yield and the change in P/E. Total return is the IRR of the investment."
              : "Descompone el retorno esperado a largo plazo en crecimiento del beneficio (por acción, con las recompras incluidas), rentabilidad por dividendo y cambio del PER. El retorno total es la TIR de la inversión."}
          </p>
        </div>

        <div data-toggle className="flex items-center flex-wrap bg-[#0f111a]/90 backdrop-blur-md p-1.5 rounded-2xl border border-slate-800/90 shadow-lg shrink-0 self-start md:self-center gap-1">
          <button aria-pressed={!!(viewMode === "three-statement")}
            onClick={() => setViewMode("three-statement")}
            className={`px-3.5 py-2 rounded-xl text-xs uppercase tracking-wider transition-all duration-200 flex items-center gap-2 cursor-pointer border ${
              viewMode === "three-statement"
                ? "bg-emerald-500 text-slate-950 border-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.35)] font-extrabold"
                : "text-slate-400 border-transparent hover:text-white hover:bg-slate-800/80 font-bold"
            }`}
          >
            <FileSpreadsheet size={14} />
            <span>{language === "EN" ? "Intrinsic value" : "Valor intrínseco"}</span>
          </button>
          <button aria-pressed={!!(viewMode === "portfolio")}
            onClick={() => setViewMode("portfolio")}
            className={`px-3.5 py-2 rounded-xl text-xs uppercase tracking-wider transition-all duration-200 flex items-center gap-2 cursor-pointer border ${
              viewMode === "portfolio"
                ? "bg-white text-slate-950 border-white shadow-[0_0_20px_rgba(255,255,255,0.22)] font-extrabold"
                : "text-slate-400 border-transparent hover:text-white hover:bg-slate-800/80 font-bold"
            }`}
          >
            <Layers size={14} />
            <span>{phone ? (language === "EN" ? "Portfolio return" : "Retorno cartera") : language === "EN" ? "Portfolio return" : "Retorno de la cartera"}</span>
          </button>
        </div>
      </div>

      {/* ========================================================
          VALOR INTRÍNSECO DE UNA ACCIÓN Y LOS 3 ESTADOS
          ======================================================== */}
      {viewMode === "three-statement" && (
        <ThreeStatementModel
          portfolioTickers={portfolio.positions.filter(p => !p.isCash).map(p => p.ticker)}
          positions={portfolio.positions}
          initialTicker={selectedTicker}
          language={language}
          theme={theme}
        />
      )}

      {/* ========================================================
          MOTORES DE RETORNO DE TODA LA CARTERA
          ======================================================== */}
      {viewMode === "portfolio" && (
        <div className="space-y-6">
          
          {portfolioRollup.rows.length > 0 && (
            <div className="dv">
              <ReturnCard
                es={es}
                title={es ? `Rentabilidad anual de ${owner ? "la" : "tu"} cartera · a 5 años` : `Yearly return of ${owner ? "the" : "your"} portfolio · over 5 years`}
                totals={{ bear: portfolioRollup.weightedScenarios.bear.totalReturn, base: portfolioRollup.weightedScenarios.base.totalReturn, bull: portfolioRollup.weightedScenarios.bull.totalReturn }}
                scenario={activeScenario}
                onScenario={setActiveScenario}
                engines={[
                  {
                    name: es ? "Beneficio" : "Earnings", value: portfolioRollup.weightedE1,
                    info: (es ? `Cuánto crece al año el beneficio por acción de ${owner ? "sus" : "tus"} empresas, según su peso.` : `How much ${owner ? "its" : "your"} companies' earnings per share grow each year, by weight.`) + (portfolioRollup.hasCappedHoldings ? (es ? " Los crecimientos en ámbar de la tabla se recortaron por ser difíciles de mantener." : " Growth rates in amber in the table were trimmed because they are hard to sustain.") : ""),
                  },
                  { name: es ? "Dividendo" : "Dividend", value: portfolioRollup.weightedE2, digits: portfolioRollup.weightedE2 < 1 ? 2 : 1, info: es ? "Lo que reparten cada año frente a su precio de hoy, según su peso." : "What they pay each year relative to today's price, by weight." },
                  { name: es ? "PER" : "P/E", value: portfolioRollup.weightedScenarios[activeScenario].e3, info: es ? `Lo que suma o resta que el PER de cada empresa se acerque al suyo de siempre. Hoy la media es ${portfolioRollup.weightedCurrentPe.toFixed(1)}× y la habitual, ${portfolioRollup.weightedAvgPe.toFixed(1)}×.` : `What it adds or takes away if each company's P/E moves towards its usual one. The average today is ${portfolioRollup.weightedCurrentPe.toFixed(1)}×, against a usual ${portfolioRollup.weightedAvgPe.toFixed(1)}×.` },
                ]}
                facts={[]}
              />
            </div>
          )}

          {/* Portfolio Holdings Breakdown Table */}
          <div className="bg-[#0f111a]/60 border border-slate-900/60 rounded-2xl overflow-hidden backdrop-blur-sm shadow-md">
            <div className="p-4 sm:p-5 border-b border-slate-900/80 flex justify-between items-center">
              <div>
                <h3 className="text-sm font-bold text-white uppercase tracking-wide flex items-center gap-2">
                  <Briefcase size={16} className="text-emerald-400" />
                  {language === "EN" ? "The 3 engines by holding" : "Los 3 motores por posición"}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {language === "EN" 
                    ? `Individual contributions and fair value for every asset in ${owner ? "the" : "your"} portfolio (${activeScenario} scenario). Each holding uses its own CAPM hurdle; amber growth rates were normalized.` 
                    : `Contribuciones individuales y valor razonable para cada posición ${owner ? "de la cartera" : "de tu portafolio"} (escenario ${activeScenario}). Cada posición usa su tasa exigida por CAPM; los crecimientos en ámbar se normalizaron.`}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-slate-950/80 text-slate-400 uppercase text-[11px] border-b border-slate-900">
                  <tr>
                    <th className="py-3 px-4 font-bold">{language === "EN" ? "Asset / Company" : "Activo / Empresa"}</th>
                    <th className="py-3 px-3 text-right font-bold">{language === "EN" ? "Weight" : "Peso"}</th>
                    <th className="py-3 px-3 text-right text-emerald-400 font-bold">{language === "EN" ? "Earnings" : "Beneficio"}</th>
                    <th className="py-3 px-3 text-right text-blue-400 font-bold">{language === "EN" ? "Dividend" : "Dividendo"}</th>
                    <th className="py-3 px-3 text-right text-purple-400 font-bold cursor-help" title={language === "EN" ? "Average annual P/E (Year-end close / Diluted EPS, ongoing year uses current price)" : "Promedio P/E anual (Cierre de año / BPA diluido, año en curso con precio actual)"}>
                      {language === "EN" ? "Median P/E" : "PER mediano"}
                    </th>
                    <th className="py-3 px-3 text-right text-purple-400 font-bold">{language === "EN" ? "P/E change" : "Cambio del PER"}</th>
                    <th className="py-3 px-3 text-right text-white font-bold">{language === "EN" ? "Total Return" : "Retorno Total"}</th>
                    <th className="py-3 px-3 text-right font-bold">{language === "EN" ? "Fair Value" : "Valor Razonable"}</th>
                    <th className="py-3 px-3 text-right font-bold">{language === "EN" ? "Upside" : "Potencial"}</th>
                    <th className="py-3 px-4 text-center font-bold">{language === "EN" ? "Action" : "Acción"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/60 text-slate-300">
                  {portfolioRollup.rows.map(row => (
                    <tr key={row.ticker} className="hover:bg-slate-900/40 transition-colors">
                      <td className="py-3 px-4 font-bold text-white flex items-center gap-2 font-sans">
                        <span className="font-mono text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded text-[11px]">
                          {row.ticker}
                        </span>
                        <span className="truncate max-w-[150px] text-slate-300">{row.name}</span>
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-slate-300">{row.weight.toFixed(1)}%</td>
                      <td className={`py-3 px-3 text-right font-bold ${row.isE1Capped ? "text-amber-400" : row.e1 >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        <span
                          title={(language === "EN" ? row.growthNotes.map(growthNoteEN) : row.growthNotes).join("\n")}
                        >
                          {row.e1 >= 0 ? "+" : ""}{row.e1.toFixed(1)}%
                        </span>
                      </td>
                      <td className={`py-3 px-3 text-right font-bold ${row.e2 >= 0 ? "text-blue-400" : "text-rose-400"}`}>
                        {row.e2 >= 0 ? "+" : ""}{row.e2.toFixed(2)}%
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-purple-300">
                        <span
                          className="hover:underline cursor-help"
                          title={
                            row.peHistory && row.peHistory.length > 0
                              ? `${language === "EN" ? "Median P/E" : "PER mediano"}: ${row.avgPe.toFixed(1)}×\n` +
                                row.peHistory.map(h => `${h.isCurrentYear ? (language === "EN" ? "Current P/E" : "PER actual") : (language === "EN" ? `Year ${h.year}` : `Año ${h.year}`)}: ${h.pe.toFixed(1)}×${h.isCurrentYear ? "" : (language === "EN" ? ` (Close: $${h.price} / EPS: $${h.eps})` : ` (Cierre: $${h.price} / BPA: $${h.eps})`)}`).join("\n")
                              : `${language === "EN" ? "No P/E history; current" : "Sin histórico de PER; actual"}: ${row.peTrailing.toFixed(1)}×`
                          }
                        >
                          {row.avgPe > 0 ? `${row.avgPe.toFixed(1)}×` : `${row.peTrailing.toFixed(1)}×`}
                        </span>
                      </td>
                      <td className={`py-3 px-3 text-right font-bold ${row.scenarios[activeScenario].e3 >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {row.scenarios[activeScenario].e3 >= 0 ? "+" : ""}{row.scenarios[activeScenario].e3.toFixed(1)}%
                      </td>
                      <td className={`py-3 px-3 text-right font-extrabold ${row.scenarios[activeScenario].totalReturn >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {row.scenarios[activeScenario].totalReturn >= 0 ? "+" : ""}{row.scenarios[activeScenario].totalReturn.toFixed(1)}%
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-slate-200">${row.scenarios[activeScenario].fairValue.toFixed(2)}</td>
                      <td className={`py-3 px-3 text-right font-bold ${row.scenarios[activeScenario].upside >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {row.scenarios[activeScenario].upside >= 0 ? "+" : ""}{row.scenarios[activeScenario].upside.toFixed(1)}%
                      </td>
                      <td className="py-3 px-4 text-center">
                        <button
                          onClick={() => {
                            setSelectedTicker(row.ticker);
                            setViewMode("three-statement");
                            window.scrollTo(0, 0);
                            document.getElementById("main-content-scroll-container")?.scrollTo(0, 0);
                          }}
                          className="px-2.5 py-1 bg-slate-900 hover:bg-emerald-500 hover:text-slate-950 text-slate-300 rounded-lg text-[11px] font-mono transition-colors cursor-pointer border border-slate-800"
                        >
                          {language === "EN" ? "Drilldown →" : "Ver Detalle →"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {portfolioRollup.excluded.length > 0 && (
              <div className="px-4 py-3 border-t border-slate-900/80 text-[11px] font-mono text-amber-300">
                {language === "EN" ? "Excluded (missing data, weights recomputed without them): " : "Excluidos por falta de datos (pesos recalculados sin ellos): "}
                {portfolioRollup.excluded.map(e => `${e.ticker} (${e.reason})`).join(" · ")}
              </div>
            )}
          </div>

        </div>
      )}

    </div>
  );
}
