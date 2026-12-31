// Guarda las cuentas de una empresa como caso de prueba (tests/accounts.test.ts): lo que publica la SEC, solo con las
// partidas que lee la aplicación y desde 2017, para que quepa en el repositorio.
//   SEC_USER_AGENT="nombre contacto" node scripts/add-accounts-fixture.mjs JNJ 200406        (la descarga)
//   node scripts/add-accounts-fixture.mjs JNJ archivo.json[.gz]                               (ya descargada)
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";

const [ticker, from] = process.argv.slice(2);
if (!ticker || !from) { console.error("Uso: node scripts/add-accounts-fixture.mjs TICKER CIK|archivo"); process.exit(1); }
let cf;
if (/^\d+$/.test(from)) {
  if (!process.env.SEC_USER_AGENT) { console.error("Falta SEC_USER_AGENT (la SEC pide un contacto)."); process.exit(1); }
  const r = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${from.padStart(10, "0")}.json`, { headers: { "User-Agent": process.env.SEC_USER_AGENT } });
  if (!r.ok) { console.error(`La SEC responde ${r.status}`); process.exit(1); }
  cf = await r.json();
} else {
  const raw = readFileSync(from);
  cf = JSON.parse((from.endsWith(".gz") ? gunzipSync(raw) : raw).toString());
}
// Las etiquetas que nombra el código: si se añade una nueva, hay que volver a guardar los casos que la usen
const code = ["normalize", "capex", "audit"].map((f) => readFileSync(new URL(`../src/worker/sec/${f}.ts`, import.meta.url), "utf8")).join("\n");
const known = new Set(code.match(/[A-Z][A-Za-z0-9]{3,}/g));
const facts = {};
for (const [ns, tags] of Object.entries(cf.facts)) for (const [tag, x] of Object.entries(tags)) {
  if (!known.has(tag)) continue;
  const units = {};
  for (const [u, list] of Object.entries(x.units)) {
    const keep = list.filter((f) => f.end >= "2017-06" && /^10-[KQ]/.test(f.form)).map(({ start, end, val, accn, form, filed }) => ({ start, end, val, accn, form, filed }));
    if (keep.length) units[u] = keep;
  }
  if (Object.keys(units).length) (facts[ns] ??= {})[tag] = { units };
}
const out = new URL(`../tests/fixtures/${ticker}.json.gz`, import.meta.url);
const zip = gzipSync(JSON.stringify({ cik: cf.cik, entityName: cf.entityName, facts }), { level: 9 });
writeFileSync(out, zip);
console.log(`${ticker}: ${(zip.length / 1024).toFixed(0)} kB`);
