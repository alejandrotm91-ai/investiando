// Compara el sector de cada ticker de src/data/tickerClassification.ts con el GICS que publica iShares en
// las carteras de dos fondos (Russell 3000 y total de EE. UU., ~2.700 empresas). Uso: node scripts/check-sectors.mjs
// Los tickers que iShares no tiene (ADR, fondos, empresas ya compradas) se cuentan aparte: hay que mirarlos a mano.
import { readFileSync } from "node:fs";

const FUNDS = ["239714/ishares-russell-3000-etf", "239724/ishares-core-sp-total-us-stock-market-etf"];
const NAMES = { "Information Technology": "Technology", "Health Care": "Healthcare", Communication: "Communication Services" };

const src = readFileSync(new URL("../src/data/tickerClassification.ts", import.meta.url), "utf8");
const ours = [...src.matchAll(/^ {2}"([^"]+)": \{ sector: "([^"]+)", subsector: "([^"]+)"/gm)].map(([, t, sector, sub]) => ({ t, sector, sub }));

const official = new Map();
for (const f of FUNDS) {
  const r = await fetch(`https://www.ishares.com/us/products/${f}/latest-holdings.csv`, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error(`iShares ${f}: ${r.status}`);
  for (const m of (await r.text()).matchAll(/^"([^"]+)","([^"]*)","([^"]+)","Equity"/gm)) official.set(m[1], { name: m[2], sector: NAMES[m[3]] ?? m[3] });
}
if (official.size < 2000) throw new Error(`iShares solo devolvió ${official.size} empresas: ¿ha cambiado el formato?`);

const stocks = ours.filter((o) => o.sub !== "ETF");
const seen = stocks.map((o) => ({ ...o, ref: official.get(o.t.replace(/[.-]/g, "")) }));
const bad = seen.filter((o) => o.ref && o.ref.sector !== o.sector);
const dup = ours.map((o) => o.t).filter((t, i, a) => a.indexOf(t) !== i);
const general = stocks.filter((o) => o.sub === "General").map((o) => o.t);

console.log(`${stocks.length} acciones · ${seen.filter((o) => o.ref).length} comprobadas con iShares · ${seen.filter((o) => !o.ref).length} sin referencia`);
for (const o of bad) console.log(`✗ ${o.t} (${o.ref.name}): ${o.sector} → ${o.ref.sector}`);
if (dup.length) console.log("✗ Repetidos:", dup.join(", "));
if (general.length) console.log("✗ Sin subsector real:", general.join(", "));
if (bad.length || dup.length || general.length) process.exitCode = 1;
else console.log("Todos los sectores coinciden.");
