import React, { useEffect, useMemo, useRef, useState } from "react";

// "¿Siguen los precios a los beneficios?": crecimiento del beneficio (eje X) frente a la variación del
// precio (eje Y) de las acciones elegidas en el Stock Screener, con su logo. Escalas simétricas logarítmicas
// (lineales cerca de 0) para que quepan a la vez un +5 % y un +100 %. Abajo a la derecha (beneficio al
// alza, acción a la baja) es la zona donde el múltiplo se ha comprimido: la que busca el Dip Finder.

export interface ScatterPoint {
  t: string;
  name?: string | null;
  x: number; // fracción (0,25 = +25 %)
  y: number;
  score?: number;
  /** Lo que se lee en lugar del % de X, o junto a él si el punto va en su sitio */
  note?: string;
  /** Su % no se puede leer (hace un año perdía dinero o casi no ganaba): va en la columna de la derecha, sin X */
  apart?: boolean;
}

interface Props {
  points: ScatterPoint[];
  language: "EN" | "ES";
  theme: "dark" | "light";
  xLabel: string;
  yLabel: string;
  subtitle?: string;
  onPick?: (t: string) => void;
  title?: string;
  /** Palabra del eje X para los cuadrantes ("Ventas" → "Ventas ↑, acción ↓") */
  xWord?: string;
  /** "pp": el eje X va en puntos (cambio de margen, brecha de crecimiento) */
  xUnit?: "%" | "pp";
}

const CX = 5; // % donde la escala X pasa de lineal a logarítmica
const CY = 3;
const sl = (v: number, c: number) => Math.sign(v) * Math.log10(1 + Math.abs(v) / c);
const X_TICKS = [-75, -50, -20, -10, -5, 0, 5, 10, 20, 50, 100, 200, 400];
const Y_TICKS = [-60, -40, -20, -10, -5, -2, 0, 2, 5, 10, 20, 40, 60, 100];
const fmtPct = (v: number) => `${v > 0 ? "+" : ""}${Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1)}%`;

function Logo({ t, size, light }: { t: string; size: number; light: boolean }) {
  const [src, setSrc] = useState(`https://assets.parqet.com/logos/symbol/${t}`);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSrc(`https://assets.parqet.com/logos/symbol/${t}`);
    setFailed(false);
  }, [t]);
  if (failed)
    return (
      <span style={{ fontSize: size * 0.3, fontWeight: 800, color: light ? "#334155" : "#e2e8f0", fontFamily: "ui-monospace, monospace" }}>
        {t.replace(/-.*/, "").slice(0, 4)}
      </span>
    );
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      style={{ width: "72%", height: "72%", objectFit: "contain" }}
      onError={() => {
        if (src.includes("parqet")) setSrc(`https://financialmodelingprep.com/image-stock/${t}.png`);
        else setFailed(true);
      }}
    />
  );
}

