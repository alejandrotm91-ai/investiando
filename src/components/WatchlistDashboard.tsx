import React, { useState, useEffect, useMemo } from "react";
import { fetchFinancialsForTickers } from "../utils/financialsCache";
import { isUsQuoteWindow } from "../utils/market";
import { Plus, Trash2, Search, TrendingUp, TrendingDown, Eye, AlertCircle, RefreshCw, DollarSign, Scale, BarChart3, HeartPulse, FileText } from "lucide-react";
import { buildScores, getRawFeatures, overrideFeaturesWithFinancials } from "../utils/engine";
import { getStockScore } from "../utils/stockScoresMatrix";
import { getTickerSector, CompanyLogo, HealthMetricsTooltip, getDividendPerShare } from "./HoldingsTable";
import { usePhone } from "../lib/useMediaQuery";
import { typeLabel } from "../utils/i18nLabels";
import { ScoreRing, StockRow, SwipeRow, money, pct, toneOf } from "./mobile/Lists";
import { CompanyFinancials } from "./CompanyFinancials";
import { SearchResult } from "../types";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, ReferenceLine } from "recharts";
import { saveUserCloudData, subscribeUserCloudData } from "../lib/cloudData";
import { useScoreBenchmarks } from "../utils/useScoreBenchmarks";

interface WatchlistItem {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePct: number;
  pe?: number | null;
  fwdPe?: number | null;
  peg?: number | null;
  /** Dividendo anual por acción (Yahoo); null sin dato */
  dividend?: number | null;
}

const STORAGE_KEY = "investiando_watchlist";
const DEFAULT_WATCHLIST = ["TSLA", "AAPL", "NFLX", "AMD", "COIN"];

