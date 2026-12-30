import React, { useEffect, useMemo, useRef, useState } from "react";
import { useAppRefresh } from "../lib/appRefresh";
import { Loader2, Search, Info, ChevronDown, ChevronUp, X, Plus, ArrowUpRight, TrendingDown, ShieldAlert, Sparkles, Users, Cpu, Radio, ShoppingBag, ShoppingCart, HeartPulse, Landmark, Factory, Flame, Pickaxe, Zap, Building2, Code2, HandCoins, LineChart, Rocket, Castle, Sprout, type LucideIcon } from "lucide-react";
import { fetchEtf } from "../utils/etf";
import EarningsPriceScatter, { type ScatterPoint } from "./EarningsPriceScatter";
import { CompanyLogo } from "./HoldingsTable";
import { usePhone } from "../lib/useMediaQuery";
import Sheet from "./mobile/Sheet";
import DipScoreWhy, { DIP_PARTS, SIGNALS, dipColor } from "./DipScoreWhy";
import { SortSelect, StockRow } from "./mobile/Lists";
import type { Profile, ProfileId } from "../utils/businessProfile";
import ProfilePicker from "./dip/ProfilePicker";
import ProfileList from "./dip/ProfileList";
import { PROFILES, profileOf, profileSentence } from "./dip/profileText";
import { noPercent, type GrowthNote, type GrowthNotes } from "../utils/growth";
import { Growth, noteFigures, noteLong, noteSentence } from "./dip/growthText";

// Dip Finder (Stock Explorer): acciones del S&P 500 que cotizan por debajo de su propia valoración
// habitual sin que el negocio se haya roto. Datos: GET /api/dipfinder (src/worker/dipFinder.ts, cálculo en
// dipCore.ts). Las elegidas se ven en el gráfico "¿Siguen los precios a los beneficios?".

type Series = (number | null)[];
interface MV { v: number | null; med5: number | null; pct5: number | null; pct10: number | null }
interface Row {
  t: string;
  name: string | null;
  sector: string | null;
  price: number;
  live: { m1?: number; m3?: number; m6?: number; y1?: number; dd52?: number; ma200?: number; rsi?: number };
  pe: MV; pfcf: MV; ev: MV; ps: MV; pb: MV; dy: MV;
  peDisc: number | null;
  fairPrice: number | null;
  impliedG: number | null;
  histG: number | null;
  f: Record<string, number | boolean | undefined>;
  /** Crecimientos que no se pueden leer como un %; sin entrada, el % vale. */
  g?: GrowthNotes;
  disc?: number | null; // precio frente al de sus múltiplos medianos de 5 años
  comps: { P?: number | null; H?: number | null; E?: number | null };
  priceParts?: { own: number | null; sector: number | null };
  base?: number;
  penalty: number;
  score: number;
  isDip: boolean;
  type: "compression" | "earnings_drop" | "sector" | "historic" | "none";
  flags: string[];
  notes?: string[];
  positives: string[];
  smart: { name: string; act: string }[];
  relSector3m: number | null;
  peSpark: Series;
  sparkStart: string;
  q: { label: string | null; end: string | null; filed: string | null };
  fin: boolean;
  extra?: boolean;
  priceStale?: boolean;
  rank?: number | null;
  /** Grupo según el análisis de sus cuentas; null si la base es anterior o no hay cifras comparables. */
  profile?: Profile | null;
}
interface Resp { asOf: string; universe: number | null; analyzed: number; rows: Row[]; pending: string[]; missing: string[]; sectorMed3m: Record<string, number> }

interface Props {
  language: "EN" | "ES";
  theme: "dark" | "light";
  onOpenTicker: (t: string, sub?: "financials") => void;
}

const SEL_KEY = "investiando_dip_selection";
const EXTRA_KEY = "investiando_dip_extras";
const PROFILE_KEY = "investiando_dip_profile";
const load = (k: string): string[] | null => {
  try {
    const v = JSON.parse(localStorage.getItem(k) || "null");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : null;
  } catch {
    return null;
  }
};
const save = (k: string, v: string[]) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    // sin almacenamiento: no se recuerda
  }
};

