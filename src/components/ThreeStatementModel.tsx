// Valor intrínseco (media de varios métodos) y los tres estados. Lo usan Stock Explorer → Valoración (un valor) y la pestaña Análisis de
// la cartera (con selector de acción). El cálculo está en utils/intrinsicValue.ts y
// utils/threeStatementModel.ts (AGENTS.md §11).
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Search } from "lucide-react";
import { fetchEtf, isFundPosition } from "../utils/etf";
import { getFinancials, getStock, getValuation } from "../utils/financialsCache";
import { intrinsicValue, type EngineCustom } from "../utils/intrinsicValue";
import { useScoreBenchmarks } from "../utils/useScoreBenchmarks";
import { type DcfScenarioId, type ModelDrivers } from "../utils/threeStatementModel";
import type { Position } from "../types";
import { CompanyLogo } from "./HoldingsTable";
import DcfValue from "./dcf/DcfValue";
import FundValue from "./dcf/FundValue";
import PortfolioValue from "./dcf/PortfolioValue";
import Statements from "./dcf/Statements";
import { scenarioName } from "./dcf/dcfText";

interface Props {
  portfolioTickers?: string[];
  /** La cartera entera: encima de la fila de acciones va su valor intrínseco (Análisis) */
  positions?: Position[];
  initialTicker?: string;
  language?: "EN" | "ES";
  theme?: "dark" | "light";
  /** Abrir una empresa de dentro de un fondo; sin esto se ve aquí mismo */
  onSelectTicker?: (t: string) => void;
}

