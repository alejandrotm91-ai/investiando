// KPIs → Análisis: qué negocio hace crecer a la empresa, de dónde sale el cambio, quién gana el dinero y cómo van las
// cifras que ella misma publica. Sin IA al abrirlo: cálculo en utils/businessAnalysis.ts, textos en kpiText.ts.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, ChevronDown, Minus } from "lucide-react";
import { classificationOf } from "../../data/tickerClassification";
import { analyzeBusiness, analyzeKpis, type AxisKey, type BizLens, type KpiAnalysis, type BizLine, type Business, type KpiData, type KpiItem, type KpiTone, type SegmentData, type Series } from "../../utils/businessAnalysis";
import type { Chart as ChartData, Unit } from "../../utils/statementAnalysis";
import Chart from "../financials/Chart";
import { TONE_ICON, Tip } from "../financials/StatementAnalysis";
import { turn } from "../financials/analysisText";
import { monthOf, sg } from "../financials/analysisText";
import { big, isNum, pc } from "../dcf/dcfText";
import { axisName, bizHeadline, bizLens, bizPeriod, bizRace, bizSignalName, bizSignalText, bizSignalValue, bizSignalWhat, bizWhy, chartName, costName, groupText, guidanceText, kpiChange, kpiName, kpiText, kpiToneName, kpiValue, kpiWhat, lineName, mixText, quoted, shortName } from "./kpiText";

const chart = (s: Series, unit: Unit, kind: ChartData["kind"], id = "x"): ChartData => ({ unit, kind, labels: s.labels, series: [{ id, values: s.values }] });
const up = (v: number | null | undefined) => ((v ?? 0) >= 0 ? "up" : "down");
const signed = (v: number) => `${v > 0 ? "+" : ""}${big(v)}`;

/** Nombre con (ⓘ) si hay explicación; si no, solo el nombre. */
const Name = ({ name, text, es }: { name: string; text: string; es: boolean }) => (text ? <Tip name={name} text={text} es={es} /> : <b className="fa-name">{name}</b>);
const Tone = ({ tone, es }: { tone: KpiTone; es: boolean }) => { const Icon = tone === "flat" ? Minus : TONE_ICON[tone] ?? Check; return <span className="fa-tone"><Icon size={13} aria-hidden="true" />{kpiToneName(tone, es)}</span>; };

function Hero({ b, fin, es, onLens }: { b: Business; fin: boolean; es: boolean; onLens: (l: BizLens) => void }) {
  const real = b.lines.filter((l) => !l.rest && l.now > 0), top = real[0];
  const fast = real.filter((l) => l.share >= 5 && l.growth !== null && l.growth > 0).sort((x, y) => y.growth! - x.growth!)[0];
  const rich = real.filter((l) => l.margin !== null && l.share >= 5 && l.margin > 0).sort((x, y) => y.margin! - x.margin!)[0];
  const tiles: { name: string; line?: string; value: string; note: string; tone?: string; chart: ChartData }[] = [
    { name: fin ? (es ? "Ingresos" : "Revenue") : es ? "Ventas" : "Sales", value: big(b.total.now), note: sg(b.total.growth), tone: up(b.total.growth), chart: chart(b.total.history, "money", "bar") },
    ...(real.length > 1 ? [{ name: es ? "El más grande" : "The largest", line: top.label, value: pc(top.share, 0), note: es ? "del total" : "of the total", chart: chart(top.history, "money", "bar") }] : []),
    ...(fast && real.length > 1 ? [{ name: es ? "El que más crece" : "Growing fastest", line: fast.label, value: sg(fast.growth!), note: big(fast.now), chart: chart(fast.history, "money", "bar") }] : []),
    ...(rich && real.length > 1 ? [{ name: es ? "El de más margen" : "The most profitable", line: rich.label, value: pc(rich.margin), note: es ? "de margen" : "margin", chart: chart(rich.margins, "pct", "line") }] : []),
  ];
  return (
    <section className="dv-hero fa-hero">
      <div className="fa-kind">
        <p className="dv-k">{bizPeriod(b, es)}</p>
        {b.lenses.length > 1 && (
          <div className="dv-seg fa-lens" role="group" aria-label={es ? "Periodo que se compara" : "Period compared"}>
            {b.lenses.map((l) => <button key={l} type="button" aria-pressed={b.lens === l} onClick={() => onLens(l)}>{bizLens(l, b, es)}</button>)}
          </div>
        )}
      </div>
      <p className="fa-head">{bizHeadline(b, fin, es).replace(/\.$/, "")}.</p>
      <p className="fa-why">{bizWhy(b, fin, es)}</p>
      <dl className="fa-tiles kp-tiles">
        {tiles.map((x) => (
          <div key={x.name}>
            <dt>{x.name}{x.line && <b>{x.line}</b>}</dt>
            <dd>{x.value} <small data-tone={x.tone}>{x.note}</small></dd>
            <Chart data={x.chart} es={es} height={44} bare name={() => x.line ?? x.name} />
          </div>
        ))}
      </dl>
    </section>
  );
}

