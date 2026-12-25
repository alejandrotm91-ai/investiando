import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BrainCircuit, CheckCircle2, Download, Eye, Lightbulb, Loader2, RefreshCw, ShieldAlert, TrendingUp } from "lucide-react";
import type { PortfolioData } from "../types";
import { buildReportFacts, gatherReportData, portfolioSignature, SECTOR_ES, type ReportFacts } from "../utils/portfolioReport";

// Pestaña "Informe IA" de Your Portfolio: informe de la cartera para un inversor medio. Las cifras las
// calcula la app (utils/portfolioReport.ts) y Claude Opus 5.5 (esfuerzo alto) las explica
// (worker/aiReport.ts). El último informe de cada cartera se guarda en el servidor y solo se vuelve a
// generar si cambian las posiciones o se pulsa "Actualizar".
// Colores propios por tema (estilos en línea), para que las reglas de modo claro de index.css no los toquen.
// Los bloques de primer nivel son <section>/<header>, no <div>: una regla posicional de index.css pone
// fondo blanco a los div hijos directos del contenedor de las pestañas.

type Lang = "EN" | "ES";
type Theme = "light" | "dark";
type Status = "good" | "watch" | "alert";

interface AiReport {
  headline: string;
  status: Status;
  summary: string;
  strengths: string[];
  risks: string[];
  ideas: { title: string; text: string }[];
  sections: { id: string; status: Status; title: string; text: string }[];
  positions: { ticker: string; comment: string }[];
  glossary: { term: string; definition: string }[];
}
interface Stored {
  report: AiReport;
  facts: ReportFacts;
  signature: string;
  language: Lang;
  createdAt: number;
}

const palette = (theme: Theme) =>
  theme === "light"
    ? {
        panel: "#fbfaf7", card: "#ffffff", line: "#e3ded2", text: "#1b1917", muted: "#787366", soft: "#f3f0e8", track: "#ece8de",
        good: "#047857", goodSoft: "#e6f4ec", watch: "#b45309", watchSoft: "#fdf3e1", alert: "#b91c1c", alertSoft: "#fdecec",
        s1: "#2563eb", s2: "#8a8478", s3: "#d97706", cta: "#2b2a2e", ctaText: "#ffffff",
      }
    : {
        panel: "#0f111a", card: "#151826", line: "#262b3b", text: "#f1f5f9", muted: "#8b90a0", soft: "#1b1f2e", track: "#232838",
        good: "#34d399", goodSoft: "rgba(52,211,153,0.12)", watch: "#fbbf24", watchSoft: "rgba(251,191,36,0.12)", alert: "#fb7185", alertSoft: "rgba(251,113,133,0.12)",
        s1: "#60a5fa", s2: "#9ca3af", s3: "#f59e0b", cta: "#10b981", ctaText: "#04130d",
      };
type Pal = ReturnType<typeof palette>;

const T = (es: boolean, en: string, sp: string) => (es ? sp : en);

