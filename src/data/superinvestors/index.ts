import { SuperinvestorMeta } from "./types";
import { buffett } from "./buffett";
import { ackman } from "./ackman";
import { hohn } from "./hohn";
import { tepper } from "./tepper";
import { klarman } from "./klarman";
import { gates } from "./gates";
import { lilu } from "./lilu";
import { einhorn } from "./einhorn";
import { gerstner } from "./gerstner";
import { laffont } from "./laffont";
import { coleman } from "./coleman";
import { aschenbrenner } from "./aschenbrenner";

export * from "./types";
export {
  buffett,
  ackman,
  hohn,
  tepper,
  klarman,
  gates,
  lilu,
  einhorn,
  gerstner,
  laffont,
  coleman,
  aschenbrenner
};

export const SUPERINVESTORS: Record<string, SuperinvestorMeta> = {
  buffett,
  ackman,
  hohn,
  tepper,
  klarman,
  gates,
  lilu,
  einhorn,
  gerstner,
  laffont,
  coleman,
  aschenbrenner
};

// Carteras al día desde los 13F de la SEC (GET /api/superinvestors/holdings en el navegador; en el
// servidor, apply13F antes de las rutas /api/superinvestors/*). Sustituye en el sitio los datos fijos
// de cada gestora con datos de la SEC; los cálculos en caché miran getSuperinvestorDataVersion().
let dataVersion = 0;
export const getSuperinvestorDataVersion = () => dataVersion;
export function applySuperinvestorUpdates(updates: Record<string, Partial<SuperinvestorMeta>>): boolean {
  let changed = false;
  for (const [key, u] of Object.entries(updates || {})) {
    const si = SUPERINVESTORS[key];
    if (!si || !u?.holdings?.length) continue;
    if (si.accessions && u.accessions && si.accessions.join() === u.accessions.join() && si.holdings.length === u.holdings.length) continue;
    Object.assign(si, u);
    changed = true;
  }
  if (changed) dataVersion++;
  return changed;
}
