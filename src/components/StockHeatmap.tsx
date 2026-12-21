import React, { useEffect, useMemo, useRef, useState } from "react";

// Mapa de calor por acciones, al estilo Finviz: cada sector es un bloque (tamaño = su peso aproximado
// en el S&P 500) con sus mayores empresas dentro (tamaño = capitalización, o peso en el ETF si no la
// hay; color = rentabilidad de la acción en el periodo). Cada bloque muestra tantas como caben
// (unos 750 px² de media por baldosa, mínimo 10). Distribución "squarified" propia: la de Recharts no deja
// sitio para el nombre del sector encima de su bloque.

// Peso aproximado de cada sector en el S&P 500 (%, se revisa de vez en cuando; solo da el tamaño del bloque)
const SP500_SECTOR_WEIGHT: Record<string, number> = {
  XLK: 32, XLF: 13.5, XLY: 10.5, XLC: 10, XLV: 9, XLI: 8.5, XLP: 5.5, XLE: 3, XLU: 2.5, XLRE: 2.2, XLB: 2,
};

/** Color divergente: gris neutro en 0, verde o rojo más intenso cuanto mayor el movimiento.
 *  En modo claro el neutro es un gris claro y los extremos, verde/rojo más vivos. */
function tileRgb(pct: number, scale: number, light: boolean): number[] {
  const t = Math.max(-1, Math.min(1, pct / scale));
  const neutral = light ? [226, 232, 240] : [87, 83, 78]; // slate-200 / stone-600
  const target = light
    ? t >= 0 ? [22, 163, 74] : [220, 38, 38] // green-600 / red-600
    : t >= 0 ? [21, 128, 61] : [185, 28, 28]; // green-700 / red-700
  const k = Math.pow(Math.abs(t), 0.7);
  return neutral.map((n, i) => Math.round(n + (target[i] - n) * k));
}
const tileColor = (pct: number, scale: number, light: boolean) => {
  const c = tileRgb(pct, scale, light);
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
};
/** Texto oscuro sobre baldosas claras (modo claro con movimientos pequeños), blanco en el resto. */
const tileInk = (pct: number, scale: number, light: boolean) => {
  if (!light) return { main: "#ffffff", sub: "rgba(255,255,255,0.9)" };
  const [r, g, b] = tileRgb(pct, scale, true);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? { main: "#0f172a", sub: "rgba(15,23,42,0.75)" } : { main: "#ffffff", sub: "rgba(255,255,255,0.92)" };
};

