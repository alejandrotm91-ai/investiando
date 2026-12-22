import React, { useState, useEffect } from "react";
import { Holding, Position, SearchResult } from "../types";
import { apiErrorMessage, readJson } from "../lib/apiErrors";
import { X, Search, Trash2, Plus, Loader2, DollarSign, RefreshCw, ShieldAlert, Percent, UploadCloud, Camera, Check } from "lucide-react";

interface EditHoldingsModalProps {
  holdings: Holding[];
  positions?: Position[];
  onClose: () => void;
  onSave: (newHoldings: Holding[]) => Promise<void> | void;
  language?: "EN" | "ES";
}

interface LocalHolding {
  ticker: string;
  shares: number | string;
  avgCost: number;
  isCash?: boolean;
  isMargin?: boolean;
  inputCurrency?: string;
  originalCost?: number | string;
}

/**
 * Valor del campo de costo medio. Mientras se escribe es texto y se muestra tal cual; si es un
 * número guardado (p. ej. tras convertir de divisa, 145.236666…) se muestra con 2 decimales,
 * o con hasta 4 si es menor que 1.
 */
function formatCostInput(v: unknown): string {
  if (v === undefined || v === null || v === "") return "";
  if (typeof v === "string") return v;
  const n = Number(v);
  if (!Number.isFinite(n)) return "";
  if (n === 0) return "0";
  return Math.abs(n) >= 1 ? n.toFixed(2) : String(Number(n.toFixed(4)));
}

