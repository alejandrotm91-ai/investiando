import React, { useEffect, useMemo, useState } from "react";
import { Layers, Info, ChevronDown, ChevronUp, Globe2, PieChart, Gauge, Shapes } from "lucide-react";
import { CompanyLogo, getTickerSubsector } from "./HoldingsTable";
import { fetchEtf, type EtfData, type EtfHolding } from "../utils/etf";

// "Qué hay dentro" de un ETF o fondo (Stock Explorer → Fundamental). Datos de /api/etf/:ticker
// (src/worker/etf.ts): cartera completa del último informe N-PORT de la SEC, datos del fondo de Yahoo
// y métricas "mirando a través" calculadas con las de cada empresa (estados de la SEC + Yahoo).

const SECTOR_ES: Record<string, string> = {
  Technology: "Tecnología",
  Financials: "Financiero",
  "Consumer Discretionary": "Consumo discrecional",
  "Communication Services": "Comunicaciones",
  Healthcare: "Salud",
  Industrials: "Industria",
  "Consumer Staples": "Consumo básico",
  Energy: "Energía",
  Utilities: "Servicios públicos",
  "Real Estate": "Inmobiliario",
  Materials: "Materiales",
  Other: "Otros / sin clasificar",
};

const COUNTRY: Record<string, [string, string]> = {
  US: ["United States", "Estados Unidos"], TW: ["Taiwan", "Taiwán"], NL: ["Netherlands", "Países Bajos"], KR: ["South Korea", "Corea del Sur"],
  IE: ["Ireland", "Irlanda"], CA: ["Canada", "Canadá"], GB: ["United Kingdom", "Reino Unido"], JP: ["Japan", "Japón"], CN: ["China", "China"],
  DE: ["Germany", "Alemania"], FR: ["France", "Francia"], CH: ["Switzerland", "Suiza"], IL: ["Israel", "Israel"], BM: ["Bermuda", "Bermudas"],
  JE: ["Jersey", "Jersey"], LU: ["Luxembourg", "Luxemburgo"], SG: ["Singapore", "Singapur"], UY: ["Uruguay", "Uruguay"], AR: ["Argentina", "Argentina"],
  BR: ["Brazil", "Brasil"], IN: ["India", "India"], AU: ["Australia", "Australia"], DK: ["Denmark", "Dinamarca"], SE: ["Sweden", "Suecia"],
  ES: ["Spain", "España"], IT: ["Italy", "Italia"], HK: ["Hong Kong", "Hong Kong"], MX: ["Mexico", "México"], KY: ["Cayman Islands", "Islas Caimán"],
};

const fmt = (v: number | null | undefined, d = 1, suffix = "") => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(d)}${suffix}`);
const money = (v: number | null | undefined) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  if (v >= 1e12) return `$${(v / 1e12).toFixed(2)}T`;
  if (v >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(0)}M`;
  return `$${v.toFixed(0)}`;
};
const dateEs = (iso: string | null | undefined, isES: boolean) => {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString(isES ? "es-ES" : "en-US", { day: "numeric", month: "short", year: "numeric" });
};

function Tile({ label, value, sub, hint }: { label: string; value: string; sub?: string; hint?: string }) {
  return (
    <div className="bg-theme-input border border-theme-border rounded-xl p-3 min-w-0" title={hint}>
      <div className="text-[10.5px] uppercase tracking-wider font-bold text-theme-text-muted truncate">{label}</div>
      <div className="font-mono font-bold text-lg text-theme-text-bright mt-0.5">{value}</div>
      {sub && <div className="text-[10.5px] text-theme-text-muted mt-0.5 leading-snug">{sub}</div>}
    </div>
  );
}