function fmtNum(v: number | null | undefined, es: boolean, digits = 1) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return v.toLocaleString(es ? "es-ES" : "en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
const fmtPct = (v: number | null | undefined, es: boolean, sign = false, digits = 1) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${sign && v > 0 ? "+" : ""}${fmtNum(v, es, digits)}${es ? " %" : "%"}`;
const fmtMoney = (v: number | null | undefined, es: boolean) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v < 0 ? "−" : ""}$${Math.abs(Math.round(v)).toLocaleString(es ? "es-ES" : "en-US")}`;
const fmtDate = (iso: string | number, es: boolean, withTime = false) =>
  new Date(typeof iso === "string" && iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString(es ? "es-ES" : "en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
const sectorName = (s: string, es: boolean) => (es ? SECTOR_ES[s] ?? s : s === "Funds" ? "Funds & ETFs" : s);

const statusMeta = (s: Status, es: boolean, p: Pal) =>
  ({
    good: { label: T(es, "Good", "Bien"), color: p.good, soft: p.goodSoft, Icon: CheckCircle2 },
    watch: { label: T(es, "Watch", "A vigilar"), color: p.watch, soft: p.watchSoft, Icon: Eye },
    alert: { label: T(es, "Attention", "Atención"), color: p.alert, soft: p.alertSoft, Icon: AlertTriangle },
  })[s] ?? { label: s, color: p.muted, soft: p.soft, Icon: Eye };

function StatusPill({ status, es, p, big = false }: { status: Status; es: boolean; p: Pal; big?: boolean }) {
  const m = statusMeta(status, es, p);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-bold uppercase tracking-wider shrink-0 ${big ? "px-3 py-1 text-[11px]" : "px-2 py-0.5 text-[10px]"}`}
      style={{ background: m.soft, color: m.color }}
    >
      <m.Icon size={big ? 14 : 12} strokeWidth={2.5} />
      {m.label}
    </span>
  );
}

function Tile({ label, value, sub, p, tone }: { label: string; value: string; sub?: string; p: Pal; tone?: string }) {
  return (
    <div className="rounded-xl px-3.5 py-3 min-w-0" style={{ background: p.soft }}>
      <div className="text-[10px] font-bold uppercase tracking-wider truncate" style={{ color: p.muted }}>{label}</div>
      <div className="text-lg sm:text-xl font-black mt-0.5 tabular-nums truncate" style={{ color: tone ?? p.text }}>{value}</div>
      {sub && <div className="text-[11px] mt-0.5 leading-snug" style={{ color: p.muted }}>{sub}</div>}
    </div>
  );
}

/** Barras horizontales con una escala común (admite negativos: el cero queda marcado). */
function HBars({ rows, p, es, unit = "pct" }: { rows: { label: string; value: number | null; color: string; note?: string }[]; p: Pal; es: boolean; unit?: "pct" | "pp" }) {
  const vals = rows.map((r) => r.value).filter((v): v is number => v !== null);
  if (!vals.length) return null;
  const min = Math.min(0, ...vals);
  const max = Math.max(0, ...vals);
  const span = max - min || 1;
  const zero = ((0 - min) / span) * 100;
  return (
    <div className="space-y-2">
      {rows.map((r) => {
        const v = r.value;
        const left = v === null ? zero : (Math.min(v, 0) - min) / span * 100;
        const width = v === null ? 0 : (Math.abs(v) / span) * 100;
        return (
          <div key={r.label} className="grid grid-cols-[minmax(0,7.5rem)_1fr_4.5rem] sm:grid-cols-[minmax(0,10rem)_1fr_5rem] items-center gap-2 text-xs">
            <span className="truncate font-semibold" style={{ color: p.text }} title={r.label}>{r.label}</span>
            <div className="relative h-3.5 rounded" style={{ background: p.track }}>
              {min < 0 && <div className="absolute top-0 bottom-0 w-px" style={{ left: `${zero}%`, background: p.muted }} />}
              {v !== null && <div className="absolute top-0.5 bottom-0.5 rounded-sm" style={{ left: `${left}%`, width: `${Math.max(width, 0.8)}%`, background: r.color }} />}
            </div>
            <span className="text-right font-bold tabular-nums" style={{ color: p.text }}>{v === null ? "—" : unit === "pct" ? fmtPct(v, es, min < 0) : fmtNum(v, es)}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Exposición a cada empresa: parte directa y parte a través de fondos, apiladas. */
function ExposureBars({ rows, p, es }: { rows: NonNullable<ReportFacts["exposure"]>; p: Pal; es: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.totalPct));
  return (
    <div>
      <div className="flex items-center gap-4 text-[11px] mb-2" style={{ color: p.muted }}>
        <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: p.s1 }} />{T(es, "Direct", "Directa")}</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: p.s3 }} />{T(es, "Through funds", "A través de fondos")}</span>
      </div>
      <div className="space-y-1.5">
        {rows.map((r) => (
          <div key={r.ticker} className="grid grid-cols-[4.5rem_1fr_3.5rem] items-center gap-2 text-xs" title={`${r.name} · ${T(es, "via", "vía")} ${r.funds.join(", ")}`}>
            <span className="font-semibold truncate" style={{ color: p.text }}>{r.ticker}</span>
            <div className="flex h-2.5 gap-[2px]">
              {r.directPct > 0 && <div className="rounded-sm" style={{ width: `${(r.directPct / max) * 100}%`, background: p.s1 }} />}
              <div className="rounded-sm" style={{ width: `${Math.max(0.8, (r.viaFundsPct / max) * 100)}%`, background: p.s3 }} />
            </div>
            <span className="text-right font-bold tabular-nums" style={{ color: p.text }}>{fmtPct(r.totalPct, es)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Sectores: dos barras por sector (cartera y S&P 500), con leyenda. */
function SectorBars({ facts, p, es }: { facts: ReportFacts; p: Pal; es: boolean }) {
  const rows = facts.sectors.filter((s) => s.weightPct > 0 || (s.sp500Pct ?? 0) >= 2);
  const max = Math.max(1, ...rows.map((r) => Math.max(r.weightPct, r.sp500Pct ?? 0)));
  return (
    <div>
      <div className="flex items-center gap-4 text-[11px] mb-2" style={{ color: p.muted }}>
        <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: p.s1 }} />{T(es, "Your portfolio", "Tu cartera")}</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: p.s2 }} />S&P 500</span>
      </div>
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.sector} className="grid grid-cols-[minmax(0,8rem)_1fr_4.5rem] sm:grid-cols-[minmax(0,10rem)_1fr_6rem] items-center gap-2 text-xs">
            <span className="truncate font-semibold" style={{ color: p.text }}>{sectorName(r.sector, es)}</span>
            <div className="space-y-[2px]">
              <div className="h-2 rounded-sm" style={{ width: `${Math.max((r.weightPct / max) * 100, r.weightPct > 0 ? 1 : 0)}%`, background: p.s1 }} />
              <div className="h-2 rounded-sm" style={{ width: `${((r.sp500Pct ?? 0) / max) * 100}%`, background: p.s2 }} />
            </div>
            <span className="text-right tabular-nums leading-tight" style={{ color: p.text }}>
              <b>{fmtPct(r.weightPct, es)}</b>
              <span className="block text-[10px]" style={{ color: p.muted }}>{r.sp500Pct === null ? "" : fmtPct(r.sp500Pct, es)}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function FactorBars({ h, p, es }: { h: NonNullable<ReportFacts["health"]>; p: Pal; es: boolean }) {
  const rows = [
    { k: T(es, "Growth", "Crecimiento"), v: h.growth },
    { k: T(es, "Quality", "Calidad"), v: h.quality },
    { k: T(es, "Stability", "Estabilidad"), v: h.stability },
    { k: T(es, "Valuation", "Valoración"), v: h.valuation },
  ];
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.k} className="grid grid-cols-[6.5rem_1fr_2.5rem] items-center gap-2 text-xs">
          <span className="font-semibold" style={{ color: p.text }}>{r.k}</span>
          <div className="relative h-3 rounded" style={{ background: p.track }}>
            <div className="absolute top-0.5 bottom-0.5 left-0 rounded-sm" style={{ width: `${Math.max(0, Math.min(100, r.v))}%`, background: r.v >= 60 ? p.good : r.v >= 40 ? p.s1 : p.watch }} />
            <div className="absolute -top-0.5 -bottom-0.5 w-px" style={{ left: "50%", background: p.muted }} title={T(es, "Sector average", "Media del sector")} />
          </div>
          <span className="text-right font-bold tabular-nums" style={{ color: p.text }}>{Math.round(r.v)}</span>
        </div>
      ))}
      <div className="text-[10px]" style={{ color: p.muted }}>{T(es, "0-100 · the line marks the sector average (50)", "0-100 · la línea marca la media de su sector (50)")}</div>
    </div>
  );
}

function ValuationMixBar({ facts, p, es }: { facts: ReportFacts; p: Pal; es: boolean }) {
  const m = facts.valuationMix;
  const parts = [
    { k: T(es, "Cheap", "Barata"), v: m.cheapPct, c: p.good },
    { k: T(es, "Fairly priced", "En precio"), v: m.fairPct, c: p.s1 },
    { k: T(es, "Expensive", "Cara"), v: m.expensivePct, c: p.alert },
    { k: T(es, "No valuation", "Sin valorar"), v: m.unknownPct, c: p.s2 },
  ].filter((x) => x.v > 0);
  return (
    <div>
      <div className="flex h-4 rounded overflow-hidden gap-[2px]" style={{ background: p.card }}>
        {parts.map((x) => <div key={x.k} style={{ width: `${x.v}%`, background: x.c }} title={`${x.k}: ${fmtPct(x.v, es)}`} />)}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[11px]" style={{ color: p.muted }}>
        {parts.map((x) => (
          <span key={x.k} className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: x.c }} />
            {x.k} <b style={{ color: p.text }}>{fmtPct(x.v, es)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

const VAL_LABEL = (l: string, es: boolean) =>
  ({ cheap: T(es, "Cheap", "Barata"), fair: T(es, "Fair", "En precio"), expensive: T(es, "Expensive", "Cara"), unknown: "—" })[l] ?? "—";

/** Visual de cada apartado (cifras de la app, no de la IA). */
function SectionVisual({ id, facts, p, es }: { id: string; facts: ReportFacts; p: Pal; es: boolean }) {
  switch (id) {
    case "performance": {
      const perf = facts.performance1y;
      if (!perf) return null;
      return (
        <div className="space-y-3">
          <HBars
            p={p}
            es={es}
            rows={[
              { label: T(es, "Your portfolio", "Tu cartera"), value: perf.portfolioPct, color: p.s1 },
              { label: "S&P 500", value: perf.sp500Pct, color: p.s2 },
              { label: "Nasdaq-100", value: perf.nasdaqPct, color: p.s3 },
            ]}
          />
          <div className="text-[11px]" style={{ color: p.muted }}>
            {T(es, "Last 12 months with today's holdings.", "Últimos 12 meses con las posiciones actuales.")}{" "}
            {perf.maxDrawdownPct !== null && perf.maxDrawdownPct < 0 && perf.maxDrawdownFrom && perf.maxDrawdownTo
              ? T(es, `Largest drop: ${fmtPct(perf.maxDrawdownPct, es)} (${fmtDate(perf.maxDrawdownFrom, es)} – ${fmtDate(perf.maxDrawdownTo, es)}).`, `Mayor caída: ${fmtPct(perf.maxDrawdownPct, es)} (${fmtDate(perf.maxDrawdownFrom, es)} – ${fmtDate(perf.maxDrawdownTo, es)}).`)
              : ""}
          </div>
        </div>
      );
    }
    case "diversification": {
      const top = facts.positions.slice(0, 8);
      return (
        <div className="grid lg:grid-cols-2 gap-5">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider mb-2" style={{ color: p.muted }}>{T(es, "Largest positions", "Mayores posiciones")}</div>
            <HBars p={p} es={es} rows={top.map((x) => ({ label: x.ticker, value: x.weightPct, color: p.s1 }))} />
            <div className="grid grid-cols-2 gap-2 mt-3">
              <Tile p={p} label={T(es, "Top 3 weight", "Peso de las 3 mayores")} value={fmtPct(facts.concentration.top3Pct, es)} />
              <Tile p={p} label={T(es, "Equivalent positions", "Posiciones equivalentes")} value={fmtNum(facts.concentration.effectivePositions, es)} sub={T(es, `of ${facts.totals.positions} held`, `de ${facts.totals.positions} que tienes`)} />
            </div>
          </div>
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider mb-2" style={{ color: p.muted }}>{T(es, "Sectors vs S&P 500", "Sectores frente al S&P 500")}</div>
            <SectorBars facts={facts} p={p} es={es} />
            {facts.positions.some((x) => x.kind === "fund" && x.fund?.sectors?.length) && (
              <div className="text-[10px] mt-2" style={{ color: p.muted }}>{T(es, "Funds and ETFs are split across the sectors of the companies they hold.", "Los fondos y ETF se reparten entre los sectores de las empresas que llevan dentro.")}</div>
            )}
          </div>
          {facts.exposure?.length ? (
            <div className="lg:col-span-2">
              <div className="text-[11px] font-bold uppercase tracking-wider mb-2" style={{ color: p.muted }}>{T(es, "Real exposure to each company (direct + through funds)", "Exposición real a cada empresa (directa + a través de fondos)")}</div>
              <ExposureBars rows={facts.exposure.slice(0, 10)} p={p} es={es} />
            </div>
          ) : null}
        </div>
      );
    }
    case "risk": {
      const r = facts.risk;
      return (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <Tile p={p} label="Beta" value={fmtNum(r.beta, es, 2)} sub={T(es, "1 = moves like the S&P 500", "1 = se mueve como el S&P 500")} />
          <Tile p={p} label={T(es, "If the market falls 20%", "Si el mercado cae un 20 %")} value={fmtPct(r.dropIfMarketFalls20Pct, es)} sub={T(es, "approximate", "aproximado")} tone={p.alert} />
          {facts.performance1y?.maxDrawdownPct !== null && facts.performance1y?.maxDrawdownPct !== undefined && (
            <Tile p={p} label={T(es, "Largest drop (1Y)", "Mayor caída (1 año)")} value={fmtPct(facts.performance1y.maxDrawdownPct, es)} />
          )}
        </div>
      );
    }
    case "margin": {
      const m = facts.margin;
      if (!m) return null;
      return (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <Tile p={p} label={T(es, "Loan", "Préstamo")} value={fmtMoney(m.loan, es)} sub={T(es, `${fmtPct(m.loanPctOfPortfolio, es)} of the portfolio`, `${fmtPct(m.loanPctOfPortfolio, es)} de la cartera`)} />
          <Tile p={p} label={T(es, "Interest per year", "Intereses al año")} value={fmtMoney(m.annualInterest, es)} sub={T(es, `at ${fmtPct(m.interestRatePct, es, false, 2)}`, `al ${fmtPct(m.interestRatePct, es, false, 2)}`)} />
          <Tile p={p} label={T(es, "Room before a margin call", "Margen hasta la llamada")} value={fmtPct(m.dropBeforeMarginCallPct === null ? null : -m.dropBeforeMarginCallPct, es)} sub={T(es, "portfolio drop (30% maintenance)", "caída de la cartera (mantenimiento 30 %)")} tone={p.watch} />
          <Tile p={p} label={T(es, "Interest vs dividends", "Intereses frente a dividendos")} value={fmtPct(m.interestVsDividendsPct, es, false, 0)} />
        </div>
      );
    }
    case "quality": {
      const h = facts.health;
      if (!h) return null;
      return (
        <div className="grid sm:grid-cols-[11rem_1fr] gap-4 items-center">
          <Tile p={p} label={T(es, "Health score", "Score de salud")} value={`${h.score} · ${h.grade}`} sub={`${h.label} · ${T(es, "covers", "cubre el")} ${fmtPct(h.coveragePct, es, false, 0)}`} />
          <FactorBars h={h} p={p} es={es} />
        </div>
      );
    }
    case "valuation":
      return (
        <div className="space-y-3">
          <ValuationMixBar facts={facts} p={p} es={es} />
          {facts.valuationMix.weightedPe !== null && (
            <div className="text-[11px]" style={{ color: p.muted }}>
              {facts.positions.some((x) => x.fund?.lookThrough?.pe)
                ? T(es, "Average P/E of your stocks and funds (looking through each fund):", "PER medio de tus acciones y fondos (mirando dentro de cada fondo):")
                : T(es, "Average P/E of your stocks:", "PER medio de tus acciones:")} <b style={{ color: p.text }}>{fmtNum(facts.valuationMix.weightedPe, es)}</b>
            </div>
          )}
        </div>
      );
    case "outlook":
      return (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <Tile p={p} label={T(es, "Expected return / year", "Rentabilidad esperada / año")} value={fmtPct(facts.expectedReturn.portfolioPct, es, true)} sub={T(es, `5-year model estimate · covers ${fmtPct(facts.expectedReturn.coveragePct, es, false, 0)}`, `estimación del modelo a 5 años · cubre el ${fmtPct(facts.expectedReturn.coveragePct, es, false, 0)}`)} tone={p.s1} />
        </div>
      );
    case "dividends":
      return (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <Tile p={p} label={T(es, "Dividends per year", "Dividendos al año")} value={fmtMoney(facts.dividends.annualIncome, es)} />
          <Tile p={p} label={T(es, "Dividend yield", "Rentabilidad por dividendo")} value={fmtPct(facts.dividends.yieldPct, es, false, 2)} />
          <Tile p={p} label={T(es, "Positions that pay", "Posiciones que pagan")} value={`${facts.dividends.payers} / ${facts.totals.positions}`} />
        </div>
      );
    case "events": {
      const ev = facts.upcomingEarnings;
      const prev = facts.positions.filter((x) => x.earningsPreview);
      if (!ev.length && !prev.length) return null;
      return (
        <div className="flex flex-wrap gap-2">
          {ev.map((e) => (
            <span key={e.ticker} className="rounded-lg px-2.5 py-1.5 text-xs" style={{ background: p.soft, color: p.text }}>
              <b>{e.ticker}</b> · {fmtDate(e.date, es)} <span style={{ color: p.muted }}>({e.daysAway === 0 ? T(es, "today", "hoy") : T(es, `in ${e.daysAway} d`, `en ${e.daysAway} d`)})</span>
            </span>
          ))}
          {prev.map((x) => (
            <span key={`pv-${x.ticker}`} className="rounded-lg px-2.5 py-1.5 text-xs" style={{ background: p.soft, color: p.text }}>
              <b>{x.ticker}</b> · {T(es, "results announced", "resultados anunciados")} {x.earningsPreview!.period}
              {x.earningsPreview!.revenueGrowthPct !== null && <span style={{ color: p.muted }}> · {T(es, "revenue", "ingresos")} {fmtPct(x.earningsPreview!.revenueGrowthPct, es, true)}</span>}
            </span>
          ))}
        </div>
      );
    }
    default:
      return null;
  }
}

/** Versión imprimible (Descargar PDF → diálogo de impresión del navegador). */
function printableHtml(st: Stored, es: boolean): string {
  const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
  const { report: r, facts: f } = st;
  const lbl = (s: Status) => ({ good: T(es, "Good", "Bien"), watch: T(es, "Watch", "A vigilar"), alert: T(es, "Attention", "Atención") })[s];
  const comments = new Map(r.positions.map((x) => [x.ticker, x.comment]));
  const rows = f.positions
    .map(
      (x) =>
        `<tr><td><b>${esc(x.ticker)}</b><br><span class="m">${esc(x.name)}</span></td><td>${fmtPct(x.weightPct, es)}</td><td>${fmtPct(x.gainPct, es, true)}</td><td>${x.health ? `${x.health.score} · ${x.health.grade}` : "—"}</td><td>${VAL_LABEL(x.valuation.label, es)}</td><td>${fmtPct(x.expectedReturnPct, es, true)}</td><td>${esc(comments.get(x.ticker) || "")}</td></tr>`
    )
    .join("");
  return `<!doctype html><html lang="${es ? "es" : "en"}"><head><meta charset="utf-8"><title>${esc(T(es, "Portfolio report", "Informe de cartera"))} · investiando</title>
<style>
body{font:13px/1.5 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1b1917;margin:32px;max-width:900px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 6px}.m{color:#787366;font-size:11px}
.pill{display:inline-block;padding:2px 8px;border-radius:99px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;border:1px solid #ccc;margin-left:6px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}ul{margin:4px 0;padding-left:18px}
table{border-collapse:collapse;width:100%;font-size:11px}td,th{border-bottom:1px solid #e3ded2;padding:5px 6px;text-align:left;vertical-align:top}th{color:#787366;font-weight:600}
.k{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:12px}.k div{background:#f3f0e8;border-radius:8px;padding:8px}.k b{display:block;font-size:16px}
@media print{body{margin:12mm}}
</style></head><body>
<div class="m">investiando · ${esc(fmtDate(st.createdAt, es, true))}</div>
<h1>${esc(r.headline)}<span class="pill">${lbl(r.status)}</span></h1>
<p>${esc(r.summary)}</p>
<div class="k">
<div><span class="m">${T(es, "Value", "Valor")}</span><b>${fmtMoney(f.totals.value, es)}</b></div>
<div><span class="m">${T(es, "Total gain", "Ganancia total")}</span><b>${fmtPct(f.totals.gainPct, es, true)}</b></div>
<div><span class="m">${T(es, "12 months vs S&P 500", "12 meses vs S&P 500")}</span><b>${fmtPct(f.performance1y?.portfolioPct, es, true)} / ${fmtPct(f.performance1y?.sp500Pct, es, true)}</b></div>
<div><span class="m">${T(es, "Expected return / year", "Rentabilidad esperada / año")}</span><b>${fmtPct(f.expectedReturn.portfolioPct, es, true)}</b></div>
</div>
<div class="grid">
<div><h2>${T(es, "Strengths", "Puntos fuertes")}</h2><ul>${r.strengths.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>
<div><h2>${T(es, "Risks", "Riesgos")}</h2><ul>${r.risks.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>
<div><h2>${T(es, "Ideas to consider", "Ideas a considerar")}</h2><ul>${r.ideas.map((x) => `<li><b>${esc(x.title)}.</b> ${esc(x.text)}</li>`).join("")}</ul></div>
</div>
${r.sections.map((s) => `<h2>${esc(s.title)}<span class="pill">${lbl(s.status)}</span></h2><p>${esc(s.text)}</p>`).join("")}
<h2>${T(es, "Your positions", "Tus posiciones")}</h2>
<table><tr><th>${T(es, "Position", "Posición")}</th><th>${T(es, "Weight", "Peso")}</th><th>${T(es, "Gain", "Ganancia")}</th><th>${T(es, "Health", "Salud")}</th><th>${T(es, "Valuation", "Valoración")}</th><th>${T(es, "Exp. return", "Rent. esperada")}</th><th>${T(es, "Comment", "Comentario")}</th></tr>${rows}</table>
${r.glossary.length ? `<h2>${T(es, "Glossary", "Glosario")}</h2><ul>${r.glossary.map((g) => `<li><b>${esc(g.term)}:</b> ${esc(g.definition)}</li>`).join("")}</ul>` : ""}
<p class="m" style="margin-top:24px">${esc(DISCLAIMER(es))}</p>
</body></html>`;
}

const DISCLAIMER = (es: boolean) =>
  T(
    es,
    "Educational report written by AI (Claude) from figures calculated by investiando with SEC and Yahoo Finance data. It is not financial advice and does not know your personal situation. Past returns and model estimates do not guarantee future results.",
    "Informe educativo redactado por IA (Claude) a partir de cifras calculadas por investiando con datos de la SEC y Yahoo Finance. No es asesoramiento financiero y no conoce tu situación personal. Las rentabilidades pasadas y las estimaciones del modelo no garantizan resultados futuros."
  );

export default function PortfolioAIReport({
  portfolio,
  portfolioId,
  language,
  theme,
}: {
  portfolio: PortfolioData;
  portfolioId: string;
  language: Lang;
  theme: Theme;
}) {
  const es = language === "ES";
  const p = palette(theme);
  const [stored, setStored] = useState<Stored | null>(null);
  const [phase, setPhase] = useState<"loading" | "idle" | "gathering" | "writing" | "error">("loading");
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const autoTried = useRef<Set<string>>(new Set());
  // false: el servidor tiene desactivada la generación (AI_REPORT_ENABLED); se ve el guardado, si lo hay
  const [enabled, setEnabled] = useState(true);
  const busy = phase === "gathering" || phase === "writing";

  const positions = portfolio?.positions || [];
  const signature = useMemo(() => portfolioSignature(positions), [positions]);
  const hasStocks = positions.some((x) => !x.isCash && x.ticker && x.ticker !== "MARGIN_PAID");
  // Precios provisionales (Yahoo aún sin responder): se espera para no generar con cifras malas
  const pricesReady = hasStocks && positions.every((x) => x.isCash || x.ticker === "MARGIN_PAID" || (x.price > 0 && x.dataSource !== "synthetic"));

  // Informe guardado de esta cartera
  useEffect(() => {
    let alive = true;
    setPhase("loading");
    setStored(null);
    fetch(`/api/portfolio/ai-report?portfolioId=${encodeURIComponent(portfolioId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive) return;
        if (j?.report) setStored(j as Stored);
        setEnabled(j?.enabled !== false);
        setPhase("idle");
      })
      .catch(() => alive && setPhase("idle"));
    return () => {
      alive = false;
    };
  }, [portfolioId]);

  const generate = useCallback(async () => {
    if (busy) return;
    setError(null);
    setPhase("gathering");
    setProgress({ done: 0, total: 0 });
    try {
      const data = await gatherReportData(positions, (done, total) => setProgress({ done, total }));
      const facts = buildReportFacts(positions, data, language);
      setPhase("writing");
      setElapsed(0);
      const res = await fetch("/api/portfolio/ai-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ portfolioId, signature, language, facts }),
      });
      const txt = await res.text();
      let j: any = null;
      try {
        j = JSON.parse(txt.trim());
      } catch {
        j = null;
      }
      if (!res.ok || !j || j.error) throw new Error(j?.error || T(es, "The report could not be generated.", "No se pudo generar el informe."));
      setStored(j as Stored);
      setPhase("idle");
    } catch (e: any) {
      setError(String(e?.message || e));
      setPhase("error");
    }
  }, [busy, positions, language, portfolioId, signature, es]);

  // Se genera solo la primera vez y cuando cambian las posiciones (una vez por firma)
  useEffect(() => {
    if (phase !== "idle" || !pricesReady || !enabled) return;
    if (stored && stored.signature === signature) return;
    const key = `${portfolioId}#${signature}`;
    if (autoTried.current.has(key)) return;
    autoTried.current.add(key);
    generate();
  }, [phase, pricesReady, enabled, stored, signature, portfolioId, generate]);

  useEffect(() => {
    if (phase !== "writing") return;
    const t0 = Date.now();
    const id = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [phase]);

  const download = () => {
    if (!stored) return;
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(printableHtml(stored, stored.language === "ES"));
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 400);
  };

  const card = { background: p.card, border: `1px solid ${p.line}` };

  if (!hasStocks) {
    return (
      <div className="rounded-2xl p-8 text-center text-sm" style={{ ...card, color: p.muted }}>
        {T(es, "Add positions to your portfolio to get an AI report.", "Añade posiciones a tu cartera para obtener el informe con IA.")}
      </div>
    );
  }

  const progressBox = busy && (
    <section className="rounded-2xl p-6 sm:p-8 flex flex-col items-center text-center gap-3" style={card}>
      <Loader2 size={28} className="animate-spin" style={{ color: p.s1 }} />
      <div className="text-sm font-bold" style={{ color: p.text }}>
        {phase === "gathering"
          ? T(es, "Gathering your positions' data", "Reuniendo los datos de tus posiciones")
          : T(es, "Claude is analysing your portfolio", "Claude está analizando tu cartera")}
      </div>
      <div className="text-xs max-w-md" style={{ color: p.muted }}>
        {phase === "gathering"
          ? progress.total > 0
            ? T(es, `Financial statements, valuation and results · ${progress.done} of ${progress.total}`, `Estados financieros, valoración y resultados · ${progress.done} de ${progress.total}`)
            : T(es, "Financial statements, valuation and results…", "Estados financieros, valoración y resultados…")
          : T(es, `This usually takes 1-3 minutes. Keep this tab open. · ${elapsed} s`, `Suele tardar de 1 a 3 minutos. Mantén esta pestaña abierta. · ${elapsed} s`)}
      </div>
      {phase === "gathering" && progress.total > 0 && (
        <div className="w-full max-w-xs h-1.5 rounded-full overflow-hidden" style={{ background: p.track }}>
          <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${(progress.done / progress.total) * 100}%`, background: p.s1 }} />
        </div>
      )}
    </section>
  );

  if (phase === "loading") {
    return (
      <div className="rounded-2xl p-8 flex justify-center" style={card}>
        <Loader2 size={22} className="animate-spin" style={{ color: p.muted }} />
      </div>
    );
  }

  const disabledNote = T(
    es,
    "The AI report is temporarily unavailable. We'll turn it back on soon.",
    "El Informe IA está desactivado temporalmente. Volveremos a activarlo pronto."
  );

  if (!stored && !enabled) {
    return (
      <section className="rounded-2xl p-8 flex flex-col items-center text-center gap-4" style={card}>
        <BrainCircuit size={30} style={{ color: p.muted }} />
        <div className="text-sm max-w-md" style={{ color: p.text }}>{disabledNote}</div>
      </section>
    );
  }

  if (!stored) {
    return (
      <div className="space-y-4">
        {progressBox}
        {!busy && (
          <section className="rounded-2xl p-8 flex flex-col items-center text-center gap-4" style={card}>
            <BrainCircuit size={30} style={{ color: p.s1 }} />
            <div className="text-sm max-w-md" style={{ color: p.text }}>
              {error ??
                (pricesReady
                  ? T(es, "Get a plain-language report on your portfolio: performance, diversification, risk, quality and valuation.", "Obtén un informe claro de tu cartera: rentabilidad, diversificación, riesgo, calidad y valoración.")
                  : T(es, "Waiting for live prices…", "Esperando los precios en vivo…"))}
            </div>
            <button
              type="button"
              onClick={generate}
              disabled={!pricesReady}
              className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold uppercase tracking-wider disabled:opacity-50 cursor-pointer"
              style={{ background: p.cta, color: p.ctaText }}
            >
              <BrainCircuit size={14} />
              {error ? T(es, "Try again", "Reintentar") : T(es, "Generate report", "Generar informe")}
            </button>
          </section>
        )}
      </div>
    );
  }

  const { report: r, facts: f } = stored;
  const rEs = stored.language === "ES";
  const stale = stored.signature !== signature;
  const comments = new Map(r.positions.map((x) => [x.ticker, x.comment]));
  const overall = statusMeta(r.status, es, p);

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Cabecera: fecha, actualizar y PDF */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <BrainCircuit size={18} style={{ color: p.s1 }} />
            <h2 className="text-base sm:text-lg font-black" style={{ color: p.text }}>{T(es, "Your portfolio report", "Informe de tu cartera")}</h2>
          </div>
          <div className="text-[11px] mt-0.5" style={{ color: p.muted }}>
            {fmtDate(stored.createdAt, es, true)} · {T(es, "written by Claude Opus 5.5", "redactado por Claude Opus 5.5")}
          </div>
        </div>
        <div className="flex gap-2 shrink-0">
          {enabled && (
            <button type="button" onClick={generate} disabled={busy || !pricesReady} className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-bold uppercase tracking-wider disabled:opacity-50 cursor-pointer" style={{ border: `1px solid ${p.line}`, color: p.text, background: p.card }}>
              <RefreshCw size={13} className={busy ? "animate-spin" : ""} />
              {T(es, "Update", "Actualizar")}
            </button>
          )}
          <button type="button" onClick={download} className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-bold uppercase tracking-wider cursor-pointer" style={{ background: p.cta, color: p.ctaText }}>
            <Download size={13} />
            PDF
          </button>
        </div>
      </header>

      {progressBox}
      {error && !busy && (
        <section className="rounded-xl px-4 py-3 text-xs flex items-center gap-2" style={{ background: p.alertSoft, color: p.alert }}>
          <ShieldAlert size={14} className="shrink-0" />
          {error}
        </section>
      )}
      {stale && !busy && (
        <section className="rounded-xl px-4 py-3 text-xs flex items-center gap-2" style={{ background: p.watchSoft, color: p.watch }}>
          <Eye size={14} className="shrink-0" />
          {enabled
            ? T(es, "Your positions changed since this report. Press Update to refresh it.", "Tus posiciones han cambiado desde este informe. Pulsa Actualizar para rehacerlo.")
            : `${T(es, "Your positions changed since this report.", "Tus posiciones han cambiado desde este informe.")} ${disabledNote}`}
        </section>
      )}

      {/* Resumen en 30 segundos */}
      <section className="rounded-2xl p-5 sm:p-6" style={{ ...card, borderLeft: `4px solid ${overall.color}` }}>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <StatusPill status={r.status} es={es} p={p} big />
          <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: p.muted }}>{T(es, "In 30 seconds", "En 30 segundos")}</span>
        </div>
        <h3 className="text-lg sm:text-xl font-black leading-snug" style={{ color: p.text }}>{r.headline}</h3>
        <p className="text-sm mt-2 leading-relaxed" style={{ color: p.text }}>{r.summary}</p>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mt-4">
          <Tile p={p} label={T(es, "Portfolio value", "Valor de la cartera")} value={fmtMoney(f.totals.value, es)} sub={`${T(es, "Total gain", "Ganancia total")} ${fmtPct(f.totals.gainPct, es, true)}`} />
          <Tile p={p} label={T(es, "12 months", "12 meses")} value={fmtPct(f.performance1y?.portfolioPct, es, true)} sub={`S&P 500 ${fmtPct(f.performance1y?.sp500Pct, es, true)}`} />
          <Tile p={p} label={T(es, "Health score", "Score de salud")} value={f.health ? `${f.health.score} · ${f.health.grade}` : "—"} sub={f.health?.label} />
          <Tile p={p} label={T(es, "Expected return / year", "Rentabilidad esperada / año")} value={fmtPct(f.expectedReturn.portfolioPct, es, true)} sub={T(es, "model estimate, 5 years", "estimación del modelo, 5 años")} />
        </div>

        <div className="grid md:grid-cols-3 gap-4 mt-5">
          {[
            { title: T(es, "Strengths", "Puntos fuertes"), items: r.strengths, Icon: TrendingUp, color: p.good },
            { title: T(es, "Risks", "Riesgos"), items: r.risks, Icon: AlertTriangle, color: p.alert },
          ].map((col) => (
            <div key={col.title}>
              <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider mb-2" style={{ color: col.color }}>
                <col.Icon size={14} />
                {col.title}
              </div>
              <ul className="space-y-2">
                {col.items.map((x, i) => (
                  <li key={i} className="text-[13px] leading-snug pl-3 relative" style={{ color: p.text }}>
                    <span className="absolute left-0 top-[0.55em] w-1.5 h-1.5 rounded-full" style={{ background: col.color }} />
                    {x}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider mb-2" style={{ color: p.s1 }}>
              <Lightbulb size={14} />
              {T(es, "Ideas to consider", "Ideas a considerar")}
            </div>
            <ul className="space-y-2">
              {r.ideas.map((x, i) => (
                <li key={i} className="text-[13px] leading-snug" style={{ color: p.text }}>
                  <b>{x.title}.</b> <span style={{ color: p.muted }}>{x.text}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Apartados */}
      {r.sections.map((s) => (
        <section key={s.id} className="rounded-2xl p-5 sm:p-6" style={card}>
          <div className="flex items-start justify-between gap-3 mb-2">
            <h3 className="text-[15px] font-black" style={{ color: p.text }}>{s.title}</h3>
            <StatusPill status={s.status} es={es} p={p} />
          </div>
          <p className="text-[13px] leading-relaxed mb-4" style={{ color: p.text }}>{s.text}</p>
          <SectionVisual id={s.id} facts={f} p={p} es={rEs} />
        </section>
      ))}

      {/* Posiciones */}
      <section className="rounded-2xl p-5 sm:p-6" style={card}>
        <h3 className="text-[15px] font-black mb-3" style={{ color: p.text }}>{T(es, "Position by position", "Posición a posición")}</h3>
        <div className="overflow-x-auto -mx-2">
          <table className="w-full text-xs min-w-[720px]">
            <thead>
              <tr style={{ color: p.muted }}>
                {[T(es, "Position", "Posición"), T(es, "Weight", "Peso"), T(es, "Gain", "Ganancia"), T(es, "Health", "Salud"), T(es, "Valuation", "Valoración"), T(es, "Exp. return", "Rent. esperada"), T(es, "Comment", "Comentario")].map((h, i) => (
                  <th key={h} className={`px-2 py-2 font-semibold text-[10px] uppercase tracking-wider ${i > 0 && i < 6 ? "text-right" : "text-left"}`} style={{ borderBottom: `1px solid ${p.line}` }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {f.positions.map((x) => {
                const vc = x.valuation.label === "cheap" ? p.good : x.valuation.label === "expensive" ? p.alert : x.valuation.label === "fair" ? p.s1 : p.muted;
                return (
                  <tr key={x.ticker} style={{ borderBottom: `1px solid ${p.line}` }}>
                    <td className="px-2 py-2.5 align-top">
                      <div className="font-black" style={{ color: p.text }}>{x.ticker}{x.isMargin && <span className="ml-1 text-[9px] font-bold" style={{ color: p.watch }}>{T(es, "MARGIN", "MARGEN")}</span>}</div>
                      <div className="text-[10px] truncate max-w-[9rem]" style={{ color: p.muted }}>{x.name}</div>
                    </td>
                    <td className="px-2 py-2.5 text-right align-top tabular-nums font-bold" style={{ color: p.text }}>{fmtPct(x.weightPct, rEs)}</td>
                    <td className="px-2 py-2.5 text-right align-top tabular-nums" style={{ color: (x.gainPct ?? 0) >= 0 ? p.good : p.alert }}>{fmtPct(x.gainPct, rEs, true)}</td>
                    <td className="px-2 py-2.5 text-right align-top tabular-nums" style={{ color: p.text }}>{x.health ? `${x.health.score} · ${x.health.grade}` : x.kind === "fund" ? T(es, "Fund", "Fondo") : "—"}</td>
                    <td className="px-2 py-2.5 text-right align-top font-bold" style={{ color: vc }}>{VAL_LABEL(x.valuation.label, es)}</td>
                    <td className="px-2 py-2.5 text-right align-top tabular-nums" style={{ color: p.text }}>{fmtPct(x.expectedReturnPct, rEs, true)}</td>
                    <td className="px-2 py-2.5 align-top leading-snug" style={{ color: p.text }}>{comments.get(x.ticker) || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="text-[10px] mt-2" style={{ color: p.muted }}>
          {T(
            es,
            "Valuation: median of fair value (EPS × 10-year median P/E), base-case intrinsic value and analysts' average target vs price. Cheap ≥ +15%, expensive ≤ −15%.",
            "Valoración: mediana del valor razonable (BPA × PER mediano de 10 años), el valor intrínseco base y el objetivo medio de los analistas frente al precio. Barata ≥ +15 %, cara ≤ −15 %."
          )}
        </div>
      </section>

      {/* Glosario */}
      {r.glossary.length > 0 && (
        <section className="rounded-2xl p-5 sm:p-6" style={card}>
          <h3 className="text-[15px] font-black mb-3" style={{ color: p.text }}>{T(es, "Glossary", "Glosario")}</h3>
          <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-2.5">
            {r.glossary.map((g) => (
              <div key={g.term} className="text-[13px] leading-snug">
                <dt className="font-bold inline" style={{ color: p.text }}>{g.term}: </dt>
                <dd className="inline" style={{ color: p.muted }}>{g.definition}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <p className="text-[11px] leading-relaxed px-1" style={{ color: p.muted }}>{DISCLAIMER(es)}</p>
    </div>
  );
}
