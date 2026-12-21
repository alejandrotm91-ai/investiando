// Prueba rápida de las rutas de datos con una cuenta normal verificada (no gasta IA):
//   node scripts/smoke-market.mjs URL correo contraseña
const [base, email, password] = process.argv.slice(2);
if (!base || !email || !password) {
  console.error("Uso: node scripts/smoke-market.mjs URL correo contraseña");
  process.exit(2);
}
const headers = { "Content-Type": "application/json", Origin: new URL(base).origin };
const login = await fetch(`${base}/api/auth/signin`, { method: "POST", headers, body: JSON.stringify({ email, password }) });
const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
if (!login.ok || !cookie) {
  console.error("No se pudo iniciar sesión:", login.status, await login.text());
  process.exit(1);
}
const holdings = [{ ticker: "AAPL", shares: 10, avgCost: 150 }, { ticker: "MSFT", shares: 5, avgCost: 300 }];
const positions = [{ ticker: "AAPL", weight: 60 }, { ticker: "MSFT", weight: 40 }];
const today = new Date().toISOString().slice(0, 10);
const tests = [
  ["/api/health"], ["/api/market/indices"], ["/api/market/sectors"], ["/api/market/top50"], ["/api/market/sector-top10"],
  ["/api/market/sector-map"], ["/api/market/commodity-map"], ["/api/search?q=nvid"], ["/api/fx?from=EUR&to=USD"],
  ["/api/stock/NVDA"], ["/api/stock/BRK-B"], ["/api/chart/NVDA?range=1D"], ["/api/chart/AAPL?range=5Y"], ["/api/valuation/NVDA"], ["/api/etf/SMH"],
  ["/api/sec/financials/NVDA"], ["/api/sec/segments/NVDA"], ["/api/sec/kpis/UBER"], ["/api/sec/preview/NVDA"],
  ["/api/superinvestors/stats"], ["/api/superinvestors/holdings"], ["/api/dipfinder"], ["/api/dipfinder?only=AAPL,MSFT"], ["/api/scores/benchmarks"],
  [`/api/earnings/week?start=${today}&days=7`], ["/api/billing/status"],
  ["/api/portfolio/quotes", { holdings }], ["/api/portfolio/financials", { ticker: "NVDA" }], ["/api/portfolio/financials", { tickers: ["AAPL", "MSFT"] }],
  ["/api/portfolio/chart", { positions, timeframe: "1Y" }], ["/api/portfolio/chart", { positions, timeframe: "1D" }],
];
let failed = 0;
const run = async ([path, body]) => {
  const t = Date.now();
  const r = await fetch(base + path, { method: body ? "POST" : "GET", headers: { ...headers, Cookie: cookie }, body: body && JSON.stringify(body) }).catch((e) => ({ status: 0, text: async () => String(e) }));
  const text = await r.text();
  const empty = /^(\[\]|\{\}|null)?$/.test(text);
  if (r.status !== 200 || empty) failed++;
  console.log(`${r.status === 200 && !empty ? "OK  " : "FALLA"} ${r.status} ${String(Date.now() - t).padStart(6)} ms ${String(text.length).padStart(8)} B  ${path}  ${text.slice(0, 70).replace(/\s+/g, " ")}`);
};
for (let i = 0; i < tests.length; i += 6) await Promise.all(tests.slice(i, i + 6).map(run));
console.log(failed ? `\n${failed} rutas con problemas` : "\nTodo correcto");
process.exit(failed ? 1 : 0);