export default function ThreeStatementModel({ portfolioTickers = [], positions, initialTicker = "NVDA", language = "ES", onSelectTicker }: Props) {
  const es = language === "ES";
  const [ticker, setTicker] = useState(initialTicker);
  // Sigue al ticker que llega de fuera (Stock Explorer o Análisis)
  useEffect(() => { if (initialTicker) setTicker(initialTicker); }, [initialTicker]);
  const [view, setView] = useState<"value" | "statements">("value");
  const [scenario, setScenario] = useState<DcfScenarioId>("base");
  const [custom, setCustom] = useState<ModelDrivers | null>(null);
  const [engines, setEngines] = useState<EngineCustom | null>(null); // supuestos tocados en los motores de retorno
  const [data, setData] = useState<{ ticker: string; fin: any; quote: any; points: any[]; isFund: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");

  const peersVersion = useScoreBenchmarks(); // comparables de su sector

  useEffect(() => {
    let on = true;
    setFailed(false);
    setScenario("base");
    setCustom(null);
    setEngines(null);
    Promise.all([getFinancials(ticker) as Promise<any>, getStock(ticker), getValuation(ticker).catch(() => null)])
      .then(async ([fin, quote, val]) => {
        // Una cotización guardada puede venir sin tipo: sin estados financieros se pregunta si es un fondo
        const isFund = !fin?.annual?.length && !!quote && (isFundPosition({ ticker, quoteType: quote.quoteType }) || (!quote.quoteType && !!(await fetchEtf(ticker))?.isFund));
        if (on) { if (quote) setData({ ticker, fin, quote, points: Array.isArray(val?.points) ? val.points : [], isFund }); else setFailed(true); }
      })
      .catch(() => on && setFailed(true));
    return () => { on = false; };
  }, [ticker]);

  const ready = data?.ticker === ticker ? data : null;
  const quarterly = ready?.fin?.quarterly ?? [];
  const iv = useMemo(() => (ready && !ready.isFund ? intrinsicValue(ready.fin, ready.quote, ready.points, scenario, custom ?? undefined, engines) : null), [ready, scenario, custom, engines, peersVersion]);
  const model = iv?.dcf ?? null;

  const source = useMemo(() => {
    if (!ready) return "";
    const day = (d: string | null | undefined) => (d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString(es ? "es-ES" : "en-US", { day: "numeric", month: "short", year: "numeric" }) : "—");
    const s = ready.fin?.secSource;
    const stale = ready.quote?.stale ? ready.quote.quoteAsOf : ready.fin?.stale ? ready.fin.asOf : null;
    return [
      s ? (es ? `Cuentas oficiales de la SEC: ${s.lastForm ?? "informe"} presentado el ${day(s.lastFiled)}.` : `Official SEC accounts: ${s.lastForm ?? "report"} filed ${day(s.lastFiled)}.`) : ready.fin?.dataSource === "sec-local" ? (es ? "Ejercicios de sus informes a la SEC y trimestres de Yahoo Finance." : "Fiscal years from its SEC reports and quarters from Yahoo Finance.") : es ? "Cuentas de Yahoo Finance." : "Accounts from Yahoo Finance.",
      stale && (es ? `Precio guardado del ${day(stale)}.` : `Saved price from ${day(stale)}.`),
      es ? "Es una estimación, no una recomendación." : "This is an estimate, not advice.",
    ].filter(Boolean).join(" ");
  }, [ready, es]);

  const search = (e: FormEvent) => {
    e.preventDefault();
    const t = query.trim().toUpperCase();
    if (t) { setTicker(t); setQuery(""); }
  };
  // Desde el desglose de la cartera: se abre esa acción y la página baja hasta ella
  const stockRef = useRef<HTMLDivElement>(null);
  const pickFromPortfolio = (t: string) => {
    setTicker(t);
    stockRef.current?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const several = portfolioTickers.length > 1 || (portfolioTickers.length === 1 && portfolioTickers[0] !== initialTicker);
  const chips = several && !portfolioTickers.includes(ticker) ? [ticker, ...portfolioTickers] : portfolioTickers;

  return (
    <div className="dv" id="dcf-model">
      {positions && <PortfolioValue positions={positions} onSelect={pickFromPortfolio} es={es} />}
      <div ref={stockRef} className="dv-stock-start" />
      {several && (
        <div className="dv-pick">
          <div className="dv-chips">
            {chips.map((t) => <button key={t} type="button" aria-pressed={t === ticker} onClick={() => setTicker(t)}><CompanyLogo ticker={t} size="sm" />{t}</button>)}
          </div>
          <form onSubmit={search}><Search size={15} aria-hidden="true" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={es ? "Otra acción" : "Another stock"} aria-label={es ? "Buscar otra acción por su símbolo" : "Find another stock by symbol"} autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="search" /></form>
        </div>
      )}
      {!ready?.isFund && <div className="dv-bar">
        <div className="dv-seg">
          <button type="button" aria-pressed={view === "value"} onClick={() => setView("value")}>{es ? "Valor intrínseco" : "Intrinsic value"}</button>
          <button type="button" aria-pressed={view === "statements"} onClick={() => setView("statements")}>{es ? "Los 3 estados" : "3 statements"}</button>
        </div>
        {view === "statements" && model && !model.block && !model.equity && (
          <div className="dv-seg" role="group" aria-label={es ? "Escenario" : "Scenario"}>
            {(["bear", "base", "bull", ...(custom && scenario === "custom" ? ["custom" as const] : [])] as DcfScenarioId[]).map((s) => <button key={s} type="button" aria-pressed={scenario === s} onClick={() => setScenario(s)}>{scenarioName(s, es)}</button>)}
          </div>
        )}
      </div>}
      {failed ? (
        <section className="dv-hero dv-blocked"><h3>{es ? `No hay datos de ${ticker}` : `No data for ${ticker}`}</h3><p className="dv-say">{es ? "Comprueba el símbolo o inténtalo dentro de un minuto." : "Check the symbol or try again in a minute."}</p></section>
      ) : ready?.isFund ? (
        <FundValue key={ticker} ticker={ticker} price={Number(ready.quote.price) || 0} scenario={scenario} onScenario={setScenario} peersVersion={peersVersion} onSelect={onSelectTicker ?? setTicker} es={es} />
      ) : !iv || !model || !ready ? (
        <div className="dv-skel" aria-busy="true" aria-label={es ? "Cargando" : "Loading"}><i /><i /><i /></div>
      ) : view === "value" ? (
        <DcfValue
          key={ticker} ticker={ticker} fin={ready.fin} points={ready.points} quote={ready.quote} scenario={scenario} custom={custom} iv={iv} peersVersion={peersVersion} source={source} es={es}
          onScenario={(s) => { setScenario(s); if (s !== "custom") setCustom(null); }}
          onCustom={(d) => { setCustom(d); setScenario("custom"); }}
          engines={engines} onEngines={setEngines}
        />
      ) : (
        <Statements key={ticker} ticker={ticker} model={model} quarterly={quarterly} es={es} />
      )}
    </div>
  );
}
