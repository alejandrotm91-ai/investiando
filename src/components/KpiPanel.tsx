import React, { useEffect, useMemo, useState } from "react";
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LabelList } from "recharts";
import { Activity, Info, ExternalLink, Loader2 } from "lucide-react";

// KPIs operativos de cada empresa (capa 5 de la SEC): viajes y reservas de Uber, suscriptores y
// ARM de Netflix… Salen de los comunicados de resultados (8-K) leídos con Claude y validados con los
// ingresos de la SEC. Datos: GET /api/sec/kpis/:ticker (src/worker/sec/kpis.ts).

interface KpiMeta { key: string; en: string; es: string; unit: "M" | "$M" | "$" | "%" | "share" | "n" | "GWh" | "d" | "kbd" | "mmcfd"; kind: "flow" | "stock" | "avg" }
interface KpiChart {
  id: string; en: string; es: string; type: "bar" | "stack" | "line"; keys: string[];
  derived?: "per_user_month" | "take_rate" | "margins" | "guidance";
  series?: { key: string; en: string; es: string; rev: string; cost: string }[];
  total?: string; // KPI con la suma de las líneas (para comparar si el periodo anterior no las trae)
  newLines?: boolean; // una línea que falta antes es un producto que aún no existía (= 0)
}
interface KpiPoint { date: string; values: Record<string, number>; confirmed: Record<string, boolean> }
interface KpiData {
  ticker: string;
  kpis: KpiMeta[];
  charts: KpiChart[];
  note: { en: string; es: string } | null;
  points: KpiPoint[];
  releases: Record<string, number>;
  latestRelease: { filed: string; url: string | null } | null;
}

interface Props { ticker: string; language: "EN" | "ES"; theme: "dark" | "light" }

// Misma paleta categórica validada que la pestaña Segmentos
const PALETTE = {
  light: ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6"],
  dark: ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9"],
};
const MAX_QUARTERS = 16;

const quarterLabel = (date: string) => {
  const [y, m] = date.split("-").map(Number);
  return `Q${Math.ceil(m / 3)}'${String(y).slice(2)}`;
};

function fmt(v: number | undefined | null, unitIn: KpiMeta["unit"] | "x" | "frac"): string {
  // Los KPIs en % llegan ya en puntos (9 = 9 %); la comisión calculada, en fracción (0,2 = 20 %)
  const unit = unitIn === "%" ? "pct" : unitIn === "frac" ? "%" : unitIn;
  if (v === undefined || v === null || !Number.isFinite(v)) return "—";
  if (v === 0) return unitIn === "%" || unitIn === "frac" || unitIn === "share" ? "0%" : unitIn === "$M" || unitIn === "$" ? "$0" : "0";
  const a = Math.abs(v), sign = v < 0 ? "−" : "";
  if (unit === "%") return `${(v * 100).toFixed(1)}%`;
  // Hasta 2 decimales: con 1, los ejes de rango estrecho (bajas de 0,85 % a 1,1 %) repetían etiquetas
  const dec = Math.round(v * 100) % 10 ? 2 : Math.round(v * 10) % 10 ? 1 : 0;
  if (unit === "pct") return `${v > 0 ? "+" : ""}${v.toFixed(dec)}%`;
  if (unit === "share") return `${v.toFixed(dec)}%`;
  if (unit === "GWh") return `${v.toFixed(1)} GWh`;
  if (unit === "d") return `${v.toFixed(0)} d`;
  if (unit === "kbd") return `${Math.round(v).toLocaleString("en-US")} kb/d`;
  if (unit === "mmcfd") return `${Math.round(v).toLocaleString("en-US")} MMcf/d`;
  if (unit === "n") return a >= 1e6 ? `${sign}${(a / 1e6).toFixed(2)}M` : a >= 1e4 ? `${sign}${(a / 1e3).toFixed(0)}K` : a >= 1e3 ? `${sign}${(a / 1e3).toFixed(1)}K` : `${sign}${a.toFixed(0)}`;
  if (unit === "x") return v.toFixed(1);
  if (unit === "$") return `${sign}$${a.toFixed(2)}`;
  if (unit === "$M") return a >= 1e6 ? `${sign}$${(a / 1e6).toFixed(2)}T` : a >= 1000 ? `${sign}$${(a / 1000).toFixed(a >= 100000 ? 0 : 1)}B` : `${sign}$${a.toFixed(0)}M`;
  return a >= 1000 ? `${sign}${(a / 1000).toFixed(2)}B` : `${sign}${a.toFixed(a >= 100 ? 0 : a >= 10 ? 1 : 2)}M`;
}