function Race({ b, fin, es, onAxis }: { b: Business; fin: boolean; es: boolean; onAxis: (a: AxisKey) => void }) {
  const g = b.total.growth, first = b.lead?.id ?? b.lag?.id ?? b.lines[0].id;
  const [open, setOpen] = useState<string | null>(first);
  useEffect(() => setOpen(first), [b, first]);
  const vs = b.lines.map((l) => l.growth).filter(isNum), cap = Math.max(Math.abs(g) * 3, 30), hi = Math.min(cap, Math.max(1, g, ...vs)), lo = Math.max(-cap, Math.min(0, g, ...vs));
  const at = (v: number) => ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * 100;
  const row = (l: BizLine) => {
    const on = open === l.id, v = l.growth, name = lineName(l, es);
    return (
      <li key={l.id}>
        <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : l.id)}>
          <span className="fa-row-name"><b>{name}</b><small>{l.before === null ? big(l.now) : `${big(l.before)} → ${big(l.now)}`} · {es ? `${pc(l.share, 0)} del total` : `${pc(l.share, 0)} of total`}</small></span>
          <span className="dv-track" aria-hidden="true">
            {v !== null && <i data-tone={v < 0 ? "sub" : v > g + 0.5 ? "total" : "past"} data-cut={v > hi ? "end" : v < lo ? "start" : undefined} style={{ left: `${Math.min(at(0), at(v))}%`, width: `${Math.max(0.6, Math.abs(at(v) - at(0)))}%` }} />}
            <u style={{ left: `${at(g)}%` }} />
          </span>
          <strong data-tone={v !== null && v < 0 ? "sub" : undefined}>{v === null ? (l.before ? turn(l.now, l.before, es) : es ? "Nuevo" : "New") : v >= 1000 ? `×${(l.now / l.before!).toFixed(0)}` : sg(v)}</strong>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        {on && (
          <div className="kp-open">
            <Chart data={chart(l.history, "money", "bar")} es={es} height={110} name={() => (fin ? (es ? "Ingresos" : "Revenue") : es ? "Ventas" : "Sales")} />
            {l.margins.values.filter(isNum).length > 1 && <Chart data={chart(l.margins, "pct", "line")} es={es} height={64} name={() => (es ? "Margen" : "Margin")} />}
            {l.costs.length > 0 && l.margin !== null && (
              <p className="dv-note">{es ? "De cada $100 que vende: " : "Out of every $100 it sells: "}{l.costs.map((c) => `${costName(c.key, es)} $${c.share.toFixed(0)}`).join(" · ")} · <b>{es ? (l.margin >= 0 ? "le quedan" : "pierde") : l.margin >= 0 ? "it keeps" : "it loses"} ${Math.abs(l.margin).toFixed(0)}</b></p>
            )}
          </div>
        )}
      </li>
    );
  };
  const title = b.axis === "geography" ? (es ? "Dónde crece más" : "Where it's growing most") : b.axis === "product" ? (es ? "Qué producto crece más" : "Which product is growing most") : es ? "Qué negocio crece más" : "Which business is growing most";
  return (
    <section className="dv-card fa-race">
      <header><h3>{title}</h3><p>{bizRace(b, fin, es)}</p></header>
      {b.axes.length > 1 && (
        <div className="dv-seg kp-axis" role="group" aria-label={es ? "Cómo se divide" : "Split by"}>
          {b.axes.map((a) => <button key={a} type="button" aria-pressed={a === b.axis} onClick={() => onAxis(a)}>{axisName(a, es)}</button>)}
        </div>
      )}
      <ul className="fa-rows">{b.lines.map(row)}</ul>
      <ul className="dv-legend"><li><u />{es ? "Crecimiento del total" : "Growth in the total"}</li><li><i style={{ background: "var(--m-accent)" }} />{es ? "Crece más que el total" : "Growing faster than the total"}</li></ul>
    </section>
  );
}

