// Stock Matrix de Holdings: el mapa del Dip Finder ("¿Siguen los precios a los beneficios?") con las
// acciones de la cartera. Datos de /api/dipfinder?only=… (crecimiento del BPA de la SEC y variación del
// precio de spark); los fondos y el efectivo no tienen BPA y se quedan fuera. Con `inline` se pinta como
// tarjeta dentro de la página (Summary, encima del Benchmark) en lugar de como ventana.
import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import EarningsPriceScatter, { type ScatterPoint } from "./EarningsPriceScatter";
import { noPercent, type GrowthNotes } from "../utils/growth";
import { noteFigures, noteLong } from "./dip/growthText";

type YWin = "m1" | "m3" | "m6" | "y1";
type XBasis = "q" | "ttm";

interface Row {
  t: string;
  name: string | null;
  score: number;
  live: Partial<Record<YWin, number>>;
  f: Record<string, number | undefined>;
  g?: GrowthNotes;
}

interface Props {
  tickers: string[];
  language: "EN" | "ES";
  theme: "light" | "dark";
  onClose?: () => void;
  onPick?: (ticker: string) => void;
  inline?: boolean;
  className?: string;
}

const norm = (t: string) => t.trim().toUpperCase().replace(/\./g, "-");

// Nombres de la SEC en mayúsculas → "Nvidia Corp"
const niceName = (n: string | null) => (n && n === n.toUpperCase() ? n.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()) : n || "");