function Bars({ rows, max }: { rows: { label: string; pct: number }[]; max?: number }) {
  const top = max ?? Math.max(...rows.map((r) => r.pct), 1);
  return (
    <div className="space-y-1.5">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[minmax(0,9rem)_1fr_3.2rem] items-center gap-2 text-xs">
          <span className="text-theme-text-muted truncate" title={r.label}>{r.label}</span>
          <div className="h-2.5 rounded-full bg-theme-border/40 overflow-hidden">
            <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.max(1.5, (r.pct / top) * 100)}%` }} />
          </div>
          <span className="font-mono text-right text-theme-text-bright">{r.pct.toFixed(1)}%</span>
        </div>
      ))}
    </div>
  );
}

const scoreColor = (s: number | null | undefined) =>
  s === null || s === undefined ? "text-theme-text-muted" : s >= 60 ? "text-emerald-400" : s >= 45 ? "text-amber-400" : "text-rose-400";

interface Props {
  ticker: string;
  language: "EN" | "ES";
  onSelectTicker?: (t: string) => void;
  /** No mostrar "Cargando…" (cuando aún no se sabe si el valor es un fondo). */
  quiet?: boolean;
}

export default function EtfInside({ ticker, language, onSelectTicker, quiet }: Props) {
  const isES = language === "ES";
  const [data, setData] = useState<EtfData | null | undefined>(undefined);
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let live = true;
    setData(undefined);
    setShowAll(false);
    setExpanded(false);
    fetchEtf(ticker).then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, [ticker]);

  const holdings = useMemo<EtfHolding[]>(() => {
    if (!data?.isFund) return [];
    if (data.nport?.holdings?.length) return data.nport.holdings.filter((h) => h.type === "EC" || h.type === null);
    return (data.yahoo?.top ?? []).map((h) => ({ name: h.name, ticker: h.symbol, pct: h.pct, value: null, type: "EC", country: null }));
  }, [data]);

  // Subsectores: clasificación de cada empresa (la misma que Holdings; industria de Yahoo si se conoce).
  const subsectors = useMemo(() => {
    const m = new Map<string, number>();
    let unclassified = 0;
    for (const h of holdings) {
      const pct = h.pct ?? 0;
      const sub = h.ticker ? getTickerSubsector(h.ticker, false, language) : "";
      if (!sub || /^(General|Other|Otros)$/i.test(sub)) unclassified += pct;
      else m.set(sub, (m.get(sub) ?? 0) + pct);
    }
    const all = [...m.entries()].map(([label, pct]) => ({ label, pct })).sort((a, b) => b.pct - a.pct);
    return { rows: all.slice(0, 12), more: Math.max(0, all.length - 12), unclassified };
  }, [holdings, language]);

  if (data === undefined) {
    if (quiet) return null;
    return (
      <div className="bg-theme-card border border-theme-border p-6 rounded-2xl shadow-md text-xs text-theme-text-muted">
        {isES ? "Cargando la cartera del fondo…" : "Loading the fund's holdings…"}
      </div>
    );
  }
  if (!data || !data.isFund) return null;

  const p = data.profile;
  const lt = data.lookThrough;
  const n = data.nport;
  const top10 = holdings.slice(0, 10).reduce((s, h) => s + (h.pct ?? 0), 0);
  const sectors = (data.yahoo?.sectors?.length ? data.yahoo.sectors : lt?.sectors ?? []).filter((s) => s.pct >= 0.1);
  const sectorSource = data.yahoo?.sectors?.length ? "Yahoo Finance" : isES ? "clasificación de cada posición" : "each holding's classification";
  const visible = showAll ? holdings : holdings.slice(0, 15);
  const fullList = data.lookThrough?.source === "nport";
  const top5 = holdings.slice(0, 5);
  const top5Pct = top5.reduce((s, h) => s + (h.pct ?? 0), 0);

  return (
    <section className="bg-theme-card border border-theme-border p-6 rounded-2xl shadow-md space-y-5">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers size={18} className="text-emerald-400" />
          <h4 className="font-bold text-sm text-theme-text-bright uppercase tracking-wider">
            {isES ? `Qué hay dentro de ${data.ticker}` : `What's inside ${data.ticker}`}
          </h4>
        </div>
        <span className="text-xs text-theme-text-muted">
          {n
            ? isES
              ? `${n.via ? `${data.ticker} no publica su cartera; esta es la de ${n.via}, que sigue el mismo índice, a ` : "Cartera completa a "}${dateEs(n.periodEnd, true)} (informe N-PORT de la SEC presentado el ${dateEs(n.filed, true)}) · ${n.count} posiciones`
              : `${n.via ? `${data.ticker} doesn't publish its portfolio; this is ${n.via}'s, which tracks the same index, as of ` : "Full portfolio as of "}${dateEs(n.periodEnd, false)} (SEC N-PORT filed ${dateEs(n.filed, false)}) · ${n.count} holdings`
            : isES
              ? "Las 10 mayores posiciones (Yahoo Finance)"
              : "Top 10 holdings (Yahoo Finance)"}
        </span>
      </header>

      {/* Datos del fondo */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <Tile
          label={isES ? "Gastos anuales" : "Expense ratio"}
          value={fmt(p?.expenseRatio, 2, "%")}
          sub={p?.categoryExpenseRatio != null ? (isES ? `Media de su categoría: ${fmt(p.categoryExpenseRatio, 2, "%")}` : `Category average: ${fmt(p.categoryExpenseRatio, 2, "%")}`) : undefined}
        />
        <Tile label={isES ? "Patrimonio" : "Net assets"} value={money(p?.totalAssets ?? n?.netAssets)} sub={p?.family || undefined} />
        <Tile label={isES ? "Posiciones" : "Holdings"} value={n ? String(n.count) : holdings.length ? `${holdings.length}+` : "—"} sub={isES ? `Las 10 mayores: ${fmt(top10, 1, "%")}` : `Top 10: ${fmt(top10, 1, "%")}`} />
        <Tile label={isES ? "Rentab. por dividendo" : "Dividend yield"} value={fmt(p?.yield, 2, "%")} />
        <Tile label={isES ? "Rentab. 3 años (anual)" : "3-yr return (annual)"} value={fmt(p?.return3y, 1, "%")} sub={p?.return5y != null ? (isES ? `5 años: ${fmt(p.return5y, 1, "%")}` : `5 yrs: ${fmt(p.return5y, 1, "%")}`) : undefined} />
        <Tile label={isES ? "Categoría" : "Category"} value={p?.category || "—"} sub={p?.inception ? (isES ? `Desde ${dateEs(p.inception, true)}` : `Since ${dateEs(p.inception, false)}`) : undefined} />
      </div>

      {/* Mirando a través */}
      {lt && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-theme-text-bright">
            <Gauge size={14} className="text-emerald-400" />
            {isES ? "El fondo como si fuera una sola empresa" : "The fund as if it were one company"}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <Tile
              label={isES ? "PER" : "P/E"}
              value={lt.pe != null ? `${lt.pe.toFixed(1)}x` : "—"}
              sub={data.yahoo?.ratios?.pe != null ? (isES ? `Yahoo: ${data.yahoo.ratios.pe.toFixed(1)}x` : `Yahoo: ${data.yahoo.ratios.pe.toFixed(1)}x`) : undefined}
              hint={isES ? "Precio total ÷ beneficio total de las empresas del fondo (media armónica ponderada); las empresas en pérdidas no entran." : "Total price ÷ total earnings of the fund's companies (weighted harmonic mean); loss-making companies are excluded."}
            />
            <Tile label={isES ? "PER previsto" : "Forward P/E"} value={lt.forwardPe != null ? `${lt.forwardPe.toFixed(1)}x` : "—"} sub={isES ? "Con el BPA estimado" : "On estimated EPS"} />
            <Tile
              label="PEG"
              value={fmt(lt.peg, 2)}
              sub={isES ? `BPA +${fmt(lt.epsGrowth3y, 1, "%")} anual (3 años)` : `EPS +${fmt(lt.epsGrowth3y, 1, "%")} a year (3 yrs)`}
              hint={isES ? "PER ÷ crecimiento anual del BPA de los últimos 3 años, ponderado por peso." : "P/E ÷ weighted 3-year annual EPS growth."}
            />
            <Tile label={isES ? "Crec. ventas (3a)" : "Revenue growth (3y)"} value={fmt(lt.revenueGrowth3y, 1, "%")} sub={isES ? "Anual, ponderado" : "Annual, weighted"} />
            <Tile label={isES ? "Margen operativo" : "Operating margin"} value={fmt(lt.operatingMargin, 1, "%")} sub={`ROIC ${fmt(lt.roic, 1, "%")}`} />
            <Tile
              label={isES ? "Score de salud" : "Health score"}
              value={lt.healthScore != null ? lt.healthScore.toFixed(0) : "—"}
              sub={isES ? `Rentab. flujo libre ${fmt(lt.fcfYield, 1, "%")} · beta ${fmt(lt.beta, 2)}` : `FCF yield ${fmt(lt.fcfYield, 1, "%")} · beta ${fmt(lt.beta, 2)}`}
              hint={isES ? "Media ponderada del score de salud de cada empresa (comparada con las de su sector)." : "Weighted average of each company's health score (vs. its sector peers)."}
            />
          </div>
        </div>
      )}

      {/* Las 5 mayores */}
      {top5.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-wider text-theme-text-bright">{isES ? "Las 5 mayores posiciones" : "Top 5 holdings"}</div>
            <span className="text-[11px] text-theme-text-muted">{isES ? `${fmt(top5Pct, 1, "%")} del fondo` : `${fmt(top5Pct, 1, "%")} of the fund`}</span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {top5.map((h, i) => {
              const clickable = !!(h.ticker && onSelectTicker);
              return (
                <button
                  key={`${h.ticker || h.name}-${i}`}
                  type="button"
                  disabled={!clickable}
                  onClick={() => clickable && onSelectTicker!(h.ticker as string)}
                  className={`text-left bg-theme-input border border-theme-border rounded-xl p-3 flex flex-col gap-2 min-w-0 transition-colors ${clickable ? "hover:border-emerald-500/60 cursor-pointer" : "cursor-default"} ${i === 0 ? "col-span-2 md:col-span-1" : ""}`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {h.ticker ? <CompanyLogo ticker={h.ticker} name={h.name} size="sm" /> : <span className="w-6 shrink-0" />}
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-sm text-theme-text-bright truncate">{h.ticker || "—"}</div>
                      <div className="text-[10.5px] text-theme-text-muted truncate" title={h.name}>{h.name}</div>
                    </div>
                    <span className="text-[10px] font-bold text-theme-text-muted shrink-0">#{i + 1}</span>
                  </div>
                  <div className="text-2xl font-bold font-mono text-theme-text-bright leading-none">{fmt(h.pct, 1, "%")}</div>
                  <div className="h-1.5 rounded-full bg-theme-border/40 overflow-hidden">
                    <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.min(100, ((h.pct ?? 0) / (top5[0]?.pct || 1)) * 100)}%` }} />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-theme-text-muted">
                    <span>P/E <span className="font-mono text-theme-text-bright">{h.pe != null ? `${h.pe.toFixed(1)}x` : "—"}</span></span>
                    <span>
                      Score <span className={`font-mono font-bold ${scoreColor(h.score)}`}>{h.score != null ? h.score.toFixed(0) : "—"}</span>
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Botón principal de la tarjeta: verde sólido para que destaque en los dos temas (color en línea:
          las reglas del modo claro de index.css no lo tocan). Desplegado pasa a contorno. */}
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        style={expanded ? { borderColor: "#10b981", color: "#10b981", background: "transparent" } : { background: "#10b981", borderColor: "#10b981", color: "#ffffff", boxShadow: "0 6px 18px -8px rgba(16,185,129,0.65)" }}
        className="w-full flex items-center justify-center gap-2 text-sm font-bold border-2 rounded-xl py-3 cursor-pointer transition-[filter,transform] hover:brightness-110 active:scale-[0.99]"
      >
        {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        {expanded
          ? isES ? "Ocultar detalle" : "Hide details"
          : isES ? `Ver las ${n ? n.count : holdings.length} posiciones, sectores, subsectores y países` : `See all ${n ? n.count : holdings.length} holdings, sectors, sub-industries and countries`}
      </button>

      {expanded && lt && (
        <p className="text-[11px] text-theme-text-muted flex items-start gap-1.5 leading-relaxed">
          <Info size={12} className="mt-0.5 shrink-0" />
          <span>
            {isES
              ? `Calculado con las ${lt.holdingsCovered} empresas con estados de la SEC en nuestra base, que suman el ${fmt(lt.coveragePct, 0, "%")} de ${lt.source === "nport" ? "la cartera" : "las 10 mayores posiciones"}; el P/E cubre el ${fmt(lt.peCoveragePct, 0, "%")} (con la cotización de Yahoo para las extranjeras). Crecimiento, márgenes y score solo con las primeras.`
              : `Computed from the ${lt.holdingsCovered} companies with SEC statements in our database, ${fmt(lt.coveragePct, 0, "%")} of ${lt.source === "nport" ? "the portfolio" : "the top 10 holdings"}; P/E covers ${fmt(lt.peCoveragePct, 0, "%")} (Yahoo quotes for foreign names). Growth, margins and score use the former only.`}
          </span>
        </p>
      )}

      {expanded && (
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-5">
        {/* Posiciones */}
        <div className="space-y-2 min-w-0">
          <div className="text-xs font-bold uppercase tracking-wider text-theme-text-bright">{isES ? "Posiciones" : "Holdings"}</div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-theme-text-muted text-[10.5px] uppercase tracking-wider">
                  <th className="text-left font-bold py-1.5 pr-1 sm:pr-2">{isES ? "Empresa" : "Company"}</th>
                  <th className="text-right font-bold py-1.5 px-1 sm:px-2">{isES ? "Peso" : "Weight"}</th>
                  <th className="text-right font-bold py-1.5 px-1 sm:px-2">P/E</th>
                  <th className="text-right font-bold py-1.5 px-1 sm:px-2 hidden sm:table-cell">{isES ? "PER prev." : "Fwd P/E"}</th>
                  <th className="text-right font-bold py-1.5 px-1 sm:px-2 hidden sm:table-cell">{isES ? "BPA 3a" : "EPS 3y"}</th>
                  <th className="text-right font-bold py-1.5 pl-1 sm:pl-2">Score</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((h, i) => (
                  <tr key={`${h.ticker || h.name}-${i}`} className="border-t border-theme-border/40">
                    <td className="py-1.5 pr-1 sm:pr-2 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        {h.ticker ? <CompanyLogo ticker={h.ticker} name={h.name} size="sm" /> : <span className="w-6" />}
                        <div className="min-w-0">
                          {h.ticker && onSelectTicker ? (
                            <button onClick={() => onSelectTicker(h.ticker as string)} className="font-bold text-theme-text-bright hover:text-emerald-400 cursor-pointer">
                              {h.ticker}
                            </button>
                          ) : (
                            <span className="font-bold text-theme-text-bright">{h.ticker || "—"}</span>
                          )}
                          <div className="text-[10.5px] text-theme-text-muted truncate max-w-[7rem] sm:max-w-[14rem]">{h.name}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-1.5 px-1 sm:px-2 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <div className="hidden md:block w-16 h-1.5 rounded-full bg-theme-border/40 overflow-hidden">
                          <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.min(100, ((h.pct ?? 0) / (holdings[0]?.pct || 1)) * 100)}%` }} />
                        </div>
                        <span className="font-mono text-theme-text-bright">{fmt(h.pct, 2, "%")}</span>
                      </div>
                    </td>
                    <td className="py-1.5 px-1 sm:px-2 text-right font-mono">{h.pe != null ? `${h.pe.toFixed(1)}x` : "—"}</td>
                    <td className="py-1.5 px-1 sm:px-2 text-right font-mono hidden sm:table-cell">{h.forwardPe != null ? `${h.forwardPe.toFixed(1)}x` : "—"}</td>
                    <td className={`py-1.5 px-1 sm:px-2 text-right font-mono hidden sm:table-cell ${h.epsGrowth3y != null && h.epsGrowth3y < 0 ? "text-rose-400" : ""}`}>{fmt(h.epsGrowth3y, 1, "%")}</td>
                    <td className={`py-1.5 pl-1 sm:pl-2 text-right font-mono font-bold ${scoreColor(h.score)}`}>{h.score != null ? h.score.toFixed(0) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {holdings.length > 15 && (
            <button onClick={() => setShowAll(!showAll)} className="text-xs font-bold text-emerald-400 hover:underline cursor-pointer flex items-center gap-1">
              {showAll ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              {showAll
                ? isES ? "Ver menos" : "Show less"
                : isES ? `Ver las ${holdings.length}${n && n.count > 300 ? ` mayores de ${n.count}` : ""}` : `Show all ${holdings.length}${n && n.count > 300 ? ` largest of ${n.count}` : ""}`}
            </button>
          )}
          {!fullList && (
            <p className="text-[11px] text-theme-text-muted">{isES ? "La SEC no tiene el informe N-PORT de este fondo: solo se muestran las 10 mayores posiciones." : "No SEC N-PORT report for this fund: only the top 10 holdings are shown."}</p>
          )}
        </div>

        {/* Sectores, subsectores y países */}
        <div className="space-y-5 min-w-0">
          {sectors.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-theme-text-bright">
                <PieChart size={14} className="text-emerald-400" />
                {isES ? "Sectores" : "Sectors"}
              </div>
              <Bars rows={sectors.map((s) => ({ label: isES ? SECTOR_ES[s.sector] || s.sector : s.sector, pct: s.pct }))} />
              <div className="text-[10.5px] text-theme-text-muted">{isES ? `Fuente: ${sectorSource}` : `Source: ${sectorSource}`}</div>
            </div>
          )}
          {subsectors.rows.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-theme-text-bright">
                <Shapes size={14} className="text-emerald-400" />
                {isES ? "Subsectores" : "Sub-industries"}
              </div>
              <Bars rows={subsectors.rows} />
              <div className="text-[10.5px] text-theme-text-muted">
                {isES
                  ? `% del fondo. Clasificación de cada empresa; ${subsectors.unclassified >= 0.1 ? `sin clasificar: ${subsectors.unclassified.toFixed(1)} %` : "todas clasificadas"}${subsectors.more ? ` · ${subsectors.more} subsectores más pequeños no se muestran` : ""}.`
                  : `% of the fund. Each company's classification; ${subsectors.unclassified >= 0.1 ? `unclassified: ${subsectors.unclassified.toFixed(1)}%` : "all classified"}${subsectors.more ? ` · ${subsectors.more} smaller sub-industries not shown` : ""}.`}
              </div>
            </div>
          )}
          {n?.countries?.length ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-theme-text-bright">
                <Globe2 size={14} className="text-emerald-400" />
                {isES ? "Países (sede del emisor)" : "Countries (issuer)"}
              </div>
              <Bars rows={n.countries.slice(0, 8).map((c) => ({ label: COUNTRY[c.country]?.[isES ? 1 : 0] || c.country, pct: c.pct }))} />
            </div>
          ) : null}
        </div>
      </div>
      )}
    </section>
  );
}