/** De la cifra anterior a la de hoy, negocio por negocio. Solo se dibuja el cambio: con el total, no se vería. */
function Bridge({ b, fin, es }: { b: Business; fin: boolean; es: boolean }) {
  const total = b.total.now - b.total.before, tiny = b.total.before * 0.0005;
  const steps = b.lines.map((l) => ({ id: l.id, name: lineName(l, es), d: l.now - (l.before ?? 0) }));
  if (b.gap) steps.push({ id: "__gap", name: es ? "Ventas internas y otras partidas" : "Internal sales and other items", d: b.gap.now - b.gap.before });
  const shown = steps.filter((s) => Math.abs(s.d) >= tiny).sort((x, y) => (total >= 0 ? y.d - x.d : x.d - y.d));
  let run = 0;
  const bars = shown.map((s) => { const from = run; run += s.d; return { ...s, from, to: run }; });
  const lo = Math.min(0, total, ...bars.map((x) => Math.min(x.from, x.to))), hi = Math.max(0, total, ...bars.map((x) => Math.max(x.from, x.to))), at = (v: number) => ((v - lo) / (hi - lo || 1)) * 100;
  const S = fin ? (es ? "ingresos" : "revenue") : es ? "ventas" : "sales", pp = (d: number) => `${d < 0 ? "−" : "+"}${Math.abs((d / b.total.before) * 100).toFixed(1)} pts`;
  if (!bars.length) return null;
  return (
    <section className="dv-card">
      <header>
        <h3>{es ? `De dónde ${total >= 0 ? "salen" : "faltan"} ${big(Math.abs(total))} de ${S}` : `Where ${big(Math.abs(total))} of ${S} ${total >= 0 ? "came from" : "went"}`}</h3>
        <p>{es ? `De ${big(b.total.before)} a ${big(b.total.now)}. En pequeño, los puntos de crecimiento que aporta cada parte.` : `From ${big(b.total.before)} to ${big(b.total.now)}. In small, the points of growth each part adds.`}</p>
      </header>
      <ol className="dv-steps fa-steps">
        {bars.map((s) => (
          <li key={s.id}>
            <div className="dv-step-text"><b>{s.name}</b></div>
            <div className="dv-track" aria-hidden="true"><i data-tone={s.d < 0 ? "sub" : "gain"} style={{ left: `${at(Math.min(s.from, s.to))}%`, width: `${Math.max(0.6, at(Math.max(s.from, s.to)) - at(Math.min(s.from, s.to)))}%` }} /></div>
            <strong>{signed(s.d)}<small>{pp(s.d)}</small></strong>
          </li>
        ))}
        <li className="dv-step-total">
          <div className="dv-step-text"><b>{es ? "En total" : "In total"}</b></div>
          <div className="dv-track" aria-hidden="true"><i data-tone={total < 0 ? "sub" : "total"} style={{ left: `${at(Math.min(0, total))}%`, width: `${Math.max(0.6, at(Math.max(0, total)) - at(Math.min(0, total)))}%` }} /></div>
          <strong>{signed(total)}<small>{pp(total)}</small></strong>
        </li>
      </ol>
      {b.gap && <p className="dv-note">{es ? "Ventas internas y otras partidas: lo que los negocios se venden entre sí y lo que la empresa no reparte entre ellos." : "Internal sales and other items: what the businesses sell each other and what the company doesn't assign to any."}</p>}
      {(b.recast || b.asReported) && <p className="dv-note">{b.recast ? (es ? "La empresa cambió sus divisiones: el periodo anterior está rehecho con las de hoy." : "The company changed its divisions: the earlier period is restated to today's.") : es ? "Un periodo va como se publicó en su día; después la empresa rehízo sus cuentas." : "One period is as first reported; the company later restated its accounts."}</p>}
    </section>
  );
}

