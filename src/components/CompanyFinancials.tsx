import React, { useState, useEffect } from "react";
import { getFinancials } from "../utils/financialsCache";
import { fxNote } from "../utils/i18nLabels";
import StatementAnalysis from "./financials/StatementAnalysis";
import type { FxInfo } from "../data/localCurrency";
import { Loader2, ChevronLeft, ChevronRight, DollarSign, Activity, Building, LayoutGrid, Table, Coins, Search } from "lucide-react";

interface CompanyFinancialsProps {
  language: "EN" | "ES";
  tickers: string[];
  prefetchedData?: Record<string, { annual: any[]; quarterly: any[] }>;
}

const formatFinancialNumber = (value: number, isRate?: boolean) => {
  if (isRate) return value.toFixed(2);
  const absValue = Math.abs(value);
  if (absValue >= 1e9) {
    return (value / 1e9).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + " bn";
  } else if (absValue >= 1e6) {
    return (value / 1e6).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + " m";
  } else if (absValue >= 1e3) {
    return (value / 1e3).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + " k";
  }
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
};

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
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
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
  const [periodMode, setPeriodMode] = useState<"annual" | "quarterly">("quarterly");
  const [statementType, setStatementType] = useState<"income" | "balance" | "cashflow">("income");
  const [financials, setFinancials] = useState<{ annual: any[]; annualAll?: any[]; quarterly: any[]; quarterlyAll?: any[]; fx?: FxInfo } | null>(null);
  // Tabla: ventana de columnas visibles (0 = las más recientes); las flechas muestran los años anteriores
  const [colOffset, setColOffset] = useState(0);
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

  const activeData = periodMode === "annual" ? financials?.annual : financials?.quarterly;
  // Tabla: todos los ejercicios disponibles (hasta 11 de la SEC), de TABLE_COLS en TABLE_COLS con las flechas
  const TABLE_COLS = 6;
  const tableData =
    (periodMode === "annual" && financials?.annualAll?.length ? financials.annualAll
      : periodMode === "quarterly" && financials?.quarterlyAll?.length ? financials.quarterlyAll
      : activeData) ?? [];
  const maxOffset = Math.max(0, tableData.length - TABLE_COLS);
  const offset = Math.min(colOffset, maxOffset);
  const visibleCols = tableData.slice(offset, offset + TABLE_COLS);
  useEffect(() => setColOffset(0), [selectedTicker, periodMode]);

  const incomeStatementFields: { key: string; label: string; isRate?: boolean }[] = [
    { key: "totalRevenue", label: language === "EN" ? "Total Revenue" : "Ingresos Totales" },
    { key: "costOfRevenue", label: language === "EN" ? "Cost of Revenue" : "Costo de Ingresos" },
    { key: "grossProfit", label: language === "EN" ? "Gross Profit" : "Beneficio Bruto" },
    { key: "operatingExpense", label: language === "EN" ? "Operating Expenses" : "Gastos Operativos" },
    { key: "operatingIncome", label: language === "EN" ? "Operating Income" : "Ingresos Operativos" },
    { key: "netNonOperatingInterestIncomeExpense", label: language === "EN" ? "Net Non-Operating Interest" : "Interés Neto No Operativo" },
    { key: "otherIncomeExpense", label: language === "EN" ? "Other Income/Expense" : "Otros Ingresos/Gastos" },
    { key: "pretaxIncome", label: language === "EN" ? "Pretax Income" : "Ingresos antes de Impuestos" },
    { key: "taxProvision", label: language === "EN" ? "Tax Provision" : "Provisión de Impuestos" },
    { key: "netIncomeCommonStockholders", label: language === "EN" ? "Net Income Common Stockholders" : "Ingreso Neto (Accionistas Comunes)" },
    { key: "dilutedNIAvailtoComStockholders", label: language === "EN" ? "Diluted NI Available to Com Stockholders" : "Ingreso Neto Diluido (Acc. Comunes)" },
    { key: "basicEPS", label: language === "EN" ? "Basic EPS" : "BPA Básico", isRate: true },
    { key: "dilutedEPS", label: language === "EN" ? "Diluted EPS" : "BPA Diluido", isRate: true },
    { key: "basicAverageShares", label: language === "EN" ? "Basic Average Shares" : "Promedio de Acciones Básicas" },
    { key: "dilutedAverageShares", label: language === "EN" ? "Diluted Average Shares" : "Promedio de Acciones Diluidas" },
    { key: "totalOperatingIncomeAsReported", label: language === "EN" ? "Total Operating Income as Reported" : "Ingreso Operativo Total Reportado" },
    { key: "totalExpenses", label: language === "EN" ? "Total Expenses" : "Gastos Totales" },
    { key: "netIncomeFromContinuingAndDiscontinuedOperation", label: language === "EN" ? "Net Income (Cont. & Disc.)" : "Ingreso Neto (Cont. y Disc.)" },
    { key: "normalizedIncome", label: language === "EN" ? "Normalized Income" : "Ingreso Normalizado" },
    { key: "interestIncome", label: language === "EN" ? "Interest Income" : "Ingresos por Intereses" },
    { key: "interestExpense", label: language === "EN" ? "Interest Expense" : "Gastos por Intereses" },
    { key: "netInterestIncome", label: language === "EN" ? "Net Interest Income" : "Ingresos Netos por Intereses" },
    { key: "EBIT", label: "EBIT" },
    { key: "EBITDA", label: "EBITDA" },
    { key: "reconciledCostOfRevenue", label: language === "EN" ? "Reconciled Cost of Revenue" : "Costo de Ingresos Reconciliado" },
    { key: "reconciledDepreciation", label: language === "EN" ? "Reconciled Depreciation" : "Depreciación Reconciliada" },
    { key: "netIncomeIncludingNoncontrollingInterests", label: language === "EN" ? "Net Inc. Incl. Noncontrolling" : "Ingreso Neto (Incl. Minoritarios)" },
    { key: "totalUnusualItemsExcludingGoodwill", label: language === "EN" ? "Total Unusual Items (Excl. Goodwill)" : "Total Partidas Inusuales (Exc. FdC)" },
    { key: "totalUnusualItems", label: language === "EN" ? "Total Unusual Items" : "Total Partidas Inusuales" },
    { key: "normalizedEBITDA", label: language === "EN" ? "Normalized EBITDA" : "EBITDA Normalizado" },
    { key: "taxRateForCalcs", label: language === "EN" ? "Tax Rate for Calculations" : "Tasa de Impuesto para Cálculos", isRate: true },
    { key: "taxEffectOfUnusualItems", label: language === "EN" ? "Tax Effect of Unusual Items" : "Efecto Fiscal de Partidas Inusuales" },
  ];

  const balanceSheetFields: { key: string; label: string; isRate?: boolean }[] = [
    { key: "totalAssets", label: language === "EN" ? "Total Assets" : "Activos Totales" },
    { key: "currentAssets", label: language === "EN" ? "Current Assets" : "Activos Corrientes" },
    { key: "cashAndCashEquivalents", label: language === "EN" ? "Cash & Equivalents" : "Efectivo y Equivalentes" },
    { key: "inventory", label: language === "EN" ? "Inventory" : "Inventario" },
    { key: "accountsReceivable", label: language === "EN" ? "Accounts Receivable" : "Cuentas por Cobrar" },
    { key: "netTangibleAssets", label: language === "EN" ? "Net Tangible Assets" : "Activos Tangibles Netos" },
    { key: "totalLiabilitiesNetMinorityInterest", label: language === "EN" ? "Total Liabilities" : "Pasivos Totales" },
    { key: "currentLiabilities", label: language === "EN" ? "Current Liabilities" : "Pasivos Corrientes" },
    { key: "accountsPayable", label: language === "EN" ? "Accounts Payable" : "Cuentas por Pagar" },
    { key: "totalDebt", label: language === "EN" ? "Total Debt" : "Deuda Total" },
    { key: "netDebt", label: language === "EN" ? "Net Debt" : "Deuda Neta" },
    { key: "stockholdersEquity", label: language === "EN" ? "Stockholders Equity" : "Patrimonio de Accionistas" },
    { key: "workingCapital", label: language === "EN" ? "Working Capital" : "Capital de Trabajo" },
    { key: "investedCapital", label: language === "EN" ? "Invested Capital" : "Capital Invertido" },
    { key: "tangibleBookValue", label: language === "EN" ? "Tangible Book Value" : "Valor Contable Tangible" },
    { key: "ordinarySharesNumber", label: language === "EN" ? "Ordinary Shares Number" : "Número de Acciones Ordinarias" },
    { key: "shareIssued", label: language === "EN" ? "Shares Issued" : "Acciones Emitidas" },
  ];

  const cashFlowFields: { key: string; label: string; isRate?: boolean }[] = [
    { key: "netIncomeFromContinuingOperations", label: language === "EN" ? "Net Income from Continuing Ops" : "Ingreso Neto de Op. Continuas" },
    { key: "depreciationAndAmortization", label: language === "EN" ? "Depreciation & Amortization" : "Depreciación y Amortización" },
    { key: "changeInWorkingCapital", label: language === "EN" ? "Change in Working Capital" : "Cambio en Capital de Trabajo" },
    { key: "changeInReceivables", label: language === "EN" ? "Change in Receivables" : "Cambio en Cuentas por Cobrar" },
    { key: "changeInInventory", label: language === "EN" ? "Change in Inventory" : "Cambio en Inventario" },
    { key: "changeInPayable", label: language === "EN" ? "Change in Payables" : "Cambio en Cuentas por Pagar" },
    { key: "operatingCashFlow", label: language === "EN" ? "Operating Cash Flow" : "Flujo de Caja Operativo" },
    { key: "capitalExpenditure", label: language === "EN" ? "Capital Expenditure" : "Gastos de Capital (CapEx)" },
    { key: "netOtherInvestingChanges", label: language === "EN" ? "Net Other Investing Changes" : "Otros Cambios de Inversión" },
    { key: "investingCashFlow", label: language === "EN" ? "Investing Cash Flow" : "Flujo de Caja de Inversión" },
    { key: "issuanceOfDebt", label: language === "EN" ? "Issuance of Debt" : "Emisión de Deuda" },
    { key: "repaymentOfDebt", label: language === "EN" ? "Repayment of Debt" : "Pago de Deuda" },
    { key: "repurchaseOfCapitalStock", label: language === "EN" ? "Stock Repurchase" : "Recompra de Acciones" },
    { key: "cashDividendsPaid", label: language === "EN" ? "Dividends Paid" : "Dividendos Pagados" },
    { key: "financingCashFlow", label: language === "EN" ? "Financing Cash Flow" : "Flujo de Caja de Financiación" },
    { key: "endCashPosition", label: language === "EN" ? "End Cash Position" : "Posición Final de Efectivo" },
    { key: "freeCashFlow", label: language === "EN" ? "Free Cash Flow" : "Flujo de Caja Libre" },
  ];

  const activeFields = 
    statementType === "income" ? incomeStatementFields :
    statementType === "balance" ? balanceSheetFields : cashFlowFields;

  // Cifras llevadas al negocio de hoy tras separarse de una parte (normalize.ts, samePerimeter)
  const isEstimated = (col: any, key: string) => Array.isArray(col?.estimated) && (col.estimated.includes(key)
    || (key === "grossProfit" && col.estimated.includes("costOfRevenue"))
    || ((key === "EBIT" || key === "EBITDA") && col.estimated.includes("operatingIncome"))
    || (key === "freeCashFlow" && (col.estimated.includes("operatingCashFlow") || col.estimated.includes("capitalExpenditure"))));
  const showEstimatedNote = visibleCols.some((col) => activeFields.some((f) => isEstimated(col, f.key)));

  const keyIncomeFields = [
    { key: "totalRevenue", label: language === "EN" ? "Total Revenue" : "Ingresos Totales" },
    { key: "grossProfit", label: language === "EN" ? "Gross Profit" : "Beneficio Bruto" },
    { key: "operatingIncome", label: language === "EN" ? "Operating Income" : "Ingreso Operativo" },
    { key: "netIncomeCommonStockholders", label: language === "EN" ? "Net Income" : "Ingreso Neto" },
    { key: "basicEPS", label: language === "EN" ? "Basic EPS" : "BPA Básico", isRate: true },
    { key: "EBITDA", label: "EBITDA" },
  ];

  const keyBalanceFields = [
    { key: "totalAssets", label: language === "EN" ? "Total Assets" : "Activos Totales" },
    { key: "totalLiabilitiesNetMinorityInterest", label: language === "EN" ? "Total Liabilities" : "Pasivos Totales" },
    { key: "stockholdersEquity", label: language === "EN" ? "Stockholders Equity" : "Patrimonio de Accionistas" },
    { key: "cashAndCashEquivalents", label: language === "EN" ? "Cash & Equivalents" : "Efectivo y Equivalentes" },
    { key: "totalDebt", label: language === "EN" ? "Total Debt" : "Deuda Total" },
    { key: "workingCapital", label: language === "EN" ? "Working Capital" : "Capital de Trabajo" },
  ];

  const keyCashFlowFields = [
    { key: "operatingCashFlow", label: language === "EN" ? "Operating Cash Flow" : "Flujo de Caja Operativo" },
    { key: "capitalExpenditure", label: language === "EN" ? "Capital Expenditure" : "Gastos de Capital (CapEx)" },
    { key: "investingCashFlow", label: language === "EN" ? "Investing Cash Flow" : "Flujo de Inversión" },
    { key: "financingCashFlow", label: language === "EN" ? "Financing Cash Flow" : "Flujo de Financiación" },
    { key: "cashDividendsPaid", label: language === "EN" ? "Dividends Paid" : "Dividendos Pagados" },
    { key: "freeCashFlow", label: language === "EN" ? "Free Cash Flow" : "Flujo de Caja Libre" },
  ];

  const getFieldValue = (col: any, key: string): number | undefined | null => {
    if (!col) return undefined;
    if (col[key] !== undefined && col[key] !== null) return col[key];
    if (key === "freeCashFlow") {
      const ocf = col.operatingCashFlow;
      const capex = col.capitalExpenditure;
      if (typeof ocf === "number") {
        if (typeof capex === "number") {
          return capex < 0 ? ocf + capex : ocf - capex;
        }
        return ocf;
      }
    }
    return undefined;
  };

  const formatDate = (dateStr: string) => {
    if (!dateStr) return "";
    const date = new Date(dateStr);
    return new Intl.DateTimeFormat(language === "ES" ? "es-ES" : "en-US", {
      month: "short",
      year: "numeric"
    }).format(date);
  };

  const latestPeriodLabel = activeData && activeData[0]?.date ? formatDate(activeData[0].date) : "";

  const renderCardMetricRow = (field: { key: string; label: string; isRate?: boolean }) => {
    if (!activeData || activeData.length === 0) return null;

    const latestVal = getFieldValue(activeData[0], field.key);
    const priorVal = getFieldValue(activeData[1], field.key);

    let yoyChange: number | null = null;
    if (
      latestVal !== undefined && latestVal !== null &&
      priorVal !== undefined && priorVal !== null &&
      priorVal !== 0 &&
      (!field.isRate || field.key === 'basicEPS' || field.key === 'dilutedEPS')
    ) {
      yoyChange = ((latestVal - priorVal) / Math.abs(priorVal)) * 100;
    }

    const validCols = activeData
      .map((col, idx) => ({ col, val: getFieldValue(col, field.key), idx }))
      .filter(item => typeof item.val === "number" && !isNaN(item.val as number));

    let cagr: number | null = null;
    if (validCols.length >= 2 && (!field.isRate || field.key === 'basicEPS' || field.key === 'dilutedEPS')) {
      const latestItem = validCols[0];

      // CAGR / CQGR calculation over all available periods
      if (latestItem.val > 0) {
        const oldestPositive = [...validCols].reverse().find(item => item.val > 0 && item.idx > latestItem.idx);
        if (oldestPositive) {
          const n = oldestPositive.idx - latestItem.idx;
          if (n > 0) {
            cagr = (Math.pow(latestItem.val / oldestPositive.val, 1 / n) - 1) * 100;
          }
        }
      }
    }

    return (
      <div key={field.key} className="flex items-center justify-between py-2.5 px-3 border-b border-theme-border/40 last:border-0 hover:bg-theme-card-hover transition-colors rounded-lg">
        <div className="flex flex-col">
          <span className="text-xs font-medium text-theme-text">{field.label}</span>
          <div className="flex items-center gap-2 mt-0.5 text-[10px] font-mono">
            {cagr !== null && (
              <span className="text-sky-500 dark:text-sky-400 font-semibold">
                CAGR: {cagr > 0 ? "+" : ""}{cagr.toFixed(1)}%
              </span>
            )}
          </div>
        </div>
        <div className="text-right font-mono font-bold text-sm text-theme-text-bright">
          {latestVal !== undefined && latestVal !== null
            ? formatFinancialNumber(latestVal, field.isRate)
            : "—"}
        </div>
      </div>
    );
  };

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

          {/* View Mode Toggle (Cards vs Table) - solo en Estados financieros */}
          {statements && (
            <div data-toggle className="flex bg-theme-sidebar p-1 rounded-xl border border-theme-border/70 text-[11px] font-bold">
              <button aria-pressed={!!(viewMode === "cards")}
                onClick={() => setViewMode("cards")}
                className={`px-3 py-1.5 rounded-lg transition-all duration-150 cursor-pointer flex items-center gap-1.5 ${
                  viewMode === "cards" ? "bg-theme-card text-theme-text-bright shadow-sm border border-theme-border/40" : "text-theme-text-muted hover:text-theme-text"
                }`}
              >
                <LayoutGrid size={13} />
                {language === "EN" ? "Cards" : "Tarjetas"}
              </button>
              <button aria-pressed={!!(viewMode === "table")}
                onClick={() => setViewMode("table")}
                className={`px-3 py-1.5 rounded-lg transition-all duration-150 cursor-pointer flex items-center gap-1.5 ${
                  viewMode === "table" ? "bg-theme-card text-theme-text-bright shadow-sm border border-theme-border/40" : "text-theme-text-muted hover:text-theme-text"
                }`}
              >
                <Table size={13} />
                {language === "EN" ? "Table" : "Tabla"}
              </button>
            </div>
          )}

          {/* Años anteriores: ventana de columnas de la tabla (las más antiguas, a la derecha) */}
          {statements && viewMode === "table" && tableData.length > TABLE_COLS && (
            <div data-toggle className="flex items-center bg-theme-sidebar p-1 rounded-xl border border-theme-border/70 text-[11px] font-bold">
              <button
                onClick={() => setColOffset(Math.max(0, offset - 1))}
                disabled={offset === 0}
                title={language === "EN" ? "More recent" : "Más recientes"}
                aria-label={language === "EN" ? "More recent periods" : "Periodos más recientes"}
                className="p-1.5 rounded-lg text-theme-text-muted hover:text-theme-text-bright hover:bg-theme-card cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="px-2 font-mono text-theme-text whitespace-nowrap">
                {formatDate(visibleCols[0]?.date)} – {formatDate(visibleCols[visibleCols.length - 1]?.date)}
              </span>
              <button
                onClick={() => setColOffset(Math.min(maxOffset, offset + 1))}
                disabled={offset >= maxOffset}
                title={language === "EN" ? "Earlier years" : "Años anteriores"}
                aria-label={language === "EN" ? "Earlier periods" : "Periodos anteriores"}
                className="p-1.5 rounded-lg text-theme-text-muted hover:text-theme-text-bright hover:bg-theme-card cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}

          {/* Period Toggle */}
          {statements && <div data-toggle className="flex bg-theme-sidebar p-1 rounded-xl border border-theme-border/70 text-[11px] font-bold">
            <button aria-pressed={!!(periodMode === "annual")}
              onClick={() => setPeriodMode("annual")}
              className={`px-3 py-1.5 rounded-lg transition-all duration-150 cursor-pointer flex items-center gap-1.5 ${
                periodMode === "annual" ? "bg-theme-card text-theme-text-bright shadow-sm border border-theme-border/40" : "text-theme-text-muted hover:text-theme-text"
              }`}
            >
              {language === "EN" ? "Annual" : "Anual"}
            </button>
            <button aria-pressed={!!(periodMode === "quarterly")}
              onClick={() => setPeriodMode("quarterly")}
              className={`px-3 py-1.5 rounded-lg transition-all duration-150 cursor-pointer flex items-center gap-1.5 ${
                periodMode === "quarterly" ? "bg-theme-card text-theme-text-bright shadow-sm border border-theme-border/40" : "text-theme-text-muted hover:text-theme-text"
              }`}
            >
              {language === "EN" ? "Quarterly" : "Trimestral"}
            </button>
          </div>}
        </div>
      </div>

      {!statements ? (
        loading || (!financials && !error) ? (
          <div className="dv dv-skel" aria-busy="true"><i /><i /></div>
        ) : error ? (
          <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{language === "EN" ? "The accounts couldn't be loaded. Try again in a moment." : "No se han podido cargar las cuentas. Inténtalo de nuevo en un momento."}</p>
        ) : (
          <StatementAnalysis ticker={selectedTicker} financials={financials} language={language} onStatements={() => setSection("statements")} />
        )
      ) : (<>

      {/* View Mode: Cards */}
      {viewMode === "cards" ? (
        <div className="relative min-h-[300px]">
          {loading ? (
            <div className="absolute inset-0 flex items-center justify-center bg-theme-card/80 z-10 backdrop-blur-sm rounded-xl">
              <Loader2 className="animate-spin text-emerald-500" size={32} />
            </div>
          ) : error ? (
            <div className="flex items-center justify-center p-6 text-center">
              <p className="text-rose-500 dark:text-rose-400 bg-rose-500/10 border border-rose-500/20 px-6 py-4 rounded-xl max-w-lg">
                {error}
              </p>
            </div>
          ) : !activeData || activeData.length === 0 ? (
            <div className="flex items-center justify-center p-12">
              <p className="text-theme-text-muted font-mono text-sm">
                {language === "EN" ? "No financial data available for this ticker." : "No hay datos financieros para este ticker."}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              
              {/* Card 1: Income Statement */}
              <div className="bg-theme-card border border-theme-border/80 hover:border-emerald-500/30 transition-all rounded-xl p-5 flex flex-col gap-3 shadow-md">
                <div className="flex items-center justify-between border-b border-theme-border/80 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 bg-emerald-500/10 border border-emerald-500/20 rounded-lg text-emerald-600 dark:text-emerald-400">
                      <DollarSign size={18} />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-theme-text-bright uppercase tracking-wider">
                        {language === "EN" ? "Income Statement" : "Estado de Resultados"}
                      </h3>
                      <span className="text-[10px] text-theme-text-muted font-mono">{selectedTicker}</span>
                    </div>
                  </div>
                  {latestPeriodLabel && (
                    <span className="text-[10px] font-mono font-bold bg-theme-sidebar text-theme-text px-2 py-0.5 rounded-full border border-theme-border">
                      {latestPeriodLabel}
                    </span>
                  )}
                </div>

                <div className="flex flex-col divide-y divide-theme-border/30">
                  {keyIncomeFields.map(field => renderCardMetricRow(field))}
                </div>
              </div>

              {/* Card 2: Balance Sheet */}
              <div className="bg-theme-card border border-theme-border/80 hover:border-blue-500/30 transition-all rounded-xl p-5 flex flex-col gap-3 shadow-md">
                <div className="flex items-center justify-between border-b border-theme-border/80 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 bg-blue-500/10 border border-blue-500/20 rounded-lg text-blue-600 dark:text-blue-400">
                      <Building size={18} />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-theme-text-bright uppercase tracking-wider">
                        {language === "EN" ? "Balance Sheet" : "Balance General"}
                      </h3>
                      <span className="text-[10px] text-theme-text-muted font-mono">{selectedTicker}</span>
                    </div>
                  </div>
                  {latestPeriodLabel && (
                    <span className="text-[10px] font-mono font-bold bg-theme-sidebar text-theme-text px-2 py-0.5 rounded-full border border-theme-border">
                      {latestPeriodLabel}
                    </span>
                  )}
                </div>

                <div className="flex flex-col divide-y divide-theme-border/30">
                  {keyBalanceFields.map(field => renderCardMetricRow(field))}
                </div>
              </div>

              {/* Card 3: Cash Flow */}
              <div className="bg-theme-card border border-theme-border/80 hover:border-purple-500/30 transition-all rounded-xl p-5 flex flex-col gap-3 shadow-md">
                <div className="flex items-center justify-between border-b border-theme-border/80 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 bg-purple-500/10 border border-purple-500/20 rounded-lg text-purple-600 dark:text-purple-400">
                      <Coins size={18} />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-theme-text-bright uppercase tracking-wider">
                        {language === "EN" ? "Cash Flow" : "Flujo de Caja"}
                      </h3>
                      <span className="text-[10px] text-theme-text-muted font-mono">{selectedTicker}</span>
                    </div>
                  </div>
                  {latestPeriodLabel && (
                    <span className="text-[10px] font-mono font-bold bg-theme-sidebar text-theme-text px-2 py-0.5 rounded-full border border-theme-border">
                      {latestPeriodLabel}
                    </span>
                  )}
                </div>

                <div className="flex flex-col divide-y divide-theme-border/30">
                  {keyCashFlowFields.map(field => renderCardMetricRow(field))}
                </div>
              </div>

            </div>
          )}
        </div>
      ) : (
        /* View Mode: Table */
        <>
          {/* Statement Tabs */}
          <div className="flex items-center gap-2 border-b border-theme-border pb-px">
            <button
              onClick={() => setStatementType("income")}
              className={`px-4 py-2 text-sm font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer ${
                statementType === "income" 
                  ? "border-emerald-500 text-emerald-600 dark:text-emerald-400" 
                  : "border-transparent text-theme-text-muted hover:text-theme-text"
              }`}
            >
              {language === "EN" ? "Income Statement" : "Estado de Resultados"}
            </button>
            <button
              onClick={() => setStatementType("balance")}
              className={`px-4 py-2 text-sm font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer ${
                statementType === "balance" 
                  ? "border-emerald-500 text-emerald-600 dark:text-emerald-400" 
                  : "border-transparent text-theme-text-muted hover:text-theme-text"
              }`}
            >
              {language === "EN" ? "Balance Sheet" : "Balance General"}
            </button>
            <button
              onClick={() => setStatementType("cashflow")}
              className={`px-4 py-2 text-sm font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer ${
                statementType === "cashflow" 
                  ? "border-emerald-500 text-emerald-600 dark:text-emerald-400" 
                  : "border-transparent text-theme-text-muted hover:text-theme-text"
              }`}
            >
              {language === "EN" ? "Cash Flow" : "Flujo de Caja"}
            </button>
          </div>

          {/* Data Table */}
          <div className="bg-theme-card border border-theme-border rounded-xl p-4 shadow-md overflow-hidden relative min-h-[300px]">
            {loading ? (
              <div className="absolute inset-0 flex items-center justify-center bg-theme-card/80 z-10 backdrop-blur-sm rounded-xl">
                <Loader2 className="animate-spin text-emerald-500" size={32} />
              </div>
            ) : error ? (
              <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
                <p className="text-rose-500 dark:text-rose-400 bg-rose-500/10 border border-rose-500/20 px-6 py-4 rounded-xl max-w-lg">
                  {error}
                </p>
              </div>
            ) : !activeData || activeData.length === 0 ? (
              <div className="absolute inset-0 flex items-center justify-center">
                <p className="text-slate-500 font-mono text-sm">
                  {language === "EN" ? "No financial data available for this ticker." : "No hay datos financieros para este ticker."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[700px]">
                  <thead>
                    <tr className="border-b border-theme-border text-theme-text-muted text-[10px] md:text-xs font-semibold uppercase tracking-wider">
                      <th className="py-3 px-2 w-1/3">
                        {language === "EN" ? "Breakdown" : "Desglose"}
                      </th>
                      <th className="py-3 px-2 text-right text-sky-600 dark:text-sky-400 font-bold">
                        CAGR
                      </th>
                      {visibleCols.map((col, idx) => (
                        <th key={idx} className="py-3 px-2 text-right">
                          {formatDate(col.date)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-theme-border/50">
                    {activeFields.map((field, i) => {
                      // CAGR sobre las columnas visibles
                      const validCols = visibleCols
                        .map((col, idx) => ({ val: getFieldValue(col, field.key), idx }))
                        .filter(item => typeof item.val === "number" && !isNaN(item.val as number));

                      let rowCagr: number | null = null;
                      if (
                        validCols.length >= 2 &&
                        (!field.isRate || field.key === 'basicEPS' || field.key === 'dilutedEPS')
                      ) {
                        const latestItem = validCols[0];

                        // CAGR / CQGR calculation over all available periods
                        if (latestItem.val > 0) {
                          const oldestPositive = [...validCols].reverse().find(item => item.val > 0 && item.idx > latestItem.idx);
                          if (oldestPositive) {
                            const n = oldestPositive.idx - latestItem.idx;
                            if (n > 0) {
                              rowCagr = (Math.pow(latestItem.val / oldestPositive.val, 1 / n) - 1) * 100;
                            }
                          }
                        }
                      }

                      return (
                        <tr key={field.key} className="hover:bg-theme-card-hover transition-colors group">
                          <td className="py-2.5 px-2 text-theme-text text-xs md:text-sm font-medium">
                            {field.label}
                          </td>
                          <td className="py-2.5 px-2 text-right align-top">
                            <span className={`text-xs md:text-sm font-mono font-bold ${rowCagr !== null ? (rowCagr > 0 ? "text-sky-600 dark:text-sky-400" : rowCagr < 0 ? "text-rose-600 dark:text-rose-400" : "text-theme-text-muted") : "text-theme-text-muted/40"}`}>
                              {rowCagr !== null ? `${rowCagr > 0 ? "+" : ""}${rowCagr.toFixed(1)}%` : "—"}
                            </span>
                          </td>
                          {visibleCols.map((col, idx) => {
                            const val = getFieldValue(col, field.key);
                            // Variación frente al periodo anterior, aunque esté fuera de la ventana
                            const priorVal = getFieldValue(tableData[offset + idx + 1], field.key);
                            let pctChange = null;
                            if (val !== undefined && val !== null && priorVal !== undefined && priorVal !== null && priorVal !== 0 && (!field.isRate || field.key === 'basicEPS' || field.key === 'dilutedEPS')) {
                               pctChange = ((val - priorVal) / Math.abs(priorVal)) * 100;
                            }

                            return (
                              <td key={idx} className="py-2.5 px-2 text-right align-top">
                                <div className="flex flex-col items-end justify-center">
                                  <span className="text-xs md:text-sm font-mono text-theme-text-muted group-hover:text-theme-text-bright">
                                    {val !== undefined && val !== null 
                                      ? `${isEstimated(col, field.key) ? "≈ " : ""}${formatFinancialNumber(val, field.isRate)}`
                                      : "—"}
                                  </span>
                                  {pctChange !== null && (
                                    <span className={`text-[10px] font-mono leading-none mt-1 ${pctChange > 0 ? "text-emerald-600 dark:text-emerald-400" : pctChange < 0 ? "text-rose-600 dark:text-rose-400" : "text-theme-text-muted"}`}>
                                      {pctChange > 0 ? "+" : ""}{pctChange.toFixed(1)}%
                                    </span>
                                  )}
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {showEstimatedNote && (
                  <p className="pt-3 px-2 text-xs text-theme-text-muted leading-relaxed">
                    {language === "EN"
                      ? "≈ The company has separated from part of its business and hasn't republished this quarter without it yet. The figure is taken to today's business using what it has restated so far."
                      : "≈ La empresa se ha separado de parte de su negocio y aún no ha vuelto a publicar este trimestre sin ella. La cifra está llevada al negocio de hoy con lo que ya ha rehecho."}
                  </p>
                )}
              </div>
            )}
          </div>
        </>
      )}

      </>)}

      {financials?.fx && !loading && (
        <p className="pt-4 text-xs text-theme-text-muted leading-relaxed">{fxNote(financials.fx, selectedTicker, language === "ES")}</p>
      )}
    </div>
  );
}