export default function WatchlistDashboard({ 
  language, 
  portfolioPositions = [],
  userEmail,
  onOpenTicker
}: { 
  language: "EN" | "ES"; 
  portfolioPositions?: any[];
  userEmail?: string;
  onOpenTicker?: (ticker: string) => void;
}) {
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [items, setItems] = useState<WatchlistItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [loading, setLoading] = useState(false);
  const phone = usePhone();
  const [editing, setEditing] = useState(false);
  const [viewMode, setViewMode] = useState<"prices" | "valuation" | "health" | "financials">("prices");
  const [performanceTimeframe, setPerformanceTimeframe] = useState<"day" | "month" | "6m" | "ytd" | "1y" | "ath">("day");
  const [dynamicPerformance, setDynamicPerformance] = useState<Record<string, number>>({});
  const [loadingPerformance, setLoadingPerformance] = useState<boolean>(false);
  const [financialsMap, setFinancialsMap] = useState<Record<string, { annual: any[]; quarterly: any[] }>>({});

  // Fetch financial statements for watchlist items to extract real quarterly CAGRs for Growth health calculation
  useEffect(() => {
    const fetchWatchlistFinancials = async () => {
      if (watchlist.length === 0) return;
      setFinancialsMap(await fetchFinancialsForTickers(watchlist));
    };

    fetchWatchlistFinancials();
  }, [watchlist]);

  const storageKey = userEmail ? `${STORAGE_KEY}_${userEmail}` : STORAGE_KEY;

  const t = {
    EN: {
      title: "WATCHLIST",
      desc: "Track custom assets and follow their real-time trading metrics",
      addBtn: "Add Stock",
      placeholder: "Search ticker (e.g. TSLA, NFLX, AAPL)...",
      colSymbol: "Ticker",
      colName: "Company",
      colScore: "Score Global",
      colPrice: "Price",
      colChg: "Change",
      colChgPct: "Change %",
      colActions: "Actions",
      errNotFound: "Ticker not found. Try TSLA, AAPL, NFLX, AMD, COIN, etc.",
      errDuplicate: "Asset is already on your watchlist.",
      empty: "Your watchlist is empty. Search above to add stocks!",
      removed: "Removed from watchlist",
      tabPrices: "Prices",
      tabValuation: "Valuation",
      tabFinancials: "Financials",
      colFwdPE: "Fwd P/E",
      colPE: "P/E",
      colPEG: "PEG"
    },
    ES: {
      title: "LISTA DE SEGUIMIENTO",
      desc: "Sigue activos personalizados y monitorea sus métricas en tiempo real",
      addBtn: "Agregar Acción",
      placeholder: "Buscar ticker (ej. TSLA, NFLX, AAPL)...",
      colSymbol: "Ticker",
      colName: "Compañía",
      colScore: "Score Global",
      colPrice: "Precio",
      colChg: "Variación",
      colChgPct: "Variación %",
      colActions: "Acciones",
      errNotFound: "Ticker no encontrado. Intenta con TSLA, AAPL, NFLX, AMD, COIN, etc.",
      errDuplicate: "El activo ya está en tu lista de seguimiento.",
      empty: "Tu lista de seguimiento está vacía. ¡Busca arriba para agregar acciones!",
      removed: "Eliminado de la lista de seguimiento",
      tabPrices: "Precios",
      tabValuation: "Valoración",
      tabFinancials: "Financieros",
      colFwdPE: "PER prev.",
      colPE: "PER",
      colPEG: "PEG"
    }
  }[language];

  // Load from localStorage & real-time Firestore sync
  useEffect(() => {
    const stored = localStorage.getItem(storageKey);
    let initialList = DEFAULT_WATCHLIST;
    if (stored) {
      try {
        initialList = JSON.parse(stored);
      } catch (e) {
        initialList = DEFAULT_WATCHLIST;
      }
    }
    setWatchlist(initialList);

    if (userEmail) {
      const unsubscribe = subscribeUserCloudData(userEmail, (cloudData) => {
        if (cloudData && Array.isArray(cloudData.watchlist) && cloudData.watchlist.length > 0) {
          setWatchlist(cloudData.watchlist);
          localStorage.setItem(storageKey, JSON.stringify(cloudData.watchlist));
        }
      });
      return () => unsubscribe();
    }
  }, [userEmail, storageKey]);

  // Fetch real quotes from API when watchlist list changes
  useEffect(() => {
    if (watchlist.length === 0) {
      setItems([]);
      return;
    }

    let isMounted = true;
    const fetchWatchlistQuotes = async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const response = await fetch("/api/portfolio/quotes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            holdings: watchlist.map((sym) => ({
              ticker: sym.toUpperCase(),
              shares: 1,
              avgCost: 100,
            })),
          }),
        });
        const data = await response.json();
        if (isMounted && data.positions) {
          const list: WatchlistItem[] = data.positions.map((pos: any) => {
            const sym = pos.ticker.toUpperCase();
            // Calculate change and changePct
            const chgPct = pos.chgPct || 0;
            const price = pos.price || 0;
            const prevClose = price / (1 + chgPct / 100);
            const change = price - prevClose;
            
            return {
              symbol: sym,
              name: pos.name || `${sym} Corporation`,
              price: price,
              change: isNaN(change) ? 0 : change,
              changePct: chgPct,
              pe: pos.pe,
              fwdPe: pos.fwdPe,
              peg: pos.peg,
              dividend: getDividendPerShare(pos),
            };
          });
          setItems(list);
        }
      } catch (err) {
        console.error("Error fetching watchlist quotes:", err);
        // Sin conexión con la API: se conservan los últimos precios mostrados; nunca se inventan.
      } finally {
        if (isMounted && !silent) setLoading(false);
      }
    };

    fetchWatchlistQuotes();
    // Refresco cada 60 s con la pestaña visible mientras cotiza EE. UU. (sin indicador de carga).
    const id = setInterval(() => {
      if (document.visibilityState === "visible" && isUsQuoteWindow()) fetchWatchlistQuotes(true);
    }, 60_000);

    return () => {
      isMounted = false;
      clearInterval(id);
    };
  }, [watchlist]);

  // Debounced Search of tickers
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      return;
    }

    const delayDebounce = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(searchQuery)}`);
        const data = await res.json();
        setSearchResults(data);
      } catch (err) {
        console.error("Search error:", err);
      } finally {
        setSearching(false);
      }
    }, 400);

    return () => clearTimeout(delayDebounce);
  }, [searchQuery]);

  // Fetch performance data for watchlisted assets
  useEffect(() => {
    if (items.length === 0) return;

    if (performanceTimeframe === "day") {
      const dayData: Record<string, number> = {};
      items.forEach((item) => {
        dayData[item.symbol.toUpperCase()] = item.changePct || 0;
      });
      setDynamicPerformance(dayData);
      return;
    }

    const apiRangeMap: Record<string, string> = {
      month: "1M",
      "6m": "6M",
      ytd: "YTD",
      "1y": "1Y",
      ath: "ALL",
    };
    const range = apiRangeMap[performanceTimeframe] || "1M";
    const stockTickers = items.map((item) => item.symbol.toUpperCase());

    setLoadingPerformance(true);
    let active = true;

    const fetchAllPerformances = async () => {
      const results: Record<string, number> = {};
      await Promise.all(
        stockTickers.map(async (ticker) => {
          try {
            const res = await fetch(`/api/chart/${encodeURIComponent(ticker)}?range=${range}`);
            if (res.ok) {
              const data = await res.json();
              if (Array.isArray(data) && data.length > 1) {
                const lastPrice = data[data.length - 1].close;
                if (performanceTimeframe === "ath") {
                  const maxPrice = Math.max(...data.map((d: any) => d.close));
                  if (typeof lastPrice === "number" && typeof maxPrice === "number" && maxPrice > 0) {
                    const returnPct = ((lastPrice - maxPrice) / maxPrice) * 100;
                    results[ticker] = Number(returnPct.toFixed(2));
                    return;
                  }
                } else {
                  const firstPrice = data[0].close;
                  if (typeof firstPrice === "number" && typeof lastPrice === "number" && firstPrice > 0) {
                    const returnPct = ((lastPrice - firstPrice) / firstPrice) * 100;
                    results[ticker] = Number(returnPct.toFixed(2));
                    return;
                  }
                }
              }
            }
          } catch (err) {
            console.error(`Failed to fetch performance for ${ticker}:`, err);
          }
          // Sin gráfico: solo el cambio del día real; si no, el valor queda fuera de las barras
          const item = items.find(it => it.symbol.toUpperCase() === ticker);
          const fb = getTickerPerformanceData(ticker, performanceTimeframe, item ? { chgPct: item.changePct } : undefined);
          if (fb !== null) results[ticker] = fb;
        })
      );

      if (active) {
        setDynamicPerformance(results);
        setLoadingPerformance(false);
      }
    };

    fetchAllPerformances();

    return () => {
      active = false;
    };
  }, [items.map((i) => i.symbol).join(","), performanceTimeframe]); // no con cada refresco de precios

  const performanceData = useMemo(() => {
    const data = items.map((item) => {
      const tickerUpper = item.symbol.toUpperCase();
      const perf = tickerUpper in dynamicPerformance 
        ? dynamicPerformance[tickerUpper] 
        : getTickerPerformanceData(item.symbol, performanceTimeframe, { chgPct: item.changePct });
      return {
        name: item.symbol,
        performance: perf,
      };
    });
    // Sin dato real no se dibuja
    const withData = data.filter((d): d is { name: string; performance: number } => typeof d.performance === "number");
    // Sort descending by performance
    return withData.sort((a, b) => b.performance - a.performance);
  }, [items, performanceTimeframe, dynamicPerformance]);

  // Generate scored items map for the watchlist using the unified Master Stock Score Matrix
  const scoreV = useScoreBenchmarks();
  const scoredRowsMap = useMemo(() => {
    const fullMap: Record<string, any> = {};
    if (items.length === 0 && portfolioPositions.length === 0) return fullMap;
    
    const seenTickers = new Set<string>();

    items.forEach((item) => {
      const sym = item.symbol.toUpperCase();
      if (!seenTickers.has(sym)) {
        seenTickers.add(sym);
        const sector = getTickerSector(sym, false);
        const unified = getStockScore(sym, sector, item.name);
        const finData = financialsMap[sym];

        let raw = { ...getRawFeatures(sym, item.name, sector) };
        if (finData) {
          raw = overrideFeaturesWithFinancials(raw, finData);
        }
        if (raw.trailing_pe == null && item.pe != null && item.pe > 0) raw.trailing_pe = item.pe;
        if (raw.forward_pe == null && item.fwdPe != null && item.fwdPe > 0) raw.forward_pe = item.fwdPe;

        fullMap[sym] = {
          symbol: unified.symbol,
          name: unified.name,
          sector: unified.sector,
          scores: unified.strategyScores,
          factors: unified.factors,
          archetype: unified.archetype,
          type: unified.type,
          valuationMethod: unified.valuationMethod,
          note: unified.note,
          sub: unified.subscores || {},
          raw,
        };
      }
    });

    const stockPositions = portfolioPositions.filter((p) => !p.isCash);
    stockPositions.forEach((pos) => {
      const sym = pos.ticker.toUpperCase();
      if (!seenTickers.has(sym)) {
        seenTickers.add(sym);
        const sector = getTickerSector(sym, false);
        const unified = getStockScore(sym, sector, pos.name);
        const finData = financialsMap[sym];

        let raw = { ...getRawFeatures(sym, pos.name, sector) };
        if (finData) {
          raw = overrideFeaturesWithFinancials(raw, finData);
        }
        if (raw.trailing_pe == null && pos.pe != null && pos.pe > 0) raw.trailing_pe = pos.pe;
        if (raw.forward_pe == null && pos.fwdPe != null && pos.fwdPe > 0) raw.forward_pe = pos.fwdPe;
        if (raw.ev_ebitda == null && pos.evEbitda != null && pos.evEbitda > 0) raw.ev_ebitda = pos.evEbitda;

        fullMap[sym] = {
          symbol: unified.symbol,
          name: unified.name,
          sector: unified.sector,
          scores: unified.strategyScores,
          factors: unified.factors,
          archetype: unified.archetype,
          type: unified.type,
          valuationMethod: unified.valuationMethod,
          note: unified.note,
          sub: unified.subscores || {},
          raw,
        };
      }
    });
    
    return fullMap;
  }, [items, portfolioPositions, financialsMap, scoreV]);

  const getScoreColorClass = (score: number | null) => {
    if (score === null) return "text-slate-500";
    if (score >= 75) return "text-emerald-400";
    if (score >= 50) return "text-blue-400";
    if (score >= 35) return "text-amber-400";
    return "text-rose-400";
  };


  const getScoreBgClass = (score: number | null) => {
    if (score === null) return "bg-slate-900 text-slate-500 border-slate-800";
    if (score >= 75) return "bg-emerald-500/10 text-emerald-400 border-emerald-500/20";
    if (score >= 50) return "bg-blue-500/10 text-blue-400 border-blue-500/20";
    if (score >= 35) return "bg-amber-500/10 text-amber-400 border-amber-500/20";
    return "bg-rose-500/10 text-rose-400 border-rose-500/20";
  };

  const handleSelectResult = (result: SearchResult) => {
    const uppercaseTicker = result.symbol.toUpperCase();
    setErrorMsg("");

    if (watchlist.includes(uppercaseTicker)) {
      setErrorMsg(t.errDuplicate);
      setSearchQuery("");
      setSearchResults([]);
      return;
    }

    const updated = [...watchlist, uppercaseTicker];
    setWatchlist(updated);
    localStorage.setItem(storageKey, JSON.stringify(updated));
    if (userEmail) {
      saveUserCloudData(userEmail, { watchlist: updated });
    }
    setSearchQuery("");
    setSearchResults([]);
  };

  const handleAddTicker = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");

    const ticker = searchQuery.trim().toUpperCase();
    if (!ticker) return;

    if (watchlist.includes(ticker)) {
      setErrorMsg(t.errDuplicate);
      return;
    }

    const updated = [...watchlist, ticker];
    setWatchlist(updated);
    localStorage.setItem(storageKey, JSON.stringify(updated));
    if (userEmail) {
      saveUserCloudData(userEmail, { watchlist: updated });
    }
    setSearchQuery("");
    setSearchResults([]);
  };

  const handleRemoveTicker = (sym: string) => {
    const updated = watchlist.filter((s) => s.toUpperCase() !== sym.toUpperCase());
    setWatchlist(updated);
    localStorage.setItem(storageKey, JSON.stringify(updated));
    if (userEmail) {
      saveUserCloudData(userEmail, { watchlist: updated });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header card */}
      <div className="m-bare flex flex-col md:flex-row md:items-center justify-between gap-4 bg-[#0a0c14]/40 border border-slate-900/40 p-6 rounded-2xl relative">
        <div className="max-lg:hidden">
          <h2 className="text-xl font-display font-bold text-white tracking-wide uppercase flex items-center gap-2">
            <Eye className="text-blue-400" size={20} />
            {t.title}
          </h2>
          <p className="text-xs text-slate-400 mt-1">{t.desc}</p>
        </div>

        {/* Input Form with Autocomplete Dropdown suggestions */}
        <div className="relative max-w-md w-full">
          <form onSubmit={handleAddTicker} className="flex gap-2 w-full">
            <div className="relative flex-1">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                enterKeyHint="search"
                autoCapitalize="none"
                autoCorrect="off"
                placeholder={phone ? (language === "ES" ? "Añadir empresa o ticker" : "Add company or ticker") : t.placeholder}
                className="w-full bg-transparent border border-slate-800 text-slate-100 rounded-xl py-2.5 pl-10 pr-10 text-xs font-mono placeholder-slate-600 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all"
              />
              {searching && (
                <RefreshCw size={12} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-blue-400 animate-spin" />
              )}
            </div>
          </form>

          {/* Autocomplete Dropdown Results */}
          {searchQuery.trim() !== "" && (
            <div className="absolute left-0 right-0 top-full mt-1.5 bg-[#0b0d16] border border-slate-800 rounded-xl overflow-hidden max-h-[220px] overflow-y-auto z-50 shadow-2xl divide-y divide-slate-800">
              {/* Option to add custom ticker directly */}
              <button
                onClick={() => handleSelectResult({
                  symbol: searchQuery.toUpperCase().trim(),
                  name: `${searchQuery.toUpperCase().trim()} (Ticker personalizado)`,
                  exchange: "US",
                  type: "EQUITY"
                })}
                className="w-full text-left px-4 py-2.5 hover:bg-blue-500/10 text-blue-400 font-semibold border-b border-slate-800 transition-colors flex items-center justify-between text-xs cursor-pointer"
              >
                <div className="flex items-center gap-2 font-mono">
                  <Plus size={12} className="text-blue-400 animate-pulse" />
                  <span>{language === "EN" ? `Add "${searchQuery.toUpperCase().trim()}" directly` : `Agregar "${searchQuery.toUpperCase().trim()}" directamente`}</span>
                </div>
              </button>

              {searchResults.map((res, idx) => (
                <button
                  key={`${res.symbol}-${idx}`}
                  onClick={() => handleSelectResult(res)}
                  className="w-full text-left px-4 py-2.5 hover:bg-slate-900 transition-colors flex items-center justify-between text-xs cursor-pointer font-mono"
                >
                  <div className="truncate max-w-[280px]">
                    <span className="font-bold text-white text-xs block">{res.symbol}</span>
                    <span className="text-slate-400 truncate text-[10px] block mt-0.5">{res.name}</span>
                  </div>
                  <span className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-400 text-[9px] font-semibold font-mono uppercase">
                    {res.exchange}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 text-xs text-rose-400 bg-rose-500/5 px-4 py-2.5 rounded-xl border border-rose-500/10">
          <AlertCircle size={14} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Main Watchlist Table */}
      <div id="watchlist-main" className="bg-[#0f111a]/85 backdrop-blur-md border border-slate-900/60 rounded-2xl shadow-xl overflow-hidden">
        {items.length === 0 ? (
          <div className="py-20 text-center text-slate-500 text-xs flex flex-col items-center justify-center gap-3">
            <Eye size={28} className="text-slate-700 animate-pulse" />
            <span>{t.empty}</span>
          </div>
        ) : (
          <div>
            {/* Controls Row */}
            <div id="watchlist-controls" className="flex items-center justify-between px-6 py-4 border-b border-slate-900/60 bg-transparent">
              <span className="max-md:hidden text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                {viewMode === "prices" ? t.tabPrices : viewMode === "financials" ? t.tabFinancials : viewMode === "health" ? (language === "EN" ? "Health" : "Salud") : t.tabValuation}
              </span>
              <div data-toggle className="inline-flex bg-transparent border border-slate-900 rounded-full p-1 text-[11px] font-bold shadow-inner" id="watchlist-mode-toggle">
                <button aria-pressed={!!(viewMode === "prices")}
                  onClick={() => setViewMode("prices")}
                  className={`px-3.5 py-1.5 rounded-full transition-all duration-300 cursor-pointer flex items-center gap-1.5 uppercase font-bold text-[10px] tracking-wider ${
                    viewMode === "prices"
                      ? "bg-gradient-to-r from-[#8da2f8] via-[#5c6dfd] to-[#bbf246] text-[#0a0d1a] font-extrabold shadow-md"
                      : "text-slate-500 hover:text-slate-300"
                  }`}
                >
                  <DollarSign size={11} />
                  {t.tabPrices}
                </button>
                <button aria-pressed={!!(viewMode === "valuation")}
                  onClick={() => setViewMode("valuation")}
                  className={`px-3.5 py-1.5 rounded-full transition-all duration-300 cursor-pointer flex items-center gap-1.5 uppercase font-bold text-[10px] tracking-wider ${
                    viewMode === "valuation"
                      ? "bg-gradient-to-r from-[#8da2f8] via-[#5c6dfd] to-[#bbf246] text-[#0a0d1a] font-extrabold shadow-md"
                      : "text-slate-500 hover:text-slate-300"
                  }`}
                >
                  <Scale size={11} />
                  {t.tabValuation}
                </button>
                <button aria-pressed={!!(viewMode === "health")}
                  onClick={() => setViewMode("health")}
                  className={`px-3.5 py-1.5 rounded-full transition-all duration-300 cursor-pointer flex items-center gap-1.5 uppercase font-bold text-[10px] tracking-wider ${
                    viewMode === "health"
                      ? "bg-gradient-to-r from-[#8da2f8] via-[#5c6dfd] to-[#bbf246] text-[#0a0d1a] font-extrabold shadow-md"
                      : "text-slate-500 hover:text-slate-300"
                  }`}
                >
                  <HeartPulse size={11} />
                  {language === "EN" ? "Health" : "Salud"}
                </button>
                <button aria-pressed={!!(viewMode === "financials")}
                  onClick={() => setViewMode("financials")}
                  className={`px-3.5 py-1.5 rounded-full transition-all duration-300 cursor-pointer flex items-center gap-1.5 uppercase font-bold text-[10px] tracking-wider ${
                    viewMode === "financials"
                      ? "bg-gradient-to-r from-[#8da2f8] via-[#5c6dfd] to-[#bbf246] text-[#0a0d1a] font-extrabold shadow-md"
                      : "text-slate-500 hover:text-slate-300"
                  }`}
                >
                  <FileText size={11} />
                  {t.tabFinancials}
                </button>
              </div>
            </div>

            {viewMode === "financials" ? (
              <div className="p-4 border-t border-slate-900/60">
                <CompanyFinancials 
                  language={language}
                  tickers={Array.from(new Set(items.map(i => i.symbol)))}
                  prefetchedData={financialsMap}
                />
              </div>
            ) : phone ? (
              <section className="mw" aria-label={t.title}>
                <div className="mp-bar">
                  <span>{items.length} {language === "ES" ? (items.length === 1 ? "valor" : "valores") : items.length === 1 ? "stock" : "stocks"}</span>
                  <button type="button" className="mc-group" aria-pressed={editing} onClick={() => setEditing(!editing)}>
                    {editing ? (language === "ES" ? "Listo" : "Done") : language === "ES" ? "Editar" : "Edit"}
                  </button>
                </div>
                <div className="mr-list">
                  {items.map((item) => {
                    const r = scoredRowsMap[item.symbol.toUpperCase()];
                    const x = (v: number | null | undefined, d = 1) => (typeof v === "number" && v > 0 ? v.toFixed(d) : "—");
                    const row = (
                      <StockRow
                        logo={<CompanyLogo ticker={item.symbol} name={item.name} size="lg" />}
                        title={item.symbol}
                        sub={viewMode === "valuation" ? `${language === "ES" ? "PER previsto" : "Fwd P/E"} ${x(item.fwdPe)} · PEG ${x(item.peg, 2)}` : viewMode === "health" ? typeLabel(r?.type, language) || item.name : item.name}
                        value={viewMode === "prices" ? money(item.price, { cents: true }) : viewMode === "valuation" ? x(item.pe) : <ScoreRing score={r?.scores?.balanced} />}
                        valueSub={viewMode === "valuation" ? (language === "ES" ? "PER" : "P/E") : undefined}
                        pill={viewMode === "prices" ? pct(item.changePct) : undefined}
                        tone={toneOf(item.changePct)}
                        onClick={editing ? undefined : () => onOpenTicker?.(item.symbol)}
                      />
                    );
                    return editing ? (
                      <div key={item.symbol} className="mr-edit">
                        <button type="button" onClick={() => handleRemoveTicker(item.symbol)} aria-label={`${language === "ES" ? "Quitar" : "Remove"} ${item.symbol}`}>
                          <Trash2 size={18} />
                        </button>
                        {row}
                      </div>
                    ) : (
                      <SwipeRow key={item.symbol} label={language === "ES" ? "Quitar" : "Remove"} onRemove={() => handleRemoveTicker(item.symbol)}>{row}</SwipeRow>
                    );
                  })}
                </div>
              </section>
            ) : (
              <div className="overflow-x-auto pb-32 min-h-[350px]">
                <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-900 bg-slate-900/30 text-[10px] uppercase font-bold tracking-wider text-slate-500">
                    <th className="py-4 px-6">{t.colSymbol}</th>
                    <th className="py-4 px-6">{t.colName}</th>
                    <th className="py-4 px-6 text-center">{t.colScore}</th>
                    {viewMode === "prices" ? (
                      <>
                        <th className="py-4 px-6 text-right">{t.colPrice}</th>
                        <th className="py-4 px-6 text-right">{t.colChg}</th>
                        <th className="py-4 px-6 text-right">{t.colChgPct}</th>
                      </>
                    ) : viewMode === "valuation" ? (
                      <>
                        <th className="py-4 px-6 text-right">{t.colPE}</th>
                        <th className="py-4 px-6 text-right">{t.colFwdPE}</th>
                        <th className="py-4 px-6 text-right">{t.colPEG}</th>
                        <th className="py-4 px-6 text-right text-emerald-400">{language === "ES" ? "Div. / Acción" : "Div. / Share"}</th>
                      </>
                    ) : (
                      <>
                        <th className="py-4 px-3 md:px-6 text-center w-24">{language === "ES" ? "Crecimiento" : "Growth"}</th>
                        <th className="py-4 px-3 md:px-6 text-center w-24">{language === "ES" ? "Calidad" : "Quality"}</th>
                        <th className="py-4 px-3 md:px-6 text-center w-24">{language === "ES" ? "Estabilidad" : "Stability"}</th>
                        <th className="py-4 px-3 md:px-6 text-center w-24">{language === "ES" ? "Valoración" : "Valuation"}</th>
                      </>
                    )}
                    <th className="py-4 px-6 text-center w-24">{t.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/40 text-xs font-mono">
                  {items.map((item, idx) => {
                    const isPositive = item.change >= 0;
                    const scoredRow = scoredRowsMap[item.symbol.toUpperCase()];
                    const score = scoredRow?.scores?.balanced ?? null;
                    const sector = getTickerSector(item.symbol, false);
                    const raw = getRawFeatures(item.symbol, item.name, sector);
                    
                    const pe = item.pe !== undefined && item.pe !== null ? item.pe : raw.trailing_pe;
                    const peFwd = item.fwdPe !== undefined && item.fwdPe !== null ? item.fwdPe : raw.forward_pe;
                    const peg = item.peg !== undefined && item.peg !== null ? item.peg : (pe / Math.max(0.1, raw.eps_cagr));

                    const tooltipPlacement = idx < items.length / 2 ? "bottom" : "top";

                    return (
                      <tr key={idx} className="hover:bg-slate-900/30 transition-colors">
                        <td className="py-4 px-6 font-bold text-white tracking-wider text-sm">
                          <div className="flex items-center gap-2.5">
                            <CompanyLogo ticker={item.symbol} name={item.name} size="sm" />
                            <span>{item.symbol}</span>
                          </div>
                        </td>
                        <td className="py-4 px-6 text-slate-400 font-sans">{item.name}</td>
                        <td className="py-4 px-6 text-center">
                          <span className={`inline-flex items-center justify-center px-3 py-1 rounded-xl text-xs font-black border font-mono ${getScoreBgClass(score)}`}>
                            {score !== null ? `${score.toFixed(1)}` : "—"}
                          </span>
                        </td>
                        {viewMode === "prices" ? (
                          <>
                            <td className="py-4 px-6 text-right font-bold text-slate-200">
                              ${item.price.toFixed(2)}
                            </td>
                            <td className={`py-4 px-6 text-right font-bold ${isPositive ? "text-emerald-400" : "text-rose-400"}`}>
                              {isPositive ? "+" : ""}{item.change.toFixed(2)}
                            </td>
                            <td className={`py-4 px-6 text-right font-bold ${isPositive ? "text-emerald-400" : "text-rose-400"}`}>
                              {isPositive ? "+" : ""}{item.changePct.toFixed(2)}%
                            </td>
                          </>
                        ) : viewMode === "valuation" ? (
                          <>
                            <td className="py-4 px-6 text-right font-bold text-slate-200">
                              {pe !== undefined && pe !== null ? `${pe.toFixed(1)}x` : "—"}
                            </td>
                            <td className="py-4 px-6 text-right font-bold text-slate-200">
                              {peFwd !== undefined && peFwd !== null ? `${peFwd.toFixed(1)}x` : "—"}
                            </td>
                            <td className="py-4 px-6 text-right font-bold text-[#bbf246]">
                              {peg !== undefined && peg !== null ? peg.toFixed(2) : "—"}
                            </td>
                            <td className="py-4 px-6 text-right font-bold text-emerald-400">
                              {item.dividend == null ? "—" : `$${item.dividend.toFixed(2)}`}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="py-2.5 px-3 md:px-6 text-center group relative cursor-help">
                              <HealthMetricsTooltip 
                                title={language === "ES" ? "Crecimiento" : "Growth"}
                                metrics={[
                                  {key: "revenue_cagr", label: "Revenue CAGR", suffix: "%"},
                                  {key: "eps_cagr", label: "EPS CAGR", suffix: "%"},
                                  {key: "fcf_cagr", label: "Operating Cash Flow CAGR", suffix: "%"},
                                ]}
                                raw={scoredRow?.raw}
                                language={language}
                                placement={tooltipPlacement}
                              />
                              <div className="flex flex-col items-center">
                                <span className={`text-xs font-bold ${getScoreColorClass(scoredRow?.factors?.growth ?? null)}`}>
                                  {typeof scoredRow?.factors?.growth === "number" ? scoredRow.factors.growth.toFixed(0) : "—"}
                                </span>
                                <div className="w-12 h-1 bg-slate-950 rounded-full overflow-hidden mt-1">
                                  <div 
                                    className="bg-emerald-500 h-full rounded-full" 
                                    style={{ width: `${scoredRow?.factors?.growth ?? 0}%` }}
                                  />
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 md:px-6 text-center group relative cursor-help">
                              <HealthMetricsTooltip 
                                title={language === "ES" ? "Calidad" : "Quality"}
                                metrics={[
                                  {key: "roic", label: "ROIC", suffix: "%"},
                                  {key: "gross_margin", label: "Gross Margin", suffix: "%"},
                                  {key: "operating_margin", label: "Oper. Margin", suffix: "%"},
                                  {key: "fcf_conversion", label: "FCF Conversion", suffix: "%"},
                                ]}
                                raw={scoredRow?.raw}
                                language={language}
                                placement={tooltipPlacement}
                              />
                              <div className="flex flex-col items-center">
                                <span className={`text-xs font-bold ${getScoreColorClass(scoredRow?.factors?.quality ?? null)}`}>
                                  {typeof scoredRow?.factors?.quality === "number" ? scoredRow.factors.quality.toFixed(0) : "—"}
                                </span>
                                <div className="w-12 h-1 bg-slate-950 rounded-full overflow-hidden mt-1">
                                  <div 
                                    className="bg-blue-500 h-full rounded-full" 
                                    style={{ width: `${scoredRow?.factors?.quality ?? 0}%` }}
                                  />
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 md:px-6 text-center group relative cursor-help">
                              <HealthMetricsTooltip 
                                title={language === "ES" ? "Estabilidad" : "Stability"}
                                metrics={[
                                  {key: "beta", label: "Beta"},
                                  {key: "rev_growth_vol", label: "Rev Volatility", suffix: "%"},
                                  {key: "margin_vol", label: "Margin Volatility", suffix: "%"},
                                  {key: "interest_cov", label: "Interest Cov.", suffix: "x"},
                                ]}
                                raw={scoredRow?.raw}
                                language={language}
                                placement={tooltipPlacement}
                              />
                              <div className="flex flex-col items-center">
                                <span className={`text-xs font-bold ${getScoreColorClass(scoredRow?.factors?.stability ?? null)}`}>
                                  {typeof scoredRow?.factors?.stability === "number" ? scoredRow.factors.stability.toFixed(0) : "—"}
                                </span>
                                <div className="w-12 h-1 bg-slate-950 rounded-full overflow-hidden mt-1">
                                  <div 
                                    className="bg-amber-500 h-full rounded-full" 
                                    style={{ width: `${scoredRow?.factors?.stability ?? 0}%` }}
                                  />
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 md:px-6 text-center group relative cursor-help">
                              <HealthMetricsTooltip 
                                title={language === "ES" ? "Valoración" : "Valuation"}
                                metrics={[
                                  {key: "trailing_pe", label: "Trailing P/E", suffix: "x"},
                                  {key: "forward_pe", label: "Forward P/E", suffix: "x"},
                                  {key: "ev_ebitda", label: "EV/EBITDA", suffix: "x"},
                                  {key: "fcf_yield", label: "FCF Yield", suffix: "%"},
                                ]}
                                raw={scoredRow?.raw}
                                language={language}
                                placement={tooltipPlacement}
                              />
                              <div className="flex flex-col items-center">
                                <span className={`text-xs font-bold ${getScoreColorClass(scoredRow?.factors?.valuation ?? null)}`}>
                                  {typeof scoredRow?.factors?.valuation === "number" ? scoredRow.factors.valuation.toFixed(0) : "—"}
                                </span>
                                <div className="w-12 h-1 bg-slate-950 rounded-full overflow-hidden mt-1">
                                  <div 
                                    className="bg-purple-500 h-full rounded-full" 
                                    style={{ width: `${scoredRow?.factors?.valuation ?? 0}%` }}
                                  />
                                </div>
                              </div>
                            </td>
                          </>
                        )}
                        <td className="py-4 px-6 text-center">
                          <button
                            onClick={() => handleRemoveTicker(item.symbol)}
                            className="p-1.5 rounded-lg text-slate-600 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer transition-all"
                            title={language === "ES" ? "Quitar" : "Remove"}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
          </div>
        )}
      </div>

      {/* TICKER PERFORMANCE COMPARATOR CHART FOR WATCHLIST */}
      {items.length > 0 && (
        <div className="bg-[#0f111a]/80 backdrop-blur-md border border-slate-900/60 rounded-3xl p-6 shadow-xl" id="watchlist-performance-comparator-card">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
            <div>
              <h3 className="text-sm font-display font-bold text-white tracking-wider uppercase flex items-center gap-2">
                <BarChart3 className="text-blue-400" size={16} />
                {language === "ES" ? "Comparador de rendimiento" : "Performance comparison"}
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                {language === "ES" 
                  ? "Rendimiento porcentual de cada activo en seguimiento ordenado de mayor a menor retorno" 
                  : "Percentage return of each watchlisted asset sorted from highest to lowest return"}
              </p>
            </div>

            {/* Timeframe Selectors */}
            <div data-toggle className="flex bg-[#121420] p-1 rounded-xl border border-slate-800/60 text-[10px] font-bold">
              {[
                { key: "day", label: "1D" },
                { key: "month", label: "1M" },
                { key: "6m", label: "6M" },
                { key: "ytd", label: "YTD" },
                { key: "1y", label: "1Y" },
                { key: "ath", label: "ATH" },
              ].map((tf) => (
                <button aria-pressed={!!(performanceTimeframe === tf.key)}
                  key={tf.key}
                  type="button"
                  onClick={() => setPerformanceTimeframe(tf.key as any)}
                  className={`px-3 py-1.5 rounded-lg transition-all duration-150 cursor-pointer uppercase ${
                    performanceTimeframe === tf.key
                      ? "bg-blue-500 text-slate-950 font-black shadow-lg shadow-blue-500/10"
                      : "text-slate-500 hover:text-slate-300"
                  }`}
                >
                  {tf.label}
                </button>
              ))}
            </div>
          </div>

          {/* Bar Chart Container */}
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={performanceData} margin={{ top: 15, right: 10, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1c1e29" vertical={false} opacity={0.1} />
                <XAxis 
                  dataKey="name" 
                  stroke="#475569" 
                  fontSize={11} 
                  tickLine={false}
                  axisLine={false}
                  dy={10}
                  className="font-mono font-bold"
                />
                <YAxis 
                  stroke="#475569" 
                  fontSize={10} 
                  tickFormatter={(val) => `${val >= 0 ? "+" : ""}${val}%`}
                  tickLine={false}
                  axisLine={false}
                  width={55}
                  className="font-mono"
                />
                <Tooltip 
                  content={<CustomPerformanceTooltip language={language} />}
                  cursor={{ fill: '#1e293b', opacity: 0.15 }}
                />
                <ReferenceLine y={0} stroke="#475569" strokeWidth={1} opacity={0.4} />
                <Bar dataKey="performance" radius={[4, 4, 0, 0]} maxBarSize={45}>
                  {performanceData.map((entry, index) => (
                    <Cell 
                      key={`cell-${index}`} 
                      fill={entry.performance >= 0 ? "#10b981" : "#f43f5e"} 
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}

// Ticker Performance Helpers

interface CustomTooltipProps {
  active?: boolean;
  payload?: any[];
  label?: string;
  language?: "EN" | "ES";
}

const CustomPerformanceTooltip = ({ active, payload, label, language = "EN" }: CustomTooltipProps) => {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    const isPositive = data.performance >= 0;
    return (
      <div className="bg-[#0f111a] border border-slate-800 p-3 rounded-xl text-xs space-y-1.5 shadow-2xl font-mono text-left">
        <p className="font-bold text-white uppercase text-[11px] tracking-wide">{label}</p>
        <div className="flex items-center gap-2">
          <span 
            className="w-2.5 h-2.5 rounded-sm" 
            style={{ backgroundColor: isPositive ? "#10b981" : "#f43f5e" }} 
          />
          <span className="text-slate-300 font-medium">
            {language === "ES" ? "Rendimiento" : "Performance"}:
          </span>
          <span className={`font-bold ${isPositive ? "text-emerald-400" : "text-rose-400"}`}>
            {isPositive ? "+" : ""}{data.performance.toFixed(2)}%
          </span>
        </div>
        <div className="flex items-center gap-2 text-[10px] text-slate-500 border-t border-slate-800/60 pt-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-slate-600" />
          <span>Dip Finder: {data.performance.toFixed(2)}%</span>
        </div>
      </div>
    );
  }
  return null;
};

function getTickerPerformanceData(ticker: string, timeframe: string, pos?: any): number | null {
  // Solo dato real: el cambio del día de la cotización. Para otros periodos, sin gráfico de Yahoo no
  // hay rentabilidad (antes, una tabla fija de 15 tickers o una cifra generada con un hash del ticker).
  if (timeframe === "day" && pos && typeof pos.chgPct === "number" && Number.isFinite(pos.chgPct)) return pos.chgPct;
  return null;
}
