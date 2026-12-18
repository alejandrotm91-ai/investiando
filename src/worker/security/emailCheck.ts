import { DISPOSABLE_DOMAINS } from "./disposableDomains";

// Correos que no sirven para registrarse: dominios de correo desechable (lista de disposableDomains.ts,
// también sus subdominios) y dominios que no existen o no reciben correo (DNS por HTTPS de Cloudflare:
// sin MX ni A, o con "null MX" de RFC 7505). Si el DNS no responde se deja pasar: el correo de
// verificación hará de filtro.

let disposable: Set<string> | null = null;
function disposableSet() {
  disposable ??= new Set(DISPOSABLE_DOMAINS.split("\n"));
  return disposable;
}

// example.com (RFC 2606, sin buzones) se admite para las pruebas automáticas (scripts/smoke-auth.ps1):
// esas cuentas nunca se pueden verificar
const TEST_DOMAINS = new Set(["example.com"]);

export function isDisposableDomain(domain: string): boolean {
  const set = disposableSet();
  const parts = domain.split(".");
  for (let i = 0; i < parts.length - 1; i++) if (set.has(parts.slice(i).join("."))) return true;
  return false;
}

type DnsAnswer = { Status?: number; Answer?: Array<{ type: number; data: string }> };
async function dns(name: string, type: "MX" | "A" | "AAAA"): Promise<DnsAnswer | null> {
  try {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(3000),
    });
    return res.ok ? ((await res.json()) as DnsAnswer) : null;
  } catch {
    return null;
  }
}

/** true si el dominio puede recibir correo (o si no se pudo comprobar). */
export async function domainReceivesMail(domain: string): Promise<boolean> {
  const mx = await dns(domain, "MX");
  if (!mx) return true;
  if (mx.Status === 3) return false; // NXDOMAIN: el dominio no existe
  const records = (mx.Answer || []).filter((a) => a.type === 15).map((a) => a.data.trim().split(/\s+/).pop() || "");
  if (records.length) return !(records.length === 1 && (records[0] === "." || records[0] === "")); // null MX
  // Sin MX el correo va al registro A/AAAA del propio dominio
  const [a, aaaa] = await Promise.all([dns(domain, "A"), dns(domain, "AAAA")]);
  if (!a && !aaaa) return true;
  return !!(a?.Answer?.some((r) => r.type === 1) || aaaa?.Answer?.some((r) => r.type === 28));
}

/** Motivo para rechazar el correo en el registro, o null si vale. */
export async function emailRejection(email: string): Promise<string | null> {
  const domain = email.split("@").pop() || "";
  if (TEST_DOMAINS.has(domain)) return null;
  if (isDisposableDomain(domain)) {
    return "No admitimos correos temporales o desechables. Usa tu correo habitual (Gmail, Outlook, el de tu trabajo…).";
  }
  if (!(await domainReceivesMail(domain))) {
    return "El dominio de ese correo no existe o no recibe correo. Revisa que esté bien escrito.";
  }
  return null;
}
