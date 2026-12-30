/**
 * Perímetro del negocio: qué periodos se pueden comparar con los de hoy cuando la empresa se ha separado de una parte
 * (escisión o venta). La SEC solo da rehechos los últimos periodos; los anteriores siguen con el negocio que ya no tiene
 * y harían parecer que las ventas se hunden. La señal son los trimestres rehechos por debajo de lo que se publicó en su
 * día (`totalRevenueAsFiled`, que pone sec/normalize.ts). Lo usan el DCF, los motores de retorno y el Dip Finder.
 */
const num = (v: any): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const revOf = (p: any) => num(p?.totalRevenue) ?? 0;
/** Lo que publicó en su día frente a lo de hoy (1 = no se ha rehecho). */
const redone = (p: any) => (revOf(p) > 0 ? (num(p?.totalRevenueAsFiled) ?? revOf(p)) / revOf(p) : 1);

/** Tamaño de lo separado (1,9 = era casi el doble), si hay al menos dos trimestres rehechos más de un 10 %. */
function separated(quarterly: any[] | undefined): number | undefined {
  // Solo los 4 últimos años: con 11, las ventas rehechas de hace una década (GE Capital) tapaban la separación reciente
  const x = (quarterly ?? []).slice(0, 16).map(redone).filter((r) => r > 1.1).sort((a, b) => a - b);
  return x.length < 2 ? undefined : x.length % 2 ? x[(x.length - 1) / 2] : (x[x.length / 2 - 1] + x[x.length / 2]) / 2;
}

/**
 * Trimestres comparables con el último (del más reciente al más antiguo); undefined si no hay salto. El salto está
 * entre un trimestre rehecho y el anterior, que no lo está tanto y vende más o menos lo separado de más: Honeywell
 * tiene sin Aerospace desde el T1 2025 (4.781 M$) y con ella el T4 2024 (9.169 M$).
 */
export function comparableQuarters(quarterlyDesc: any[] | undefined): number | undefined {
  const q = quarterlyDesc ?? [], size = separated(q);
  if (size === undefined) return undefined;
  for (let i = 0; i + 1 < q.length; i++) {
    if (redone(q[i]) <= 1.1 || redone(q[i]) / redone(q[i + 1]) <= 1.08 || !(revOf(q[i + 1]) > 0)) continue;
    if (Math.log(revOf(q[i + 1]) / revOf(q[i])) > Math.log(redone(q[i]) / redone(q[i + 1])) * 0.4) return i + 1;
  }
  return undefined;
}

/**
 * Ejercicios comparables tras separarse de parte del negocio (GE, Western Digital, 3M, Dollar Tree): cuántos de los
 * más recientes tienen el perímetro de hoy; undefined si no hubo separación. Es donde un ejercicio cae más o menos lo
 * separado: la empresa solo rehace los últimos, así que el salto está donde empieza lo que no rehízo. Si la caída es
 * mucho mayor (Occidental, 2023: el precio del petróleo) o mucho menor, no se atribuye a la separación.
 * 0 si la separación es posterior al último ejercicio cerrado y aún no lo ha rehecho (Honeywell hasta su 10-K de 2026):
 * sus trimestres de hoy suman menos que el ejercicio.
 */
export function comparableYears(annualDesc: any[] | undefined, quarterlyDesc: any[] | undefined): number | undefined {
  const a = annualDesc ?? [], q = quarterlyDesc ?? [], size = separated(q);
  if (size === undefined) return undefined;
  const at0 = q.findIndex((p) => p?.date === a[0]?.date);
  if (at0 > 0 && at0 + 4 <= q.length && comparableQuarters(q) !== undefined) {
    const sum = q.slice(at0, at0 + 4).reduce((s, p) => s + revOf(p), 0);
    if (sum > 0 && sum < revOf(a[0]) * 0.93) return 0;
  }
  let at = -1, drop = Math.log(1.1);
  for (let i = 0; i + 1 < a.length; i++) {
    const d = Math.log(revOf(a[i + 1]) / revOf(a[i]));
    if (d > drop) { drop = d; at = i; }
  }
  return at >= 0 && drop > Math.log(size) * 0.6 && drop < Math.log(size) * 1.7 ? at + 1 : undefined;
}