// "NVIDIA CORP" → "Nvidia Corp" (la SEC da muchos nombres en mayúsculas)
const niceName = (raw: string | null) => {
  // La SEC añade el estado de constitución: "COSTCO WHOLESALE CORP /NEW", "US BANCORP \\DE\\"
  const n = raw?.replace(/\s*[/\\]\s*([A-Z]{2,3}\s*[/\\]?)?\s*$/i, "").replace(/\s+/g, " ") ?? null;
  return !n || n !== n.toUpperCase() ? n : n.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Inc|Corp|Co|Ltd|Plc|Nv|Sa|Ag)\b/g, (m) => (m === "Nv" || m === "Sa" || m === "Ag" ? m.toUpperCase() : m));
};
const pct = (v: number | null | undefined, d = 0) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(d)}%`);
const fx = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(d));

// Grupos rápidos del mapa: los 11 sectores GICS en orden de peso en el S&P 500, con nombre corto,
// icono y color propio por tema (en estilos en línea: las reglas de modo claro de index.css no les llegan).
const SECTORS: { key: string; es: string; en: string; icon: LucideIcon; dark: string; light: string }[] = [
  { key: "Technology", es: "Tecnología", en: "Tech", icon: Cpu, dark: "#60a5fa", light: "#2563eb" },
  { key: "Financials", es: "Finanzas", en: "Financials", icon: Landmark, dark: "#34d399", light: "#047857" },
  { key: "Consumer Discretionary", es: "Consumo discr.", en: "Discretionary", icon: ShoppingBag, dark: "#fbbf24", light: "#b45309" },
  { key: "Communication Services", es: "Comunicación", en: "Communication", icon: Radio, dark: "#a78bfa", light: "#7c3aed" },
  { key: "Healthcare", es: "Salud", en: "Health Care", icon: HeartPulse, dark: "#f472b6", light: "#be185d" },
  { key: "Industrials", es: "Industria", en: "Industrials", icon: Factory, dark: "#a1a1aa", light: "#52525b" },
  { key: "Consumer Staples", es: "Consumo básico", en: "Staples", icon: ShoppingCart, dark: "#a3e635", light: "#4d7c0f" },
  { key: "Energy", es: "Energía", en: "Energy", icon: Flame, dark: "#fb923c", light: "#c2410c" },
  { key: "Utilities", es: "Eléctricas", en: "Utilities", icon: Zap, dark: "#38bdf8", light: "#0369a1" },
  { key: "Real Estate", es: "Inmobiliario", en: "Real Estate", icon: Building2, dark: "#f87171", light: "#b91c1c" },
  { key: "Materials", es: "Materiales", en: "Materials", icon: Pickaxe, dark: "#2dd4bf", light: "#0f766e" },
];
const SECTOR_BY_KEY = new Map(SECTORS.map((s) => [s.key, s]));
const MAG7 = ["AAPL", "MSFT", "GOOGL", "AMZN", "NVDA", "META", "TSLA"];
// ETF temáticos: sus 15 mayores posiciones por peso que estén en el Dip Finder, de la cartera real del
// fondo (último N-PORT de la SEC vía /api/etf; si no, las 10 mayores de Yahoo). Las que no son del
// universo (TSMC, ASML, Datadog…) no entran.
const ETF_GROUPS: { id: string; icon: LucideIcon; es: string; en: string; shortEs: string; shortEn: string }[] = [
  { id: "SMH", icon: Cpu, es: "Semiconductores", en: "Semiconductors", shortEs: "Semis", shortEn: "Semis" },
  { id: "IGV", icon: Code2, es: "Software", en: "Software", shortEs: "Software", shortEn: "Software" },
  { id: "SCHD", icon: HandCoins, es: "Dividendos", en: "Dividends", shortEs: "Dividendos", shortEn: "Dividends" },
  { id: "QQQ", icon: LineChart, es: "Nasdaq-100", en: "Nasdaq-100", shortEs: "Nasdaq-100", shortEn: "Nasdaq-100" },
  { id: "ITA", icon: Rocket, es: "Aeroespacial y defensa", en: "Aerospace & defense", shortEs: "Defensa", shortEn: "Defense" },
  { id: "XLE", icon: Flame, es: "Energía", en: "Energy", shortEs: "Energía", shortEn: "Energy" },
  { id: "VIG", icon: Sprout, es: "Crecimiento del dividendo", en: "Dividend growth", shortEs: "Div. creciente", shortEn: "Div. growth" },
  { id: "MOAT", icon: Castle, es: "Ventaja competitiva (Morningstar)", en: "Wide moat (Morningstar)", shortEs: "Foso defensivo", shortEn: "Wide moat" },
];
/** Ticker de una posición del ETF como lo usa el Dip Finder (BRK.B → BRK-B, GOOG → GOOGL). */
const etfKey = (t: string) => {
  const k = t.toUpperCase().trim().replace(/[./]/g, "-");
  return k === "GOOG" ? "GOOGL" : k;
};
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((t) => b.includes(t));

type YWin = "m1" | "m3" | "m6" | "y1";
// Métrica del eje X del mapa: todas "mejor cuanto más alta", así la zona dip sigue abajo a la derecha
type XMetric =
  | "epsQ" | "revQ" | "niQ" | "epsTtm" | "revTtm" | "fcfTtm"
  | "epsCagr3" | "epsCagr5" | "revCagr3" | "revCagr5" | "fcfCagr5"
  | "opMarginChg" | "grossMarginChg" | "peDiscount" | "expGap";
interface XMetricDef {
  id: XMetric;
  group: "q" | "ttm" | "multi" | "margin" | "value";
  es: string; en: string; // etiqueta del eje
  menuEs: string; menuEn: string; // opción del desplegable
  wordEs: string; wordEn: string; // palabra de los cuadrantes
  titleEs: string; titleEn: string;
  unit?: "pp";
  get: (r: Row) => number | null | undefined;
  note?: (r: Row) => GrowthNote | undefined;
}
const diff = (a?: number, b?: number) => (a !== undefined && b !== undefined ? a - b : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && isFinite(v) ? v : undefined);
/** El BPA del trimestre o, si la empresa no lo da, su beneficio neto. */
const quarterNote = (r: Row) => (num(r.f.epsQYoY) !== undefined ? r.g?.epsQ : r.g?.niQ);
const X_METRICS: XMetricDef[] = [
  { id: "epsQ", group: "q", es: "Crecimiento del BPA, último trimestre", en: "Earnings Growth, Latest Quarter", menuEs: "BPA", menuEn: "EPS", wordEs: "Beneficio", wordEn: "Earnings", titleEs: "¿Siguen los precios a los beneficios?", titleEn: "Are Stock Prices Following Earnings?", get: (r) => num(r.f.epsQYoY) ?? num(r.f.niQYoY), note: quarterNote },
  { id: "revQ", group: "q", es: "Crecimiento de las ventas, último trimestre", en: "Revenue Growth, Latest Quarter", menuEs: "Ventas", menuEn: "Revenue", wordEs: "Ventas", wordEn: "Sales", titleEs: "¿Siguen los precios a las ventas?", titleEn: "Are Stock Prices Following Revenue?", get: (r) => num(r.f.revQYoY) },
  { id: "niQ", group: "q", es: "Crecimiento del beneficio neto, último trimestre", en: "Net Income Growth, Latest Quarter", menuEs: "Beneficio neto", menuEn: "Net income", wordEs: "Beneficio", wordEn: "Earnings", titleEs: "¿Siguen los precios a los beneficios?", titleEn: "Are Stock Prices Following Earnings?", get: (r) => num(r.f.niQYoY), note: (r) => r.g?.niQ },
  { id: "epsTtm", group: "ttm", es: "Crecimiento del BPA, 12 meses", en: "Earnings Growth, Last 12 Months", menuEs: "BPA", menuEn: "EPS", wordEs: "Beneficio", wordEn: "Earnings", titleEs: "¿Siguen los precios a los beneficios?", titleEn: "Are Stock Prices Following Earnings?", get: (r) => num(r.f.epsTtmYoY), note: (r) => r.g?.epsTtm },
  { id: "revTtm", group: "ttm", es: "Crecimiento de las ventas, 12 meses", en: "Revenue Growth, Last 12 Months", menuEs: "Ventas", menuEn: "Revenue", wordEs: "Ventas", wordEn: "Sales", titleEs: "¿Siguen los precios a las ventas?", titleEn: "Are Stock Prices Following Revenue?", get: (r) => num(r.f.revTtmYoY) },
  { id: "fcfTtm", group: "ttm", es: "Crecimiento del flujo libre por acción, 12 meses", en: "FCF per Share Growth, Last 12 Months", menuEs: "Flujo libre por acción", menuEn: "FCF per share", wordEs: "Flujo libre", wordEn: "FCF", titleEs: "¿Siguen los precios al flujo de caja?", titleEn: "Are Stock Prices Following Cash Flow?", get: (r) => (r.fin ? undefined : num(r.f.fcfpsTtmYoY)), note: (r) => r.g?.fcfTtm },
  { id: "epsCagr3", group: "multi", es: "Crecimiento anual del BPA, 3 años", en: "EPS CAGR, 3 Years", menuEs: "BPA, 3 años", menuEn: "EPS, 3 years", wordEs: "Beneficio", wordEn: "Earnings", titleEs: "¿Siguen los precios a los beneficios?", titleEn: "Are Stock Prices Following Earnings?", get: (r) => num(r.f.epsCagr3) },
  { id: "epsCagr5", group: "multi", es: "Crecimiento anual del BPA, 5 años", en: "EPS CAGR, 5 Years", menuEs: "BPA, 5 años", menuEn: "EPS, 5 years", wordEs: "Beneficio", wordEn: "Earnings", titleEs: "¿Siguen los precios a los beneficios?", titleEn: "Are Stock Prices Following Earnings?", get: (r) => num(r.f.epsCagr5) },
  { id: "revCagr3", group: "multi", es: "Crecimiento anual de las ventas, 3 años", en: "Revenue CAGR, 3 Years", menuEs: "Ventas, 3 años", menuEn: "Revenue, 3 years", wordEs: "Ventas", wordEn: "Sales", titleEs: "¿Siguen los precios a las ventas?", titleEn: "Are Stock Prices Following Revenue?", get: (r) => num(r.f.revCagr3) },
  { id: "revCagr5", group: "multi", es: "Crecimiento anual de las ventas, 5 años", en: "Revenue CAGR, 5 Years", menuEs: "Ventas, 5 años", menuEn: "Revenue, 5 years", wordEs: "Ventas", wordEn: "Sales", titleEs: "¿Siguen los precios a las ventas?", titleEn: "Are Stock Prices Following Revenue?", get: (r) => num(r.f.revCagr5) },
  { id: "fcfCagr5", group: "multi", es: "Crecimiento anual del flujo libre por acción, 5 años", en: "FCF per Share CAGR, 5 Years", menuEs: "Flujo libre por acción, 5 años", menuEn: "FCF per share, 5 years", wordEs: "Flujo libre", wordEn: "FCF", titleEs: "¿Siguen los precios al flujo de caja?", titleEn: "Are Stock Prices Following Cash Flow?", get: (r) => (r.fin ? undefined : num(r.f.fcfpsCagr5)) },
  { id: "opMarginChg", group: "margin", es: "Margen operativo frente a hace 3 años (puntos)", en: "Operating Margin vs. 3 Years Ago (pts)", menuEs: "Margen operativo vs. hace 3 años", menuEn: "Operating margin vs. 3 yrs ago", wordEs: "Margen", wordEn: "Margin", titleEs: "¿Siguen los precios a los márgenes?", titleEn: "Are Stock Prices Following Margins?", unit: "pp", get: (r) => diff(num(r.f.opMargin), num(r.f.opMargin3y)) },
  { id: "grossMarginChg", group: "margin", es: "Margen bruto frente a hace 3 años (puntos)", en: "Gross Margin vs. 3 Years Ago (pts)", menuEs: "Margen bruto vs. hace 3 años", menuEn: "Gross margin vs. 3 yrs ago", wordEs: "Margen", wordEn: "Margin", titleEs: "¿Siguen los precios a los márgenes?", titleEn: "Are Stock Prices Following Margins?", unit: "pp", get: (r) => diff(num(r.f.grossMargin), num(r.f.grossMargin3y)) },
  { id: "peDiscount", group: "value", es: "Descuento del PER frente a su mediana de 5 años", en: "P/E Discount to Its 5-Year Median", menuEs: "Descuento del PER vs. 5 años", menuEn: "P/E discount vs. 5-yr median", wordEs: "Descuento", wordEn: "Discount", titleEs: "¿Más barata y aun así a la baja?", titleEn: "Cheaper and Still Falling?", get: (r) => (r.peDisc !== null && r.peDisc !== undefined ? -r.peDisc : undefined) },
  { id: "expGap", group: "value", es: "Crecimiento histórico − crecimiento que descuenta el precio (puntos)", en: "Historical − Priced-in Growth (pts)", menuEs: "Brecha de expectativas (DCF inverso)", menuEn: "Expectations gap (reverse DCF)", wordEs: "Brecha", wordEn: "Gap", titleEs: "¿Descuenta el precio menos de lo que ha crecido?", titleEn: "Is the Price Discounting Less Than Past Growth?", unit: "pp", get: (r) => (r.histG !== null && r.impliedG !== null ? r.histG - r.impliedG : undefined) },
];
const X_GROUPS: { id: XMetricDef["group"]; es: string; en: string }[] = [
  { id: "q", es: "Último trimestre (interanual)", en: "Latest quarter (YoY)" },
  { id: "ttm", es: "12 meses (interanual)", en: "Last 12 months (YoY)" },
  { id: "multi", es: "Crecimiento anual compuesto", en: "Compound annual growth" },
  { id: "margin", es: "Márgenes", en: "Margins" },
  { id: "value", es: "Valoración", en: "Valuation" },
];
const XMETRIC_KEY = "investiando_dip_xmetric";
type SortKey = "score" | "disc" | "gap" | "dd";

const TEXT = {
  ES: {
    title: "Dip Finder",
    subtitle: "Acciones del S&P 500 que cotizan por debajo de lo que el mercado suele pagar por ellas, sin que el negocio se haya roto.",
    how: "Cómo funciona",
    analyzed: (n: number, u: number | null, mins: number) => `${n}${u ? ` de ${u}` : ""} empresas analizadas · precios de hace ${mins} min`,
    onlyDips: "Solo en dip",
    all: "Todas",
    noTraps: "Poco riesgo de trampa",
    sector: "Sector",
    allSectors: "Todos los sectores",
    sort: "Ordenar",
    sorts: { score: "Dip Score", disc: "Descuento", gap: "Brecha de expectativas", dd: "Caída desde máximo" } as Record<SortKey, string>,
    search: "Filtrar…",
    chartTitle: "Tu selección en el mapa",
    y: { m1: "Variación del precio, 1 mes", m3: "Variación del precio, 3 meses", m6: "Variación del precio, 6 meses", y1: "Variación del precio, 1 año" } as Record<YWin, string>,
    add: "Añadir valor",
    addPh: "Ticker (p. ej. ABNB)",
    top: "Top 8",
    clear: "Limpiar",
    empty: "Elige acciones en la tabla (casilla de la izquierda) para verlas en el mapa.",
    noX: "sin dato",
    cols: { co: "Empresa", score: "Dip Score", pe: "Descuento / PER vs. 5 años", hist: "PER 5 años", eps: "BPA trim. / ventas", px: "Precio 3M / desde máx.", exp: "Descuenta / histórico", sig: "Señales" },
    fair: "habitual",
    fairTip: "Precio a los múltiplos a los que suele cotizar (mediana de 5 años; el del medio de todos sus múltiplos). No es un objetivo: cuando el descuento pasaba del 33 %, solo 9 de cada 100 estaban en ese precio un año después.",
    more: "Mostrar más",
    preparing: "Preparando el análisis: la base de las 300 empresas se calcula en segundo plano (unos 90 minutos la primera vez). Vuelve en un rato.",
    nothing: "Ninguna acción cumple los filtros.",
    pendingNote: (t: string) => `Cargando los estados de la SEC de ${t}; vuelve a intentarlo en unos minutos.`,
    missingNote: (t: string) => `Sin datos suficientes para ${t} (sin 10-Q/10-K en la SEC o con poca historia; las extranjeras que presentan 20-F no tienen trimestres).`,
    open: "Ver valoración",
    disclaimer: "Cribado cuantitativo con datos de la SEC y Yahoo. No es una recomendación de inversión.",
    vsSector: "frente a su sector",
    qLabel: "Último trimestre",
  },
  EN: {
    title: "Dip Finder",
    subtitle: "S&P 500 stocks trading below what the market usually pays for them, without a broken business.",
    how: "How it works",
    analyzed: (n: number, u: number | null, mins: number) => `${n}${u ? ` of ${u}` : ""} companies analyzed · prices from ${mins} min ago`,
    onlyDips: "Dips only",
    all: "All",
    noTraps: "Low trap risk",
    sector: "Sector",
    allSectors: "All sectors",
    sort: "Sort",
    sorts: { score: "Dip Score", disc: "Discount", gap: "Expectations gap", dd: "Drawdown" } as Record<SortKey, string>,
    search: "Filter…",
    chartTitle: "Your selection on the map",
    y: { m1: "Stock Price Change, Past Month", m3: "Stock Price Change, Past 3 Months", m6: "Stock Price Change, Past 6 Months", y1: "Stock Price Change, Past Year" } as Record<YWin, string>,
    add: "Add stock",
    addPh: "Ticker (e.g. ABNB)",
    top: "Top 8",
    clear: "Clear",
    empty: "Pick stocks in the table (left checkbox) to see them on the map.",
    noX: "no data",
    cols: { co: "Company", score: "Dip Score", pe: "Discount / P/E vs. 5 yrs", hist: "P/E, 5 years", eps: "Qtr EPS / sales", px: "Price 3M / from high", exp: "Priced-in / historical", sig: "Signals" },
    fair: "usual",
    fairTip: "Price at the multiples it usually trades at (5-year median; the middle one of all its multiples). Not a target: when the discount exceeded 33%, only 9 out of 100 were at that price a year later.",
    more: "Show more",
    preparing: "Preparing the analysis: the base for the 300 companies is computed in the background (about 90 minutes the first time). Check back shortly.",
    nothing: "No stock matches the filters.",
    pendingNote: (t: string) => `Loading SEC statements for ${t}; try again in a few minutes.`,
    missingNote: (t: string) => `Not enough data for ${t} (no 10-Q/10-K at the SEC or too little history; foreign companies filing a 20-F have no quarterlies).`,
    open: "Open valuation",
    disclaimer: "Quantitative screen with SEC and Yahoo data. Not investment advice.",
    vsSector: "vs. its sector",
    qLabel: "Latest quarter",
  },
};

const TYPE_LABEL: Record<Row["type"], { ES: string; EN: string; tone: "good" | "bad" | "info" | "plain" }> = {
  compression: { ES: "Compresión de múltiplo", EN: "Multiple compression", tone: "info" },
  historic: { ES: "Descuento histórico", EN: "Historic discount", tone: "info" },
  sector: { ES: "Castigo sectorial", EN: "Sector selloff", tone: "info" },
  earnings_drop: { ES: "Caída por resultados", EN: "Earnings-driven drop", tone: "bad" },
  none: { ES: "", EN: "", tone: "plain" },
};

function Spark({ s, med, light }: { s: Series; med: number | null; light: boolean }) {
  const vals = s.filter((v): v is number => typeof v === "number");
  if (vals.length < 6) return <span className="text-theme-text-muted text-xs">—</span>;
  const W = 116, H = 34;
  // Escala sin los picos de los años con BPA casi nulo (PER de 200+), que aplastarían la línea
  const sorted = [...vals].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
  const lo = Math.min(q(0.03), med ?? Infinity), hi = Math.max(Math.min(q(0.95) * 1.05, med ? med * 2.2 : Infinity), med ?? -Infinity, vals[vals.length - 1] * 1.05);
  const span = hi - lo || 1;
  const x = (i: number) => (i / (s.length - 1)) * W;
  const y = (v: number) => H - 3 - ((Math.max(lo, Math.min(hi, v)) - lo) / span) * (H - 6);
  let d = "";
  s.forEach((v, i) => {
    if (typeof v !== "number") return;
    d += `${d && typeof s[i - 1] === "number" ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  const lastI = s.length - 1 - [...s].reverse().findIndex((v) => typeof v === "number");
  const last = s[lastI] as number;
  const below = med !== null && last < med;
  return (
    <svg width={W} height={H} className="block">
      {med !== null && <line x1={0} x2={W} y1={y(med)} y2={y(med)} stroke={light ? "#a8a294" : "#64748b"} strokeDasharray="3 3" strokeWidth={1} />}
      <path d={d} fill="none" stroke={light ? "#0f766e" : "#34d399"} strokeWidth={1.5} />
      <circle cx={x(lastI)} cy={y(last)} r={3} fill={below ? "#10b981" : "#f43f5e"} stroke={light ? "#fff" : "#0b0d13"} strokeWidth={1} />
    </svg>
  );
}