/** true mientras <html> tenga la clase "light" (el tema se cambia desde la cabecera de la app). */
function useLightMode(): boolean {
  const get = () => typeof document !== "undefined" && document.documentElement.classList.contains("light");
  const [light, setLight] = useState(get);
  useEffect(() => {
    const mo = new MutationObserver(() => setLight(get()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  return light;
}

type Timeframe = "1D" | "1W" | "1M" | "YTD" | "1Y";

export interface StockHeatmapSector {
  ticker: string; // ETF del sector
  nameEN: string;
  nameES: string;
  pct?: number; // rentabilidad del ETF del sector en el periodo
  blockWeight?: number; // variante "commodities": área del bloque (por defecto, su nº de baldosas)
  rsi?: number; // RSI 14 días del ETF
  // cap = capitalización (tamaño, como Finviz); sin ella se usa weight (peso en el ETF del sector)
  holdings: {
    symbol: string;
    name: string;
    weight?: number;
    cap?: number | null;
    price: number | null;
    returns: Partial<Record<Timeframe, number>>;
    label?: string; // texto de la baldosa en lugar del ticker (materias primas)
    unit?: string; // unidad de cotización (materias primas)
    high52?: number | null;
    low52?: number | null;
  }[];
}

interface Props {
  sectors: StockHeatmapSector[];
  timeframe: Timeframe;
  language: "EN" | "ES";
  // "commodities": baldosas del mismo tamaño (bloques proporcionales a su nº de contratos, como el mapa
  // de futuros de Finviz), etiqueta corta, precio con su unidad y rango de 52 semanas en el detalle
  variant?: "stocks" | "commodities";
  heightClass?: string;
  caption?: string;
}

interface Rect { x: number; y: number; w: number; h: number }

/** Distribución "squarified" (Bruls et al.): rectángulos lo más cuadrados posible, de mayor a menor. */
function squarify<T>(items: { value: number; item: T }[], r: Rect): (Rect & { item: T })[] {
  const total = items.reduce((a, i) => a + i.value, 0);
  if (!total || r.w <= 0 || r.h <= 0) return [];
  const scale = (r.w * r.h) / total;
  const nodes = [...items].sort((a, b) => b.value - a.value).map((i) => ({ area: i.value * scale, item: i.item }));
  const out: (Rect & { item: T })[] = [];
  let rect = { ...r };
  let row: typeof nodes = [];
  const worst = (rw: typeof nodes, side: number) => {
    const sum = rw.reduce((a, n) => a + n.area, 0);
    const max = Math.max(...rw.map((n) => n.area)), min = Math.min(...rw.map((n) => n.area));
    return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  };
  const layoutRow = (rw: typeof nodes) => {
    const sum = rw.reduce((a, n) => a + n.area, 0);
    if (rect.w >= rect.h) {
      const w = sum / rect.h;
      let y = rect.y;
      for (const n of rw) {
        const h = n.area / w;
        out.push({ x: rect.x, y, w, h, item: n.item });
        y += h;
      }
      rect = { x: rect.x + w, y: rect.y, w: rect.w - w, h: rect.h };
    } else {
      const h = sum / rect.w;
      let x = rect.x;
      for (const n of rw) {
        const w = n.area / h;
        out.push({ x, y: rect.y, w, h, item: n.item });
        x += w;
      }
      rect = { x: rect.x, y: rect.y + h, w: rect.w, h: rect.h - h };
    }
  };
  for (const n of nodes) {
    const side = Math.min(rect.w, rect.h);
    if (row.length === 0 || worst([...row, n], side) <= worst(row, side)) row.push(n);
    else {
      layoutRow(row);
      row = [n];
    }
  }
  if (row.length) layoutRow(row);
  return out;
}

const fmtCap = (v: number) => (v >= 1e12 ? `$${(v / 1e12).toFixed(2)}T` : v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : `$${(v / 1e6).toFixed(0)}M`);

const fmtPrice = (v: number) =>
  v.toLocaleString("en-US", { minimumFractionDigits: v >= 1000 ? 0 : v >= 10 ? 2 : 3, maximumFractionDigits: v >= 1000 ? 0 : v >= 10 ? 2 : 3 });

const HEADER = 16; // alto de la franja con el nombre del sector
const GAP = 2;

// Etiquetas cortas de las baldosas de materias primas en español (el servidor las da en inglés)
const COMMODITY_LABEL_ES: Record<string, string> = {
  "NAT GAS": "GAS NAT.", "HEAT OIL": "GASÓLEO", GASOLINE: "GASOLINA", GOLD: "ORO", SILVER: "PLATA", PLATINUM: "PLATINO",
  PALLADIUM: "PALADIO", COPPER: "COBRE", ALUMINUM: "ALUMINIO", CORN: "MAÍZ", WHEAT: "TRIGO", "KC WHEAT": "TRIGO KC",
  SOYBEAN: "SOJA", "SOY MEAL": "HARINA SOJA", "SOY OIL": "ACEITE SOJA", OATS: "AVENA", RICE: "ARROZ", COFFEE: "CAFÉ",
  COCOA: "CACAO", SUGAR: "AZÚCAR", COTTON: "ALGODÓN", "ORANGE J": "ZUMO NAR.", LUMBER: "MADERA", CATTLE: "GANADO",
  FEEDER: "GANADO ENG.", HOGS: "CERDO", MILK: "LECHE",
};

export default function StockHeatmap({ sectors, timeframe, language, variant = "stocks", heightClass = "h-[560px] sm:h-[540px]", caption }: Props) {
  const isES = language === "ES";
  const equal = variant === "commodities";
  const light = useLightMode();
  // Colores que dependen del tema (fondo del bloque, cabecera y verde/rojo de los textos)
  const ui = light
    ? { block: "#f1f5f9", blockStroke: "#e2e8f0", name: "#334155", rsi: "#64748b", up: "#059669", down: "#e11d48" }
    : { block: "#0f111a", blockStroke: "#0b0d14", name: "#cbd5e1", rsi: "#94a3b8", up: "#34d399", down: "#fb7185" };
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<{ x: number; y: number; d: any } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Escala de color: el percentil 90 de los movimientos (unas pocas acciones extremas no apagan el resto)
  const scale = useMemo(() => {
    const vals = sectors.flatMap((s) => s.holdings.map((h) => h.returns[timeframe]).filter((v): v is number => typeof v === "number").map(Math.abs)).sort((a, b) => a - b);
    return Math.max(vals[Math.floor(vals.length * 0.9)] ?? 1, 0.5);
  }, [sectors, timeframe]);

  const layout = useMemo(() => {
    if (!size.w || !size.h) return [];
    const blocks = squarify(
      sectors.filter((s) => s.holdings.length).map((s) => ({ value: equal ? s.blockWeight ?? s.holdings.length : SP500_SECTOR_WEIGHT[s.ticker] ?? 2, item: s })),
      { x: 0, y: 0, w: size.w, h: size.h }
    );
    return blocks.map((b) => {
      const inner = { x: b.x + GAP, y: b.y + HEADER, w: Math.max(0, b.w - 2 * GAP), h: Math.max(0, b.h - HEADER - GAP) };
      // Tamaño: capitalización si la tiene al menos la mitad (las que falten, la mediana); si no, el peso en el ETF
      const hs = b.item.holdings;
      const caps = hs.map((h) => h.cap).filter((v): v is number => typeof v === "number" && v > 0).sort((x, y) => x - y);
      const useCap = caps.length >= hs.length / 2;
      const medCap = caps[Math.floor(caps.length / 2)] ?? 1;
      const sized = hs
        .map((h) => ({ value: equal ? 1 : useCap ? (h.cap && h.cap > 0 ? h.cap : medCap) : Math.max(h.weight ?? 0, 0.1), item: h }))
        .sort((x, y) => y.value - x.value);
      const total = sized.reduce((a, x) => a + x.value, 0) || 1;
      const n = equal ? sized.length : Math.min(sized.length, Math.max(10, Math.floor((inner.w * inner.h) / 750)));
      const tiles = squarify(sized.slice(0, n).map((x) => ({ value: x.value, item: { ...x.item, share: (x.value / total) * 100 } })), inner);
      return { ...b, tiles };
    });
  }, [sectors, size, equal]);

  return (
    <div className="space-y-2">
      <div ref={box} className={`relative ${heightClass} select-none`} onMouseLeave={() => setHover(null)}>
        <svg width={size.w} height={size.h} className="block">
          {layout.map((b) => (
            <g key={b.item.ticker}>
              <rect x={b.x + 0.5} y={b.y + 0.5} width={Math.max(0, b.w - 1)} height={Math.max(0, b.h - 1)} rx={4} fill={ui.block} stroke={ui.blockStroke} />
              {b.w > 40 && (() => {
                // Nombre del sector + rentabilidad + (RSI). Si no cabe: (RSI n) → (n) → sin RSI → nombre
                // acortado → solo el nombre. Anchos aproximados a 9.5 px en negrita.
                const avail = b.w - 10;
                const name = (isES ? b.item.nameES : b.item.nameEN).toUpperCase();
                const p = b.item.pct;
                const pctFull = typeof p === "number" ? `${p >= 0 ? "+" : ""}${p.toFixed(2)}%` : "";
                const rsiVal = typeof b.item.rsi === "number" ? b.item.rsi.toFixed(0) : "";
                const wName = (t: string) => t.length * 7.1;
                const wPct = (t: string) => (t ? t.length * 6.1 + 5 : 0);
                const wRsi = (t: string) => (t ? t.length * 5.7 + 4 : 0);
                const cut = (n: number) => (n >= name.length ? name : n >= 4 ? `${name.slice(0, n - 1)}…` : "");
                let shown = name, pctTxt = pctFull, rsiTxt = "";
                const opts = rsiVal ? [`(RSI ${rsiVal})`, `(${rsiVal})`, ""] : [""];
                const fit = opts.find((r) => wName(name) + wPct(pctFull) + wRsi(r) <= avail);
                if (fit !== undefined) rsiTxt = fit;
                else {
                  const n = Math.floor((avail - wPct(pctFull)) / 7.1);
                  if (n >= 4) shown = cut(n);
                  else {
                    pctTxt = "";
                    shown = cut(Math.floor(avail / 7.1));
                  }
                }
                return (
                  <text x={b.x + 5} y={b.y + 11.5} fontSize={9.5} fontWeight={800} style={{ letterSpacing: "0.04em" }}>
                    {shown && <tspan fill={ui.name}>{shown}</tspan>}
                    {pctTxt && (
                      <tspan dx={shown ? 5 : 0} fill={(p ?? 0) >= 0 ? ui.up : ui.down} style={{ fontVariantNumeric: "tabular-nums" }}>
                        {pctTxt}
                      </tspan>
                    )}
                    {rsiTxt && (
                      <tspan dx={4} fill={ui.rsi} fontWeight={600}>
                        {rsiTxt}
                      </tspan>
                    )}
                  </text>
                );
              })()}
              {b.tiles.map((t) => {
                const rv = t.item.returns[timeframe];
                const r = typeof rv === "number" ? rv : 0;
                const text: string = (isES && variant === "commodities" && COMMODITY_LABEL_ES[t.item.label || ""]) || t.item.label || t.item.symbol;
                // Ancho del texto ≈ 0,68 × tamaño de letra por carácter (negrita)
                const fs = Math.max(8, Math.min(18, (t.w - 6) / (Math.max(text.length, 4) * 0.68), t.h / 2.8));
                const showTicker = t.h > 13 && text.length * fs * 0.68 <= t.w - 4;
                const showPct = typeof rv === "number" && t.w > 34 && t.h > 30;
                const ink = tileInk(typeof rv === "number" ? rv : 0, scale, light);
                return (
                  <g
                    key={t.item.symbol}
                    onMouseMove={(e) => {
                      const bb = box.current!.getBoundingClientRect();
                      setHover({ x: e.clientX - bb.left, y: e.clientY - bb.top, d: { ...t.item, r: rv, sector: isES ? b.item.nameES : b.item.nameEN } });
                    }}
                    style={{ cursor: "default" }}
                  >
                    <rect x={t.x + 1} y={t.y + 1} width={Math.max(0, t.w - 2)} height={Math.max(0, t.h - 2)} rx={2} fill={tileColor(r, scale, light)} />
                    {showTicker && (
                      <text x={t.x + t.w / 2} y={t.y + t.h / 2 + (showPct ? -fs * 0.15 : fs * 0.35)} textAnchor="middle" fill={ink.main} fontSize={fs} fontWeight={800}>
                        {text}
                      </text>
                    )}
                    {showPct && (
                      <text x={t.x + t.w / 2} y={t.y + t.h / 2 + fs * 0.85} textAnchor="middle" fill={ink.sub} fontSize={Math.max(8, fs * 0.62)} style={{ fontVariantNumeric: "tabular-nums" }}>
                        {r >= 0 ? "+" : ""}
                        {r.toFixed(2)}%
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
        {hover && (
          <div
            className="absolute z-10 pointer-events-none bg-theme-sidebar border border-theme-border rounded-xl px-3 py-2 shadow-xl text-xs min-w-[170px]"
            style={{ left: Math.min(hover.x + 12, Math.max(0, size.w - 190)), top: Math.min(hover.y + 12, Math.max(0, size.h - 110)) }}
          >
            <div className="font-bold text-theme-text-bright">
              {equal ? hover.d.name : hover.d.symbol} <span className="font-normal text-theme-text-muted">· {hover.d.sector}</span>
            </div>
            <div className="text-[10px] text-theme-text-muted truncate max-w-[220px]">{equal ? `${hover.d.symbol}${hover.d.unit ? ` · ${hover.d.unit}` : ""}` : hover.d.name}</div>
            <div className="flex justify-between gap-3 mt-1">
              <span className="text-theme-text-muted">{timeframe}</span>
              {typeof hover.d.r === "number" ? (
                <span className="font-mono font-bold" style={{ color: hover.d.r >= 0 ? ui.up : ui.down }}>
                  {hover.d.r >= 0 ? "+" : ""}
                  {hover.d.r.toFixed(2)}%
                </span>
              ) : (
                <span className="font-mono text-theme-text-muted">n/d</span>
              )}
            </div>
            {typeof hover.d.price === "number" && (
              <div className="flex justify-between gap-3">
                <span className="text-theme-text-muted">{isES ? "Precio" : "Price"}</span>
                <span className="font-mono text-theme-text-bright">{equal ? fmtPrice(hover.d.price) : `$${hover.d.price.toFixed(2)}`}</span>
              </div>
            )}
            {equal && typeof hover.d.high52 === "number" && typeof hover.d.price === "number" && (
              <>
                <div className="flex justify-between gap-3">
                  <span className="text-theme-text-muted">{isES ? "Rango 52 sem." : "52W range"}</span>
                  <span className="font-mono text-theme-text-bright">
                    {typeof hover.d.low52 === "number" ? fmtPrice(hover.d.low52) : "—"} – {fmtPrice(hover.d.high52)}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-theme-text-muted">{isES ? "Desde el máximo" : "From 52W high"}</span>
                  <span className="font-mono text-theme-text-bright">{((hover.d.price / hover.d.high52 - 1) * 100).toFixed(1)}%</span>
                </div>
              </>
            )}
            {typeof hover.d.cap === "number" && hover.d.cap > 0 && (
              <div className="flex justify-between gap-3">
                <span className="text-theme-text-muted">{isES ? "Capitalización" : "Market cap"}</span>
                <span className="font-mono text-theme-text-bright">{fmtCap(hover.d.cap)}</span>
              </div>
            )}
            {!equal && (
              <div className="flex justify-between gap-3">
                <span className="text-theme-text-muted">{isES ? "Peso en su sector" : "Weight in sector"}</span>
                <span className="font-mono text-theme-text-bright">{Number(hover.d.share).toFixed(1)}%</span>
              </div>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-theme-text-muted font-mono">
        <span>
          {caption ??
            (isES
              ? "Mayores empresas de cada sector · Tamaño: capitalización · Color: rentabilidad"
              : "Largest stocks of each sector · Size: market cap · Color: return")}{" "}
          ({timeframe})
        </span>
        <span className="flex items-center gap-1.5">
          <span>−{scale.toFixed(1)}%</span>
          <span className="h-2 w-28 rounded-full" style={{ background: `linear-gradient(90deg, ${tileColor(-scale, scale, light)}, ${tileColor(0, scale, light)}, ${tileColor(scale, scale, light)})` }} />
          <span>+{scale.toFixed(1)}%</span>
        </span>
      </div>
    </div>
  );
}
