import React, { useEffect, useMemo, useRef, useState } from "react";
import { useAppRefresh } from "../lib/appRefresh";
import { ChevronLeft, ChevronRight, Search, Briefcase, ArrowDown, ArrowUp, Info, TrendingUp, TrendingDown } from "lucide-react";
import { Position } from "../types";
import { usePhone } from "../lib/useMediaQuery";
import { CompanyLogo } from "./HoldingsTable";
import { StockRow } from "./mobile/Lists";

// Pestaña Earnings: calendario de resultados de todo el mercado de EE. UU. (GET /api/earnings/week,
// src/worker/earningsCalendar.ts: Nasdaq + página del calendario de Yahoo) y métricas de la semana
// (cuántas empresas superan o fallan el BPA esperado, sorpresa, por sector y por día).

interface Row {
  ticker: string;
  name: string;
  event: string | null;
  fiscalQuarter: string | null;
  time: "BMO" | "AMC" | "TNS";
  epsEst: number | null;
  epsAct: number | null;
  surprisePct: number | null;
  marketCap: number | null;
  sector: string | null;
}
interface Day {
  date: string;
  rows: Row[];
  source: string;
  updatedAt: string;
  stale?: boolean;
}

type Lang = "EN" | "ES";
type SortKey = "ticker" | "name" | "sector" | "epsEst" | "epsAct" | "surprisePct" | "marketCap";
type Result = "beat" | "inline" | "miss" | "pending";

const SECTOR_ES: Record<string, string> = {
  Technology: "Tecnología",
  Healthcare: "Salud",
  Financials: "Financiero",
  "Consumer Discretionary": "Consumo discrecional",
  "Consumer Staples": "Consumo básico",
  Industrials: "Industria",
  "Real Estate": "Inmobiliario",
  Energy: "Energía",
  Utilities: "Servicios públicos",
  Materials: "Materiales",
  "Communication Services": "Comunicaciones",
};
const MONTHS_ES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS_ES = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const DAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekStart = (date: string) => addDays(date, -new Date(`${date}T00:00:00Z`).getUTCDay());
const todayNY = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

function dayLabel(date: string, lang: Lang, withWeekday = true) {
  const d = new Date(`${date}T00:00:00Z`);
  const wd = (lang === "ES" ? DAYS_ES : DAYS_EN)[d.getUTCDay()];
  const m = (lang === "ES" ? MONTHS_ES : MONTHS_EN)[d.getUTCMonth()];
  const day = d.getUTCDate();
  const core = lang === "ES" ? `${day} ${m}` : `${m} ${day}`;
  return withWeekday ? `${wd}, ${core}` : core;
}

