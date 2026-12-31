// Sectores y nombres de empresa del Dip Finder y del Stock Screener.
import { Cpu, Landmark, ShoppingBag, Radio, HeartPulse, Factory, ShoppingCart, Flame, Zap, Building2, Pickaxe, type LucideIcon } from "lucide-react";

// Los 11 sectores GICS en orden de peso en el S&P 500, con nombre corto,
// icono y color propio por tema (en estilos en línea: las reglas de modo claro de index.css no les llegan).
export const SECTORS: { key: string; es: string; en: string; icon: LucideIcon; dark: string; light: string }[] = [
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
export const SECTOR_BY_KEY = new Map(SECTORS.map((s) => [s.key, s]));

// "NVIDIA CORP" → "Nvidia Corp" (la SEC da muchos nombres en mayúsculas)
export const niceName = (raw: string | null) => {
  // La SEC añade el estado de constitución: "COSTCO WHOLESALE CORP /NEW", "US BANCORP \\DE\\"
  const n = raw?.replace(/\s*[/\\]\s*([A-Z]{2,3}\s*[/\\]?)?\s*$/i, "").replace(/\s+/g, " ") ?? null;
  return !n || n !== n.toUpperCase() ? n : n.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Inc|Corp|Co|Ltd|Plc|Nv|Sa|Ag)\b/g, (m) => (m === "Nv" || m === "Sa" || m === "Ag" ? m.toUpperCase() : m));
};