export default function PortfolioStockMatrix({ tickers, language, theme, onClose, onPick, inline = false, className }: Props) {
  const es = language === "ES";
  const [rows, setRows] = useState<Row[] | null>(null);
  const [pending, setPending] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [xBasis, setXBasis] = useState<XBasis>("q");
  const [yWin, setYWin] = useState<YWin>("m3");
  const wanted = useMemo(() => [...new Set(tickers.map(norm))].filter(Boolean), [tickers]);
  // ticker normalizado → como lo escribe la cartera (BRK.B)
  const original = useMemo(() => new Map(tickers.map((t) => [norm(t), t.toUpperCase()])), [tickers]);

  useEffect(() => {
    let alive = true;
    setError(null);
    fetch(`/api/dipfinder?only=${encodeURIComponent(wanted.join(","))}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        if (!alive) return;
        setRows(d.rows || []);
        setPending([...(d.pending || [])]);
        setAsOf(d.asOf || null);
      })
      .catch(() => alive && setError(es ? "No se pudieron cargar los datos." : "Could not load the data."));
    return () => {
      alive = false;
    };
  }, [wanted.join(",")]);

  useEffect(() => {
    if (inline || !onClose) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, inline]);

  const points = useMemo<ScatterPoint[]>(
    () =>
      (rows || [])
        .map((r) => {
          const xv = xBasis === "q" ? (r.f.epsQYoY ?? r.f.niQYoY) : r.f.epsTtmYoY;
          const note = xBasis === "ttm" ? r.g?.epsTtm : r.f.epsQYoY !== undefined ? r.g?.epsQ : r.g?.niQ;
          const yv = r.live[yWin];
          if (xv === undefined || yv === undefined) return null;
          return { t: original.get(r.t) ?? r.t, name: niceName(r.name), x: xv, y: yv, score: r.score, note: note && `${noteLong(note, es)} (${noteFigures(note)})`, apart: noPercent(note) && note!.k !== "to_loss" } as ScatterPoint;
        })
        .filter((p): p is ScatterPoint => !!p),
    [rows, xBasis, yWin, original, es],
  );
  const plotted = new Set(points.map((p) => norm(p.t)));
  const left = wanted.filter((t) => !plotted.has(t));
  const leftPending = left.filter((t) => pending.includes(t));
  const leftNoData = left.filter((t) => !pending.includes(t));

  const toggleBtn = (active: boolean) =>
    `px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${active ? "bg-theme-border text-theme-text-bright" : "text-theme-text-muted hover:text-theme-text-bright"}`;

  const T = es
    ? {
        title: "Matriz de acciones",
        sub: "Crecimiento del beneficio frente a la variación del precio de tus acciones. Abajo a la derecha, las que suben beneficios mientras la acción cae.",
        xq: "Crecimiento del BPA, último trimestre",
        xttm: "Crecimiento del BPA, 12 meses",
        y: { m1: "Variación del precio, 1 mes", m3: "Variación del precio, 3 meses", m6: "Variación del precio, 6 meses", y1: "Variación del precio, 1 año" } as Record<YWin, string>,
        noData: "Sin datos de beneficios trimestrales (fondos, ETF o empresas sin estados trimestrales en la SEC): ",
        pending: "Calculando (vuelve a abrirlo en un minuto): ",
        empty: "Ninguna posición tiene datos de beneficios todavía.",
      }
    : {
        title: "Stock Matrix",
        sub: "Earnings growth versus price change for your stocks. Bottom right: earnings up while the stock falls.",
        xq: "Earnings Growth, Latest Quarter",
        xttm: "Earnings Growth, Last 12 Months",
        y: { m1: "Stock Price Change, Past Month", m3: "Stock Price Change, Past 3 Months", m6: "Stock Price Change, Past 6 Months", y1: "Stock Price Change, Past Year" } as Record<YWin, string>,
        noData: "No quarterly earnings data (funds, ETFs or foreign companies that file a 20-F instead of 10-Qs): ",
        pending: "Calculating (reopen in a minute): ",
        empty: "No position has earnings data yet.",
      };

  const content = (
    <>
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <h3 className="text-base sm:text-lg font-black text-theme-text-bright">{T.title}</h3>
            <p className="text-xs text-theme-text-muted mt-0.5 max-w-2xl">{T.sub}</p>
          </div>
          {!inline && onClose && (
          <button type="button" onClick={onClose} className="p-2 rounded-xl border border-theme-border text-theme-text-muted hover:text-theme-text-bright cursor-pointer" aria-label={es ? "Cerrar" : "Close"}>
            <X size={16} />
          </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div data-toggle className="flex bg-theme-input border border-theme-border rounded-xl p-0.5">
            {(["q", "ttm"] as XBasis[]).map((b) => (
              <button key={b} type="button" aria-pressed={xBasis === b} onClick={() => setXBasis(b)} className={toggleBtn(xBasis === b)}>
                {b === "q" ? (es ? "BPA trimestre" : "Qtr EPS") : es ? "BPA 12 meses" : "TTM EPS"}
              </button>
            ))}
          </div>
          <div data-toggle className="flex bg-theme-input border border-theme-border rounded-xl p-0.5">
            {(["m1", "m3", "m6", "y1"] as YWin[]).map((k) => (
              <button key={k} type="button" aria-pressed={yWin === k} onClick={() => setYWin(k)} className={toggleBtn(yWin === k)}>
                {k === "m1" ? "1M" : k === "m3" ? "3M" : k === "m6" ? "6M" : "1Y"}
              </button>
            ))}
          </div>
        </div>
        {error ? (
          <p className="text-center text-sm text-theme-text-muted py-16">{error}</p>
        ) : !rows ? (
          <p className="flex items-center justify-center gap-2 text-sm text-theme-text-muted py-24">
            <Loader2 size={16} className="animate-spin" /> {es ? "Cargando…" : "Loading…"}
          </p>
        ) : points.length ? (
          <EarningsPriceScatter
            points={points}
            language={language}
            theme={theme}
            xLabel={xBasis === "q" ? T.xq : T.xttm}
            yLabel={T.y[yWin]}
            subtitle={`${points.length} ${es ? "empresas" : "companies"}${asOf ? ` · ${new Date(asOf).toLocaleDateString(es ? "es-ES" : "en-US", { day: "numeric", month: "short", year: "numeric" })}` : ""}`}
            onPick={onPick}
          />
        ) : (
          <p className="text-center text-sm text-theme-text-muted py-16">{T.empty}</p>
        )}
        {rows && (leftNoData.length > 0 || leftPending.length > 0) && (
          <p className="text-[11px] text-theme-text-muted mt-2">
            {leftNoData.length > 0 && <span>{T.noData + leftNoData.map((t) => original.get(t) ?? t).join(", ")}. </span>}
            {leftPending.length > 0 && <span>{T.pending + leftPending.map((t) => original.get(t) ?? t).join(", ")}.</span>}
          </p>
        )}
    </>
  );

  if (inline)
    return (
      <section className={className ?? "bg-theme-card border border-theme-border rounded-3xl p-4 sm:p-6"} aria-label={T.title}>
        {content}
      </section>
    );

  return createPortal(
    <div className="m-sheet fixed inset-0 z-[80] flex items-start sm:items-center justify-center p-2 sm:p-6 bg-black/50 backdrop-blur-sm overflow-y-auto" onClick={onClose} role="dialog" aria-modal="true" aria-label={T.title}>
      <div className="w-full max-w-6xl bg-theme-card border border-theme-border rounded-3xl p-4 sm:p-6 shadow-2xl my-auto" onClick={(e) => e.stopPropagation()}>
        {content}
      </div>
    </div>,
    document.body,
  );
}
