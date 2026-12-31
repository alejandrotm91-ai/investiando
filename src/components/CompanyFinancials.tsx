import React, { useState, useEffect } from "react";
import { getFinancials } from "../utils/financialsCache";
import { fxNote } from "../utils/i18nLabels";
import StatementAnalysis from "./financials/StatementAnalysis";
import StatementTables from "./financials/StatementTables";
import type { FxInfo } from "../data/localCurrency";
import { Search } from "lucide-react";

interface CompanyFinancialsProps {
  language: "EN" | "ES";
  tickers: string[];
  prefetchedData?: Record<string, { annual: any[]; quarterly: any[] }>;
}

export function CompanyFinancials({ 
  language, 
  tickers, 
  prefetchedData
}: CompanyFinancialsProps) {
  const [selectedTicker, setSelectedTicker] = useState<string>(tickers[0] || "");
  // Sigue al ticker que llega de fuera (Stock Explorer): sin esto se quedaba con el primero
  const externalTicker = tickers[0] || "";
  useEffect(() => {
    if (externalTicker) setSelectedTicker(externalTicker);
  }, [externalTicker]);
  // Análisis (lo que dicen las cuentas) o los propios estados financieros
  const [section, setSection] = useState<"analysis" | "statements">("analysis");
  const [searchInput, setSearchInput] = useState("");
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSearchInput(selectedTicker);
  }, [selectedTicker]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
        setSearchInput(selectedTicker);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [selectedTicker]);

  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (searchInput.trim()) {
      const upperTicker = searchInput.trim().toUpperCase();
      setSelectedTicker(upperTicker);
      setIsDropdownOpen(false);
    }
  };
  const statements = section === "statements";
  const [financials, setFinancials] = useState<{ annual: any[]; annualAll?: any[]; quarterly: any[]; quarterlyAll?: any[]; fx?: FxInfo } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedTicker) return;

    const sortFn = (a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime();

    if (prefetchedData && prefetchedData[selectedTicker]) {
      const raw = prefetchedData[selectedTicker];
      const sortedAnnual = [...(raw.annual || [])].sort(sortFn);
      const sortedQuarterly = [...(raw.quarterly || [])].sort(sortFn);
      setFinancials({ annual: sortedAnnual, annualAll: (raw as any).annualAll ? [...(raw as any).annualAll].sort(sortFn) : undefined, quarterly: sortedQuarterly, quarterlyAll: (raw as any).quarterlyAll ? [...(raw as any).quarterlyAll].sort(sortFn) : undefined });
      
      setLoading(false);
      setError(null);
      return;
    }

    const fetchFinancials = async () => {
      setLoading(true);
      setError(null);
      try {
        const data: any = await getFinancials(selectedTicker);
        if (!data) throw new Error("Failed to fetch financials");
        
        const sortedAnnual = [...(data.annual || [])].sort(sortFn);
        const sortedQuarterly = [...(data.quarterly || [])].sort(sortFn);
        
        setFinancials({ annual: sortedAnnual, annualAll: data.annualAll ? [...data.annualAll].sort(sortFn) : undefined, quarterly: sortedQuarterly, quarterlyAll: data.quarterlyAll ? [...data.quarterlyAll].sort(sortFn) : undefined, fx: data.fx });
      } catch (err: any) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };
    fetchFinancials();
  }, [selectedTicker, prefetchedData]);

  return (
    <div className="flex flex-col gap-5">
      {/* Vista y controles */}
      <div className="fa-top">
        {tickers.length > 1 && <h2>{language === "EN" ? `${selectedTicker} financials` : `Finanzas de ${selectedTicker}`}</h2>}
        <div className="dv">
          <div className="dv-seg" role="group" aria-label={language === "EN" ? "View" : "Vista"}>
            <button type="button" aria-pressed={!statements} onClick={() => setSection("analysis")}>{language === "EN" ? "Analysis" : "Análisis"}</button>
            <button type="button" aria-pressed={statements} onClick={() => setSection("statements")}>{language === "EN" ? "Statements" : "Estados financieros"}</button>
          </div>
        </div>
        <div className="flex items-center flex-wrap gap-3">
          <div className={`relative flex items-center ${tickers.length === 1 ? "hidden" : ""}`} ref={dropdownRef}>
            <form onSubmit={handleSearchSubmit} className="flex bg-theme-sidebar p-1 rounded-xl border border-theme-border/70 text-[11px] font-bold">
              <input
                type="text"
                placeholder={language === "ES" ? "Buscar ticker..." : "Search ticker..."}
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value.toUpperCase());
                  setIsDropdownOpen(true);
                }}
                onFocus={() => setIsDropdownOpen(true)}
                className="bg-transparent text-theme-text-bright px-2 py-1.5 focus:outline-none w-28 md:w-36 placeholder:text-theme-text-muted"
              />
              <button
                type="button"
                onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                className="text-theme-text-muted hover:text-theme-text-bright px-1 flex items-center cursor-pointer border-r border-theme-border/50 mr-1"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6"/></svg>
              </button>
              <button
                type="submit"
                className="bg-theme-card text-theme-text-bright shadow-sm rounded-lg px-2 py-1.5 hover:bg-theme-card-hover border border-theme-border/40 transition-colors flex items-center justify-center cursor-pointer"
                title={language === "ES" ? "Buscar y ver financieros" : "Search and view financials"}
              >
                <Search size={14} />
              </button>
            </form>

            {isDropdownOpen && (
              <div className="absolute top-full right-0 mt-2 w-48 bg-theme-card border border-theme-border rounded-xl shadow-2xl z-50 overflow-hidden max-h-60 overflow-y-auto">
                <div className="px-3 py-2 text-[10px] uppercase text-theme-text-muted font-bold bg-theme-sidebar/90 sticky top-0 backdrop-blur-sm border-b border-theme-border">
                  {language === "ES" ? "Tickers disponibles" : "Available tickers"}
                </div>
                {tickers
                  .filter(t => t.includes(searchInput) || searchInput === selectedTicker)
                  .map(t => (
                    <button
                      key={t}
                      type="button"
                      className="w-full text-left px-4 py-2.5 text-xs font-bold text-theme-text hover:bg-theme-card-hover hover:text-theme-text-bright transition-colors cursor-pointer border-b border-theme-border/50 last:border-0 flex items-center justify-between"
                      onClick={() => {
                        setSelectedTicker(t);
                        setSearchInput(t);
                        setIsDropdownOpen(false);
                      }}
                    >
                      <span>{t}</span>
                      {t === selectedTicker && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>}
                    </button>
                  ))
                }
                {tickers.filter(t => t.includes(searchInput) || searchInput === selectedTicker).length === 0 && (
                  <button 
                    type="button"
                    onClick={() => handleSearchSubmit()}
                    className="w-full text-left px-4 py-3 text-xs font-bold text-emerald-500 hover:bg-theme-card-hover transition-colors cursor-pointer flex items-center gap-2"
                  >
                    <Search size={14} />
                    {language === "ES" ? "Buscar: " : "Search: "}{searchInput}
                  </button>
                )}
              </div>
            )}
          </div>

        </div>
      </div>

      {loading || (!financials && !error) ? (
        <div className="dv dv-skel" aria-busy="true"><i /><i /></div>
      ) : error ? (
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{language === "EN" ? "The accounts couldn't be loaded. Try again in a moment." : "No se han podido cargar las cuentas. Inténtalo de nuevo en un momento."}</p>
      ) : statements ? (
        <StatementTables ticker={selectedTicker} financials={financials} es={language === "ES"} />
      ) : (
        <StatementAnalysis ticker={selectedTicker} financials={financials} language={language} onStatements={() => setSection("statements")} />
      )}

      {financials?.fx && !loading && (
        <p className="pt-4 text-xs text-theme-text-muted leading-relaxed">{fxNote(financials.fx, selectedTicker, language === "ES")}</p>
      )}
    </div>
  );
}