function Money({ b, fin, es }: { b: Business; fin: boolean; es: boolean }) {
  const rows = b.lines.filter((l) => l.profitShare !== null).sort((x, y) => y.profit! - x.profit!);
  if (rows.length < 2) return null;
  const best = rows[0], hi = Math.max(...rows.flatMap((l) => [l.share, l.profitShare!]), 1), S = fin ? (es ? "ingresos" : "revenue") : es ? "ventas" : "sales";
  return (
    <section className="dv-card">
      <header>
        <h3>{es ? "Quién gana el dinero" : "Who makes the money"}</h3>
        <p>{es ? `${quoted(best.label, es)} pone el ${pc(best.share, 0)} de ${fin ? "los ingresos" : "las ventas"} y el ${pc(best.profitShare, 0)} de lo que ganan sus negocios.` : `${quoted(best.label, es)} brings ${pc(best.share, 0)} of ${S} and ${pc(best.profitShare, 0)} of what its businesses earn.`}</p>
      </header>
      <ul className="kp-money">
        {rows.map((l) => {
          const d = l.margin !== null && l.marginBefore !== null ? l.margin - l.marginBefore : null;
          return (
            <li key={l.id}>
              <div><b>{l.label}</b><small>{l.profit! < 0 ? (es ? `Pierde ${big(-l.profit!)}` : `Loses ${big(-l.profit!)}`) : (es ? `Gana ${big(l.profit)}` : `Earns ${big(l.profit)}`)}</small></div>
              {l.margin !== null && <strong>{pc(l.margin)}<small>{es ? "margen" : "margin"}{d !== null && Math.abs(d) >= 0.05 && <> <em data-tone={up(d)}>{d > 0 ? "+" : "−"}{Math.abs(d).toFixed(1)}</em></>}</small></strong>}
              <div className="kp-pair" role="img" aria-label={es ? `${pc(l.share, 0)} de ${S}, ${pc(l.profitShare, 0)} del beneficio` : `${pc(l.share, 0)} of ${S}, ${pc(l.profitShare, 0)} of profit`}>
                <i data-c="sales" style={{ width: `${(Math.max(0, l.share) / hi) * 100}%` }} /><span>{pc(l.share, 0)}</span>
                <i data-c={l.profit! < 0 ? "loss" : "profit"} style={{ width: `${(Math.abs(l.profitShare!) / hi) * 100}%` }} /><span>{pc(l.profitShare, 0)}</span>
              </div>
            </li>
          );
        })}
      </ul>
      <ul className="dv-legend"><li><i style={{ background: "color-mix(in srgb, var(--m-soft) 50%, var(--m-surface))" }} />{es ? `Parte de ${fin ? "los ingresos" : "las ventas"}` : `Share of ${S}`}</li><li><i style={{ background: "var(--m-accent)" }} />{es ? "Parte del beneficio" : "Share of profit"}</li></ul>
      <p className="dv-note">{es ? "Beneficio de cada negocio según la empresa, antes de los gastos comunes que no reparte." : "Each business's profit as the company reports it, before shared costs it doesn't assign."}</p>
    </section>
  );
}