export default function DipFinder({ language, theme, onOpenTicker }: Props) {
  const es = language === "ES";
  const T = TEXT[language];
  const light = theme === "light";
  const phone = usePhone();
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [extras, setExtras] = useState<string[]>(() => load(EXTRA_KEY) ?? []);
  const [sel, setSel] = useState<string[] | null>(() => load(SEL_KEY));
  // Perfil elegido: filtra la tabla y, mientras no se toque la selección a mano (linked), decide lo que se ve en el mapa
  const [profile, setProfile] = useState<ProfileId | null>(() => (profileOf(load(PROFILE_KEY)?.[0] ?? "")?.id ?? null));
  const [linked, setLinked] = useState(true);
  const [onlyDips, setOnlyDips] = useState(() => !profileOf(load(PROFILE_KEY)?.[0] ?? ""));
  const [noTraps, setNoTraps] = useState(false);
  const [sector, setSector] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("score");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(30);
  const [yWin, setYWin] = useState<YWin>("m3");
  const [xMetric, setXMetricState] = useState<XMetric>(() => {
    try {
      const v = localStorage.getItem(XMETRIC_KEY);
      return X_METRICS.some((m) => m.id === v) ? (v as XMetric) : "epsQ";
    } catch {
      return "epsQ";
    }
  });
  const setXMetric = (m: XMetric) => {
    setXMetricState(m);
    try {
      localStorage.setItem(XMETRIC_KEY, m);
    } catch {
      // sin almacenamiento: no se recuerda
    }
  };
  const xDef = X_METRICS.find((m) => m.id === xMetric) || X_METRICS[0];
  const [howOpen, setHowOpen] = useState(false);
  const [addInput, setAddInput] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  // Posiciones de cada ETF temático por peso (null mientras carga, [] si no hay datos)
  const [etfLists, setEtfLists] = useState<Record<string, string[] | null>>({});

  useEffect(() => {
    let alive = true;
    // Primero las listas ya guardadas (una consulta ligera para todos); solo los que falten, del fondo entero
    const load = (id: string) =>
      fetchEtf(id)
        .then((d) => {
          const nport = (d?.nport?.holdings ?? []).filter((h) => h.ticker && (h.pct ?? 0) > 0).sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));
          const list = nport.length ? nport.map((h) => etfKey(h.ticker!)) : (d?.yahoo?.top ?? []).map((h: any) => etfKey(String(h.symbol || ""))).filter(Boolean);
          if (alive) setEtfLists((m) => ({ ...m, [id]: list }));
        })
        .catch(() => alive && setEtfLists((m) => ({ ...m, [id]: [] })));
    fetch(`/api/dipfinder/etfs?t=${ETF_GROUPS.map((g) => g.id).join(",")}`)
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}))
      .then((saved: Record<string, string[]>) => {
        if (!alive) return;
        const have = ETF_GROUPS.filter((g) => saved[g.id]?.length);
        setEtfLists((m) => ({ ...m, ...Object.fromEntries(have.map((g) => [g.id, saved[g.id].map(etfKey)])) }));
        ETF_GROUPS.filter((g) => !saved[g.id]?.length).forEach((g) => load(g.id));
      });
    return () => {
      alive = false;
    };
  }, []);

  const [reload, setReload] = useState(0);
  const reloaded = useRef<(() => void) | null>(null);
  useAppRefresh(() => new Promise<void>((done) => {
    reloaded.current = done;
    setReload((n) => n + 1);
  }));
  useEffect(() => {
    let alive = true;
    // Al actualizar se sigue viendo la tabla mientras llegan los datos nuevos, también si fallan
    const silent = !!reloaded.current;
    if (!silent) setLoading(true);
    fetch(`/api/dipfinder${extras.length ? `?extra=${encodeURIComponent(extras.join(","))}` : ""}`)
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!alive) return;
        if (!r.ok || !j?.rows) { if (!silent) setError(j?.error || (es ? "No se pudo cargar el Dip Finder." : "Could not load the Dip Finder.")); }
        else {
          setError(null);
          setData(j);
        }
      })
      .catch(() => alive && !silent && setError(es ? "No se pudo cargar el Dip Finder." : "Could not load the Dip Finder."))
      .finally(() => {
        reloaded.current?.();
        reloaded.current = null;
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [extras.join(","), reload]);

  const rows = useMemo(() => (data?.rows ?? []).map((r) => ({ ...r, name: niceName(r.name) })), [data]);
  const byT = useMemo(() => new Map(rows.map((r) => [r.t, r])), [rows]);
  const universeRows = useMemo(() => rows.filter((r) => !r.extra), [rows]);
  const sectors = useMemo(() => [...new Set(universeRows.map((r) => r.sector).filter(Boolean) as string[])].sort(), [universeRows]);

  // Selección por defecto: las 8 con mejor Dip Score entre las que están en dip
  const defaultSel = useMemo(() => universeRows.filter((r) => r.isDip).sort((a, b) => b.score - a.score).slice(0, 8).map((r) => r.t), [universeRows]);
  const profiles = useMemo(() => {
    const counts = new Map<ProfileId, { all: number; dips: number }>();
    for (const r of universeRows) {
      if (!r.profile) continue;
      const c = counts.get(r.profile.id) ?? { all: 0, dips: 0 };
      counts.set(r.profile.id, { all: c.all + 1, dips: c.dips + (r.isDip ? 1 : 0) });
    }
    return counts;
  }, [universeRows]);
  // Bases calculadas antes de que existieran los perfiles (profile sin definir); null = sin cifras comparables
  const waiting = universeRows.filter((r) => r.profile === undefined).length;
  // Todas las del grupo elegido, sin cortes: en la lista y en el mapa
  const profileRows = useMemo(() => (profile ? universeRows.filter((r) => r.profile?.id === profile && (!onlyDips || r.isDip)) : []), [universeRows, profile, onlyDips]);
  const profileSel = useMemo(() => profileRows.map((r) => r.t), [profileRows]);
  const [groupMap, setGroupMap] = useState(false);
  const [tab, setTab] = useState<"accounts" | "etf" | "sectors">("accounts");
  const view = tab === "accounts" && !profiles.size ? "etf" : tab;
  const follows = !!profile && linked;
  const showMap = view !== "accounts" || !profile || groupMap;
  const selection = follows ? profileSel : (sel ?? defaultSel).filter((t) => byT.has(t));
  const setSelection = (next: string[]) => {
    setSel(next);
    save(SEL_KEY, next);
    setLinked(false);
    setGroupMap(true);
    save(PROFILE_KEY, []);
  };
  const leaveProfile = () => {
    if (!profile) return;
    setProfile(null);
    setOnlyDips(true);
    save(PROFILE_KEY, []);
  };
  const pickProfile = (id: ProfileId | null) => {
    if (!id || (id === profile && linked)) return leaveProfile();
    if (id !== profile) { setOnlyDips(false); setGroupMap(false); }
    setProfile(id);
    setLinked(true);
    setLimit(30);
    save(PROFILE_KEY, [id]);
  };
  const pickGroup = (t: string[]) => {
    leaveProfile();
    setSelection(t);
  };
  const toggle = (t: string) => setSelection(selection.includes(t) ? selection.filter((x) => x !== t) : [...selection, t]);

  // Grupos: Top 8 en dip, MAG 7 y las 15 mayores por capitalización de cada sector (con cuántas están en dip)
  const groups = useMemo(() => {
    const bySector = new Map<string, Row[]>();
    for (const r of universeRows) if (r.sector) (bySector.get(r.sector) ?? bySector.set(r.sector, []).get(r.sector)!).push(r);
    const sectorGroups = SECTORS.map((s) => {
      const top = (bySector.get(s.key) ?? []).slice().sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999)).slice(0, 15);
      return { ...s, tickers: top.map((r) => r.t), dips: top.filter((r) => r.isDip).length };
    }).filter((g) => g.tickers.length > 0);
    const mag7 = MAG7.filter((t) => byT.has(t));
    const etfGroups = ETF_GROUPS.map((g) => {
      const list = etfLists[g.id];
      const tickers: string[] = [];
      for (const t of list ?? []) {
        if (byT.has(t) && !tickers.includes(t)) tickers.push(t);
        if (tickers.length === 15) break;
      }
      return { ...g, loading: list === undefined, tickers, dips: tickers.filter((t) => byT.get(t)?.isDip).length };
    });
    return { sectorGroups, mag7, mag7Dips: mag7.filter((t) => byT.get(t)?.isDip).length, etfGroups };
  }, [universeRows, byT, etfLists]);

  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase();
    const list = universeRows.filter((r) => {
      if (onlyDips && !r.isDip) return false;
      if (noTraps && r.flags.length > 1) return false;
      if (sector && r.sector !== sector) return false;
      if (profile && r.profile?.id !== profile) return false;
      if (qq && !r.t.toLowerCase().includes(qq) && !(r.name || "").toLowerCase().includes(qq)) return false;
      return true;
    });
    const key = (r: Row) =>
      sortKey === "score" ? r.score
      : sortKey === "disc" ? -(r.disc ?? 9)
      : sortKey === "gap" ? (r.histG !== null && r.impliedG !== null ? r.histG - r.impliedG : -9)
      : -(r.live.dd52 ?? 0);
    return list.sort((a, b) => key(b) - key(a));
  }, [universeRows, onlyDips, noTraps, sector, profile, q, sortKey]);
  const picked = phone && expanded ? filtered.find((r) => r.t === expanded) ?? null : null;

  const extraRows = useMemo(() => rows.filter((r) => r.extra), [rows]);

  const points: ScatterPoint[] = useMemo(
    () =>
      selection
        .map((t) => byT.get(t))
        .filter((r): r is Row => !!r)
        .map((r) => {
          const xv = xDef.get(r);
          const yv = r.live[yWin];
          if (xv === undefined || xv === null || !isFinite(xv) || yv === undefined) return null;
          const note = xDef.note?.(r);
          return {
            t: r.t,
            name: r.name,
            x: xv,
            y: yv,
            score: r.score,
            note: note && `${noteLong(note, es, xDef.id === "fcfTtm")} (${noteFigures(note)})`,
            apart: noPercent(note) && note!.k !== "to_loss",
          } as ScatterPoint;
        })
        .filter((p): p is ScatterPoint => !!p),
    [selection, byT, xDef, yWin, language],
  );
  const noXData = selection.filter((t) => !points.some((p) => p.t === t));

  const addTicker = () => {
    const t = addInput.trim().toUpperCase().replace(/\./g, "-");
    if (!/^[A-Z0-9-]{1,10}$/.test(t)) return;
    setAddInput("");
    if (!selection.includes(t)) setSelection([...selection, t]);
    if (!byT.has(t) && !extras.includes(t)) {
      const next = [...extras, t].slice(-12);
      setExtras(next);
      save(EXTRA_KEY, next);
    }
  };

  const mins = data ? Math.max(0, Math.round((Date.now() - Date.parse(data.asOf)) / 60000)) : 0;
  const scoreColor = (s: number) => dipColor(s, light);
  const tone = (v: number | null | undefined, invert = false) => {
    if (v === null || v === undefined) return undefined;
    const good = invert ? v < 0 : v > 0;
    return good ? (light ? "#047857" : "#34d399") : light ? "#b91c1c" : "#fb7185";
  };
  const chip = (good: boolean | "info" | "plain") => {
    if (good === "info") return light ? { background: "#e0f2fe", color: "#075985" } : { background: "rgba(56,189,248,0.12)", color: "#7dd3fc" };
    if (good === "plain") return light ? { background: "#f1efe8", color: "#57534e" } : { background: "rgba(148,163,184,0.12)", color: "#cbd5e1" };
    return good ? (light ? { background: "#dcfce7", color: "#166534" } : { background: "rgba(16,185,129,0.12)", color: "#6ee7b7" }) : light ? { background: "#fef3c7", color: "#92400e" } : { background: "rgba(245,158,11,0.12)", color: "#fcd34d" };
  };
  const card = "bg-theme-card border border-theme-border rounded-3xl p-4 sm:p-6";
  const toggleBtn = (active: boolean) => `px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${active ? "bg-theme-border text-theme-text-bright" : "text-theme-text-muted hover:text-theme-text-bright"}`;

  const CompBar = ({ r }: { r: Row }) => {
    const tip = [
      ...DIP_PARTS.map((p) => `${es ? p.es : p.en} (${p.w}${es ? " %" : "%"}): ${r.comps[p.k] ?? "—"}`),
      `${es ? "Riesgo de trampa" : "Trap risk"}: ${r.penalty ? `−${r.penalty}` : 0}`,
    ].join("\n");
    return (
      <div className="flex items-center gap-[3px] mt-1" title={tip}>
        {DIP_PARTS.map(({ k }) => {
          const v = r.comps[k];
          return (
            <span key={k} className="h-1.5 w-[18px] rounded-full overflow-hidden" style={{ background: light ? "#ebe7dd" : "rgba(148,163,184,0.18)" }}>
              <span className="block h-full rounded-full" style={{ width: `${v ?? 50}%`, background: typeof v === "number" ? scoreColor(v) : light ? "#cfc9ba" : "#475569" }} />
            </span>
          );
        })}
        {!!r.penalty && <span className="ml-0.5 text-[11px] font-semibold tabular-nums leading-none" style={{ color: dipColor(0, light) }}>−{r.penalty}</span>}
      </div>
    );
  };

  const Signals = ({ r, max = 4 }: { r: Row; max?: number }) => {
    const list = [...r.flags, ...(r.positives ?? []), ...(r.notes ?? [])].filter((k) => SIGNALS[k]).map((k) => ({ k, kind: SIGNALS[k].kind }));
    return (
      <div className="flex flex-wrap gap-1">
        {list.slice(0, max).map(({ k, kind }) => {
          const s = SIGNALS[k];
          const tip = k === "smart_money" ? `${es ? s.tipES : s.tipEN}\n${r.smart.map((x) => `${x.name} (${x.act === "new" ? (es ? "nueva" : "new") : x.act})`).join("\n")}` : es ? s.tipES : s.tipEN;
          return (
            <span key={k} title={tip} className="px-1.5 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap inline-flex items-center gap-1 cursor-help" style={chip(kind === "good" ? true : kind === "trap" ? false : "plain")}>
              {k === "smart_money" && <Users size={10} />}
              {kind === "trap" && <ShieldAlert size={10} />}
              {es ? s.ES : s.EN}
              {k === "smart_money" && r.smart.length > 1 ? ` ×${r.smart.length}` : ""}
            </span>
          );
        })}
        {list.length > max && <span className="text-[10px] text-theme-text-muted self-center">+{list.length - max}</span>}
      </div>
    );
  };

  const Detail = ({ r }: { r: Row }) => {
    const m = (label: string, mv: MV, isPct = false) => (
      <div className="flex justify-between gap-2">
        <span className="text-theme-text-muted">{label}</span>
        <span className="font-mono text-theme-text-bright">
          {mv.v === null ? "—" : isPct ? `${mv.v.toFixed(2)}%` : mv.v.toFixed(1)}
          <span className="text-theme-text-muted"> / {mv.med5 === null ? "—" : isPct ? `${mv.med5.toFixed(2)}%` : mv.med5.toFixed(1)}</span>
          {mv.pct5 !== null && <span className="text-theme-text-muted"> · p{Math.round(mv.pct5)}</span>}
        </span>
      </div>
    );
    const f = r.f as Record<string, number | undefined>;
    return (
      <>
      {r.profile && <p className="pf-line mb-3"><b>{profileOf(r.profile.id)?.name[es ? 0 : 1]}.</b> {profileSentence(r.profile, es)}</p>}
      {quarterNote(r) && <p className="pf-line mb-3"><b>{num(f.epsQYoY) !== undefined ? (es ? "BPA del trimestre" : "Quarterly EPS") : es ? "Beneficio del trimestre" : "Quarterly net income"}.</b> {noteSentence(quarterNote(r)!, es, num(f.epsQYoY) ?? num(f.niQYoY), f.revQYoY)}</p>}
      {r.g?.epsTtm && <p className="pf-line mb-3"><b>{es ? "BPA de 12 meses" : "12-month EPS"}.</b> {noteSentence(r.g.epsTtm, es, f.epsTtmYoY, f.revTtmYoY)}</p>}
      <div className="grid sm:grid-cols-3 gap-x-6 gap-y-1 text-xs">
        <div className="space-y-1">
          <div className="text-[10px] font-black uppercase tracking-wider text-theme-text-muted mb-1">{es ? "Múltiplos (actual / mediana 5a · percentil)" : "Multiples (now / 5-yr median · percentile)"}</div>
          {m(es ? "PER" : "P/E", r.pe)}
          {!r.fin && m("P/FCF", r.pfcf)}
          {!r.fin && m("EV/EBITDA", r.ev)}
          {m(es ? "P/Ventas" : "P/S", r.ps)}
          {r.fin && m(es ? "P/VC" : "P/B", r.pb)}
          {r.dy.v !== null && m(es ? "Rent. dividendo" : "Div. yield", r.dy, true)}
        </div>
        <div className="space-y-1">
          <div className="text-[10px] font-black uppercase tracking-wider text-theme-text-muted mb-1">{es ? "Negocio" : "Business"}</div>
          <div className="flex justify-between"><span className="text-theme-text-muted">{es ? "BPA 12 meses" : "TTM EPS"}</span><Growth v={f.epsTtmYoY} note={r.g?.epsTtm} es={es} light={light} format={pct} /></div>
          <div className="flex justify-between"><span className="text-theme-text-muted">{es ? "BPA anual 3a / 5a" : "EPS CAGR 3y / 5y"}</span><span className="font-mono text-theme-text-bright">{pct(f.epsCagr3)} / {pct(f.epsCagr5)}</span></div>
          <div className="flex justify-between"><span className="text-theme-text-muted">{es ? "Ventas anual 3a / 5a" : "Sales CAGR 3y / 5y"}</span><span className="font-mono text-theme-text-bright">{pct(f.revCagr3)} / {pct(f.revCagr5)}</span></div>
          <div className="flex justify-between"><span className="text-theme-text-muted">{es ? "Trim. con BPA al alza" : "Quarters with EPS up"}</span><span className="font-mono text-theme-text-bright">{f.epsN8 ? `${f.epsUp8}/${f.epsN8}` : "—"}</span></div>
          <div className="flex justify-between"><span className="text-theme-text-muted">{es ? "Margen operativo (hace 3a)" : "Op. margin (3y ago)"}</span><span className="font-mono text-theme-text-bright">{f.opMargin !== undefined ? `${(f.opMargin * 100).toFixed(1)}%` : "—"} <span className="text-theme-text-muted">({f.opMargin3y !== undefined ? `${(f.opMargin3y * 100).toFixed(1)}%` : "—"})</span></span></div>
        </div>
        <div className="space-y-1">
          <div className="text-[10px] font-black uppercase tracking-wider text-theme-text-muted mb-1">{es ? "Caja, balance y precio" : "Cash, balance sheet & price"}</div>
          {!r.fin && <div className="flex justify-between"><span className="text-theme-text-muted">{es ? "Flujo libre ÷ beneficio" : "FCF ÷ net income"}</span><span className="font-mono text-theme-text-bright">{f.fcfConv !== undefined ? `${(f.fcfConv * 100).toFixed(0)}%` : "—"}</span></div>}
          {!r.fin && <div className="flex justify-between"><span className="text-theme-text-muted">{es ? "Deuda neta ÷ EBITDA" : "Net debt ÷ EBITDA"}</span><span className="font-mono text-theme-text-bright">{fx(f.ndEbitda)}×</span></div>}
          {r.fin && <div className="flex justify-between"><span className="text-theme-text-muted">ROE</span><span className="font-mono text-theme-text-bright">{f.roe !== undefined ? `${(f.roe * 100).toFixed(1)}%` : "—"}</span></div>}
          <div className="flex justify-between"><span className="text-theme-text-muted">{es ? "vs. media 200 sesiones" : "vs. 200-day avg"}</span><span className="font-mono" style={{ color: tone(r.live.ma200) }}>{pct(r.live.ma200, 1)}</span></div>
          <div className="flex justify-between"><span className="text-theme-text-muted">RSI 14</span><span className="font-mono text-theme-text-bright">{fx(r.live.rsi, 0)}</span></div>
          <div className="flex justify-between"><span className="text-theme-text-muted">{es ? "3M frente a su sector" : "3M vs. its sector"}</span><span className="font-mono" style={{ color: tone(r.relSector3m) }}>{pct(r.relSector3m, 1)}</span></div>
        </div>
      </div>
      </>
    );
  };

  return (
    <div className="space-y-6">
      <section id="dip-intro" className={`${card} m-bare`}>
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm text-theme-text-muted max-w-2xl">{T.subtitle}{phone && <button type="button" className="ml-1 font-semibold text-emerald-600 dark:text-emerald-400" onClick={() => setHowOpen((v) => !v)}>{howOpen ? (es ? "Ocultar" : "Hide") : T.how}</button>}</p>
            {data && <p className="text-[11px] text-theme-text-muted mt-2">{T.analyzed(data.analyzed, data.universe, mins)}</p>}
          </div>
          <button type="button" onClick={() => setHowOpen((v) => !v)} className="max-md:hidden self-start inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg border border-theme-border text-theme-text-bright hover:bg-theme-input cursor-pointer">
            <Info size={13} /> {T.how} {howOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>
        {howOpen && (
          <div className="mt-4 grid md:grid-cols-2 gap-x-8 gap-y-2 text-xs text-theme-text-muted leading-relaxed border-t border-theme-border pt-4">
            {(es
              ? [
                  ["Qué es un dip", "Una acción que ha caído al menos un 10 % desde su máximo de 52 semanas y tendría que subir un 10 % o más para volver a los múltiplos a los que suele cotizar, con dos múltiplos o más que lo confirmen."],
                  ["Precio · 45 %", "Frente a su propia historia (60 %): el precio que tendría a la mediana de 5 años de cada múltiplo (PER, P/FCF, EV/EBITDA, P/Ventas; P/VC en financieras) y, de todos, el del medio. Suma hasta un descuento del 26 %: más allá no es mejor oportunidad, es más riesgo. Frente a su sector (40 %): la nota de valoración de la app."],
                  ["Salud del negocio · 35 %", "El mismo score de salud que ves en el resto de la app: calidad, estabilidad y crecimiento comparados con las empresas de su sector, con el freno por deuda."],
                  ["Expectativas · 20 %", "DCF inverso: qué crecimiento anual descuenta el precio (10 años, descuento del 9 %, 2,5 % a perpetuidad) sobre el flujo libre menos la remuneración en acciones, frente al que ha tenido la empresa. Si el margen está muy por encima de lo normal, se parte de un beneficio rebajado."],
                  ["Crecimientos sin porcentaje", "Si hace un año la empresa perdía dinero o ganó mucho menos de lo normal en ella, el porcentaje engaña (pasar de −2 a 1 $ por acción daría +150 %). En su lugar se dice qué ha pasado, y en el mapa va en una columna aparte. Un asterisco avisa de que el beneficio sube más del doble con las ventas creciendo menos de un 20 %: puede haber una partida puntual."],
                  ["Riesgo de trampa · resta hasta 45", "Ocho señales: ventas cayendo, beneficio cayendo, beneficio en máximos, PER menor que 9, caída sin freno, negocio cíclico, poca caja y descuento extremo. Una resta 8 puntos; dos, 20; tres, 35; cuatro o más, 45."],
                  ["Grupos según sus cuentas", "Cada empresa está en uno solo, con las mismas reglas que el titular de Finanzas: si vende más que hace un año y si se queda con más, lo mismo o menos de cada venta. El grupo describe el negocio, no el precio, y no cambia el Dip Score."],
                  ["Cómo se ha comprobado", "Con las empresas que estaban en el S&P 500 en cada trimestre de 2019 a 2025, usando solo lo que se sabía entonces. En los dips con nota menor que 35, el beneficio operativo se hundió más de un 30 % al año siguiente en 41 de cada 100; con 65 o más, en 19. La nota separa los dips sanos de los frágiles; no predice cuál subirá más."],
                ]
              : [
                  ["What counts as a dip", "A stock at least 10% below its 52-week high that would need to rise 10% or more to return to the multiples it usually trades at, with two or more multiples confirming it."],
                  ["Price · 45%", "Versus its own history (60%): the price it would have at the 5-year median of each multiple (P/E, P/FCF, EV/EBITDA, P/S; P/B for financials), taking the middle one. It adds points up to a 26% discount: beyond that it's not a better opportunity, it's more risk. Versus its sector (40%): the app's valuation score."],
                  ["Business health · 35%", "The same health score you see across the app: quality, stability and growth compared with companies in its sector, with the debt brake."],
                  ["Expectations · 20%", "Reverse DCF: the annual growth the price implies (10 years, 9% discount rate, 2.5% terminal) on free cash flow minus stock comp, versus the company's track record. If margins are far above normal, it starts from reduced earnings."],
                  ["Growth without a percentage", "If a year ago the company was losing money or earned far less than usual, the percentage misleads (going from −$2 to $1 per share would show +150%). Instead, you see what happened, and on the map it sits in a separate column. An asterisk warns that earnings more than doubled while sales grew under 20%: there may be a one-off item."],
                  ["Trap risk · subtracts up to 45", "Eight signals: falling sales, falling earnings, peak earnings, P/E under 9, still falling, cyclical business, low cash conversion and extreme discount. One subtracts 8 points; two, 20; three, 35; four or more, 45."],
                  ["Groups by their accounts", "Each company is in just one, using the same rules as the headline in Financials: whether it sells more than a year ago and whether it keeps more, the same or less of each sale. The group describes the business, not the price, and doesn't change the Dip Score."],
                  ["How it was tested", "With the companies in the S&P 500 at each quarter from 2019 to 2025, using only what was known then. In dips scoring under 35, operating income fell more than 30% the following year in 41 out of 100; at 65 or more, in 19. The score separates healthy dips from fragile ones; it doesn't predict which will rise most."],
                ]
            ).map(([h, b]) => (
              <div key={h}>
                <div className="font-bold text-theme-text-bright">{h}</div>
                <div>{b}</div>
              </div>
            ))}
            <div className="md:col-span-2 italic">{T.disclaimer}</div>
          </div>
        )}
      </section>

      {loading && !data ? (
        <section className={`${card} flex items-center justify-center gap-2 py-20 text-sm text-theme-text-muted`}>
          <Loader2 size={16} className="animate-spin" /> {es ? "Analizando el S&P 500…" : "Screening the S&P 500…"}
        </section>
      ) : error && !data ? (
        <section className={`${card} text-center py-16 text-sm text-theme-text-muted`}>{error}</section>
      ) : data && !universeRows.length ? (
        <section className={`${card} text-center py-16 text-sm text-theme-text-muted max-w-xl mx-auto`}>{T.preparing}</section>
      ) : (
        <>
          {/* Mapa de la selección */}
          <section id="dip-map" className={card}>
            <div data-toggle className="pf-tabs" role="group" aria-label={es ? "Grupos de empresas" : "Company groups"}>
              {([...(profiles.size ? ["accounts"] : []), "etf", "sectors"] as const).map((k) => (
                <button key={k} type="button" aria-pressed={view === k} onClick={() => setTab(k as typeof tab)}>
                  {k === "accounts" ? (es ? "Según sus cuentas" : "By their accounts") : k === "etf" ? (es ? "Destacados y ETF" : "Featured & ETFs") : es ? "Sectores" : "Sectors"}
                </button>
              ))}
            </div>
            {view === "accounts" ? (
              <ProfilePicker es={es} counts={profiles} waiting={waiting} active={profile} onlyDips={onlyDips} onOnlyDips={setOnlyDips} map={groupMap} onMap={setGroupMap} linked={linked} list={<ProfileList rows={profileRows} onOpen={(t) => onOpenTicker?.(t, "financials")} es={es} />} noData={noXData.length} onPick={pickProfile} />
            ) : <GroupPicker
              view={view}
              es={es}
              light={light}
              selection={selection}
              top8={defaultSel}
              mag7={groups.mag7}
              mag7Dips={groups.mag7Dips}
              etfs={groups.etfGroups}
              sectors={groups.sectorGroups}
              onPick={pickGroup}
            />}
            {showMap && <>
            <div id="dip-controls" className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 mb-4">
              <div className="flex flex-wrap items-center gap-2">
                <label className="relative flex items-center bg-theme-input border border-theme-border rounded-xl pl-3 pr-8 py-1.5 cursor-pointer">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-theme-text-muted mr-2 whitespace-nowrap">{es ? "Eje X" : "X axis"}</span>
                  <select
                    id="dip-x-metric"
                    value={xMetric}
                    onChange={(e) => setXMetric(e.target.value as XMetric)}
                    className="appearance-none bg-transparent text-xs font-bold text-theme-text-bright outline-none cursor-pointer max-w-[230px] truncate"
                    aria-label={es ? "Métrica del eje horizontal" : "Horizontal axis metric"}
                  >
                    {X_GROUPS.map((g) => (
                      <optgroup key={g.id} label={es ? g.es : g.en}>
                        {X_METRICS.filter((m) => m.group === g.id).map((m) => (
                          <option key={m.id} value={m.id}>
                            {es ? m.menuEs : m.menuEn}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <ChevronDown size={14} className="absolute right-2.5 pointer-events-none text-theme-text-muted" />
                </label>
                <div data-toggle className="flex bg-theme-input border border-theme-border rounded-xl p-0.5">
                  {(["m1", "m3", "m6", "y1"] as YWin[]).map((k) => (
                    <button key={k} type="button" aria-pressed={yWin === k} onClick={() => setYWin(k)} className={toggleBtn(yWin === k)}>
                      {k === "m1" ? "1M" : k === "m3" ? "3M" : k === "m6" ? "6M" : "1Y"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    addTicker();
                  }}
                  className="flex items-center bg-theme-input border border-theme-border rounded-xl overflow-hidden"
                >
                  <input value={addInput} onChange={(e) => setAddInput(e.target.value)} placeholder={T.addPh} className="bg-transparent px-3 py-1.5 text-xs text-theme-text-bright outline-none w-36" />
                  <button type="submit" className="px-2.5 py-1.5 text-xs font-bold text-emerald-500 hover:text-emerald-400 cursor-pointer inline-flex items-center gap-1">
                    <Plus size={13} /> <span className="max-md:sr-only">{T.add}</span>
                  </button>
                </form>
                <button type="button" onClick={() => pickGroup([])} className="px-3 py-1.5 rounded-xl text-xs font-bold border border-theme-border text-theme-text-muted hover:text-theme-text-bright cursor-pointer">
                  {T.clear}
                </button>
              </div>
            </div>
            {selection.length > 0 && !follows && (
              <div className="m-hscroll flex flex-wrap gap-1.5 mb-3">
                {selection.map((t) => (
                  <span key={t} className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-lg bg-theme-input border border-theme-border text-[11px] font-bold text-theme-text-bright">
                    {t}
                    {noXData.includes(t) && <span className="font-normal text-theme-text-muted">· {T.noX}</span>}
                    <button type="button" onClick={() => toggle(t)} className="p-0.5 rounded hover:bg-theme-border cursor-pointer" aria-label={`${es ? "Quitar" : "Remove"} ${t}`}>
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {(data?.pending?.length || data?.missing?.length) ? (
              <p className="text-[11px] text-theme-text-muted mb-2">
                {data!.pending.length ? T.pendingNote(data!.pending.join(", ")) : ""} {data!.missing.length ? T.missingNote(data!.missing.join(", ")) : ""}
              </p>
            ) : null}
            {points.length ? (
              <EarningsPriceScatter
                points={points}
                language={language}
                theme={theme}
                xLabel={es ? xDef.es : xDef.en}
                xWord={es ? xDef.wordEs : xDef.wordEn}
                xUnit={xDef.unit === "pp" ? "pp" : "%"}
                title={es ? xDef.titleEs : xDef.titleEn}
                yLabel={T.y[yWin]}
                subtitle={`${points.length} ${es ? "empresas" : "companies"} · ${new Date(data!.asOf).toLocaleDateString(es ? "es-ES" : "en-US", { day: "numeric", month: "short", year: "numeric" })}`}
                onPick={(t) => onOpenTicker?.(t)}
              />
            ) : (
              <p className="text-center text-sm text-theme-text-muted py-16">
                {selection.length ? (es ? "Ninguna de las elegidas tiene todavía este dato. Prueba otra métrica." : "None of the selected stocks has this metric yet. Try another one.") : T.empty}
              </p>
            )}
            {extraRows.length > 0 && (
              <p className="text-[11px] text-theme-text-muted mt-2">
                {es ? "Añadidas fuera del universo: " : "Added outside the universe: "}
                {extraRows.map((r) => `${r.t} (Dip Score ${r.score})`).join(" · ")}
              </p>
            )}
            </>}
          </section>

          {/* Resultados */}
          <section id="dip-results" className={phone ? `${card} m-bare` : card}>
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
              <div className="flex flex-wrap items-center gap-2">
                <div data-toggle className="flex bg-theme-input border border-theme-border rounded-xl p-0.5">
                  <button type="button" aria-pressed={onlyDips} onClick={() => setOnlyDips(true)} className={toggleBtn(onlyDips)}>{T.onlyDips}</button>
                  <button type="button" aria-pressed={!onlyDips} onClick={() => setOnlyDips(false)} className={toggleBtn(!onlyDips)}>{T.all}</button>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-bold text-theme-text-bright cursor-pointer select-none">
                  <input type="checkbox" title={es ? "Como mucho una señal de trampa" : "One trap signal at most"} checked={noTraps} onChange={(e) => setNoTraps(e.target.checked)} className="accent-emerald-500" />
                  {T.noTraps}
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {profiles.size > 0 && (
                  <select value={profile ?? ""} onChange={(e) => pickProfile((e.target.value || null) as ProfileId | null)} className="bg-theme-input border border-theme-border rounded-xl px-2.5 py-1.5 text-xs text-theme-text-bright outline-none cursor-pointer" aria-label={es ? "Perfil según sus cuentas" : "Profile by its accounts"}>
                    <option value="">{es ? "Todos los perfiles" : "All profiles"}</option>
                    {PROFILES.filter((p) => profiles.get(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name[es ? 0 : 1]}</option>)}
                  </select>
                )}
                <select value={sector} onChange={(e) => setSector(e.target.value)} className="bg-theme-input border border-theme-border rounded-xl px-2.5 py-1.5 text-xs text-theme-text-bright outline-none cursor-pointer">
                  <option value="">{T.allSectors}</option>
                  {sectors.map((s) => (
                    <option key={s} value={s}>{es ? SECTOR_BY_KEY.get(s)?.es ?? s : s}</option>
                  ))}
                </select>
                {phone ? <SortSelect value={sortKey} onChange={setSortKey} options={(Object.keys(T.sorts) as SortKey[]).map((k) => ({ id: k, label: T.sorts[k] }))} label={T.sort} /> : <select value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)} className="bg-theme-input border border-theme-border rounded-xl px-2.5 py-1.5 text-xs text-theme-text-bright outline-none cursor-pointer" aria-label={T.sort}>
                  {(Object.keys(T.sorts) as SortKey[]).map((k) => (
                    <option key={k} value={k}>{T.sort}: {T.sorts[k]}</option>
                  ))}
                </select>}
                <div className="flex items-center bg-theme-input border border-theme-border rounded-xl px-2.5">
                  <Search size={13} className="text-theme-text-muted" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={T.search} className="bg-transparent px-2 py-1.5 text-xs text-theme-text-bright outline-none w-28" />
                </div>
              </div>
            </div>

            {!filtered.length ? (
              <p className="text-center text-sm text-theme-text-muted py-12">{T.nothing}</p>
            ) : (
              <>
                {/* Lista del teléfono: el detalle se abre en una hoja */}
                {phone && (
                  <div className="mr-list">
                    {filtered.slice(0, limit).map((r) => {
                      const ty = TYPE_LABEL[r.type];
                      return (
                        <StockRow
                          key={r.t}
                          logo={<CompanyLogo ticker={r.t} name={r.name || r.t} size="md" />}
                          title={r.t}
                          badge={ty.ES ? <span className="mr-tag" style={chip(ty.tone === "good" ? true : ty.tone === "bad" ? false : ty.tone)}>{es ? ty.ES : ty.EN}</span> : undefined}
                          sub={`${pct(r.disc)} ${es ? "vs. lo habitual" : "vs. usual"} · ${es ? "PER" : "P/E"} ${fx(r.pe.v)}`}
                          value={<span style={{ color: scoreColor(r.score) }}>{r.score}</span>}
                          valueSub={r.penalty ? `${es ? "riesgo" : "risk"} −${r.penalty}` : undefined}
                          onClick={() => setExpanded(r.t)}
                        />
                      );
                    })}
                  </div>
                )}
                {picked && (
                  <Sheet
                    onClose={() => setExpanded(null)}
                    label={picked.t}
                    title={<span className="flex items-center gap-2.5"><CompanyLogo ticker={picked.t} name={picked.name || picked.t} size="md" />{picked.t}<span style={{ color: scoreColor(picked.score) }}>{picked.score}</span></span>}
                  >
                    <div className="space-y-4 pt-1">
                      <DipScoreWhy r={picked} language={language} light={light} />
                      <Signals r={picked} max={20} />
                      <Detail r={picked} />
                      <div>
                        <button type="button" className="ms-cta" onClick={() => { onOpenTicker(picked.t); setExpanded(null); }}>{es ? "Ver análisis completo" : "See full analysis"}</button>
                        <button type="button" className="ms-cta ms-cta2" onClick={() => toggle(picked.t)}>{selection.includes(picked.t) ? (es ? "Quitar del mapa" : "Remove from map") : es ? "Ver en el mapa" : "Show on map"}</button>
                      </div>
                    </div>
                  </Sheet>
                )}

                {/* Tabla (≥ 1024 px) */}
                <div className="hidden lg:block">
                  <table id="dip-table" className="w-full text-xs">
                    <thead>
                      <tr className="text-[10px] uppercase tracking-wider text-theme-text-muted border-b border-theme-border">
                        <th className="w-8 py-2" />
                        <th className="text-left py-2 pr-2">{T.cols.co}</th>
                        <th className="text-left py-2 px-2">{T.cols.score}</th>
                        <th className="text-right py-2 px-2">{T.cols.pe}</th>
                        <th className="text-left py-2 px-2 hidden xl:table-cell">{T.cols.hist}</th>
                        <th className="text-right py-2 px-2">{T.cols.eps}</th>
                        <th className="text-right py-2 px-2">{T.cols.px}</th>
                        <th className="text-right py-2 px-2">{T.cols.exp}</th>
                        <th className="text-left py-2 pl-3">{T.cols.sig}</th>
                        <th className="w-8" />
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.slice(0, limit).map((r) => {
                        const ty = TYPE_LABEL[r.type];
                        const open = expanded === r.t;
                        return (
                          <React.Fragment key={r.t}>
                            <tr className={`border-b border-theme-border/60 hover:bg-theme-input/50 cursor-pointer ${open ? "bg-theme-input/40" : ""}`} onClick={() => setExpanded(open ? null : r.t)}>
                              <td className="py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                                <input type="checkbox" checked={selection.includes(r.t)} onChange={() => toggle(r.t)} className="accent-emerald-500 cursor-pointer" aria-label={`${es ? "Ver en el mapa" : "Show on map"} ${r.t}`} />
                              </td>
                              <td className="py-2.5 pr-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <CompanyLogo ticker={r.t} name={r.name || r.t} size="md" />
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-mono font-bold text-theme-text-bright">{r.t}</span>
                                      {ty.ES && <span className="px-1.5 py-[1px] rounded text-[9px] font-bold whitespace-nowrap" style={chip(ty.tone === "good" ? true : ty.tone === "bad" ? false : ty.tone)}>{es ? ty.ES : ty.EN}</span>}
                                    </div>
                                    <div className="text-[11px] text-theme-text-muted truncate max-w-[200px]">{r.name}</div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-2.5 px-2">
                                <div className="text-lg font-black font-mono leading-none" style={{ color: scoreColor(r.score) }}>{r.score}</div>
                                <CompBar r={r} />
                              </td>
                              <td className="py-2.5 px-2 text-right whitespace-nowrap">
                                <div className="font-mono font-bold" style={{ color: tone(r.disc, true) }}>{pct(r.disc)}</div>
                                <div className="font-mono text-theme-text-bright">
                                  {fx(r.pe.v)} <span className="text-theme-text-muted">vs {fx(r.pe.med5)}</span>
                                </div>
                                {r.fairPrice !== null && (
                                  <div className="text-[11px] text-theme-text-muted" title={T.fairTip}>
                                    ${r.fairPrice.toFixed(0)} {T.fair}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-2 hidden xl:table-cell">
                                <Spark s={r.peSpark} med={r.pe.med5} light={light} />
                              </td>
                              <td className="py-2.5 px-2 text-right whitespace-nowrap">
                                <div><Growth v={num(r.f.epsQYoY) ?? num(r.f.niQYoY)} note={quarterNote(r)} es={es} light={light} format={pct} /></div>
                                <div className="font-mono text-[11px]" style={{ color: tone(r.f.revQYoY as number) }}>{pct(r.f.revQYoY as number)}</div>
                              </td>
                              <td className="py-2.5 px-2 text-right whitespace-nowrap">
                                <div className="font-mono font-bold" style={{ color: tone(r.live.m3) }}>{pct(r.live.m3)}</div>
                                <div className="font-mono text-[11px] text-theme-text-muted">{pct(r.live.dd52)}</div>
                              </td>
                              <td className="py-2.5 px-2 text-right whitespace-nowrap" title={es ? "Crecimiento anual que descuenta el precio (DCF inverso) frente al histórico" : "Annual growth implied by the price (reverse DCF) vs. historical"}>
                                <div className="font-mono text-theme-text-bright">{pct(r.impliedG)}</div>
                                <div className="font-mono text-[11px] text-theme-text-muted">{pct(r.histG)}</div>
                              </td>
                              <td className="py-2.5 pl-3">
                                <Signals r={r} max={3} />
                              </td>
                              <td className="py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                                <button type="button" onClick={() => onOpenTicker(r.t)} title={T.open} className="p-1.5 rounded-lg text-theme-text-muted hover:text-emerald-500 hover:bg-theme-input cursor-pointer">
                                  <ArrowUpRight size={15} />
                                </button>
                              </td>
                            </tr>
                            {open && (
                              <tr className="border-b border-theme-border/60 bg-theme-input/30">
                                <td />
                                <td colSpan={9} className="py-3 pr-3">
                                  <DipScoreWhy r={r} language={language} light={light} />
                                  <div className="mt-4 pt-4 border-t border-theme-border"><Detail r={r} /></div>
                                  <div className="mt-3"><Signals r={r} max={20} /></div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Tarjetas (< 1024 px) */}
                <div className="max-md:hidden lg:hidden space-y-3">
                  {filtered.slice(0, limit).map((r) => {
                    const ty = TYPE_LABEL[r.type];
                    const open = expanded === r.t;
                    return (
                      <div key={r.t} className="rounded-2xl border border-theme-border p-3">
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex items-center gap-2.5 min-w-0 cursor-pointer">
                            <input type="checkbox" checked={selection.includes(r.t)} onChange={() => toggle(r.t)} className="accent-emerald-500" />
                            <CompanyLogo ticker={r.t} name={r.name || r.t} size="md" />
                            <span className="min-w-0">
                              <span className="font-mono font-bold text-theme-text-bright text-sm">{r.t}</span>
                              <span className="block text-[11px] text-theme-text-muted truncate">{r.name}</span>
                            </span>
                          </label>
                          <div className="text-right">
                            <div className="text-xl font-black font-mono leading-none" style={{ color: scoreColor(r.score) }}>{r.score}</div>
                            <CompBar r={r} />
                          </div>
                        </div>
                        {ty.ES && <span className="inline-block mt-2 px-1.5 py-[1px] rounded text-[10px] font-bold" style={chip(ty.tone === "good" ? true : ty.tone === "bad" ? false : ty.tone)}>{es ? ty.ES : ty.EN}</span>}
                        <div className="grid grid-cols-3 gap-2 mt-2 text-[11px]">
                          <div>
                            <div className="text-theme-text-muted">{es ? "PER / mediana · dto." : "P/E / median · disc."}</div>
                            <div className="font-mono text-theme-text-bright">{fx(r.pe.v)} / {fx(r.pe.med5)}</div>
                            <div className="font-mono font-bold" style={{ color: tone(r.disc, true) }}>{pct(r.disc)}</div>
                          </div>
                          <div>
                            <div className="text-theme-text-muted">{es ? "BPA trim." : "Qtr EPS"}</div>
                            <div><Growth v={num(r.f.epsQYoY) ?? num(r.f.niQYoY)} note={quarterNote(r)} es={es} light={light} format={pct} /></div>
                          </div>
                          <div>
                            <div className="text-theme-text-muted">{es ? "Precio 3M" : "Price 3M"}</div>
                            <div className="font-mono font-bold" style={{ color: tone(r.live.m3) }}>{pct(r.live.m3)}</div>
                          </div>
                        </div>
                        <div className="mt-2"><Signals r={r} max={open ? 20 : 3} /></div>
                        <div className="flex justify-between mt-2">
                          <button type="button" onClick={() => setExpanded(open ? null : r.t)} className="text-[11px] font-bold text-theme-text-muted hover:text-theme-text-bright cursor-pointer inline-flex items-center gap-1">
                            {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />} {es ? "Detalle" : "Details"}
                          </button>
                          <button type="button" onClick={() => onOpenTicker(r.t)} className="text-[11px] font-bold text-emerald-500 cursor-pointer inline-flex items-center gap-1">
                            {T.open} <ArrowUpRight size={12} />
                          </button>
                        </div>
                        {open && <div className="mt-3 pt-3 border-t border-theme-border space-y-4"><DipScoreWhy r={r} language={language} light={light} /><Detail r={r} /></div>}
                      </div>
                    );
                  })}
                </div>

                {filtered.length > limit && (
                  <div className="text-center mt-4">
                    <button type="button" onClick={() => setLimit((l) => l + 30)} className="px-4 py-2 rounded-xl text-xs font-bold border border-theme-border text-theme-text-bright hover:bg-theme-input cursor-pointer">
                      {T.more} ({filtered.length - limit})
                    </button>
                  </div>
                )}
              </>
            )}
            <p className="text-[10px] text-theme-text-muted mt-4 flex items-center gap-1">
              <Sparkles size={11} /> {T.disclaimer}
            </p>
          </section>
        </>
      )}
    </div>
  );
}

// Selector de grupos del mapa, según la pestaña: destacados (Top 8 en dip, MAG 7 y ETF temáticos) o los 11
// sectores como chips con icono de su color; cada chip lleva cuántas de sus 15 mayores están en dip.
// El grupo activo es el que coincide exactamente con la selección actual (aria-pressed).
function GroupPicker({
  view,
  es,
  light,
  selection,
  top8,
  mag7,
  mag7Dips,
  etfs,
  sectors,
  onPick,
}: {
  view: "etf" | "sectors";
  es: boolean;
  light: boolean;
  selection: string[];
  top8: string[];
  mag7: string[];
  mag7Dips: number;
  etfs: { id: string; icon: LucideIcon; es: string; en: string; shortEs: string; shortEn: string; loading: boolean; tickers: string[]; dips: number }[];
  sectors: { key: string; es: string; en: string; icon: LucideIcon; dark: string; light: string; tickers: string[]; dips: number }[];
  onPick: (t: string[]) => void;
}) {
  const emerald = light ? "#047857" : "#34d399";
  const chipBg = light ? "#ffffff" : "rgba(15,23,42,0.55)";
  const chipBorder = light ? "#e2ddd0" : "rgba(148,163,184,0.18)";
  const press = "transition-[background-color,border-color,color,transform] duration-150 ease-out active:scale-[0.97] cursor-pointer";

  const inDip = es ? "en dip" : "in dip";
  const featured: { id: string; icon: LucideIcon; title: string; sub: string; tickers: string[]; tip: string; dips: number | null }[] = [
    { id: "top8", icon: TrendingDown, title: es ? "Top 8 en dip" : "Top 8 dips", sub: es ? "Mayor score" : "Top score", tickers: top8, tip: es ? "Las 8 con mayor Dip Score" : "The 8 with the highest Dip Score", dips: null },
    { id: "mag7", icon: Sparkles, title: "MAG 7", sub: es ? "7 magníficas" : "Magnificent 7", tickers: mag7, tip: `${es ? "7 magníficas" : "Magnificent 7"} · ${mag7Dips} ${inDip}`, dips: mag7Dips },
    ...etfs.map((g) => ({
      id: g.id,
      icon: g.icon,
      title: g.id,
      sub: g.loading ? (es ? "Cargando…" : "Loading…") : g.tickers.length ? (es ? g.shortEs : g.shortEn) : (es ? "Sin datos" : "No data"),
      tickers: g.tickers,
      tip: `${g.id} · ${es ? g.es : g.en}: ${es ? "sus" : "its"} ${g.tickers.length} ${es ? "mayores posiciones en el Dip Finder" : "largest holdings in the Dip Finder"} · ${g.dips} ${inDip}`,
      dips: g.loading || !g.tickers.length ? null : g.dips,
    })),
  ];

  return (
    <section id="dip-groups" className="mb-4" aria-label={es ? "Grupos" : "Groups"}>
        {view === "etf" && <div>
          <div className="m-hscroll grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-1.5">
          {featured.map((g) => {
            const on = g.tickers.length > 0 && sameSet(selection, g.tickers);
            const Icon = g.icon;
            return (
              <button
                key={g.id}
                type="button"
                aria-pressed={on}
                disabled={!g.tickers.length}
                onClick={() => onPick(g.tickers)}
                title={g.tip}
                className={`${press} flex items-center gap-2 text-left rounded-xl pl-2 pr-2 py-1.5 min-w-0 disabled:opacity-40 disabled:cursor-default`}
                style={{
                  background: on ? (light ? "#ecfdf5" : "rgba(52,211,153,0.12)") : chipBg,
                  border: `1px solid ${on ? (light ? "#6ee7b7" : "rgba(52,211,153,0.45)") : chipBorder}`,
                }}
              >
                <span
                  className="flex items-center justify-center w-7 h-7 rounded-lg shrink-0"
                  style={{ background: on ? emerald : light ? "#f1efe8" : "rgba(148,163,184,0.12)", color: on ? (light ? "#fff" : "#052e1c") : emerald }}
                >
                  <Icon size={14} strokeWidth={2.4} />
                </span>
                <span className="flex flex-col leading-tight min-w-0 flex-1">
                  <span className="text-[12px] font-bold text-theme-text-bright whitespace-nowrap truncate">{g.title}</span>
                  <span className="text-[10px] text-theme-text-muted truncate">{g.sub}</span>
                </span>
                {g.dips !== null && (
                  <span
                    className="shrink-0 min-w-[18px] h-[18px] px-1 rounded-md text-[10px] font-bold tabular-nums flex items-center justify-center self-start mt-0.5"
                    style={
                      g.dips > 0
                        ? { background: light ? "#d1fae5" : "rgba(52,211,153,0.16)", color: emerald }
                        : { background: light ? "#f1efe8" : "rgba(148,163,184,0.12)", color: light ? "#a8a29e" : "#64748b" }
                    }
                  >
                    {g.dips}
                  </span>
                )}
              </button>
            );
          })}
          </div>
        </div>}

        {view === "sectors" && <div className="min-w-0">
          <div className="m-hscroll flex flex-wrap gap-1.5">
            {sectors.map((g) => {
              const on = sameSet(selection, g.tickers);
              const hue = light ? g.light : g.dark;
              const Icon = g.icon;
              return (
                <button
                  key={g.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onPick(g.tickers)}
                  title={`${es ? g.es : g.en}: ${g.tickers.length} ${es ? "mayores por capitalización" : "largest by market cap"} · ${g.dips} ${es ? "en dip" : "in dip"}`}
                  className={`${press} inline-flex items-center gap-1.5 h-8 pl-2 pr-1.5 rounded-xl text-[11.5px] font-semibold whitespace-nowrap`}
                  style={{
                    background: on ? `${hue}${light ? "14" : "22"}` : chipBg,
                    border: `1px solid ${on ? `${hue}${light ? "66" : "80"}` : chipBorder}`,
                    color: on ? (light ? "#1c1917" : "#f8fafc") : undefined,
                  }}
                >
                  <Icon size={13} strokeWidth={2.3} style={{ color: hue }} />
                  <span className={on ? "" : "text-theme-text-bright"}>{es ? g.es : g.en}</span>
                  <span
                    className="ml-0.5 min-w-[18px] h-[18px] px-1 rounded-md text-[10px] font-bold tabular-nums flex items-center justify-center"
                    style={
                      g.dips > 0
                        ? { background: light ? "#d1fae5" : "rgba(52,211,153,0.16)", color: emerald }
                        : { background: light ? "#f1efe8" : "rgba(148,163,184,0.12)", color: light ? "#a8a29e" : "#64748b" }
                    }
                  >
                    {g.dips}
                  </span>
                </button>
              );
            })}
          </div>
        </div>}
        <p className="mt-2 text-xs text-theme-text-muted">
          {view === "sectors" ? (es ? "Las 15 mayores de cada sector. " : "The 15 largest in each sector. ") : ""}
          {es ? "El número es cuántas están en dip." : "The number is how many are in a dip."}
        </p>
    </section>
  );
}