export default function EditHoldingsModal({ holdings, positions, onClose, onSave, language = "EN" }: EditHoldingsModalProps) {
  const [localHoldings, setLocalHoldings] = useState<LocalHolding[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [cashAmount, setCashAmount] = useState<number>(0);
  const [marginPaidAmount, setMarginPaidAmount] = useState<number>(0);
  const [isExtracting, setIsExtracting] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [fxRates, setFxRates] = useState<Record<string, number>>({ USD: 1 });

  // Fetch FX rates on mount
  useEffect(() => {
    const fetchRates = async () => {
      try {
        // Sin cambio real la divisa queda desactivada: antes se convertía con un cambio fijo
        const rate = (from: string) => fetch(`/api/fx?from=${from}&to=USD`)
          .then(r => (r.ok ? r.json() : null))
          .then(j => (Number(j?.rate) > 0 ? Number(j.rate) : null))
          .catch(() => null);
        const [EUR, COP] = await Promise.all([rate("EUR"), rate("COP")]);
        setFxRates(prev => ({ ...prev, ...(EUR ? { EUR } : {}), ...(COP ? { COP } : {}) }));
      } catch (err) {
        console.error("Error fetching FX:", err);
      }
    };
    fetchRates();
  }, []);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (fileInputRef.current) fileInputRef.current.value = "";
    setImportMsg(null);
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > 5 * 1024 * 1024) {
      setImportMsg(apiErrorMessage({ code: "BAD_IMAGE" }, 400, language));
      return;
    }

    setIsExtracting(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const res = await fetch("/api/portfolio/extract-from-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: base64 })
      });
      const data = await readJson(res);
      if (!res.ok) {
        setImportMsg(res.status === 402
          ? (language === "EN" ? "AI import is part of the Pro plan." : "La importación con IA es parte del plan Pro.")
          : apiErrorMessage(data, res.status, language));
        return;
      }
      const rows = (Array.isArray(data) ? data : []).filter((r: any) => typeof r?.ticker === "string" && Number(r.shares) > 0);
      if (!rows.length) {
        setImportMsg(language === "EN" ? "We didn't find any positions in that image." : "No hemos encontrado posiciones en esa imagen.");
        return;
      }
      // Lo que ya está en la lista no se duplica
      const have = new Set(localHoldings.map((h) => h.ticker.toUpperCase()));
      const fresh = rows.filter((r: any) => !have.has(r.ticker.toUpperCase()));
      setLocalHoldings((prev) => [...prev, ...fresh.map((r: any): LocalHolding => ({
        ticker: r.ticker.toUpperCase(),
        shares: Number(r.shares),
        avgCost: 0,
        originalCost: "",
        inputCurrency: "USD",
        isMargin: false
      }))]);
      const skipped = rows.length - fresh.length;
      setImportMsg(language === "EN"
        ? `${fresh.length} position(s) added${skipped ? `, ${skipped} already in the list` : ""}. Check the shares and enter each average cost before saving.`
        : `${fresh.length} posición(es) añadida(s)${skipped ? `, ${skipped} ya estaba(n) en la lista` : ""}. Revisa las acciones y escribe el costo medio antes de guardar.`);
    } catch (err) {
      console.error(err);
      setImportMsg(language === "EN" ? "Failed to extract portfolio from image." : "Error al extraer el portafolio de la imagen.");
    } finally {
      setIsExtracting(false);
    }
  };

  // Popup states for asking shares and avgCost on addition
  const [pendingAdd, setPendingAdd] = useState<{ symbol: string; name: string } | null>(null);
  const [pendingShares, setPendingShares] = useState<string>("");
  const [pendingAvgCost, setPendingAvgCost] = useState<string>("");
  const [pendingCurrency, setPendingCurrency] = useState<string>("USD");
  const [pendingIsMargin, setPendingIsMargin] = useState<boolean>(false);

  // Helper to calculate or lookup position market value
  const getMktValue = (h: LocalHolding): number => {
    const sharesNum = typeof h.shares === "string" ? parseFloat(h.shares) || 0 : Number(h.shares) || 0;
    if (h.isCash || h.ticker.toUpperCase() === "CASH") {
      return sharesNum;
    }
    const pos = positions?.find((p) => p.ticker.toUpperCase() === h.ticker.toUpperCase());
    if (pos && typeof pos.mktValue === "number" && !isNaN(pos.mktValue) && pos.mktValue > 0) {
      if (pos.shares > 0 && sharesNum > 0) {
        return (pos.mktValue / pos.shares) * sharesNum;
      }
      return pos.mktValue;
    }
    if (pos && typeof pos.price === "number" && !isNaN(pos.price) && pos.price > 0) {
      return pos.price * sharesNum;
    }
    const costNum = typeof h.avgCost === "string" ? parseFloat(h.avgCost) || 0 : Number(h.avgCost) || 0;
    return costNum * sharesNum;
  };

  // Initialize and sort positions by Market Value descending
  useEffect(() => {
    const cashPos = holdings.find((h) => h.ticker.toUpperCase() === "CASH");
    const marginPaidPos = holdings.find((h) => h.ticker.toUpperCase() === "MARGIN_PAID");
    const stocksOnly = holdings.filter((h) => h.ticker.toUpperCase() !== "CASH" && h.ticker.toUpperCase() !== "MARGIN_PAID");
    
    const stocksCopy: LocalHolding[] = JSON.parse(JSON.stringify(stocksOnly)).map((h: any) => ({
      ...h,
      inputCurrency: "USD",
      originalCost: h.avgCost || 0
    }));
    stocksCopy.sort((a, b) => getMktValue(b) - getMktValue(a));

    setLocalHoldings(stocksCopy);
    if (cashPos) {
      setCashAmount(cashPos.shares);
    }
    if (marginPaidPos) {
      setMarginPaidAmount(marginPaidPos.shares);
    }
  }, [holdings, positions]);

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
        const data = res.ok ? await res.json() : [];
        setSearchResults(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error("Search error:", err);
      } finally {
        setSearching(false);
      }
    }, 400);

    return () => clearTimeout(delayDebounce);
  }, [searchQuery]);

  const handleUpdateField = (index: number, field: keyof LocalHolding, value: any) => {
    setLocalHoldings((prev) => {
      const copy = [...prev];
      copy[index] = {
        ...copy[index],
        [field]: value,
      };
      
      // If we are updating originalCost or inputCurrency, recalculate avgCost
      if (field === "originalCost" || field === "inputCurrency") {
        const item = copy[index];
        const cost = typeof item.originalCost === "string" ? parseFloat(item.originalCost) || 0 : Number(item.originalCost) || 0;
        const currency = item.inputCurrency || "USD";
        const rate = currency === "USD" ? 1 : fxRates[currency];
        if (rate) item.avgCost = cost * rate;
      }
      
      return copy;
    });
  };

  const handleToggleMargin = (index: number) => {
    setLocalHoldings((prev) => {
      const copy = [...prev];
      copy[index] = {
        ...copy[index],
        isMargin: !copy[index].isMargin,
      };
      return copy;
    });
  };

  const handleRemoveHolding = (index: number) => {
    setLocalHoldings((prev) => prev.filter((_, i) => i !== index));
  };

  const handleAddTicker = (result: SearchResult) => {
    const uppercaseTicker = result.symbol.toUpperCase();
    
    // Check if already in list
    if (localHoldings.some((h) => h.ticker.toUpperCase() === uppercaseTicker)) {
      setSearchQuery("");
      setSearchResults([]);
      return;
    }

    // Instead of adding immediately, open the popup
    setPendingAdd({
      symbol: uppercaseTicker,
      name: result.name || uppercaseTicker
    });
    setPendingShares("");
    setPendingAvgCost("");
    setPendingCurrency("USD");
    setPendingIsMargin(false);
    
    setSearchQuery("");
    setSearchResults([]);
  };

  const handleConfirmAdd = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!pendingAdd) return;

    const parsedShares = typeof pendingShares === "string" ? parseFloat(pendingShares) : Number(pendingShares);
    const shares = !isNaN(parsedShares) && parsedShares > 0 ? parsedShares : 1;
    const parsedCost = typeof pendingAvgCost === "string" ? parseFloat(pendingAvgCost) : Number(pendingAvgCost);
    const costInput = !isNaN(parsedCost) && parsedCost > 0 ? parsedCost : 1;
    const rate = pendingCurrency === "USD" ? 1 : fxRates[pendingCurrency];
    if (!rate) return;
    const avgCostUSD = costInput * rate;

    setLocalHoldings((prev) => [
      ...prev,
      {
        ticker: pendingAdd.symbol,
        shares: shares,
        avgCost: avgCostUSD > 0 ? avgCostUSD : 1,
        originalCost: costInput > 0 ? costInput : 1,
        inputCurrency: pendingCurrency,
        isMargin: pendingIsMargin,
      },
    ]);

    setPendingAdd(null);
    setPendingShares("");
    setPendingAvgCost("");
    setPendingIsMargin(false);
  };

  const handleSaveAndSubmit = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setSaveSuccess(false);

    try {
      // Reconstruct list - only add CASH if explicitly provided (> 0)
      const finalHoldings: Holding[] = [
        ...localHoldings.map((h) => ({
          ticker: h.ticker.toUpperCase(),
          shares: typeof h.shares === "string" ? parseFloat(h.shares) || 0 : Number(h.shares) || 0,
          avgCost: typeof h.avgCost === "string" ? parseFloat(h.avgCost) || 0 : Number(h.avgCost) || 0,
          isMargin: Boolean(h.isMargin),
        })),
      ];

      if (Number(cashAmount) > 0) {
        finalHoldings.push({
          ticker: "CASH",
          shares: Number(cashAmount),
          avgCost: 1,
          isCash: true,
        });
      }
      if (Number(marginPaidAmount) > 0) {
        finalHoldings.push({
          ticker: "MARGIN_PAID",
          shares: Number(marginPaidAmount),
          avgCost: 1,
          isCash: true,
        });
      }

      await onSave(finalHoldings);
      setSaveSuccess(true);
      setTimeout(() => {
        onClose();
      }, 600);
    } catch (err) {
      console.error("Error saving holdings:", err);
      setIsSaving(false);
    }
  };

  // Margin metrics calculations
  const marginHoldings = localHoldings.filter((h) => h.isMargin);
  const marginCostBasis = marginHoldings.reduce((sum, h) => {
    const s = typeof h.shares === "string" ? parseFloat(h.shares) || 0 : Number(h.shares) || 0;
    const c = typeof h.avgCost === "string" ? parseFloat(h.avgCost) || 0 : Number(h.avgCost) || 0;
    return sum + (s * c);
  }, 0);
  const marginAnnualCost = marginCostBasis * 0.0625;
  const marginMonthlyCost = marginCostBasis * (Math.pow(1 + 0.0625, 1 / 12) - 1);

  return (
    <div className="m-sheet fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-2xl h-[92vh] max-h-[96vh] flex flex-col justify-between overflow-hidden shadow-2xl">
        
        {/* HEADER */}
        <div className="flex items-center justify-between p-5 border-b border-slate-800 bg-slate-905">
          <div>
            <h3 className="text-base font-display font-bold text-white uppercase tracking-wider">
              {language === "EN" ? "Edit Positions & Portfolio" : "Editar Posiciones & Portafolio"}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {language === "EN" 
                ? "Manage your stocks, cash, and margin positions. Margin carries a 6.25% effective annual rate charged monthly." 
                : "Administra tus acciones, efectivo y posiciones con margen. El margen tiene un costo de 6.25% E.A. cobrado mensualmente."}
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1.5 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* BODY (SCROLLABLE) */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          
          {/* SEARCH BOX & UPLOAD */}
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex-1 space-y-2 relative">
              <label className="text-[11px] text-emerald-400 font-bold uppercase tracking-wider block">
                {language === "EN" ? "Add New Asset" : "Agregar Nuevo Activo"}
              </label>
              <div className="relative">
                <Search className="absolute left-3.5 top-3 text-slate-400" size={16} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={language === "EN" ? "e.g. NU, UBER, NKE, AAPL..." : "Ej: NU, UBER, NKE, AAPL..."}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 rounded-xl py-2.5 pl-10 pr-4 text-sm text-white outline-none transition-all font-medium"
                />
                {searching && (
                  <Loader2 className="absolute right-3.5 top-3 text-emerald-500 animate-spin" size={16} />
                )}
              </div>
              
              {/* Dropdown Results */}
              {searchQuery.trim() !== "" && (
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-slate-950 border border-slate-800 rounded-xl overflow-hidden max-h-[260px] overflow-y-auto z-50 shadow-2xl divide-y divide-slate-800">
                  <button
                    onClick={() => handleAddTicker({
                      symbol: searchQuery.toUpperCase().trim(),
                      name: `${searchQuery.toUpperCase().trim()} (${language === "EN" ? "Custom Ticker" : "Ticker personalizado"})`,
                      exchange: "US",
                      type: "EQUITY"
                    })}
                    className="w-full text-left px-4 py-3 hover:bg-emerald-500/10 text-emerald-400 font-semibold border-b border-slate-800 transition-colors flex items-center justify-between text-xs cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <Plus size={14} className="text-emerald-400 animate-pulse" />
                      <span>{language === "EN" ? `Add "${searchQuery.toUpperCase().trim()}" directly` : `Agregar "${searchQuery.toUpperCase().trim()}" directamente`}</span>
                    </div>
                    <span className="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded font-mono font-bold uppercase">
                      {language === "EN" ? "Add" : "Incorporar"}
                    </span>
                  </button>

                  {searchResults.map((res, idx) => (
                    <button
                      key={`${res.symbol}-${idx}`}
                      onClick={() => handleAddTicker(res)}
                      className="w-full text-left px-4 py-3 hover:bg-slate-800 transition-colors flex items-center justify-between text-xs cursor-pointer"
                    >
                      <div>
                        <span className="font-mono font-bold text-white text-sm block">{res.symbol}</span>
                        <span className="text-slate-400 truncate max-w-[280px] block mt-0.5">{res.name}</span>
                      </div>
                      <div className="text-right">
                        <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-semibold uppercase text-[10px]">
                          {res.exchange}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            
            <div className="flex-shrink-0 self-end">
              <input 
                type="file" 
                ref={fileInputRef} 
                onChange={handleImageUpload} 
                accept="image/png,image/jpeg,image/webp,image/gif" 
                className="hidden" 
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isExtracting}
                className="flex items-center gap-2 bg-slate-900 border border-slate-700 hover:border-emerald-500 text-emerald-400 px-4 py-2.5 rounded-xl font-bold text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                title={language === "EN" ? "Import portfolio from a screenshot" : "Importar portafolio de una captura"}
              >
                {isExtracting ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Camera size={16} />
                )}
                <span className="hidden sm:inline">{language === "EN" ? "AI Import" : "Importar (IA)"}</span>
              </button>
            </div>
          </div>
          {importMsg && (
            <p role="status" className="text-xs text-slate-300 leading-relaxed bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5">{importMsg}</p>
          )}
          <div className="hidden">
            <label className="text-[11px] text-emerald-400 font-bold uppercase tracking-wider block">
              {language === "EN" ? "Add New Asset (Search Market)" : "Agregar Nuevo Activo (Buscar en Mercado)"}
            </label>
            <div className="relative">
              <Search className="absolute left-3.5 top-3 text-slate-400" size={16} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={language === "EN" ? "e.g. NU, UBER, NKE, AAPL, Tesla, Microsoft..." : "Ej: NU, UBER, NKE, AAPL, Tesla, Microsoft..."}
                className="w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 rounded-xl py-2.5 pl-10 pr-4 text-sm text-white outline-none transition-all font-medium"
              />
              {searching && (
                <Loader2 className="absolute right-3.5 top-3 text-emerald-500 animate-spin" size={16} />
              )}
            </div>

            {/* Dropdown Results */}
            {searchQuery.trim() !== "" && (
              <div className="absolute left-0 right-0 top-full mt-1.5 bg-slate-950 border border-slate-800 rounded-xl overflow-hidden max-h-[260px] overflow-y-auto z-50 shadow-2xl divide-y divide-slate-800">
                
                {/* Option to add custom ticker directly */}
                <button
                  onClick={() => handleAddTicker({
                    symbol: searchQuery.toUpperCase().trim(),
                    name: `${searchQuery.toUpperCase().trim()} (${language === "EN" ? "Custom Ticker" : "Ticker personalizado"})`,
                    exchange: "US",
                    type: "EQUITY"
                  })}
                  className="w-full text-left px-4 py-3 hover:bg-emerald-500/10 text-emerald-400 font-semibold border-b border-slate-800 transition-colors flex items-center justify-between text-xs cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <Plus size={14} className="text-emerald-400 animate-pulse" />
                    <span>{language === "EN" ? `Add "${searchQuery.toUpperCase().trim()}" directly` : `Agregar "${searchQuery.toUpperCase().trim()}" directamente`}</span>
                  </div>
                  <span className="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded font-mono font-bold uppercase">
                    {language === "EN" ? "Add" : "Incorporar"}
                  </span>
                </button>

                {searchResults.map((res, idx) => (
                  <button
                    key={`${res.symbol}-${idx}`}
                    onClick={() => handleAddTicker(res)}
                    className="w-full text-left px-4 py-3 hover:bg-slate-800 transition-colors flex items-center justify-between text-xs cursor-pointer"
                  >
                    <div>
                      <span className="font-mono font-bold text-white text-sm block">{res.symbol}</span>
                      <span className="text-slate-400 truncate max-w-[280px] block mt-0.5">{res.name}</span>
                    </div>
                    <div className="text-right">
                      <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-semibold uppercase text-[10px]">
                        {res.exchange}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* MARGIN SUMMARY BANNER (IF MARGIN POSITIONS EXIST) */}
          {marginHoldings.length > 0 && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3.5 text-amber-300 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-inner">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400">
                  <Percent size={18} />
                </div>
                <div>
                  <span className="text-xs font-bold text-amber-200 block uppercase tracking-wider">
                    {language === "EN" ? "Margin Leverage Active (6.25% E.A.)" : "Apalancamiento en Margen Activo (6.25% E.A.)"}
                  </span>
                  <span className="text-[11px] text-amber-300/80">
                    {marginHoldings.length} {marginHoldings.length === 1 ? (language === "EN" ? "margin position" : "posición con margen") : (language === "EN" ? "margin positions" : "posiciones con margen")} • {language === "EN" ? "Principal:" : "Costo financiado:"}{" "}
                    <strong className="font-mono text-white">${marginCostBasis.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-3 self-end sm:self-auto text-right">
                <div className="bg-slate-900/80 px-3 py-1.5 rounded-xl border border-amber-500/20">
                  <span className="text-[9px] text-slate-400 uppercase font-semibold block">
                    {language === "EN" ? "Est. Monthly Cost" : "Costo Mensual Est."}
                  </span>
                  <span className="text-xs font-mono font-bold text-amber-400">
                    ~${marginMonthlyCost.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/m
                  </span>
                </div>
                <div className="bg-slate-900/80 px-3 py-1.5 rounded-xl border border-amber-500/20 hidden sm:block">
                  <span className="text-[9px] text-slate-400 uppercase font-semibold block">
                    {language === "EN" ? "Annual Cost (6.25%)" : "Costo Anual (6.25%)"}
                  </span>
                  <span className="text-xs font-mono font-bold text-amber-300">
                    ${marginAnnualCost.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/y
                  </span>
                </div>
              </div>
            </div>
          )}

          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Cash Field */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 md:p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-emerald-500/20 flex items-center justify-center border border-emerald-500/30 flex-shrink-0">
                  <DollarSign className="text-emerald-400" size={20} />
                </div>
                <div>
                  <h3 className="text-white font-bold text-sm">{language === "EN" ? "Cash Balance" : "Efectivo"}</h3>
                  <p className="text-slate-400 text-xs mt-0.5 max-w-sm">
                    {language === "EN" 
                      ? "Enter your total uninvested USD cash balance." 
                      : "Ingresa tu saldo total en efectivo sin invertir (en USD)."}
                  </p>
                </div>
              </div>
              <div className="relative mt-2">
                <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                <input
                  type="text"
                  inputMode="decimal"
                  value={cashAmount === 0 ? "0" : (cashAmount ?? "")}
                  placeholder="0.00"
                  onChange={(e) => {
                    const val = e.target.value.replace(",", ".");
                    if (val === "" || /^[0-9]*\.?[0-9]*$/.test(val)) {
                      setCashAmount(val === "" ? 0 : parseFloat(val));
                    }
                  }}
                  className="w-full bg-[#0a0c14] border border-slate-700 focus:border-emerald-500 rounded-lg pl-8 pr-4 py-2.5 text-sm text-white outline-none font-mono font-semibold"
                />
              </div>
            </div>

            {/* Margin Paid Field */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 md:p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-rose-500/20 flex items-center justify-center border border-rose-500/30 flex-shrink-0">
                  <ShieldAlert className="text-rose-400" size={20} />
                </div>
                <div>
                  <h3 className="text-white font-bold text-sm">{language === "EN" ? "Margin Repaid" : "Margen Pagado"}</h3>
                  <p className="text-slate-400 text-xs mt-0.5 max-w-sm">
                    {language === "EN" 
                      ? "Enter the amount of cash used to pay down margin." 
                      : "Ingresa el monto de efectivo usado para pagar deuda."}
                  </p>
                </div>
              </div>
              <div className="relative mt-2">
                <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                <input
                  type="text"
                  inputMode="decimal"
                  value={marginPaidAmount === 0 ? "0" : (marginPaidAmount ?? "")}
                  placeholder="0.00"
                  onChange={(e) => {
                    const val = e.target.value.replace(",", ".");
                    if (val === "" || /^[0-9]*\.?[0-9]*$/.test(val)) {
                      setMarginPaidAmount(val === "" ? 0 : parseFloat(val));
                    }
                  }}
                  className="w-full bg-[#0a0c14] border border-slate-700 focus:border-rose-500 rounded-lg pl-8 pr-4 py-2.5 text-sm text-white outline-none font-mono font-semibold"
                />
              </div>
            </div>
          </div>

          {/* POSITIONS LIST */}
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2 flex-wrap gap-2">
              <h4 className="text-[11px] text-slate-400 font-bold uppercase tracking-wider">
                {language === "EN" ? "Existing Stock Positions" : "Posiciones de Acciones Existentes"}
              </h4>
              <div className="flex items-center gap-2">
                <button
                  onClick={onClose}
                  disabled={isSaving}
                  className="px-3 py-1 text-slate-400 hover:text-white text-xs font-semibold hover:bg-slate-800 rounded-lg transition-all cursor-pointer disabled:opacity-50"
                >
                  {language === "EN" ? "Cancel" : "Cancelar"}
                </button>
                <button
                  onClick={handleSaveAndSubmit}
                  disabled={isSaving}
                  className={`px-3.5 py-1.5 ${
                    saveSuccess
                      ? "bg-emerald-400 text-slate-950 font-bold"
                      : "bg-emerald-600 hover:bg-emerald-500 text-slate-950 font-bold"
                  } text-xs rounded-lg transition-all shadow-md hover:shadow-emerald-500/10 cursor-pointer flex items-center gap-1.5 disabled:opacity-75`}
                >
                  {isSaving ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>{language === "EN" ? "Saving..." : "Guardando..."}</span>
                    </>
                  ) : saveSuccess ? (
                    <>
                      <Check size={13} className="stroke-[3]" />
                      <span>{language === "EN" ? "Saved!" : "¡Guardado!"}</span>
                    </>
                  ) : (
                    <span>{language === "EN" ? "Save Changes" : "Guardar Cambios"}</span>
                  )}
                </button>
              </div>
            </div>

            {localHoldings.length === 0 ? (
              <p className="text-xs text-slate-500 italic py-4 text-center">
                {language === "EN" ? "No stocks in your portfolio. Search above to add one." : "No tienes acciones en la lista. Busca una arriba para agregarla."}
              </p>
            ) : (
              <div className="bg-slate-950/40 border border-slate-800 rounded-2xl divide-y divide-slate-800/60">
                {localHoldings.map((hold, index) => {
                  const isMarginPos = Boolean(hold.isMargin);

                  return (
                    <div
                      key={`${hold.ticker}-${index}`}
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 px-3.5 transition-colors ${
                        isMarginPos ? "bg-amber-500/5 hover:bg-amber-500/10 border-l-2 border-l-amber-500" : "hover:bg-slate-800/10"
                      }`}
                    >
                      <div className="flex items-center justify-between sm:justify-start gap-2.5 flex-shrink-0 min-w-[120px]">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-display font-bold text-white text-sm tracking-wide block">
                              {hold.ticker}
                            </span>
                            {isMarginPos && (
                              <span 
                                title={language === "EN" ? "Margin Position (6.25% effective annual rate charged monthly)" : "Posición con Margen (6.25% efectivo anual cobrado mensualmente)"}
                                className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-mono font-bold uppercase tracking-wider"
                              >
                                MARGIN
                              </span>
                            )}
                          </div>
                          {(() => {
                            const val = getMktValue(hold);
                            return val > 0 ? (
                              <span className="text-[10px] font-mono text-emerald-400 font-medium block">
                                ${val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            ) : null;
                          })()}
                        </div>

                        {/* Mobile remove button */}
                        <button
                          onClick={() => handleRemoveHolding(index)}
                          className="sm:hidden p-1.5 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 rounded-lg transition-all cursor-pointer"
                          title={language === "EN" ? "Remove position" : "Eliminar posición"}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>

                      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.6fr)_auto] gap-3 flex-1 items-center">
                        {/* Shares */}
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-500 font-bold uppercase whitespace-nowrap">
                            {language === "EN" ? "Qty:" : "Cant:"}
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={hold.shares === 0 ? "0" : (hold.shares ?? "")}
                            placeholder="0"
                            onChange={(e) => {
                              const val = e.target.value.replace(",", ".");
                              if (val === "" || /^[0-9]*\.?[0-9]*$/.test(val)) {
                                handleUpdateField(index, "shares", val);
                              }
                            }}
                            className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500 rounded px-2 py-1 text-xs text-white outline-none font-mono font-semibold"
                          />
                        </div>
                        
                        {/* Avg Cost */}
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-500 font-bold uppercase whitespace-nowrap">
                            {language === "EN" ? "Cost:" : "Costo:"}
                          </span>
                          <div className="flex w-full min-w-0">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={formatCostInput(hold.originalCost ?? hold.avgCost)}
                              placeholder="0.00"
                              onChange={(e) => {
                                const val = e.target.value.replace(",", ".");
                                if (val === "" || /^[0-9]*\.?[0-9]*$/.test(val)) {
                                  handleUpdateField(index, "originalCost", val);
                                }
                              }}
                              className="w-full bg-slate-900 border-y border-l border-slate-800 focus:border-emerald-500 rounded-l px-2 py-1 text-xs text-white outline-none font-mono font-semibold min-w-[84px] text-right tabular-nums"
                            />
                            <select
                              value={hold.inputCurrency || "USD"}
                              onChange={(e) => handleUpdateField(index, "inputCurrency", e.target.value)}
                              className="shrink-0 bg-slate-900 border-y border-r border-slate-800 focus:border-emerald-500 rounded-r px-1 py-1 text-[10px] text-slate-300 outline-none font-bold cursor-pointer"
                            >
                              <option value="USD">USD</option>
                              <option value="EUR" disabled={!fxRates.EUR}>EUR</option>
                              <option value="COP" disabled={!fxRates.COP}>COP</option>
                            </select>
                          </div>
                        </div>

                        {/* Margin Checkbox toggle */}
                        <div className="col-span-2 sm:col-span-1 flex items-center justify-between sm:justify-center bg-slate-900/60 border border-slate-800/80 rounded-lg px-2.5 py-1">
                          <label className="flex items-center gap-2 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={isMarginPos}
                              onChange={() => handleToggleMargin(index)}
                              className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-950 text-amber-500 focus:ring-amber-500/20 cursor-pointer accent-amber-500"
                            />
                            <span className={`text-[11px] font-bold tracking-tight transition-colors ${
                              isMarginPos ? "text-amber-400" : "text-slate-400"
                            }`}>
                              {language === "EN" ? "Margin" : "Margen"}
                            </span>
                          </label>
                        </div>
                      </div>

                      {/* Desktop Trash Button */}
                      <button
                        onClick={() => handleRemoveHolding(index)}
                        className="hidden sm:block p-1.5 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 rounded-lg transition-all cursor-pointer flex-shrink-0"
                        title={language === "EN" ? "Remove position" : "Eliminar posición"}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {localHoldings.length > 0 && (
              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800/80">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSaving}
                  className="px-3.5 py-1.5 text-slate-400 hover:text-white text-xs font-semibold hover:bg-slate-800 rounded-lg transition-all cursor-pointer disabled:opacity-50"
                >
                  {language === "EN" ? "Cancel" : "Cancelar"}
                </button>
                <button
                  type="button"
                  onClick={handleSaveAndSubmit}
                  disabled={isSaving}
                  className={`px-4 py-2 ${
                    saveSuccess
                      ? "bg-emerald-400 text-slate-950 font-bold"
                      : "bg-emerald-600 hover:bg-emerald-500 text-slate-950 font-bold"
                  } text-xs rounded-lg transition-all shadow-md hover:shadow-emerald-500/10 cursor-pointer flex items-center gap-1.5 disabled:opacity-75`}
                >
                  {isSaving ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>{language === "EN" ? "Saving..." : "Guardando..."}</span>
                    </>
                  ) : saveSuccess ? (
                    <>
                      <Check size={13} className="stroke-[3]" />
                      <span>{language === "EN" ? "Saved!" : "¡Guardado!"}</span>
                    </>
                  ) : (
                    <span>{language === "EN" ? "Save Changes" : "Guardar Cambios"}</span>
                  )}
                </button>
              </div>
            )}
          </div>

        </div>
      </div>

      {/* ADD STOCK DETAILS SUB-MODAL POPUP */}
      {pendingAdd && (
        <div className="m-sheet fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center z-[100] p-4">
          <form
            onSubmit={handleConfirmAdd}
            className="bg-slate-900 border border-emerald-500/25 rounded-3xl w-full max-w-sm p-6 shadow-2xl relative overflow-hidden"
          >
            {/* Ambient emerald pulse */}
            <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-emerald-500 to-transparent animate-pulse" />
            
            <h4 className="text-sm font-display font-bold text-white uppercase tracking-wider flex items-center gap-2 mb-2">
              <span className="p-1 bg-emerald-500/10 text-emerald-400 rounded-lg"><Plus size={14} /></span>
              {language === "EN" ? `Configure Asset: ${pendingAdd.symbol}` : `Configurar Activo: ${pendingAdd.symbol}`}
            </h4>
            <p className="text-[11px] text-slate-400 mb-4 leading-relaxed">
              {language === "EN"
                ? <>Enter the number of shares, average cost, and specify if this position is purchased on margin for <strong className="text-emerald-400">{pendingAdd.symbol}</strong>.</>
                : <>Introduce la cantidad de acciones, costo promedio e indica si esta posición es de margen para <strong className="text-emerald-400">{pendingAdd.symbol}</strong>.</>}
            </p>

            <div className="space-y-3.5 mb-5">
              {/* Shares Input */}
              <div className="space-y-1.5">
                <label className="text-[10px] text-slate-400 font-bold uppercase block">
                  {language === "EN" ? "Number of Shares" : "Cantidad de Acciones"}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  placeholder={language === "EN" ? "e.g. 10, 0.92, 25.5" : "Ej: 10, 0.92, 25.5"}
                  value={pendingShares}
                  onChange={(e) => {
                    const val = e.target.value.replace(",", ".");
                    if (val === "" || /^[0-9]*\.?[0-9]*$/.test(val)) {
                      setPendingShares(val);
                    }
                  }}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 rounded-xl py-2 px-3 text-sm text-white font-mono outline-none transition-all"
                />
              </div>

              {/* Avg Cost Input */}
              <div className="space-y-1.5">
                <label className="text-[10px] text-slate-400 font-bold uppercase block">
                  {language === "EN" ? "Average Purchase Price ($)" : "Precio Promedio de Compra ($)"}
                </label>
                <div className="flex w-full">
                  <div className="relative flex-1">
                    <span className="absolute left-3.5 top-2 text-slate-500 font-mono text-sm">$</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      required
                      placeholder={language === "EN" ? "e.g. 115.40" : "Ej: 115.40"}
                      value={pendingAvgCost}
                      onChange={(e) => {
                        const val = e.target.value.replace(",", ".");
                        if (val === "" || /^[0-9]*\.?[0-9]*$/.test(val)) {
                          setPendingAvgCost(val);
                        }
                      }}
                      className="w-full bg-slate-950 border-y border-l border-slate-800 focus:border-emerald-500 rounded-l-xl py-2 pl-7 pr-3 text-sm text-white font-mono outline-none transition-all"
                    />
                  </div>
                  <select
                    value={pendingCurrency}
                    onChange={(e) => setPendingCurrency(e.target.value)}
                    className="bg-slate-900 border-y border-r border-slate-800 focus:border-emerald-500 rounded-r-xl px-2 py-2 text-xs text-slate-300 outline-none font-bold cursor-pointer"
                  >
                    <option value="USD">USD</option>
                    <option value="EUR" disabled={!fxRates.EUR}>EUR</option>
                    <option value="COP" disabled={!fxRates.COP}>COP</option>
                  </select>
                </div>
              </div>

              {/* Margin Checkbox Option */}
              <div className="p-3 bg-slate-950/80 border border-slate-800 rounded-xl space-y-1">
                <label className="flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={pendingIsMargin}
                    onChange={(e) => setPendingIsMargin(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-amber-500 focus:ring-amber-500/20 cursor-pointer accent-amber-500"
                  />
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <span>{language === "EN" ? "Margin Position" : "Posición de Margen"}</span>
                    <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9px] font-mono uppercase font-bold">
                      6.25% E.A.
                    </span>
                  </span>
                </label>
                <p className="text-[10px] text-slate-400 pl-6 leading-tight">
                  {language === "EN"
                    ? "Annual financing cost of 6.25% effective rate charged monthly (~0.51%/mo)."
                    : "Costo de financiamiento de 6.25% efectivo anual cobrado mensualmente (~0.51%/mes)."}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setPendingAdd(null);
                  setPendingShares("");
                  setPendingAvgCost("");
                  setPendingCurrency("USD");
                  setPendingIsMargin(false);
                }}
                className="px-3.5 py-1.5 text-slate-400 hover:text-white text-xs font-semibold hover:bg-slate-800 rounded-xl transition-all cursor-pointer"
              >
                {language === "EN" ? "Cancel" : "Cancelar"}
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-slate-950 text-xs font-bold rounded-xl transition-all shadow-lg hover:shadow-emerald-500/10 cursor-pointer"
              >
                {language === "EN" ? "Add to Portfolio" : "Agregar a Cartera"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