export default function KpiPanel({ ticker, language, theme }: Props) {
  const isES = language === "ES";
  const [data, setData] = useState<KpiData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setData(null);
    fetch(`/api/sec/kpis/${encodeURIComponent(ticker)}`)
      .then(async (r) => (r.ok ? r.json() : null))
      .then((j) => alive && setData(j))
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [ticker]);

  // Leyenda = filtro: líneas seleccionadas por gráfico (vacío = todas). Crecimiento sobre las barras:
  // frente al trimestre anterior (QoQ) o al mismo trimestre del año anterior (YoY)
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [growthMode, setGrowthMode] = useState<"QoQ" | "YoY">("YoY");
  useEffect(() => setSelected({}), [ticker]);
  const meta = useMemo(() => Object.fromEntries((data?.kpis ?? []).map((k) => [k.key, k])), [data]);
  // Todo el histórico (el crecimiento de las primeras barras visibles necesita los trimestres de antes);
  // cada gráfico muestra los últimos MAX_QUARTERS
  const points = useMemo(() => data?.points ?? [], [data]);

  if (loading) return null;
  if (!data) return null; // empresa sin KPIs definidos

  const card = "bg-theme-card border border-theme-border rounded-3xl p-5 sm:p-6";
  const pending = (data.releases.pending ?? 0) + (data.releases.error ?? 0);
  const gridColor = theme === "light" ? "#e7e3da" : "#1e2230";
  const axisColor = theme === "light" ? "#6b675e" : "#8b90a0";
  // Nombre corto en leyendas: la parte tras "·" ("Reservas · Mobility" → "Mobility"); el total, "Global"
  const seriesName = (k: string) => {
    for (const c of data.charts) for (const x of c.series ?? []) if (x.key === k) return isES ? x.es : x.en;
    return null;
  };
  const name = (k: string) => (k === "actual" ? (isES ? "Real" : "Actual") : k === "guided" ? (isES ? "Previsión" : "Outlook") : null) ?? seriesName(k) ?? (!meta[k] ? k : /·/.test(meta[k].en) ? (isES ? meta[k].es : meta[k].en).replace(/^.*· /, "") : c0(k));
  const c0 = (k: string): string => (k === "arm" || k === "memberships" ? "Global" : isES ? meta[k].es : meta[k].en);

  // Serie de un gráfico: valores por trimestre (con los calculados)
  const seriesOf = (c: KpiChart) =>
    points
      .map((p, i) => {
        const row: Record<string, any> = { name: quarterLabel(p.date), date: p.date, confirmed: p.confirmed };
        if (c.total && typeof p.values[c.total] === "number") row.__total = p.values[c.total];
        if (c.derived === "guidance") {
          // Real del trimestre frente a la previsión dada en el trimestre anterior (si es el inmediato)
          const prev = points[i - 1];
          const gap = prev ? (new Date(p.date).getTime() - new Date(prev.date).getTime()) / 86400000 : Infinity;
          if (p.values[c.keys[0]] !== undefined) row.actual = p.values[c.keys[0]];
          if (prev && gap < 120 && prev.values[c.keys[1]] !== undefined) row.guided = prev.values[c.keys[1]];
        } else if (c.derived === "per_user_month") {
          const t = p.values.trips, m = p.values.mapcs;
          if (t !== undefined && m) row.value = t / (m * 3);
        } else if (c.derived === "margins") {
          for (const s of c.series ?? []) {
            const r = p.values[s.rev], k = p.values[s.cost];
            if (r !== undefined && k !== undefined && r > 0) row[s.key] = (r - k) / r;
          }
        } else if (c.derived === "take_rate") {
          // Cociente keys[0] ÷ keys[1] (comisión = ingresos ÷ reservas; TAC ÷ ingresos publicitarios)
          const r = p.values[c.keys[0]], g = p.values[c.keys[1]];
          if (r !== undefined && g) row.value = r / g;
        } else {
          for (const k of c.keys) if (p.values[k] !== undefined) row[k] = p.values[k];
          if (c.type === "stack") {
            const present = c.keys.filter((k) => row[k] !== undefined);
            if (present.length === c.keys.length) row.total = present.reduce((a, k) => a + row[k], 0);
          }
        }
        return row;
      })
      .filter((r) => r.value !== undefined || r.actual !== undefined || c.keys.some((k) => r[k] !== undefined) || (c.series ?? []).some((s) => r[s.key] !== undefined));

  const headline = (c: KpiChart, rows: Record<string, any>[]) => {
    if (c.derived === "guidance") {
      const last = [...rows].reverse().find((r) => r.actual !== undefined && r.guided !== undefined);
      if (!last) return null;
      const beat = last.actual / last.guided - 1;
      return { label: last.name, value: fmt(last.actual, "$M"), change: { text: `${beat >= 0 ? "+" : ""}${(beat * 100).toFixed(1)}% ${isES ? "vs. previsión" : "vs. outlook"}`, up: beat >= 0 }, noYoY: true };
    }
    const unit: any = c.derived === "per_user_month" ? "x" : c.derived === "take_rate" || c.derived === "margins" ? "frac" : meta[c.keys[0]]?.unit ?? "M";
    const val = (r: Record<string, any>) => (c.derived ? r.value : c.type === "stack" ? r.total : c.type === "bar" ? r[c.keys[0]] : undefined);
    const last = [...rows].reverse().find((r) => val(r) !== undefined);
    if (!last) return null;
    const prevYear = rows.find((r) => r.date.slice(0, 4) === String(Number(last.date.slice(0, 4)) - 1) && r.date.slice(5, 7) === last.date.slice(5, 7));
    const v = val(last), pv = prevYear ? val(prevYear) : undefined;
    // Comisión y frecuencia: diferencia en puntos/unidades; el resto, crecimiento %
    const change = pv === undefined || v === undefined ? null : c.derived === "take_rate" ? { text: `${((v - pv) * 100).toFixed(1)} pp`, up: v >= pv } : pv > 0 && v >= 0 ? { text: `${v >= pv ? "+" : ""}${((v / pv - 1) * 100).toFixed(1)}%`, up: v >= pv } : null;
    return { label: last.name, value: fmt(v, unit), change, noYoY: false };
  };

  // % encima de las barras: sin decimales si hay muchas barras o si es grande
  const pctLabel = (v: number, bars: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(Math.abs(v) >= 0.995 || bars > 8 ? 0 : 1)}%`;
  let usedQoQFallback = false;
  const growthColor = (up: boolean) => (up ? (theme === "light" ? "#15803d" : "#34d399") : theme === "light" ? "#b91c1c" : "#fb7185");

  const Tip = ({ active, payload, label, chart }: any) => {
    if (!active || !payload?.length) return null;
    const row = payload[0].payload;
    const c: KpiChart = chart;
    const unit: any = c.derived === "guidance" ? "$M" : c.derived === "per_user_month" ? "x" : c.derived === "take_rate" || c.derived === "margins" ? "frac" : null;
    const items = [...payload].filter((p: any) => p.dataKey !== "__pos" && p.value !== undefined && p.value !== null).reverse();
    const allConfirmed = c.keys.every((k) => row.confirmed?.[k] !== false);
    return (
      <div className="bg-theme-sidebar border border-theme-border rounded-xl px-3 py-2 shadow-xl text-xs min-w-[170px]">
        <div className="font-bold text-theme-text-bright mb-1.5">{label}</div>
        {items.map((p: any) => (
          <div key={p.dataKey} className="flex items-center justify-between gap-3 py-0.5">
            <span className="flex items-center gap-1.5 text-theme-text-muted">
              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: p.color }} />
              {p.dataKey === "value" ? (isES ? c.es : c.en) : name(p.dataKey)}
            </span>
            <span className="font-mono text-theme-text-bright">{fmt(p.value, unit ?? meta[p.dataKey]?.unit ?? "M")}</span>
          </div>
        ))}
        {c.type === "stack" && row.total !== undefined && (
          <div className="flex justify-between gap-3 pt-1.5 mt-1 border-t border-theme-border font-semibold text-theme-text-bright">
            <span>Total</span>
            <span className="font-mono">{fmt(row.total, meta[c.keys[0]]?.unit ?? "M")}</span>
          </div>
        )}
        <div className="text-[10px] text-theme-text-muted mt-1">
          {allConfirmed ? (isES ? "✓ Coincide en dos comunicados" : "✓ Matches in two releases") : isES ? "De un solo comunicado" : "From a single release"}
        </div>
      </div>
    );
  };

  return (
    <div className={`${card} space-y-5`}>
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-black uppercase tracking-wider text-theme-text-bright flex items-center gap-2">
            <Activity size={15} className="text-emerald-500" />
            {isES ? "Métricas operativas (KPIs)" : "Operating metrics (KPIs)"} · {data.ticker}
          </h3>
          <p className="text-[11px] text-theme-text-muted mt-0.5">
            {isES
              ? "Fuente: comunicados de resultados (8-K), leídos con IA y validados con los ingresos de la SEC"
              : "Source: earnings releases (8-K), read with AI and checked against SEC revenue"}
            {data.latestRelease?.url && (
              <>
                {" · "}
                <a href={data.latestRelease.url} target="_blank" rel="noreferrer" className="underline hover:text-theme-text-bright inline-flex items-center gap-0.5">
                  {isES ? "último" : "latest"} {new Date(`${data.latestRelease.filed}T12:00:00Z`).toLocaleDateString(isES ? "es-ES" : "en-US")}
                  <ExternalLink size={10} />
                </a>
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {pending > 0 && (
            <span className="flex items-center gap-1.5 text-[11px] text-theme-text-muted">
              <Loader2 size={12} className="animate-spin" />
              {isES ? `${pending} comunicados por leer` : `${pending} releases to read`}
            </span>
          )}
          <div data-toggle className="flex bg-theme-input border border-theme-border rounded-xl p-0.5" title={isES ? "Crecimiento sobre las barras: intertrimestral (T/T) o interanual (A/A)" : "Growth above the bars"}>
            {(["QoQ", "YoY"] as const).map((m) => (
              <button aria-pressed={!!(growthMode === m)}
                key={m}
                onClick={() => setGrowthMode(m)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${growthMode === m ? "bg-theme-border text-theme-text-bright" : "text-theme-text-muted hover:text-theme-text-bright"}`}
              >
                {isES ? (m === "QoQ" ? "T/T" : "A/A") : m}
              </button>
            ))}
          </div>
        </div>
      </div>

      {points.length === 0 ? (
        <p className="text-xs text-theme-text-muted py-6 text-center">
          {isES ? "Leyendo los comunicados de resultados… vuelve en unos minutos." : "Reading the earnings releases… check back in a few minutes."}
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {data.charts.map((c) => {
            const allRows = seriesOf(c);
            if (!allRows.length) return null;
            const sel = selected[c.id] ?? [];
            const filterable = !c.derived && c.keys.length > 1;
            const shown = (k: string) => !filterable || sel.length === 0 || sel.includes(k);
            const allShown = c.keys.every(shown);
            // Barras con una etiqueta por barra (suma de lo visible): apiladas o de una sola serie
            const barGrowth = c.type === "stack" || (c.type === "bar" && !c.derived && c.keys.filter(shown).length === 1);
            // Barras agrupadas (varias series lado a lado): una etiqueta por serie
            const grouped = c.type === "bar" && !c.derived && !barGrowth;
            const fullRows = allRows.map((r) => {
              if (c.type === "line" || c.derived) return r;
              const o: Record<string, any> = { ...r };
              for (const k of c.keys) if (!shown(k)) o[k] = undefined;
              const vis = c.keys.filter(shown);
              const present = vis.filter((k) => typeof o[k] === "number");
              o.__keys = present.join("|");
              o.__full = present.length === vis.length;
              o.__vis = present.length ? present.reduce((a, k) => a + o[k], 0) : undefined;
              o.__pos = present.reduce((a, k) => a + Math.max(0, o[k]), 0);
              if (c.type === "stack") o.total = present.length === vis.length ? o.__vis : undefined;
              return o;
            });
            // Periodo de comparación: el trimestre anterior (70-110 días) o el del año anterior (340-390)
            const prevOf = (r: Record<string, any>, kind: "QoQ" | "YoY") => {
              const t = new Date(r.date).getTime();
              const [lo, hi] = kind === "QoQ" ? [70, 110] : [340, 390];
              return fullRows.find((q) => {
                const d = (t - new Date(q.date).getTime()) / 86400000;
                return d >= lo && d <= hi;
              });
            };
            // Total declarado del periodo de comparación aunque ese trimestre no tenga ninguna línea del gráfico
            const prevTotalOf = (r: Record<string, any>, kind: "QoQ" | "YoY") => {
              if (!c.total) return undefined;
              const t = new Date(r.date).getTime();
              const [lo, hi] = kind === "QoQ" ? [70, 110] : [340, 390];
              const p = points.find((q) => {
                const d = (t - new Date(q.date).getTime()) / 86400000;
                return d >= lo && d <= hi;
              });
              const v = p?.values[c.total];
              return typeof v === "number" ? v : undefined;
            };
            const ratio = (a: any, b: any) => (typeof a === "number" && typeof b === "number" && b > 0 && a >= 0 ? a / b - 1 : null);
            // Crecimiento de lo visible: mismas líneas; si no, el total declarado o (productos nuevos) las que
            // falten como 0. Sin dato del año anterior: frente al trimestre anterior (en gris)
            const stackGrowth = (r: Record<string, any>, kind: "QoQ" | "YoY") => {
              const prev = prevOf(r, kind);
              if (r.__vis === undefined) return null;
              if (prev && prev.__keys === r.__keys) return ratio(r.__vis, prev.__vis);
              if (!allShown || !r.__full) return null;
              if (c.total) return ratio(r.__vis, prev?.__full ? prev.__vis : prevTotalOf(r, kind));
              if (c.newLines && prev && prev.__vis !== undefined) return ratio(r.__vis, prev.__vis);
              return null;
            };
            const keyGrowth = (r: Record<string, any>, k: string, kind: "QoQ" | "YoY") => {
              const prev = prevOf(r, kind);
              return prev ? ratio(r[k], prev[k]) : null;
            };
            for (const r of fullRows) {
              if (barGrowth) {
                const g = stackGrowth(r, growthMode);
                const q = g === null && growthMode === "YoY" ? stackGrowth(r, "QoQ") : null;
                r.growth = g ?? q;
                r.__growthQoQ = g === null && q !== null;
              }
              if (grouped)
                for (const k of c.keys) {
                  const g = keyGrowth(r, k, growthMode);
                  const q = g === null && growthMode === "YoY" ? keyGrowth(r, k, "QoQ") : null;
                  r[`__g_${k}`] = g ?? q;
                  r[`__q_${k}`] = g === null && q !== null;
                }
              // Previsión: % del real sobre la previsión dada el trimestre anterior
              if (c.derived === "guidance") r.__beat = typeof r.actual === "number" && typeof r.guided === "number" && r.guided > 0 ? r.actual / r.guided - 1 : null;
            }
            const rows = fullRows.slice(-MAX_QUARTERS);
            if (rows.some((r) => r.__growthQoQ || c.keys.some((k) => r[`__q_${k}`]))) usedQoQFallback = true;
            const h = headline(c, fullRows);
            const unit: any = c.derived === "guidance" ? "$M" : c.derived === "per_user_month" ? "x" : c.derived === "take_rate" || c.derived === "margins" ? "frac" : meta[c.keys[0]]?.unit ?? "M";
            // Claves con dato (de las filas sin filtrar: la leyenda sigue mostrando las no seleccionadas)
            const keys = c.derived === "guidance" ? ["actual", "guided"] : c.derived === "margins" ? (c.series ?? []).map((x) => x.key).filter((k) => allRows.some((r) => r[k] !== undefined)) : c.derived ? ["value"] : c.keys.filter((k) => allRows.some((r) => r[k] !== undefined));
            return (
              <div key={c.id} className="border border-theme-border rounded-2xl p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-theme-text-muted">{isES ? c.es : c.en}</span>
                  {h && (
                    <span className="text-right shrink-0">
                      <span className="font-mono font-bold text-theme-text-bright text-sm">{h.value}</span>
                      {h.change && (
                        <span className="block text-[10px] font-mono" style={{ color: growthColor(h.change.up) }}>
                          {h.change.text}{h.noYoY ? "" : ` ${isES ? "interanual" : "YoY"}`} · {h.label}
                        </span>
                      )}
                    </span>
                  )}
                </div>
                {keys.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1">
                    {keys.map((k, i) =>
                      filterable ? (
                        <button
                          key={k}
                          type="button"
                          aria-pressed={sel.includes(k)}
                          onClick={() =>
                            setSelected((cur) => {
                              const now = cur[c.id] ?? [];
                              const next = now.includes(k) ? now.filter((x) => x !== k) : [...now, k];
                              // Todas seleccionadas = sin filtro
                              return { ...cur, [c.id]: next.length === c.keys.length ? [] : next };
                            })
                          }
                          title={isES ? "Clic para filtrar" : "Click to filter"}
                          className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] cursor-pointer transition-all ${
                            sel.includes(k)
                              ? "border-emerald-500 text-theme-text-bright font-semibold"
                              : sel.length
                                ? "border-transparent text-theme-text-muted opacity-60 hover:opacity-100"
                                : "border-transparent text-theme-text-bright hover:border-theme-border"
                          }`}
                        >
                          <span className={c.type === "line" ? "w-3 h-0.5 rounded" : "w-2 h-2 rounded-sm"} style={{ background: PALETTE[theme][i] }} />
                          {name(k)}
                        </button>
                      ) : (
                        <span key={k} className="flex items-center gap-1 px-1.5 py-0.5 text-[10px] text-theme-text-bright">
                          <span className={c.type === "line" ? "w-3 h-0.5 rounded" : "w-2 h-2 rounded-sm"} style={{ background: PALETTE[theme][i] }} />
                          {name(k)}
                        </span>
                      )
                    )}
                  </div>
                )}
                <div className="h-[150px] -ml-2">
                  <ResponsiveContainer width="100%" height="100%">
                    {c.type === "line" ? (
                      <LineChart data={rows} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                        <CartesianGrid vertical={false} stroke={gridColor} />
                        <XAxis dataKey="name" tick={{ fill: axisColor, fontSize: 10 }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={16} />
                        <YAxis tickFormatter={(v) => fmt(v, unit)} tick={{ fill: axisColor, fontSize: 10 }} axisLine={false} tickLine={false} width={50} domain={["auto", "auto"]} />
                        <Tooltip content={<Tip chart={c} />} />
                        {keys.map((k, i) => (
                          <Line key={k} dataKey={k} hide={!shown(k)} stroke={PALETTE[theme][i]} strokeWidth={2} dot={{ r: 2.5, strokeWidth: 0, fill: PALETTE[theme][i] }} activeDot={{ r: 4 }} isAnimationActive={false} connectNulls={false} />
                        ))}
                      </LineChart>
                    ) : (
                      <BarChart data={rows} margin={{ top: barGrowth || grouped || c.derived === "guidance" ? 16 : 6, right: 6, left: 0, bottom: 0 }} barCategoryGap="22%" stackOffset="sign">
                        <CartesianGrid vertical={false} stroke={gridColor} />
                        <XAxis dataKey="name" tick={{ fill: axisColor, fontSize: 10 }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={16} />
                        <YAxis tickFormatter={(v) => fmt(v, unit)} tick={{ fill: axisColor, fontSize: 10 }} axisLine={false} tickLine={false} width={50} />
                        <Tooltip content={<Tip chart={c} />} cursor={{ fill: theme === "light" ? "rgba(0,0,0,0.04)" : "rgba(255,255,255,0.04)" }} />
                        {keys.map((k, i) => (
                          <Bar
                            key={k}
                            dataKey={k}
                            stackId={c.type === "stack" ? "s" : undefined}
                            fill={PALETTE[theme][i]}
                            stroke={theme === "light" ? "#ffffff" : "#0f111a"}
                            strokeWidth={c.type === "stack" ? 1 : 0}
                            radius={i === keys.length - 1 ? [3, 3, 0, 0] : [0, 0, 0, 0]}
                            isAnimationActive={false}
                          >
                            {(grouped || (c.derived === "guidance" && k === "actual")) && (
                              <LabelList
                                dataKey={c.derived === "guidance" ? "__beat" : `__g_${k}`}
                                content={({ x, y, width, height, value, index }: any) => {
                                  if (value === null || value === undefined || x === undefined || y === undefined) return null;
                                  const top = Number(height) < 0 ? Number(y) + Number(height) : Number(y);
                                  const muted = c.derived !== "guidance" && rows[index]?.[`__q_${k}`];
                                  return (
                                    <text x={Number(x) + Number(width) / 2} y={top - 3} textAnchor="middle" fontSize={8} fontWeight={700} fill={muted ? axisColor : growthColor(value >= 0)} style={{ fontVariantNumeric: "tabular-nums" }}>
                                      {pctLabel(value, rows.length * keys.length)}
                                    </text>
                                  );
                                }}
                              />
                            )}
                          </Bar>
                        ))}
                        {/* Crecimiento encima de cada barra: barra transparente con la altura de lo visible,
                            en un eje X propio (oculto) para no ocupar sitio junto a las de verdad */}
                        {barGrowth && <XAxis xAxisId="growth" dataKey="name" hide />}
                        {barGrowth && (
                          <Bar xAxisId="growth" dataKey="__pos" fill="transparent" isAnimationActive={false} legendType="none" activeBar={false}>
                            <LabelList
                              dataKey="growth"
                              content={({ x, y, width, value, index }: any) =>
                                value === null || value === undefined || x === undefined || y === undefined ? null : (
                                  <text x={Number(x) + Number(width) / 2} y={Number(y) - 4} textAnchor="middle" fontSize={9.5} fontWeight={700} fill={rows[index]?.__growthQoQ ? axisColor : growthColor(value >= 0)} style={{ fontVariantNumeric: "tabular-nums" }}>
                                    {pctLabel(value, rows.length)}
                                  </text>
                                )
                              }
                            />
                          </Bar>
                        )}
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {growthMode === "YoY" && usedQoQFallback && (
        <p className="text-[11px] text-theme-text-muted flex items-start gap-1.5">
          <Info size={12} className="mt-0.5 shrink-0" />
          {isES
            ? "En gris: crecimiento frente al trimestre anterior, cuando no hay dato del mismo trimestre del año anterior."
            : "In grey: growth vs. the previous quarter, where the same quarter of the prior year isn't available."}
        </p>
      )}

      {data.note && (
        <p className="text-[11px] text-theme-text-muted flex items-start gap-1.5">
          <Info size={12} className="mt-0.5 shrink-0" />
          {isES ? data.note.es : data.note.en}
        </p>
      )}
    </div>
  );
}