function BizSignals({ b, data, fin, es }: { b: Business; data: SegmentData; fin: boolean; es: boolean }) {
  if (!b.signals.length) return null;
  const list = (["bad", "watch", "good", "info"] as const).flatMap((t) => b.signals.filter((s) => s.tone === t));
  const nameOf = (id: string) => b.lines.find((l) => l.id === id)?.label ?? Object.values(data.axes).flatMap((a) => a?.members ?? []).find((m) => m.id === id)?.label ?? "";
  return (
    <section className="dv-card fa-signals">
      <header><h3>{es ? "Qué mirar en sus negocios" : "What to look at in its businesses"}</h3></header>
      <ul>
        {list.map((s) => (
          <li key={`${s.id}${s.line}`} className="fa-sig" data-tone={s.tone}>
            <Tone tone={s.tone} es={es} />
            <Tip name={bizSignalName(s, es)} text={bizSignalWhat(s, es)} es={es} />
            <strong>{bizSignalValue(s)}{isNum(s.before) && <small>{es ? "antes" : "was"} {bizSignalValue(s, s.before)}</small>}</strong>
            <p>{bizSignalText(s, nameOf(s.line), b, fin, es)}</p>
            <Chart data={chart(s.series, s.seriesUnit, s.seriesUnit === "money" ? "bar" : "line")} es={es} signed alert={s.id === "loss" || s.tone === "bad" || s.tone === "watch"} name={() => (s.id === "margin_down" || s.id === "margin_up" ? (es ? "Margen" : "Margin") : s.id === "loss" ? (es ? "Resultado" : "Result") : s.id === "falling" ? (es ? "Ventas" : "Sales") : es ? "Del total" : "Of the total")} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function KpiCard({ it, data, es }: { key?: string; it: KpiItem; data: KpiData; es: boolean }) {
  const name = it.kind === "mix" ? (es ? "Cantidad y precio" : "Volume and price") : it.chart && (it.kind !== "one" || it.chart.derived) ? chartName(it.chart, es) : kpiName(it.key!, data, es);
  const units = it.kind === "mix" && it.key ? kpiName(it.key, data, es) : "";
  const names: Record<string, string> = { guided: es ? "Previsto" : "Outlook", actual: es ? "Real" : "Actual", volume: units || (es ? "Cantidad" : "Volume"), price: units ? (es ? "Ingreso por cada uno" : "Revenue for each") : es ? "Precio" : "Price" };
  const bars = it.kind === "guidance" || it.kind === "mix" || (it.mode === "level" && it.chart?.type !== "line") || it.mode === "rate";
  const text = it.kind === "guidance" ? guidanceText(it, es) : it.kind === "mix" ? mixText(it, es) : kpiText(it, es);
  return (
    <li className="fa-sig" data-tone={it.tone}>
      <Tone tone={it.tone} es={es} />
      <Name name={name} text={it.kind === "mix" ? (es ? "Separa el crecimiento en dos: cuánto más vende y cuánto más cobra por cada unidad." : "It splits growth in two: how much more it sells and how much more it charges for each unit.") : it.kind === "guidance" ? (es ? "La empresa da cada trimestre su previsión de ingresos para el siguiente. Se toma el punto medio." : "Each quarter the company gives a revenue outlook for the next. The midpoint is used.") : kpiWhat(it.key ?? it.id, es)} es={es} />
      <strong>
        {it.kind === "guidance" ? sg(it.value!) : kpiValue(it.kind === "mix" ? Math.round(it.value! * 10) / 10 : it.value, it.unit)}
        <small>{it.kind === "guidance" ? (es ? "frente a lo previsto" : "against its outlook") : it.kind === "mix" ? (es ? "en un año" : "in a year") : isNum(it.before) ? `${es ? "antes" : "was"} ${kpiValue(it.before, it.unit)}` : ""}</small>
      </strong>
      <p>{it.stale ? (es ? `Último dato, de ${monthOf(it.stale, es)}: no aparece en los comunicados posteriores. ` : `Latest figure from ${monthOf(it.stale, es)}: it isn't in later releases. `) : ""}{text}</p>
      <Chart data={{ unit: "pct", kind: bars ? "bar" : "line", labels: it.labels, series: it.series }} es={es} signed alert={it.tone === "bad"} name={(id) => names[id] ?? ""} fmt={(v) => kpiValue(it.kind === "mix" && isNum(v) ? Math.round(v * 10) / 10 : v, it.unit)} />
    </li>
  );
}

/** Varias cifras del mismo gráfico: medicamentos, regiones, márgenes. */
function KpiGroup({ it, data, es }: { key?: string; it: KpiItem; data: KpiData; es: boolean }) {
  return (
    <li className="kp-group" data-tone={it.tone}>
      <div className="fa-sig" data-tone={it.tone}>
        <Tone tone={it.tone} es={es} />
        <Name name={chartName(it.chart!, es)} text={kpiWhat(it.id, es)} es={es} />
        {isNum(it.value) && <strong>{kpiValue(it.value, it.unit)}{isNum(it.before) && <small>{es ? "antes" : "was"} {kpiValue(it.before, it.unit)}</small>}</strong>}
        <p>{it.stale ? (es ? `Último dato, de ${monthOf(it.stale, es)}. ` : `Latest figure from ${monthOf(it.stale, es)}. `) : ""}{groupText(it, data, es)}</p>
      </div>
      <ul>
        {it.rows.map((r) => (
          <li key={r.id} data-old={(r.stale && !it.stale) || undefined}>
            <b>{shortName(r.key!, data, es)}</b>
            <Chart data={{ unit: "pct", kind: r.mode === "level" ? "bar" : "line", labels: r.labels, series: r.series }} es={es} height={26} bare name={() => shortName(r.key!, data, es)} fmt={(v) => kpiValue(v, r.unit)} />
            <strong>{kpiValue(r.value, r.unit)}</strong>
            <small data-tone={r.mode === "rate" ? undefined : r.tone === "good" ? "up" : r.tone === "bad" || r.tone === "watch" ? "down" : undefined}>{r.stale && !it.stale ? monthOf(r.stale, es) : kpiChange(r, es)}</small>
          </li>
        ))}
      </ul>
    </li>
  );
}

const pendingOf = (data: KpiData) => (data.releases.pending ?? 0) + (data.releases.error ?? 0);
function Kpis({ a, data, es }: { a: KpiAnalysis | null; data: KpiData; es: boolean }) {
  const pending = pendingOf(data);
  const source = (
    <p className="dv-note kp-source">
      {pending > 0 && (es ? `${pending === 1 ? "Queda 1 comunicado" : `Quedan ${pending} comunicados`} por leer: el histórico se irá completando. ` : `${pending} ${pending === 1 ? "release" : "releases"} still to be read: the history will fill in. `)}
      {data.note && `${es ? data.note.es : data.note.en} `}
      {es ? "Sacado de sus comunicados de resultados y comprobado con las cuentas de la SEC." : "Taken from its earnings releases and checked against its SEC accounts."}
      {data.latestRelease?.url && <> <a href={data.latestRelease.url} target="_blank" rel="noreferrer">{es ? "Ver el último comunicado" : "See the latest release"}</a></>}
    </p>
  );
  if (!a) return pending > 0 ? <section className="dv-card"><header><h3>{es ? "Las cifras que publica la empresa" : "The figures the company reports"}</h3><p>{es ? "Se están leyendo sus comunicados de resultados. Vuelve en unos minutos." : "Its earnings releases are being read. Check back in a few minutes."}</p></header></section> : null;
  const groups = a.items.filter((x) => x.kind === "group"), ones = a.items.filter((x) => x.kind !== "group");
  return (
    <section className="dv-card fa-signals">
      <header>
        <h3>{es ? "Las cifras que publica la propia empresa" : "The figures the company itself reports"}</h3>
        <p>
          {es ? `Trimestre cerrado en ${monthOf(a.date, es)}${a.from ? `, frente al de ${monthOf(a.from, es)}` : ""}.` : `Quarter ended ${monthOf(a.date, es)}${a.from ? `, against ${monthOf(a.from, es)}` : ""}.`}
          {a.good + a.watch > 0 && ` ${es ? [a.good && `${a.good} ${a.good === 1 ? "va" : "van"} bien`, a.watch && `${a.watch} ${a.good ? "" : a.watch === 1 ? "está " : "están "}a vigilar`].filter(Boolean).join(" y ") : [a.good && `${a.good} going well`, a.watch && `${a.watch} to watch`].filter(Boolean).join(" and ")}.`}
        </p>
      </header>
      {ones.length > 0 && <ul>{ones.map((x) => <KpiCard key={x.id} it={x} data={data} es={es} />)}</ul>}
      {groups.length > 0 && <ul className="kp-groups">{groups.map((x) => <KpiGroup key={x.id} it={x} data={data} es={es} />)}</ul>}
      {source}
    </section>
  );
}

export default function BusinessAnalysis({ ticker, segments, kpis, es, empty }: { ticker: string; segments: SegmentData | null; kpis: KpiData | null; es: boolean; empty: ReactNode }) {
  const [lens, setLens] = useState<BizLens>("ttm"), [axis, setAxis] = useState<AxisKey | undefined>();
  useEffect(() => setAxis(undefined), [ticker]);
  const b = useMemo(() => analyzeBusiness(segments, { axis, lens }), [segments, axis, lens]);
  const sector = classificationOf(ticker)?.sector ?? "", fin = /financ|real estate/i.test(sector);
  const k = useMemo(() => analyzeKpis(kpis), [kpis]);
  // Sin tarjeta de beneficio queda un hueco a la derecha: ahí van las señales si son pocas
  const beside = !!b && b.lines.filter((l) => l.profitShare !== null).length < 2 && b.signals.length <= 2;
  if (!b && !k && !(kpis && pendingOf(kpis))) return <>{empty}</>;
  return (
    <div className="dv fa" id="business-analysis">
      {b && <>
        <Hero b={b} fin={fin} es={es} onLens={setLens} />
        <div className="fa-two">
          <Race b={b} fin={fin} es={es} onAxis={setAxis} />
          <div className="kp-stack"><Bridge b={b} fin={fin} es={es} /><Money b={b} fin={fin} es={es} />{beside && <BizSignals b={b} data={segments!} fin={fin} es={es} />}</div>
        </div>
        {!beside && <BizSignals b={b} data={segments!} fin={fin} es={es} />}
      </>}
      {kpis && <Kpis a={k} data={kpis} es={es} />}
    </div>
  );
}
