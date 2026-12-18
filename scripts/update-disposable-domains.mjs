// Regenera src/worker/security/disposableDomains.ts con la lista de dominios de correo desechable del
// proyecto disposable-email-domains (dominio público, CC0). Uso:
//   node scripts/update-disposable-domains.mjs            (descarga la lista)
//   node scripts/update-disposable-domains.mjs fichero    (usa un fichero ya descargado)
import { readFileSync, writeFileSync } from "node:fs";

const LIST_URL = "https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf";
// Proveedores normales que nunca deben bloquearse aunque alguien los añada a la lista por error
const NEVER = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "aol.com", "gmx.com", "yandex.com", "zoho.com"]);

const text = process.argv[2] ? readFileSync(process.argv[2], "utf8") : await (await fetch(LIST_URL)).text();
const domains = [...new Set(
  text.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter((d) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) && !NEVER.has(d))
)].sort();
if (domains.length < 1000) throw new Error(`Lista sospechosamente corta (${domains.length})`);

const out = `// Generado por scripts/update-disposable-domains.mjs (${new Date().toISOString().slice(0, 10)}): ${domains.length} dominios de
// correo desechable de github.com/disposable-email-domains/disposable-email-domains (CC0). No editar a mano.
export const DISPOSABLE_DOMAINS = ${JSON.stringify(domains.join("\n"))};
`;
writeFileSync(new URL("../src/worker/security/disposableDomains.ts", import.meta.url), out);
console.log(`${domains.length} dominios`);