function capText(v: number | null) {
  if (v == null) return "—";
  if (v >= 1e12) return `${(v / 1e12).toFixed(2)}T`;
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(0)}M`;
  return `${v.toFixed(0)}`;
}
const eps = (v: number | null) => (v == null ? "—" : v.toFixed(2));

/** Supera / en línea / falla: el BPA publicado frente al esperado, redondeado al céntimo. */
export function resultOf(r: Row): Result {
  if (r.epsAct == null || r.epsEst == null) return "pending";
  const d = Math.round(r.epsAct * 100) - Math.round(r.epsEst * 100);
  return d > 0 ? "beat" : d < 0 ? "miss" : "inline";
}

function fiscalLabel(r: Row, lang: Lang) {
  if (r.event) return r.event;
  if (!r.fiscalQuarter) return "—";
  const [mon, yr] = r.fiscalQuarter.split("/");
  const i = MONTHS_EN.findIndex((m) => m.toLowerCase() === (mon || "").toLowerCase());
  const m = i >= 0 ? (lang === "ES" ? MONTHS_ES : MONTHS_EN)[i] : mon;
  return lang === "ES" ? `Trimestre a ${m} ${yr}` : `Quarter ended ${m} ${yr}`;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Caché por semana en la sesión (navegar adelante y atrás no repite peticiones).
const weekCache = new Map<string, Promise<{ today: string; days: Day[] }>>();
function fetchWeek(start: string, force = false) {
  if (!force && weekCache.has(start)) return weekCache.get(start)!;
  const p = fetch(`/api/earnings/week?start=${start}&days=7`)
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    })
    .catch((e) => {
      weekCache.delete(start);
      throw e;
    });
  weekCache.set(start, p);
  return p;
}


const RESULT_COLOR: Record<Result, string> = { beat: "#10b981", inline: "#94a3b8", miss: "#f43f5e", pending: "rgba(148,163,184,0.25)" };

export default function EarningsCalendar({ language, positions = [], onSelectTicker }: { language: Lang; positions?: Position[]; onSelectTicker?: (t: string) => void }) {
  const isES = language === "ES";
  const phone = usePhone();
  const [tab, setTab] = useState<"calendar" | "metrics">("calendar");
  const [today, setToday] = useState(todayNY());
  const [start, setStart] = useState(() => weekStart(todayNY()));
  const [selected, setSelected] = useState(todayNY());
  const [days, setDays] = useState<Day[] | null>(null);
  const [error, setError] = useState(false);
  const [search, setSearch] = useState("");
  const [onlyMine, setOnlyMine] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "marketCap", dir: -1 });
  const [limit, setLimit] = useState(50);
  const reqId = useRef(0);

  const mine = useMemo(() => new Set(positions.filter((p) => !p.isCash).map((p) => p.ticker.toUpperCase().replace(/\./g, "-"))), [positions]);

  useEffect(() => {
    const id = ++reqId.current;
    setDays(null);
    setError(false);
    fetchWeek(start)
      .then((d) => {
        if (id !== reqId.current) return;
        setDays(d.days);
        if (d.today) setToday(d.today);
      })
      .catch(() => id === reqId.current && setError(true));
  }, [start]);
  useAppRefresh(() => {
    const id = ++reqId.current;
    return fetchWeek(start, true).then((d) => {
      if (id !== reqId.current) return;
      setDays(d.days);
      setError(false);
      if (d.today) setToday(d.today);
    });
  });

  useEffect(() => setLimit(50), [selected, search, onlyMine]);

  const day = days?.find((d) => d.date === selected) ?? null;
  const q = search.trim().toLowerCase();
  const rows = useMemo(() => {
    let rs = day?.rows ?? [];
    if (onlyMine) rs = rs.filter((r) => mine.has(r.ticker));
    if (q) rs = rs.filter((r) => r.ticker.toLowerCase().includes(q) || r.name.toLowerCase().includes(q));
    const { key, dir } = sort;
    const val = (r: Row): any => (r as any)[key];
    return [...rs].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (typeof va === "string" ? va.localeCompare(vb) : va - vb) * dir;
    });
  }, [day, onlyMine, mine, q, sort]);

  const goWeek = (n: number) => {
    const s = addDays(start, 7 * n);
    setStart(s);
    // El mismo día de la semana en la nueva semana.
    setSelected(addDays(selected, 7 * n));
  };
  const goToday = () => {
    setStart(weekStart(today));
    setSelected(today);
  };

  const th = (key: SortKey, label: React.ReactNode, cls = "") => (
    <th className={`py-3 px-2 sm:px-3 font-bold cursor-pointer select-none whitespace-nowrap ${cls}`} onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === "ticker" || key === "name" || key === "sector" ? 1 : -1 }))}>
      <span className="inline-flex items-center gap-1">
        {label}
        {sort.key === key && (sort.dir === -1 ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
      </span>
    </th>
  );

  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(start, i));

  return (
    <div id="earnings-view" className="space-y-5">
      {/* Pestañas */}
      <header className="flex items-center justify-between gap-3">
        <div data-toggle className="flex rounded-lg border border-theme-border overflow-hidden">
          {(["calendar", "metrics"] as const).map((k) => (
            <button
              key={k}
              aria-pressed={tab === k}
              onClick={() => setTab(k)}
              className={`px-4 py-2 text-sm font-bold font-mono cursor-pointer transition-colors ${
                tab === k ? "bg-emerald-500/15 text-emerald-500" : "text-theme-text-muted hover:text-theme-text-bright"
              }`}
            >
              {k === "calendar" ? (isES ? "Calendario" : "Calendar") : isES ? "Métricas" : "Metrics"}
            </button>
          ))}
        </div>
        {mine.size > 0 && (
          <button
            onClick={() => setOnlyMine(!onlyMine)}
            aria-pressed={onlyMine}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer whitespace-nowrap max-md:h-10 max-md:rounded-xl ${
              onlyMine ? "border-emerald-500 text-emerald-500 bg-emerald-500/10" : "border-theme-border text-theme-text-muted hover:text-theme-text-bright"
            }`}
          >
            <Briefcase size={13} />
            {phone ? (isES ? "Mi cartera" : "My holdings") : isES ? "Solo mi cartera" : "My holdings only"}
          </button>
        )}
      </header>

      {/* Semana */}
      <section className="er-week flex items-stretch gap-2">
        <button onClick={() => goWeek(-1)} className="shrink-0 w-10 rounded-xl border border-theme-border bg-theme-card text-theme-text-bright hover:border-emerald-500/60 flex items-center justify-center cursor-pointer" aria-label={isES ? "Semana anterior" : "Previous week"}>
          <ChevronLeft size={18} />
        </button>
        <div className="flex-1 grid grid-cols-7 gap-1.5 sm:gap-2 min-w-0">
          {weekDays.map((d) => {
            const dd = days?.find((x) => x.date === d);
            const n = dd ? (onlyMine ? dd.rows.filter((r) => mine.has(r.ticker)).length : dd.rows.length) : null;
            const active = d === selected;
            return (
              <button
                key={d}
                aria-pressed={active}
                data-today={d === today || undefined}
                onClick={() => {
                  setSelected(d);
                  if (tab === "metrics") setTab("calendar");
                }}
                className={`text-left rounded-xl border px-2 sm:px-3 py-2 min-w-0 cursor-pointer transition-colors ${
                  active ? "border-emerald-500 bg-emerald-500/10" : "border-theme-border bg-theme-card hover:border-emerald-500/50"
                }`}
              >
                <div className={`font-mono text-[10px] sm:text-xs uppercase truncate ${active ? "text-theme-text-bright font-bold" : "text-theme-text-muted"}`}>
                  <span className="hidden sm:inline">{dayLabel(d, language)}</span>
                  <span className="er-day sm:hidden"><i>{(isES ? DAYS_ES : DAYS_EN)[new Date(`${d}T00:00:00Z`).getUTCDay()].slice(0, 2)}</i><b>{new Date(`${d}T00:00:00Z`).getUTCDate()}</b></span>
                  {d === today && <span className="max-sm:hidden ml-1 text-emerald-500">•</span>}
                </div>
                <div className={`text-[10px] sm:text-xs mt-0.5 truncate ${n ? "text-theme-text-bright font-semibold" : "text-theme-text-muted"}`}>
                  {n == null ? "…" : (
                    <>
                      <span className="hidden sm:inline">{n} {isES ? (n === 1 ? "reporte" : "reportes") : n === 1 ? "report" : "reports"}</span>
                      <span className="sm:hidden">{n}</span>
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>
        <button onClick={() => goWeek(1)} className="shrink-0 w-10 rounded-xl border border-theme-border bg-theme-card text-theme-text-bright hover:border-emerald-500/60 flex items-center justify-center cursor-pointer" aria-label={isES ? "Semana siguiente" : "Next week"}>
          <ChevronRight size={18} />
        </button>
      </section>

      {error && (
        <section className="bg-theme-card border border-theme-border rounded-2xl p-6 text-sm text-theme-text-muted">
          {isES ? "No se pudo cargar el calendario. Vuelve a intentarlo en unos minutos." : "Could not load the calendar. Try again in a few minutes."}{" "}
          <button className="text-emerald-500 font-bold cursor-pointer" onClick={() => { weekCache.delete(start); setError(false); fetchWeek(start, true).then((d) => setDays(d.days)).catch(() => setError(true)); }}>
            {isES ? "Reintentar" : "Retry"}
          </button>
        </section>
      )}

      {tab === "calendar" ? (
        <>
          <section className="er-head flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="font-mono font-bold text-lg text-theme-text-bright">
              <span className="max-md:hidden">{isES ? "Calendario de resultados: " : "Earnings Calendar: "}</span>
              {dayLabel(selected, language)}
            </h2>
            {selected !== today && (
              <button onClick={goToday} className="self-start sm:self-auto text-xs font-bold text-theme-text-bright border border-theme-border rounded-lg px-3 py-1.5 hover:border-emerald-500/60 cursor-pointer">
                {isES ? "Hoy" : "Today"}
              </button>
            )}
          </section>

          <section className="relative max-w-md">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-theme-text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isES ? "Filtrar por ticker o empresa..." : "Filter by ticker or company..."}
              className="w-full bg-theme-input border border-theme-border rounded-xl py-2.5 pl-9 pr-3 text-sm text-theme-text-bright placeholder:text-theme-text-muted focus:outline-none focus:border-emerald-500"
            />
          </section>

          {phone && days && rows.length > 0 ? (
            <section className="mr-list" aria-label={dayLabel(selected, language)}>
              {rows.slice(0, limit).map((r) => {
                const res = resultOf(r);
                return (
                  <StockRow
                    key={r.ticker}
                    logo={<CompanyLogo ticker={r.ticker} name={r.name} size="lg" />}
                    title={r.ticker}
                    badge={mine.has(r.ticker) ? <i className="mr-tag">{isES ? "En cartera" : "Held"}</i> : undefined}
                    sub={`${r.name} · ${capText(r.marketCap)}`}
                    value={eps(r.epsAct ?? r.epsEst)}
                    valueSub={r.epsAct == null ? (isES ? "BPA est." : "Est. EPS") : `${isES ? "est." : "est."} ${eps(r.epsEst)}`}
                    pill={r.epsAct != null && r.surprisePct != null ? `${r.surprisePct > 0 ? "+" : ""}${r.surprisePct.toFixed(Math.abs(r.surprisePct) >= 100 ? 0 : 1)}%` : undefined}
                    tone={res === "beat" ? "up" : res === "miss" ? "down" : "flat"}
                    onClick={onSelectTicker ? () => onSelectTicker(r.ticker) : undefined}
                  />
                );
              })}
              {rows.length > limit && (
                <button type="button" className="mr-more" onClick={() => setLimit(rows.length)}>
                  {isES ? `Ver las ${rows.length} empresas` : `Show all ${rows.length} companies`}
                </button>
              )}
            </section>
          ) : (
          <section className="bg-theme-card border border-theme-border rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table id="earnings-table" className="w-full text-sm">
                <thead>
                  <tr className="text-[10.5px] uppercase tracking-wider font-mono text-theme-text-muted border-b border-theme-border text-left">
                    {th("ticker", isES ? "Símbolo" : "Symbol", "pl-3 sm:pl-4")}
                    {th("name", isES ? "Empresa" : "Company", "hidden sm:table-cell")}
                    <th className="py-3 px-3 font-bold whitespace-nowrap hidden lg:table-cell">{isES ? "Nombre del evento" : "Event name"}</th>
                    {th("sector", "Sector", "hidden md:table-cell")}
                    {th("epsEst", <><span className="sm:hidden">{isES ? "Est." : "Est."}</span><span className="hidden sm:inline">{isES ? "BPA estimado" : "EPS estimate"}</span></>, "text-right")}
                    {th("epsAct", <><span className="sm:hidden">{isES ? "Real" : "Act."}</span><span className="hidden sm:inline">{isES ? "BPA publicado" : "Reported EPS"}</span></>, "text-right")}
                    {th("surprisePct", <><span className="sm:hidden">%</span><span className="hidden sm:inline">{isES ? "Sorpresa (%)" : "Surprise (%)"}</span></>, "text-right")}
                    {th("marketCap", isES ? "Cap. de mercado" : "Market cap", "text-right pr-4 hidden sm:table-cell")}
                  </tr>
                </thead>
                <tbody>
                  {!days && !error &&
                    Array.from({ length: 8 }).map((_, i) => (
                      <tr key={i} className="border-b border-theme-border/50">
                        <td colSpan={8} className="py-4 px-4">
                          <div className="h-3 rounded bg-theme-border/40 animate-pulse" style={{ width: `${60 + ((i * 13) % 35)}%` }} />
                        </td>
                      </tr>
                    ))}
                  {days && rows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-theme-text-muted text-sm">
                        {onlyMine
                          ? isES ? "Ninguna empresa de tu cartera publica resultados este día." : "None of your holdings report on this day."
                          : q
                            ? isES ? "Ninguna empresa coincide con el filtro." : "No company matches the filter."
                            : isES ? "No hay resultados previstos este día." : "No earnings scheduled for this day."}
                      </td>
                    </tr>
                  )}
                  {rows.slice(0, limit).map((r) => {
                    const res = resultOf(r);
                    const own = mine.has(r.ticker);
                    return (
                      <tr key={r.ticker} className={`border-b border-theme-border/50 hover:bg-theme-input/60 ${own ? "bg-emerald-500/5" : ""}`}>
                        <td className="py-3 pl-3 sm:pl-4 pr-2 sm:pr-3 font-mono font-bold text-theme-text-bright whitespace-nowrap">
                          {onSelectTicker ? (
                            <button className="hover:text-emerald-500 cursor-pointer" onClick={() => onSelectTicker(r.ticker)}>
                              {r.ticker}
                            </button>
                          ) : (
                            r.ticker
                          )}
                          {own && <Briefcase size={11} className="inline ml-1.5 text-emerald-500 -mt-0.5" aria-label={isES ? "En tu cartera" : "In your portfolio"} />}
                          <div className="sm:hidden font-sans font-normal text-[10.5px] text-theme-text-muted truncate max-w-[5.5rem]">{r.name}</div>
                        </td>
                        <td className="py-3 px-2 sm:px-3 text-theme-text-bright max-w-[16rem] truncate hidden sm:table-cell" title={r.name}>
                          {r.name}
                        </td>
                        <td className="py-3 px-2 sm:px-3 text-theme-text-muted whitespace-nowrap hidden lg:table-cell">{fiscalLabel(r, language)}</td>
                        <td className="py-3 px-2 sm:px-3 text-theme-text-muted whitespace-nowrap hidden md:table-cell">{r.sector ? (isES ? SECTOR_ES[r.sector] || r.sector : r.sector) : "—"}</td>
                        <td className="py-3 px-2 sm:px-3 text-right font-mono text-theme-text-bright">{eps(r.epsEst)}</td>
                        <td className="py-3 px-2 sm:px-3 text-right font-mono text-theme-text-bright">{eps(r.epsAct)}</td>
                        <td className={`py-3 px-3 text-right font-mono ${res === "beat" ? "text-emerald-500" : res === "miss" ? "text-rose-500" : "text-theme-text-muted"}`}>
                          {r.epsAct == null || r.surprisePct == null ? "—" : `${r.surprisePct > 0 ? "+" : ""}${Math.abs(r.surprisePct) >= 1000 ? r.surprisePct.toFixed(0) : r.surprisePct.toFixed(2)}`}
                        </td>
                        <td className="py-3 pl-3 pr-4 text-right font-mono text-theme-text-bright hidden sm:table-cell">{capText(r.marketCap)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {rows.length > limit && (
              <button onClick={() => setLimit(rows.length)} className="w-full py-3 text-xs font-bold text-emerald-500 hover:bg-theme-input/60 cursor-pointer border-t border-theme-border">
                {isES ? `Ver las ${rows.length} empresas` : `Show all ${rows.length} companies`}
              </button>
            )}
          </section>
          )}
          {day && (
            <p className="text-[11px] text-theme-text-muted flex items-start gap-1.5">
              <Info size={12} className="mt-0.5 shrink-0" />
              {isES
                ? "Fuentes: calendario de Nasdaq y de Yahoo Finance (BPA ajustado frente al consenso)."
                : "Sources: Nasdaq and Yahoo Finance earnings calendars (adjusted EPS vs. consensus)."}
              {day.stale ? (isES ? " Datos guardados: las fuentes no respondieron." : " Saved data: the sources did not respond.") : ""}
            </p>
          )}
        </>
      ) : (
        <Metrics days={days} language={language} mine={mine} onlyMine={onlyMine} start={start} today={today} onSelectTicker={onSelectTicker} />
      )}
    </div>
  );
}

// ── Métricas ──────────────────────────────────────────────────────────────────────────────
function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "pos" | "neg" }) {
  return (
    <div className="bg-theme-card border border-theme-border rounded-xl p-4 min-w-0">
      <div className="text-[10.5px] font-bold uppercase tracking-wider text-theme-text-muted truncate">{label}</div>
      <div className={`mt-1.5 text-2xl font-bold font-mono ${tone === "pos" ? "text-emerald-500" : tone === "neg" ? "text-rose-500" : "text-theme-text-bright"}`}>{value}</div>
      {sub && <div className="mt-1 text-[11px] text-theme-text-muted">{sub}</div>}
    </div>
  );
}

function StackBar({ beat, inline, miss, pending = 0, height = 10 }: { beat: number; inline: number; miss: number; pending?: number; height?: number }) {
  const total = beat + inline + miss + pending;
  if (!total) return <div className="rounded-full bg-theme-border/40" style={{ height }} />;
  const parts: [Result, number][] = [["beat", beat], ["inline", inline], ["miss", miss], ["pending", pending]];
  return (
    <div className="flex w-full overflow-hidden rounded-full gap-[2px]" style={{ height }}>
      {parts.filter(([, n]) => n > 0).map(([k, n]) => (
        <div key={k} style={{ width: `${(n / total) * 100}%`, background: RESULT_COLOR[k] }} />
      ))}
    </div>
  );
}

function Legend({ isES, pending = true }: { isES: boolean; pending?: boolean }) {
  const items: [Result, string][] = [
    ["beat", isES ? "Supera" : "Beat"],
    ["inline", isES ? "En línea" : "In line"],
    ["miss", isES ? "Falla" : "Miss"],
    ...(pending ? ([["pending", isES ? "Pendiente" : "Pending"]] as [Result, string][]) : []),
  ];
  return (
    <div className="flex flex-wrap gap-3 text-[11px] text-theme-text-muted">
      {items.map(([k, l]) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm" style={{ background: RESULT_COLOR[k] }} />
          {l}
        </span>
      ))}
    </div>
  );
}

function Metrics({ days, language, mine, onlyMine, start, today, onSelectTicker }: { days: Day[] | null; language: Lang; mine: Set<string>; onlyMine: boolean; start: string; today: string; onSelectTicker?: (t: string) => void }) {
  const isES = language === "ES";
  const [period, setPeriod] = useState<"week" | "4w">("week");
  const [size, setSize] = useState<"all" | "large">("all");
  const [extra, setExtra] = useState<Day[] | null>(null);

  useEffect(() => {
    if (period !== "4w") return;
    let live = true;
    setExtra(null);
    Promise.all([1, 2, 3].map((n) => fetchWeek(addDays(start, -7 * n)).catch(() => ({ days: [] as Day[] }))))
      .then((ws) => live && setExtra(ws.flatMap((w) => w.days)));
    return () => {
      live = false;
    };
  }, [period, start]);

  const all = useMemo(() => {
    const ds = period === "4w" ? [...(extra ?? []), ...(days ?? [])] : days ?? [];
    return ds
      .flatMap((d) => d.rows.map((r) => ({ ...r, date: d.date })))
      .filter((r) => (!onlyMine || mine.has(r.ticker)) && (size === "all" || (r.marketCap ?? 0) >= 10e9));
  }, [days, extra, period, onlyMine, mine, size]);

  const loading = !days || (period === "4w" && !extra);
  const withEst = all.filter((r) => r.epsEst != null);
  const reported = withEst.filter((r) => r.epsAct != null);
  const count = (k: Result) => reported.filter((r) => resultOf(r) === k).length;
  const beat = count("beat");
  const inline = count("inline");
  const miss = count("miss");
  const pendingRows = all.filter((r) => r.epsAct == null);
  const pct = (n: number) => (reported.length ? `${((n / reported.length) * 100).toFixed(0)}%` : "—");
  const surprises = reported.map((r) => r.surprisePct).filter((x): x is number => x != null && Number.isFinite(x));
  const med = median(surprises);
  // Ponderado por capitalización: qué parte del valor de mercado que ya publicó superó.
  const capRep = reported.reduce((s, r) => s + (r.marketCap ?? 0), 0);
  const capBeat = reported.filter((r) => resultOf(r) === "beat").reduce((s, r) => s + (r.marketCap ?? 0), 0);

  const bySector = useMemo(() => {
    const m = new Map<string, { beat: number; inline: number; miss: number; pending: number; s: number[] }>();
    for (const r of all) {
      if (r.epsEst == null) continue;
      const k = r.sector || (isES ? "Otros" : "Other");
      const e = m.get(k) ?? { beat: 0, inline: 0, miss: 0, pending: 0, s: [] };
      const res = resultOf(r);
      e[res]++;
      if (res !== "pending" && r.surprisePct != null) e.s.push(r.surprisePct);
      m.set(k, e);
    }
    return [...m.entries()]
      .map(([k, e]) => ({ k, ...e, rep: e.beat + e.inline + e.miss, med: median(e.s) }))
      .filter((e) => e.rep + e.pending > 0)
      .sort((a, b) => b.rep - a.rep || b.pending - a.pending);
  }, [all, isES]);

  const byDay = useMemo(() => {
    const ds = period === "4w" ? [...(extra ?? []), ...(days ?? [])] : days ?? [];
    const dates = [...new Set(ds.map((d) => d.date))].sort();
    return dates
      .map((date) => {
        const rs = all.filter((r) => r.date === date && r.epsEst != null);
        const c = { beat: 0, inline: 0, miss: 0, pending: 0 };
        rs.forEach((r) => c[resultOf(r)]++);
        return { date, ...c, total: rs.length };
      })
      .filter((d) => period === "week" || d.total > 0);
  }, [all, days, extra, period]);
  const maxDay = Math.max(1, ...byDay.map((d) => d.total));

  // Solo empresas de más de 2.000 M$ y con un estimado de al menos 0,10 $: con un estimado casi
  // nulo, la sorpresa en % se dispara (−0,01 → 0,32 = +3.300 %) y no dice nada.
  const big = reported.filter((r) => (r.marketCap ?? 0) >= 2e9 && r.surprisePct != null && Math.abs(r.epsEst ?? 0) >= 0.1);
  const topBeats = [...big].sort((a, b) => (b.surprisePct ?? 0) - (a.surprisePct ?? 0)).filter((r) => (r.surprisePct ?? 0) > 0).slice(0, 6);
  const topMiss = [...big].sort((a, b) => (a.surprisePct ?? 0) - (b.surprisePct ?? 0)).filter((r) => (r.surprisePct ?? 0) < 0).slice(0, 6);
  const upcoming = [...pendingRows].filter((r) => r.date >= today).sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0)).slice(0, 8);
  const mineRows = all.filter((r) => mine.has(r.ticker)).sort((a, b) => a.date.localeCompare(b.date));

  const ListCard = ({ title, icon, list, tone }: { title: string; icon: React.ReactNode; list: (Row & { date: string })[]; tone: "pos" | "neg" }) => (
    <section className="bg-theme-card border border-theme-border rounded-2xl p-5 space-y-3 min-w-0">
      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-theme-text-bright">
        {icon}
        {title}
      </div>
      {list.length === 0 ? (
        <p className="text-xs text-theme-text-muted">{isES ? "Ninguna todavía." : "None yet."}</p>
      ) : (
        <ul className="space-y-2">
          {list.map((r) => (
            <li key={r.ticker + r.date} className="flex items-center justify-between gap-3 text-sm">
              <div className="min-w-0">
                <button className="font-mono font-bold text-theme-text-bright hover:text-emerald-500 cursor-pointer" onClick={() => onSelectTicker?.(r.ticker)}>
                  {r.ticker}
                </button>
                <span className="ml-2 text-xs text-theme-text-muted truncate">{r.name}</span>
              </div>
              <div className="text-right shrink-0">
                <span className={`font-mono font-bold ${tone === "pos" ? "text-emerald-500" : "text-rose-500"}`}>
                  {(r.surprisePct ?? 0) > 0 ? "+" : ""}
                  {(r.surprisePct ?? 0).toFixed(1)}%
                </span>
                <div className="text-[10.5px] text-theme-text-muted font-mono">
                  {eps(r.epsAct)} vs {eps(r.epsEst)}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const end = addDays(start, 6);
  const rangeLabel = period === "week" ? `${dayLabel(start, language, false)} – ${dayLabel(end, language, false)}` : `${dayLabel(addDays(start, -21), language, false)} – ${dayLabel(end, language, false)}`;

  return (
    <div className="space-y-5">
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h2 className="font-mono font-bold text-lg text-theme-text-bright">
          {isES ? "Métricas de resultados" : "Earnings metrics"}: <span className="text-theme-text-muted font-normal text-base">{rangeLabel}</span>
        </h2>
        <div className="flex flex-wrap gap-2">
          <div data-toggle className="flex rounded-lg border border-theme-border overflow-hidden text-xs font-bold">
            {(["week", "4w"] as const).map((p) => (
              <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)} className={`px-3 py-1.5 cursor-pointer ${period === p ? "bg-emerald-500/15 text-emerald-500" : "text-theme-text-muted hover:text-theme-text-bright"}`}>
                {p === "week" ? (isES ? "Semana" : "Week") : isES ? "4 semanas" : "4 weeks"}
              </button>
            ))}
          </div>
          <div data-toggle className="flex rounded-lg border border-theme-border overflow-hidden text-xs font-bold">
            {(["all", "large"] as const).map((p) => (
              <button key={p} aria-pressed={size === p} onClick={() => setSize(p)} className={`px-3 py-1.5 cursor-pointer ${size === p ? "bg-emerald-500/15 text-emerald-500" : "text-theme-text-muted hover:text-theme-text-bright"}`}>
                {p === "all" ? (isES ? "Todas" : "All") : isES ? "> 10.000 M$" : "> $10B"}
              </button>
            ))}
          </div>
        </div>
      </section>

      {loading ? (
        <section className="bg-theme-card border border-theme-border rounded-2xl p-8 text-sm text-theme-text-muted">{isES ? "Cargando resultados…" : "Loading results…"}</section>
      ) : (
        <>
          <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <Tile label={isES ? "Publicados" : "Reported"} value={String(reported.length)} sub={isES ? `de ${withEst.length} con estimación` : `of ${withEst.length} with estimates`} />
            <Tile label={isES ? "Superan" : "Beat"} value={pct(beat)} tone="pos" sub={isES ? `${beat} empresas` : `${beat} companies`} />
            <Tile label={isES ? "Fallan" : "Miss"} value={pct(miss)} tone="neg" sub={isES ? `${miss} empresas` : `${miss} companies`} />
            <Tile label={isES ? "En línea" : "In line"} value={pct(inline)} sub={isES ? `${inline} empresas` : `${inline} companies`} />
            <Tile label={isES ? "Sorpresa mediana" : "Median surprise"} value={med == null ? "—" : `${med > 0 ? "+" : ""}${med.toFixed(1)}%`} tone={med == null ? undefined : med >= 0 ? "pos" : "neg"} sub={isES ? "BPA real frente al esperado" : "Actual vs. expected EPS"} />
            <Tile
              label={isES ? "Superan (por capitaliz.)" : "Beat (cap-weighted)"}
              value={capRep ? `${((capBeat / capRep) * 100).toFixed(0)}%` : "—"}
              sub={isES ? `Pendientes: ${pendingRows.filter((r) => r.epsEst != null).length}` : `Pending: ${pendingRows.filter((r) => r.epsEst != null).length}`}
            />
          </section>

          <section className="bg-theme-card border border-theme-border rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold uppercase tracking-wider text-theme-text-bright">{isES ? "Resultado frente a lo esperado" : "Results vs. expectations"}</div>
              <Legend isES={isES} />
            </div>
            <StackBar beat={beat} inline={inline} miss={miss} pending={pendingRows.filter((r) => r.epsEst != null).length} height={14} />
            <p className="text-[11px] text-theme-text-muted">
              {isES
                ? "Supera: BPA publicado por encima del consenso (redondeado al céntimo); en línea: igual; falla: por debajo. Sin empresas sin estimación."
                : "Beat: reported EPS above consensus (rounded to the cent); in line: equal; miss: below. Companies without an estimate are excluded."}
            </p>
          </section>

          <section className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <div className="bg-theme-card border border-theme-border rounded-2xl p-5 space-y-3 min-w-0">
              <div className="text-xs font-bold uppercase tracking-wider text-theme-text-bright">{isES ? "Por día" : "By day"}</div>
              <div className="space-y-2">
                {byDay.map((d) => (
                  <div key={d.date} className="grid grid-cols-[4.5rem_1fr_2.5rem] sm:grid-cols-[6.5rem_1fr_3rem] items-center gap-2 text-xs" title={`${d.beat} / ${d.inline} / ${d.miss} / ${d.pending}`}>
                    <span className={`font-mono truncate ${d.date === today ? "text-emerald-500 font-bold" : "text-theme-text-muted"}`}>
                      <span className="sm:hidden">{dayLabel(d.date, language, false)}</span>
                      <span className="hidden sm:inline">{dayLabel(d.date, language)}</span>
                    </span>
                    <div style={{ width: `${Math.max(d.total ? 4 : 0, (d.total / maxDay) * 100)}%` }}>
                      <StackBar beat={d.beat} inline={d.inline} miss={d.miss} pending={d.pending} />
                    </div>
                    <span className="font-mono text-right text-theme-text-bright">{d.total}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="bg-theme-card border border-theme-border rounded-2xl p-5 space-y-3 min-w-0">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wider text-theme-text-bright">{isES ? "Por sector" : "By sector"}</div>
                <span className="text-[10.5px] text-theme-text-muted">{isES ? "% supera · sorpresa mediana" : "% beat · median surprise"}</span>
              </div>
              <div className="space-y-2">
                {bySector.map((s) => (
                  <div key={s.k} className="grid grid-cols-[7rem_1fr_5.5rem] sm:grid-cols-[10rem_1fr_6.5rem] items-center gap-2 text-xs">
                    <span className="text-theme-text-muted truncate" title={isES ? SECTOR_ES[s.k] || s.k : s.k}>
                      {isES ? SECTOR_ES[s.k] || s.k : s.k} <span className="opacity-70">({s.rep + s.pending})</span>
                    </span>
                    <StackBar beat={s.beat} inline={s.inline} miss={s.miss} pending={s.pending} />
                    <span className="font-mono text-right text-theme-text-bright">
                      {s.rep ? `${Math.round((s.beat / s.rep) * 100)}%` : "—"}
                      <span className={`ml-1.5 ${s.med == null ? "" : s.med >= 0 ? "text-emerald-500" : "text-rose-500"}`}>{s.med == null ? "" : `${s.med > 0 ? "+" : ""}${s.med.toFixed(0)}%`}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <ListCard title={isES ? "Mayores sorpresas positivas" : "Biggest beats"} icon={<TrendingUp size={14} className="text-emerald-500" />} list={topBeats} tone="pos" />
            <ListCard title={isES ? "Mayores decepciones" : "Biggest misses"} icon={<TrendingDown size={14} className="text-rose-500" />} list={topMiss} tone="neg" />
            <section className="bg-theme-card border border-theme-border rounded-2xl p-5 space-y-3 min-w-0">
              <div className="text-xs font-bold uppercase tracking-wider text-theme-text-bright">{isES ? "Próximos más grandes" : "Largest upcoming"}</div>
              {upcoming.length === 0 ? (
                <p className="text-xs text-theme-text-muted">{isES ? "No quedan resultados por publicar en este periodo." : "No results left to report in this period."}</p>
              ) : (
                <ul className="space-y-2">
                  {upcoming.map((r) => (
                    <li key={r.ticker + r.date} className="flex items-center justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <button className="font-mono font-bold text-theme-text-bright hover:text-emerald-500 cursor-pointer" onClick={() => onSelectTicker?.(r.ticker)}>
                          {r.ticker}
                        </button>
                        <span className="ml-2 text-xs text-theme-text-muted">{dayLabel(r.date, language)}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-xs text-theme-text-muted">{capText(r.marketCap)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </section>

          {mine.size > 0 && (
            <section className="bg-theme-card border border-theme-border rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-theme-text-bright">
                <Briefcase size={14} className="text-emerald-500" />
                {isES ? `Tu cartera en este periodo (${mineRows.length})` : `Your holdings this period (${mineRows.length})`}
              </div>
              {mineRows.length === 0 ? (
                <p className="text-xs text-theme-text-muted">{isES ? "Ninguna de tus empresas publica resultados en estas fechas." : "None of your holdings report in this period."}</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {mineRows.map((r) => {
                    const res = resultOf(r);
                    return (
                      <button
                        key={r.ticker + r.date}
                        onClick={() => onSelectTicker?.(r.ticker)}
                        className="text-left bg-theme-input border border-theme-border rounded-xl px-3 py-2 hover:border-emerald-500/60 cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-sm text-theme-text-bright">{r.ticker}</span>
                        </div>
                        <div className="text-[11px] text-theme-text-muted mt-0.5">
                          {dayLabel(r.date, language)} ·{" "}
                          {res === "pending" ? (
                            isES ? `estimado ${eps(r.epsEst)}` : `est. ${eps(r.epsEst)}`
                          ) : (
                            <span className={res === "beat" ? "text-emerald-500" : res === "miss" ? "text-rose-500" : ""}>
                              {eps(r.epsAct)} vs {eps(r.epsEst)}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
