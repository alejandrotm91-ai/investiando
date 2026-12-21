// Prueba de seguridad de punta a punta contra un Worker en marcha:
//   node scripts/smoke-security.mjs URL correo contraseña [--delete]
// La cuenta debe existir, estar verificada y NO ser de administrador (usa una @example.com de prueba).
// Con --delete termina borrando la cuenta. No gasta IA ni manda correos salvo el aviso de cambio de contraseña.

const [base, email, password, flag] = process.argv.slice(2);
if (!base || !email || !password) {
  console.error("Uso: node scripts/smoke-security.mjs URL correo contraseña [--delete]");
  process.exit(2);
}
const origin = new URL(base).origin;
let failed = 0;
const check = (name, ok, extra = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "OK  " : "FALLA"} ${name}${ok ? "" : ` → ${extra}`}`);
};

/** Navegador mínimo: guarda la cookie de sesión. */
function client() {
  let cookie = "";
  return {
    get cookie() { return cookie; },
    set cookie(v) { cookie = v; },
    async call(method, path, body, headers = {}) {
      const res = await fetch(origin + path, {
        method,
        headers: { Origin: origin, ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
        redirect: "manual",
      });
      const set = res.headers.getSetCookie().find((x) => x.startsWith("investiando_session="));
      if (set) cookie = set.split(";")[0];
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* no es JSON */ }
      return { status: res.status, json, text, headers: res.headers, setCookie: set };
    },
  };
}

const anon = client();
const a = client();
const b = client();
let r;

// --- Sin sesión ---
r = await anon.call("GET", "/api/health");
check("health responde", r.status === 200 && r.json?.status === "ok", r.text);
const closed = ["/api/market/indices", "/api/stock/AAPL", "/api/valuation/AAPL", "/api/dipfinder", "/api/sec/status", "/api/user/get-cloud-data", "/api/admin/users", "/api/smtp/config", "/api/billing/status", "/api/search?q=a", "/api/no-existe"];
const closedRes = await Promise.all(closed.map((p) => anon.call("GET", p)));
closedRes.forEach((x, i) => check(`sin sesión: ${closed[i]} → 401`, x.status === 401, x.status));
check("cabeceras de la API", ["x-content-type-options", "x-frame-options", "strict-transport-security", "content-security-policy"].every((h) => r.headers.get(h)));
r = await anon.call("GET", "/");
check("CSP en la página", /script-src 'self'/.test(r.headers.get("content-security-policy") || "") && !/script-src[^;]*unsafe-inline/.test(r.headers.get("content-security-policy") || ""));
check("sin scripts en línea", !/<script(?![^>]*\bsrc=)[^>]*>/.test(r.text));

// --- Inicio de sesión ---
r = await anon.call("POST", "/api/auth/signin", { email: `nadie-${Date.now()}@example.com`, password: "x".repeat(12) });
const unknown = r;
r = await anon.call("POST", "/api/auth/signin", { email, password: password + "x" });
check("cuenta inexistente y contraseña mala dan lo mismo", unknown.status === 401 && r.status === 401 && unknown.text === r.text, `${unknown.status} ${unknown.text} / ${r.status} ${r.text}`);
r = await anon.call("POST", "/api/auth/signin", { email: { $ne: 1 }, password: ["x"] });
check("tipos raros en signin no dan 500", r.status >= 400 && r.status < 500, r.status);
r = await anon.call("POST", "/api/auth/signin", "{mal json");
check("JSON roto no da 500", r.status >= 400 && r.status < 500, r.status);
r = await a.call("POST", "/api/auth/signin", { email, password });
check("inicio de sesión", r.status === 200 && r.json?.success, r.text);
check("la respuesta no lleva el token", !/eyJ/.test(r.text) && !("token" in (r.json || {})), r.text);
check("cookie HttpOnly, Secure y SameSite", /HttpOnly/i.test(r.setCookie || "") && /Secure/i.test(r.setCookie || "") && /SameSite=Lax/i.test(r.setCookie || ""), r.setCookie);
check("sin privilegios de admin", r.json?.user?.isAdmin === false, r.text);
await b.call("POST", "/api/auth/signin", { email, password });

// --- Sesión ---
r = await a.call("POST", "/api/auth/me");
check("/me", r.status === 200 && r.json?.user?.email === email.toLowerCase(), r.text);
const forged = client();
const [h, p, s] = a.cookie.replace("investiando_session=", "").split(".");
const claims = JSON.parse(Buffer.from(p, "base64url"));
forged.cookie = `investiando_session=${h}.${Buffer.from(JSON.stringify({ ...claims, sub: "otro@example.com" })).toString("base64url")}.${s}`;
check("token manipulado rechazado", (await forged.call("POST", "/api/auth/me")).status === 401);
forged.cookie = `investiando_session=${Buffer.from('{"alg":"none"}').toString("base64url")}.${p}.`;
check("token alg=none rechazado", (await forged.call("POST", "/api/auth/me")).status === 401);

// --- CSRF y permisos ---
r = await a.call("POST", "/api/user/save-cloud-data", { data: { watchlist: ["AAPL"] } }, { Origin: "https://malo.example" });
check("CSRF: origen ajeno rechazado", r.status === 403, r.status);
r = await a.call("POST", "/api/user/save-cloud-data", { data: { watchlist: ["AAPL"] } }, { Origin: "null" });
check("CSRF: origen null rechazado", r.status === 403, r.status);
for (const [m, path, body] of [["GET", "/api/admin/users"], ["POST", "/api/admin/delete-user", { targetEmail: "x@example.com", adminEmail: "x" }], ["POST", "/api/admin/broadcast-email", { subject: "x", message: "x" }], ["GET", "/api/smtp/config"], ["GET", "/api/sec/status"], ["GET", "/api/sec/recasts"], ["POST", "/api/sec/sync", {}], ["POST", "/api/sec/kpis/process", { ticker: "UBER", reset: true }], ["POST", "/api/superinvestors/sync", {}]]) {
  r = await a.call(m, path, body);
  check(`usuario normal en ${path} → 403`, r.status === 403, `${r.status} ${r.text.slice(0, 80)}`);
}
r = await a.call("GET", "/api/user/get-cloud-data?email=otro@example.com");
check("no se leen datos de otra cuenta", r.status === 403, r.status);

// --- Datos del usuario ---
const before = (await a.call("GET", "/api/user/get-cloud-data")).json?.data ?? {};
r = await a.call("POST", "/api/user/save-cloud-data", { email, data: { watchlist: ["AAPL", "NVDA"], role: "admin", intruso: 1 } });
check("guardar datos", r.status === 200, r.text);
r = await a.call("GET", "/api/user/get-cloud-data");
check("solo se guardan los campos de la app", JSON.stringify(r.json?.data?.watchlist) === '["AAPL","NVDA"]' && !("intruso" in r.json.data) && !("role" in r.json.data) && !/password|reset_code|verification/i.test(r.text), r.text.slice(0, 200));
if (before.watchlist) await a.call("POST", "/api/user/save-cloud-data", { data: { watchlist: before.watchlist } });
r = await a.call("POST", "/api/user/save-cloud-data", { data: { holdings: ["x".repeat(1_700_000)] } });
check("cuerpo demasiado grande → 413", r.status === 413, r.status);

// --- Entradas hostiles ---
const hostile = await Promise.all([
  a.call("GET", "/api/stock/" + encodeURIComponent("../../etc/passwd")),
  a.call("GET", "/api/stock/" + encodeURIComponent("<script>alert(1)</script>")),
  a.call("GET", "/api/valuation/" + encodeURIComponent("A' OR 1=1--")),
  a.call("GET", "/api/earnings/day/2026-99-99"),
  a.call("GET", "/api/earnings/week?start=1900-01-01&days=100000"),
  a.call("POST", "/api/portfolio/quotes", { holdings: "x" }),
  a.call("POST", "/api/portfolio/quotes", { holdings: [null, 1, { ticker: { a: 1 } }] }),
  a.call("POST", "/api/portfolio/chart", { positions: null, timeframe: "zzz" }),
  a.call("POST", "/api/portfolio/financials", { tickers: Array.from({ length: 500 }, (_, i) => "ZZ" + i) }),
  a.call("GET", "/api/fx?from=<x>&to=USD"),
]);
hostile.forEach((x, i) => check(`entrada hostil ${i + 1} sin 5xx ni pila`, x.status < 500 && !/at .+:\d+:\d+|SQLITE|D1_ERROR/.test(x.text), `${x.status} ${x.text.slice(0, 120)}`));

// --- IA: solo Pro de verdad, y el informe desactivado ---
r = await a.call("POST", "/api/portfolio/generate-ai", { amount: 1000 });
check("cartera con IA exige Pro de pago → 402", r.status === 402, `${r.status} ${r.text.slice(0, 80)}`);
r = await a.call("POST", "/api/portfolio/ai-report", {});
check("informe IA desactivado → 403", r.status === 403 || r.status === 402, `${r.status} ${r.text.slice(0, 80)}`);

// --- Contraseña y sesiones ---
r = await a.call("POST", "/api/user/change-password", { currentPassword: "mal", newPassword: "Otra-clave-larga-9187" });
check("cambio con contraseña actual mala → 403", r.status === 403 && r.json?.code === "WRONG_PASSWORD", r.text);
r = await a.call("POST", "/api/user/change-password", { currentPassword: password, newPassword: "password123" });
check("contraseña filtrada rechazada", r.status === 400 && r.json?.code === "WEAK_PASSWORD", r.text);
const next = `Prueba-${Math.random().toString(36).slice(2)}-${Date.now()}`;
const oldCookie = a.cookie;
r = await a.call("POST", "/api/user/change-password", { currentPassword: password, newPassword: next });
check("cambio de contraseña", r.status === 200, r.text);
const still = await Promise.all(Array.from({ length: 12 }, () => a.call("POST", "/api/auth/me")));
check("esta sesión sigue en todos los servidores", still.every((x) => x.status === 200), still.map((x) => x.status).join(" "));
// El estado de la cuenta se guarda en memoria hasta 30 s en cada servidor de Cloudflare
const until401 = async (who) => {
  for (let i = 0; i < 17; i++) {
    if (i) await new Promise((x) => setTimeout(x, 2000));
    if ((await who.call("GET", "/api/user/get-cloud-data")).status === 401) return true;
  }
  return false;
};
check("la otra sesión se cierra (≤ 30 s)", await until401(b));
const stolen = client();
stolen.cookie = oldCookie;
check("la cookie anterior ya no vale (≤ 30 s)", await until401(stolen));
r = await anon.call("POST", "/api/auth/signin", { email, password });
check("la contraseña antigua ya no vale", r.status === 401 || r.status === 403 || r.status === 429, r.status);

// --- Final ---
if (flag === "--delete") {
  r = await a.call("POST", "/api/user/delete-account", { password: "mal" });
  check("borrar cuenta con contraseña mala → 403", r.status === 403, r.status);
  r = await a.call("POST", "/api/user/delete-account", { password: next });
  check("borrar cuenta", r.status === 200, r.text);
  check("la cuenta borrada no tiene sesión (≤ 30 s)", await until401(a));
} else {
  r = await a.call("POST", "/api/user/change-password", { currentPassword: next, newPassword: password });
  check("contraseña de prueba restaurada", r.status === 200, r.text);
  r = await a.call("POST", "/api/auth/logout");
  check("cerrar sesión borra la cookie", /investiando_session=;/.test(r.setCookie || ""), r.setCookie);
}
console.log(failed ? `\n${failed} comprobaciones han fallado` : "\nTodo correcto");
process.exit(failed ? 1 : 0);