export default function EarningsPriceScatter({ points, language, theme, xLabel, yLabel, subtitle, onPick, title, xWord, xUnit = "%" }: Props) {
  const es = language === "ES";
  const light = theme === "light";
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900);
  const [hover, setHover] = useState<string | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 900));
    ro.observe(el);
    setW(el.clientWidth || 900);
    return () => ro.disconnect();
  }, []);

  const narrow = w < 560;
  // Con muchas empresas el mapa crece y los logos encogen hasta que caben sin taparse; si ni así, sin su símbolo encima
  const many = points.length > (narrow ? 20 : 40);
  // En el teléfono crece hasta que caben los símbolos, sin pasar de una pantalla
  const H = narrow ? (many ? Math.round(Math.min(800, Math.max(560, (points.length * 1600) / (0.3 * Math.max(200, w - 60)) + 72))) : 420) : many ? 680 : 540;
  const M = { l: narrow ? 46 : 64, r: narrow ? 14 : 28, t: 18, b: narrow ? 52 : 60 };
  const FW = Math.max(100, w - M.l - M.r); // ancho entero, con la columna de los que no tienen %
  const PH = H - M.t - M.b;
  const apart = points.filter((p) => p.apart).length;
  const { R, labels } = useMemo(() => {
    const room = (FW * PH * (points.length > 30 ? 0.3 : 0.5)) / Math.max(1, points.length);
    for (let r = narrow ? 16 : 22; r >= 13; r--) if ((r * 2 + 10) * (r * 2 + 18) <= room) return { R: r, labels: true };
    for (let r = 13; r > 10; r--) if ((r * 2 + 4) ** 2 <= room) return { R: r, labels: false };
    return { R: 10, labels: false }; // menos no se acierta con el dedo
  }, [points.length, FW, PH, narrow]); // radio de cada logo
  const cols = Math.ceil((apart * 1.5 * (R * 2 + (labels ? 18 : 3))) / PH);
  const BAND = apart ? Math.min(FW * 0.4, Math.max(narrow ? 64 : 84, cols * (R * 2 + (labels ? 10 : 3)) + 14)) : 0;
  const PW = FW - (BAND ? BAND + (narrow ? 6 : 12) : 0);
  const bandX = M.l + FW - BAND;

  const C = light
    ? { grid: "#e7e3d8", zero: "#8a857a", text: "#5f5a50", strong: "#1b1917", ring: "#c9c3b4", bg: "#ffffff", zone: "rgba(16,185,129,0.06)", apart: "rgba(120,113,98,0.07)", tip: "#ffffff", tipBorder: "#ded9cb" }
    : { grid: "rgba(148,163,184,0.12)", zero: "rgba(148,163,184,0.55)", text: "#94a3b8", strong: "#f1f5f9", ring: "#475569", bg: "#f8fafc", zone: "rgba(16,185,129,0.07)", apart: "rgba(148,163,184,0.07)", tip: "#0f1420", tipBorder: "#1e293b" };

  const geo = useMemo(() => {
    const xs = points.map((p) => p.apart ? 0 : sl(Math.max(-95, Math.min(500, p.x * 100)), CX));
    const ys = points.map((p) => sl(Math.max(-95, Math.min(300, p.y * 100)), CY));
    const span = (vals: number[], c: number, minAbs: number) => {
      let lo = Math.min(...vals, sl(-minAbs, c));
      let hi = Math.max(...vals, sl(minAbs, c));
      const pad = (hi - lo) * 0.1 + 0.05;
      return [lo - pad, hi + pad] as const;
    };
    const [x0, x1] = span(xs.length ? xs : [0], CX, 10);
    const [y0, y1] = span(ys.length ? ys : [0], CY, 5);
    const px = (v: number) => M.l + ((v - x0) / (x1 - x0)) * PW;
    const py = (v: number) => M.t + (1 - (v - y0) / (y1 - y0)) * PH;
    // Posiciones de los logos separando los que se tapan (solo se mueve el dibujo; una línea fina une
    // el logo con su punto real si se ha desplazado)
    const pos = points.map((p, i) => ({ t: p.t, apart: !!p.apart, tx: p.apart ? 0 : px(xs[i]), ty: py(ys[i]), x: p.apart ? bandX + BAND / 2 + ((i % 3) - 1) : px(xs[i]), y: py(ys[i]) }));
    // Cada logo ocupa una caja (círculo + su ticker encima): se separan por el eje en que menos se solapan
    const BW = R * 2 + (labels ? 10 : 3), BH = R * 2 + (labels ? 18 : 3);
    for (let it = 0; it < (many ? 240 : 80); it++) {
      let moved = false;
      for (let a = 0; a < pos.length; a++)
        for (let b = a + 1; b < pos.length; b++) {
          if (pos[a].apart !== pos[b].apart) continue;
          const dx = pos[b].x - pos[a].x, dy = pos[b].y - pos[a].y;
          const ox = BW - Math.abs(dx), oy = BH - Math.abs(dy);
          if (ox <= 0 || oy <= 0) continue;
          if (ox < oy) {
            const s = (dx >= 0 ? 1 : -1) * (ox / 2 + 0.5);
            pos[a].x -= s; pos[b].x += s;
          } else {
            const s = (dy >= 0 ? 1 : -1) * (oy / 2 + 0.5);
            pos[a].y -= s; pos[b].y += s;
          }
          moved = true;
        }
      for (const p of pos) {
        p.x = p.apart ? Math.max(bandX + R + 2, Math.min(bandX + BAND - R - 2, p.x)) : Math.max(M.l + R, Math.min(M.l + PW - R, p.x));
        p.y = Math.max(M.t + R + (labels ? 12 : 0), Math.min(M.t + PH - R, p.y));
      }
      if (!moved) break;
    }
    const inX = (v: number) => sl(v, CX) >= x0 && sl(v, CX) <= x1;
    const inY = (v: number) => sl(v, CY) >= y0 && sl(v, CY) <= y1;
    let xt = X_TICKS.filter(inX);
    let yt = Y_TICKS.filter(inY);
    // quita marcas que se pisan: el 0 siempre; después las de más cifra primero
    const thin = (ts: number[], pos: (v: number) => number, gap: number) => {
      const order = [...ts].sort((a, b) => (a === 0 ? -1 : b === 0 ? 1 : Math.abs(b) - Math.abs(a)));
      const keep: number[] = [];
      for (const v of order) if (keep.every((k) => Math.abs(pos(k) - pos(v)) >= gap)) keep.push(v);
      return ts.filter((v) => keep.includes(v));
    };
    xt = thin(xt, (v) => px(sl(v, CX)), narrow ? 34 : 40);
    yt = thin(yt, (v) => py(sl(v, CY)), 16);
    return { px, py, pos, xt, yt, zx: px(0), zy: py(0) };
  }, [points, w, H, R, labels, BAND]);

  const hovered = hover ? points.find((p) => p.t === hover) : null;
  const hp = hover ? geo.pos.find((p) => p.t === hover) : null;

  const pill = (label: string, tone: "good" | "bad" | "plain" | "zone") => {
    const s =
      tone === "good" ? (light ? { bg: "#dcfce7", fg: "#166534" } : { bg: "rgba(34,197,94,0.15)", fg: "#86efac" })
      : tone === "bad" ? (light ? { bg: "#fee2e2", fg: "#991b1b" } : { bg: "rgba(244,63,94,0.15)", fg: "#fda4af" })
      : tone === "zone" ? (light ? { bg: "#ecfdf5", fg: "#047857" } : { bg: "rgba(16,185,129,0.12)", fg: "#6ee7b7" })
      : light ? { bg: "#f1efe8", fg: "#57534e" } : { bg: "rgba(148,163,184,0.12)", fg: "#cbd5e1" };
    return (
      <span style={{ background: s.bg, color: s.fg }} className="px-1.5 sm:px-2.5 py-1 rounded-md text-[11px] sm:text-xs font-bold whitespace-nowrap">
        {label}
      </span>
    );
  };

  const long = xWord || (es ? "Beneficio" : "Earnings");
  const xw = narrow && long.length > 11 ? "X" : long;
  const L = es
    ? { tl: `${xw} ↓, acción ↑`, tr: `${xw} ↑, acción ↑`, bl: `${xw} ↓, acción ↓`, br: narrow ? `${xw} ↑, acción ↓` : `${xw} ↑, acción ↓ · zona dip` }
    : { tl: narrow ? `${xw} ↓, stock ↑` : `${xw} Down, Stock Up`, tr: narrow ? `${xw} ↑, stock ↑` : `${xw} Up, Stock Up`, bl: narrow ? `${xw} ↓, stock ↓` : `${xw} Down, Stock Down`, br: narrow ? `${xw} ↑, stock ↓` : `${xw} Up, Stock Down · dip zone` };
  const xu = xUnit === "pp" ? "pp" : "%";
  const fmtX = (v: number) => (xUnit === "pp" ? `${v > 0 ? "+" : ""}${Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1)} pp` : fmtPct(v));

  return (
    <div ref={wrap} className="w-full select-none">
      <div className="text-center mb-2">
        <h3 className="text-base sm:text-lg font-black text-theme-text-bright">{title || (es ? "¿Siguen los precios a los beneficios?" : "Are Stock Prices Following Earnings?")}</h3>
        {subtitle && <p className="text-xs text-theme-text-muted mt-0.5">{subtitle}</p>}
      </div>
      <div className="flex justify-between gap-2 px-1" style={{ paddingLeft: narrow ? 0 : M.l, paddingRight: (narrow ? 0 : M.r) + (FW - PW) }}>
        {pill(L.tl, "plain")}
        {pill(L.tr, "good")}
      </div>
      <div className="relative" style={{ height: H }}>
        <svg width={w} height={H} className="absolute inset-0" role="img" aria-label={`${xLabel} / ${yLabel}`}>
          {/* zona dip: beneficio al alza, acción a la baja */}
          <rect x={geo.zx} y={geo.zy} width={Math.max(0, M.l + PW - geo.zx)} height={Math.max(0, M.t + PH - geo.zy)} fill={C.zone} />
          {BAND > 0 && (
            <>
              <rect x={bandX} y={M.t} width={BAND} height={PH} rx={10} fill={C.apart} />
              {(es ? ["Sin %", "comparable"] : ["Not", "comparable"]).map((s, i) => (
                <text key={s} x={bandX + BAND / 2} y={M.t + PH + 16 + i * 13} textAnchor="middle" fontSize={narrow ? 10 : 11} fontWeight={600} fill={C.text}>{s}</text>
              ))}
            </>
          )}
          {geo.xt.map((v) => (
            <g key={`x${v}`}>
              <line x1={geo.px(sl(v, CX))} x2={geo.px(sl(v, CX))} y1={M.t} y2={M.t + PH} stroke={v === 0 ? C.zero : C.grid} strokeDasharray={v === 0 ? "5 4" : undefined} strokeWidth={v === 0 ? 1.4 : 1} />
              <text x={geo.px(sl(v, CX))} y={M.t + PH + 18} textAnchor="middle" fontSize={narrow ? 10 : 11} fill={C.text}>
                {v === 0 ? (xUnit === "pp" ? "0" : "0%") : `${v}${xu}`}
              </text>
            </g>
          ))}
          {geo.yt.map((v) => (
            <g key={`y${v}`}>
              <line x1={M.l} x2={M.l + FW} y1={geo.py(sl(v, CY))} y2={geo.py(sl(v, CY))} stroke={v === 0 ? C.zero : C.grid} strokeDasharray={v === 0 ? "5 4" : undefined} strokeWidth={v === 0 ? 1.4 : 1} />
              <text x={M.l - 8} y={geo.py(sl(v, CY)) + 4} textAnchor="end" fontSize={narrow ? 10 : 11} fill={C.text}>
                {v === 0 ? "0%" : `${v}%`}
              </text>
            </g>
          ))}
          <text x={M.l + PW / 2} y={H - 10} textAnchor="middle" fontSize={narrow ? 11 : 13} fontWeight={700} fill={C.strong}>
            {xLabel}
          </text>
          <text transform={`translate(${narrow ? 12 : 16},${M.t + PH / 2}) rotate(-90)`} textAnchor="middle" fontSize={narrow ? 11 : 13} fontWeight={700} fill={C.strong}>
            {yLabel}
          </text>
          {geo.pos.map((p) =>
            !p.apart && Math.hypot(p.x - p.tx, p.y - p.ty) > 6 ? (
              <g key={`l${p.t}`}>
                <line x1={p.tx} y1={p.ty} x2={p.x} y2={p.y} stroke={C.ring} strokeWidth={1} />
                <circle cx={p.tx} cy={p.ty} r={2.5} fill={C.ring} />
              </g>
            ) : null,
          )}
        </svg>
        {geo.pos.map((p) => (
          <button
            key={p.t}
            type="button"
            onMouseEnter={() => setHover(p.t)}
            onMouseLeave={() => setHover((h) => (h === p.t ? null : h))}
            onFocus={() => setHover(p.t)}
            onBlur={() => setHover(null)}
            onClick={() => onPick?.(p.t)}
            className="absolute flex flex-col items-center cursor-pointer"
            style={{ left: p.x - R, top: p.y - R - (labels ? 15 : 0), width: R * 2, zIndex: hover === p.t ? 20 : 10 }}
            aria-label={p.t}
          >
            {labels && <span className="text-[10px] sm:text-[11px] font-bold leading-none mb-[3px] whitespace-nowrap" style={{ color: C.strong }}>
              {p.t}
            </span>}
            <span
              className="rounded-full flex items-center justify-center overflow-hidden transition-transform"
              style={{
                width: R * 2,
                height: R * 2,
                background: C.bg,
                border: `1.5px solid ${hover === p.t ? "#10b981" : C.ring}`,
                boxShadow: light ? "0 1px 3px rgba(0,0,0,0.12)" : "0 1px 4px rgba(0,0,0,0.5)",
                transform: hover === p.t ? "scale(1.12)" : undefined,
              }}
            >
              <Logo t={p.t} size={R * 2} light={true} />
            </span>
          </button>
        ))}
        {hovered && hp && (
          <div
            className="absolute pointer-events-none rounded-xl px-3 py-2 text-xs shadow-xl"
            style={{
              ...(hp.x + R + 8 + 290 > w ? { right: Math.max(w - (hp.x - R - 8), 8) } : { left: hp.x + R + 8 }),
              top: Math.max(hp.y - 24, 4),
              maxWidth: Math.min(290, w - 16),
              whiteSpace: narrow ? "normal" : "nowrap",
              background: C.tip,
              border: `1px solid ${C.tipBorder}`,
              zIndex: 30,
            }}
          >
            {!labels && <b className="block mb-1" style={{ color: C.strong }}>{hovered.t}{hovered.name ? ` · ${hovered.name}` : ""}</b>}
            <div className="flex justify-between gap-3" style={{ color: C.text }}>
              <span>{xLabel}</span>
              {!hovered.apart && <b className="font-mono" style={{ color: hovered.x >= 0 ? "#10b981" : "#f43f5e" }}>{hovered.x < -1 && hovered.note ? "" : fmtX(hovered.x * 100)}</b>}
            </div>
            {hovered.note && <div className="font-semibold" style={{ color: C.strong }}>{hovered.note}</div>}
            <div className="flex justify-between gap-3 mt-0.5" style={{ color: C.text }}>
              <span>{yLabel}</span>
              <b className="font-mono" style={{ color: hovered.y >= 0 ? "#10b981" : "#f43f5e" }}>{fmtPct(hovered.y * 100)}</b>
            </div>
          </div>
        )}
      </div>
      <div className="flex justify-between gap-2 px-1" style={{ paddingLeft: narrow ? 0 : M.l, paddingRight: (narrow ? 0 : M.r) + (FW - PW) }}>
        {pill(L.bl, "bad")}
        {pill(L.br, "zone")}
      </div>
    </div>
  );
}
