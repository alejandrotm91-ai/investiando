/**
 * Utility to check if the US stock market is currently open.
 * US Stock Market (NYSE/NASDAQ) hours:
 * - Monday to Friday
 * - 9:30 AM to 4:00 PM Eastern Time (EST/EDT)
 */
export function getMarketStatus(): { isOpen: boolean; currentNYTime: string } {
  const now = new Date();
  
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short", // "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"
    hour: "numeric",
    minute: "numeric",
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  let weekday = "";
  let hourStr = "";
  let minuteStr = "";

  for (const part of parts) {
    if (part.type === "weekday") weekday = part.value;
    if (part.type === "hour") hourStr = part.value;
    if (part.type === "minute") minuteStr = part.value;
  }

  const hour = parseInt(hourStr, 10);
  const minute = parseInt(minuteStr, 10);

  // Market is open Monday to Friday
  const isWeekday = ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(weekday);
  
  // Market hours: 9:30 to 16:00 (4:00 PM)
  const currentMinutes = hour * 60 + minute;
  const openMinutes = 9 * 60 + 30; // 570
  const closeMinutes = 16 * 60;    // 960

  const isOpen = isWeekday && currentMinutes >= openMinutes && currentMinutes < closeMinutes;

  const nyTimeStr = `${weekday} ${hourStr.padStart(2, '0')}:${minuteStr.padStart(2, '0')} EST/EDT`;

  return { isOpen, currentNYTime: nyTimeStr };
}

/**
 * Franja en la que los precios de EE. UU. cambian: días laborables de 4:00 a 20:00 (hora de Nueva York),
 * preapertura y tras el cierre incluidos. Fuera de ella no hace falta refrescar cotizaciones.
 */
export function isUsQuoteWindow(now: Date = new Date()): boolean {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "numeric", hour12: false }).formatToParts(now);
  const get = (t: string) => parts.find((x) => x.type === t)?.value || "";
  const h = parseInt(get("hour"), 10) % 24;
  return ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(get("weekday")) && h >= 4 && h < 20;
}

/** Clave estable con los valores de una lista de posiciones: cambia al añadir o quitar valores, no con los precios. */
export function tickersKey(list: { ticker?: string; isCash?: boolean }[] | null | undefined): string {
  return Array.from(new Set((list || []).filter((p) => p && p.ticker && !p.isCash).map((p) => String(p.ticker).toUpperCase()))).sort().join(",");
}

/**
 * Repite `fn` cada `ms` solo con la pestaña a la vista (y al volver a ella si ya tocaba). Fuera del horario
 * en que cotiza EE. UU., cada cinco veces más: los precios casi no cambian y cada consulta cuenta.
 */
export function pollWhileVisible(fn: () => void, ms: number): () => void {
  let last = Date.now();
  const tick = () => {
    if (document.visibilityState !== "visible") return;
    if (Date.now() - last < (isUsQuoteWindow() ? ms : ms * 5) - 1000) return;
    last = Date.now();
    fn();
  };
  const id = setInterval(tick, Math.min(ms, 30_000));
  document.addEventListener("visibilitychange", tick);
  return () => {
    clearInterval(id);
    document.removeEventListener("visibilitychange", tick);
  };
}
