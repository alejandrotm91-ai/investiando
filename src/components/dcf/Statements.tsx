// Los tres estados: lo que gana, lo que tiene y debe, y la caja que entra. Años cerrados y, si se puede
// proyectar la empresa, los cinco siguientes con los supuestos del escenario elegido.
import { Fragment, useMemo, useState } from "react";
import { Check, FileSpreadsheet } from "lucide-react";
import { buildQuarterlyHistoricalStatements, projectQuarterlyStatements, type DcfModel, type StatementPeriod } from "../../utils/threeStatementModel";
import { big, isNum, localizePeriod, pc } from "./dcfText";

type Row = { k: string; get: (p: StatementPeriod) => number | null; pct?: boolean; strong?: boolean; sub?: boolean; biz?: boolean }; // biz: no dice nada en bancos y aseguradoras

const money = (k: keyof StatementPeriod) => (p: StatementPeriod) => { const v = p[k]; return isNum(v) ? v : null; };
const ratio = (k: keyof StatementPeriod) => (p: StatementPeriod) => { const v = p[k]; return isNum(v) ? v * 100 : null; };
// Sin coste de ventas publicado, "bruto = ventas" no dice nada: mejor un guion
const gross = (f: (p: StatementPeriod) => number | null) => (p: StatementPeriod) => (p.costOfRevenue ? f(p) : null);

function sections(es: boolean): { title: string; say: string; rows: Row[] }[] {
  return [
    {
      title: es ? "Resultados" : "Income statement", say: es ? "Lo que vende y lo que gana" : "What it sells and earns",
      rows: [
        { k: es ? "Ventas" : "Revenue", get: money("revenue"), strong: true },
        { k: es ? "Crecimiento" : "Growth", get: ratio("revenueGrowth"), pct: true, sub: true },
        { biz: true, k: es ? "Beneficio bruto" : "Gross profit", get: gross(money("grossProfit")) },
        { biz: true, k: es ? "Margen bruto" : "Gross margin", get: gross(ratio("grossMargin")), pct: true, sub: true },
        { biz: true, k: es ? "Beneficio operativo (EBIT)" : "Operating income (EBIT)", get: money("operatingIncome"), strong: true },
        { biz: true, k: es ? "Margen operativo" : "Operating margin", get: ratio("operatingMargin"), pct: true, sub: true },
        { biz: true, k: es ? "Intereses" : "Interest", get: money("netInterestExpense") },
        { k: es ? "Impuestos" : "Taxes", get: money("taxExpense") },
        { k: es ? "Beneficio neto" : "Net income", get: money("netIncome"), strong: true },
        { k: es ? "Margen neto" : "Net margin", get: ratio("netMargin"), pct: true, sub: true },
      ],
    },
    {
      title: "Balance", say: es ? "Lo que tiene y lo que debe" : "What it owns and owes",
      rows: [
        { k: es ? "Caja" : "Cash", get: money("cashAndEquivalents") },
        { biz: true, k: es ? "Activo corriente" : "Current assets", get: money("totalCurrentAssets") },
        { biz: true, k: es ? "Inmovilizado" : "Property and equipment", get: money("netPPE") },
        { k: es ? "Fondo de comercio e intangibles" : "Goodwill and intangibles", get: money("goodwillAndIntangibles") },
        { k: es ? "Activo total" : "Total assets", get: money("totalAssets"), strong: true },
        { k: es ? "Deuda financiera" : "Financial debt", get: money("totalDebt") },
        { k: es ? "Pasivo total" : "Total liabilities", get: money("totalLiabilities") },
        { k: es ? "Patrimonio neto" : "Shareholders' equity", get: money("stockholdersEquity"), strong: true },
      ],
    },
    {
      title: es ? "Flujo de caja" : "Cash flow", say: es ? "El dinero que entra de verdad" : "The money that actually comes in",
      rows: [
        { biz: true, k: es ? "Caja de las operaciones" : "Operating cash flow", get: money("operatingCashFlow"), strong: true },
        { biz: true, k: es ? "Amortizaciones (incluidas)" : "Depreciation (included)", get: money("depreciationAmortization"), sub: true },
        { biz: true, k: es ? "Inversión (capex)" : "Capital spending", get: (p) => (isNum(p.capitalExpenditures) ? -p.capitalExpenditures : null) },
        { biz: true, k: es ? "Caja libre" : "Free cash flow", get: money("freeCashFlow"), strong: true },
        { k: es ? "Dividendos y recompras" : "Dividends and buybacks", get: (p) => (isNum(p.equityRepurchaseDividends) ? -p.equityRepurchaseDividends : null) },
      ],
    },
  ];
}

