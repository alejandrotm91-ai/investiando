/**
 * Empresas extranjeras con cuentas en otra moneda (o cuyo ADR no es una acción: Aeroméxico) que solo tienen score
 * de salud, no DCF ni múltiplos. Para añadir una: aquí, y comprobar sus cifras (src/worker/sec/scoreAccounts.ts).
 */
export const LOCAL_CURRENCY_SCORE = new Set(["TSM", "ASML", "BABA", "BIDU", "PDD", "SPOT", "ONON", "CNI", "FER", "GDS", "TME", "KOF", "AERO", "LKFT"]);
