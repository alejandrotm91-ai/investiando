/**
 * Empresas extranjeras con cuentas en otra moneda (o cuyo ADR no es una acción: Aeroméxico), con la moneda de sus
 * cuentas. Tienen score de salud con sus cifras anuales de la SEC (src/worker/sec/scoreAccounts.ts) y, pasadas a dólares
 * por ADR (src/worker/foreignUsd.ts), valor intrínseco. Para añadir una: aquí, y comprobar sus cifras.
 */
export const LOCAL_CURRENCY: Record<string, string> = {
  TSM: "TWD", ASML: "EUR", BABA: "CNY", BIDU: "CNY", PDD: "CNY", SPOT: "EUR", ONON: "CHF",
  CNI: "CAD", FER: "EUR", GDS: "CNY", TME: "CNY", KOF: "MXN", AERO: "USD", LKFT: "EUR",
};
export const LOCAL_CURRENCY_SCORE = new Set(Object.keys(LOCAL_CURRENCY));

/** Acciones por ADR de las que Yahoo no da capitalización (en las unidades en que Yahoo cuenta sus acciones). */
export const ADR_SHARES: Record<string, number> = { KOF: 10 };

/** Moneda de las cuentas y número de acciones de cada ADR con los que se han pasado a dólares (`fin.fx`). */
export interface FxInfo {
  currency: string;
  /** Unidades de esa moneda por dólar, hoy */
  rate: number;
  /** Acciones que hay detrás de cada ADR; null si no se ha podido comprobar (sin cifras por acción) */
  ratio: number | null;
}