export default function Statements({ ticker, model, quarterly, es }: { key?: string; ticker: string; model: DcfModel; quarterly: any[]; es: boolean }) {
  const [freq, setFreq] = useState<"annual" | "quarterly">("annual");
  const [copied, setCopied] = useState(false);
  const project = model.assumptions && model.calibration && !model.equity && !["financial", "reit", "foreign"].includes(String(model.block));
  const periods = useMemo(() => {
    if (freq === "quarterly") {
      const h = buildQuarterlyHistoricalStatements(quarterly).slice(-8);
      const last = h[h.length - 1];
      return last && project ? [...h, ...projectQuarterlyStatements(last, model.assumptions!, 8, h)] : h;
    }
    return [...model.history.slice(-5), ...(model.ttm ? [model.ttm] : []), ...(project ? model.projection : [])];
  }, [freq, model, quarterly, project]);
  const bank = (model.equity && !model.equity.light) || model.block === "financial" || model.block === "burns_capital";
  const S = useMemo(() => sections(es).map((s) => ({ ...s, rows: bank ? s.rows.filter((r) => !r.biz) : s.rows })), [es, bank]);
  if (!periods.length) return null;
  const fmt = (r: Row, p: StatementPeriod) => { const v = r.get(p); return r.pct ? pc(v) : big(v); };
  const label = (p: StatementPeriod) => (p.isTTM ? (es ? "12 meses" : "Last 12 mo.") : localizePeriod(p.yearLabel, es));
  const firstEst = periods.findIndex((p) => !p.isHistorical);

  // Para Excel: valores sin redondear (los porcentajes, como fracción)
  const copy = async () => {
    const rows = [
      [`${ticker} (USD)`, ...periods.map((p) => `${label(p)}${p.isHistorical ? "" : es ? " (prev.)" : " (est.)"}`)],
      ...S.flatMap((s) => [[s.title, ...periods.map(() => "")], ...s.rows.map((r) => [r.k, ...periods.map((p) => { const v = r.get(p); return v === null ? "" : String(r.pct ? Math.round(v * 100) / 10000 : Math.round(v)); })])]),
    ];
    try { await navigator.clipboard.writeText(rows.map((r) => r.join("\t")).join("\n")); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* sin permiso para copiar */ }
  };

  return (
    <section className="dv-st">
      <header>
        <p>
          {project
            ? es ? "A la izquierda, lo que la empresa ha publicado. En la zona sombreada, lo que saldría con los supuestos del escenario elegido: de ahí sale el valor intrínseco." : "On the left, what the company has reported. In the shaded area, what the chosen scenario's assumptions would give: that is where the intrinsic value comes from."
            : es ? "Lo que la empresa ha publicado." : "What the company has reported."}
        </p>
        <div className="dv-st-actions">
          <div className="dv-seg">
            {(["annual", "quarterly"] as const).map((f) => <button key={f} type="button" aria-pressed={freq === f} onClick={() => setFreq(f)}>{f === "annual" ? (es ? "Anual" : "Annual") : es ? "Trimestral" : "Quarterly"}</button>)}
          </div>
          <button type="button" className="dk-btn" onClick={copy}>{copied ? <Check size={15} /> : <FileSpreadsheet size={15} />}{copied ? (es ? "Copiado" : "Copied") : es ? "Copiar a Excel" : "Copy to Excel"}</button>
        </div>
      </header>
      <div className="dv-card dv-scroll dv-st-card">
        <table id="three-statement-table">
          <thead>
            <tr>
              <th scope="col">USD</th>
              {periods.map((p, i) => <th key={i} scope="col" data-est={p.isHistorical ? undefined : ""} data-first={i === firstEst ? "" : undefined}>{label(p)}{!p.isHistorical && <small>{es ? "previsto" : "expected"}</small>}</th>)}
            </tr>
          </thead>
          <tbody>
            {S.map((s) => (
              <Fragment key={s.title}>
                <tr className="dv-st-sec"><th scope="rowgroup"><b>{s.title}</b><small>{s.say}</small></th>{periods.map((p, i) => <td key={i} data-est={p.isHistorical ? undefined : ""} data-first={i === firstEst ? "" : undefined} />)}</tr>
                {s.rows.map((r) => (
                  <tr key={r.k} data-strong={r.strong ? "" : undefined} data-sub={r.sub ? "" : undefined}>
                    <th scope="row">{r.k}</th>
                    {periods.map((p, i) => { const v = r.get(p); return <td key={i} data-est={p.isHistorical ? undefined : ""} data-first={i === firstEst ? "" : undefined} data-neg={v !== null && v < 0 && !/capex|Capital sp|Dividend/.test(r.k) ? "" : undefined}>{fmt(r, p)}</td>; })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
