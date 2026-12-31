import React, { useEffect, useState } from "react";
import { ArrowUpRight, ChevronDown, ShieldAlert, Users } from "lucide-react";
import type { DipRow } from "../../worker/dipCore";
import type { ScreenDip, ScreenRow } from "../../utils/screener";
import DipScoreWhy, { DIP_PARTS, SIGNALS, dipColor } from "../DipScoreWhy";
import { CompanyLogo } from "../HoldingsTable";
import { SortSelect, StockRow } from "../mobile/Lists";
import Sheet from "../mobile/Sheet";
import { Growth, noteSentence } from "../dip/growthText";
import { num, quarterNote, type MapRow } from "../dip/mapMetrics";
import { profileOf, profileSentence } from "../dip/profileText";
import Th from "./Th";

// Stock Screener con el botón Dip puesto: por qué está en dip cada empresa y qué nota tiene. El cálculo está en
// src/worker/dipCore.ts y las reglas, en AGENTS.md §14. Estilos dt-* en dcf.css.

/** Las 300 mayores traen además su PER de cinco años, para la línea de la tabla. */
export type FullDip = ScreenDip & Partial<Pick<DipRow, "peSpark">>;
type MV = DipRow["pe"];

const HOW: Record<"ES" | "EN", [string, string][]> = {
  ES: [
    ["Qué es un dip", "Una acción que ha caído al menos un 10 % desde su máximo de 52 semanas y tendría que subir un 10 % o más para volver a los múltiplos a los que suele cotizar, con dos múltiplos o más que lo confirmen."],
    ["Precio · 45 %", "Frente a su propia historia (60 %): el precio que tendría a la mediana de 5 años de cada múltiplo (PER, P/FCF, EV/EBITDA, P/Ventas; P/VC en financieras) y, de todos, el del medio. Suma hasta un descuento del 26 %: más allá no es mejor oportunidad, es más riesgo. Frente a su sector (40 %): la nota de valoración de la app."],
    ["Salud del negocio · 35 %", "El mismo score de salud que ves en el resto de la app: calidad, estabilidad y crecimiento comparados con las empresas de su sector, con el freno por deuda."],
    ["Expectativas · 20 %", "DCF inverso: qué crecimiento anual descuenta el precio (10 años, descuento del 9 %, 2,5 % a perpetuidad) sobre el flujo libre menos la remuneración en acciones, frente al que ha tenido la empresa. Si el margen está muy por encima de lo normal, se parte de un beneficio rebajado."],
    ["Crecimientos sin porcentaje", "Si hace un año la empresa perdía dinero o ganó mucho menos de lo normal en ella, el porcentaje engaña (pasar de −2 a 1 $ por acción daría +150 %). En su lugar se dice qué ha pasado, y en el mapa va en una columna aparte. Un asterisco avisa de que el beneficio sube más del doble con las ventas creciendo menos de un 20 %: puede haber una partida puntual."],
    ["Riesgo de trampa · resta hasta 45", "Ocho señales: ventas cayendo, beneficio cayendo, beneficio en máximos, PER menor que 9, caída sin freno, negocio cíclico, poca caja y descuento extremo. Una resta 8 puntos; dos, 20; tres, 35; cuatro o más, 45."],
    ["Grupos según sus cuentas", "Cada empresa está en uno solo, con las mismas reglas que el titular de Finanzas: si vende más que hace un año y si se queda con más, lo mismo o menos de cada venta. El grupo describe el negocio, no el precio, y no cambia el Dip Score."],
    ["Cómo se ha comprobado", "Con las empresas que estaban en el S&P 500 en cada trimestre de 2019 a 2025, usando solo lo que se sabía entonces. En los dips con nota menor que 35, el beneficio operativo se hundió más de un 30 % al año siguiente en 41 de cada 100; con 65 o más, en 19. La nota separa los dips sanos de los frágiles; no predice cuál subirá más."],
  ],
  EN: [
    ["What counts as a dip", "A stock at least 10% below its 52-week high that would need to rise 10% or more to return to the multiples it usually trades at, with two or more multiples confirming it."],
    ["Price · 45%", "Versus its own history (60%): the price it would have at the 5-year median of each multiple (P/E, P/FCF, EV/EBITDA, P/S; P/B for financials), taking the middle one. It adds points up to a 26% discount: beyond that it's not a better opportunity, it's more risk. Versus its sector (40%): the app's valuation score."],
    ["Business health · 35%", "The same health score you see across the app: quality, stability and growth compared with companies in its sector, with the debt brake."],
    ["Expectations · 20%", "Reverse DCF: the annual growth the price implies (10 years, 9% discount rate, 2.5% terminal) on free cash flow minus stock comp, versus the company's track record. If margins are far above normal, it starts from reduced earnings."],
    ["Growth without a percentage", "If a year ago the company was losing money or earned far less than usual, the percentage misleads (going from −$2 to $1 per share would show +150%). Instead, you see what happened, and on the map it sits in a separate column. An asterisk warns that earnings more than doubled while sales grew under 20%: there may be a one-off item."],
    ["Trap risk · subtracts up to 45", "Eight signals: falling sales, falling earnings, peak earnings, P/E under 9, still falling, cyclical business, low cash conversion and extreme discount. One subtracts 8 points; two, 20; three, 35; four or more, 45."],
    ["Groups by their accounts", "Each company is in just one, using the same rules as the headline in Financials: whether it sells more than a year ago and whether it keeps more, the same or less of each sale. The group describes the business, not the price, and doesn't change the Dip Score."],
    ["How it was tested", "With the companies in the S&P 500 at each quarter from 2019 to 2025, using only what was known then. In dips scoring under 35, operating income fell more than 30% the following year in 41 out of 100; at 65 or more, in 19. The score separates healthy dips from fragile ones; it doesn't predict which will rise most."],
  ],
};
const TYPE: Record<DipRow["type"], [string, string, "note" | "trap"] | null> = {
  compression: ["Compresión de múltiplo", "Multiple compression", "note"],
  historic: ["Descuento histórico", "Historic discount", "note"],
  sector: ["Castigo sectorial", "Sector selloff", "note"],
  earnings_drop: ["Caída por resultados", "Earnings-driven drop", "trap"],
  none: null,
};
const SORTS: { id: string; es: string; en: string }[] = [
  { id: "dip", es: "Dip Score", en: "Dip Score" },
  { id: "disc", es: "Descuento", en: "Discount" },
  { id: "high", es: "Caída desde máximos", en: "Drop from high" },
  { id: "gap", es: "Se le exige menos", en: "Lowest expectations" },
  { id: "cap", es: "Capitalización", en: "Market cap" },
];
const pct = (v: number | null | undefined, d = 0) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const t = Math.abs(v * 100).toFixed(d);
  return `${Number(t) === 0 ? "" : v > 0 ? "+" : "−"}${t}%`;
};
const fx = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(d));
const tone = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "up" : "down");

interface Props {
  /** Ya filtradas y en orden. */
  list: ScreenRow[];
  dipOf: Map<string, FullDip>;
  sort: { id: string; dir: 1 | -1 };
  onSort: (id: string) => void;
  asOf: string | null;
  es: boolean;
  light: boolean;
  phone: boolean;
  onOpenTicker: (t: string, sub?: "valuation") => void;
}

export default function DipTable({ list, dipOf, sort, onSort, asOf, es, light, phone, onOpenTicker }: Props) {
  const [how, setHow] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(30);
  useEffect(() => setLimit(30), [sort]);
  const L = es ? "ES" : "EN";
  const rows = list.flatMap((r) => { const d = dipOf.get(r.t); return d ? [{ r, d }] : []; });
  const picked = phone && open ? rows.find((x) => x.r.t === open) : undefined;
  const mins = asOf ? Math.max(0, Math.round((Date.now() - Date.parse(asOf)) / 60000)) : null;
  const tag = (d: FullDip) => { const t = TYPE[d.type]; return t && <span className="dt-sig" data-k={t[2]}>{es ? t[0] : t[1]}</span>; };

  return (
    <section className="dt" aria-label={es ? "Por qué están en dip" : "Why they are in a dip"}>
      <header className="dt-head">
        <div>
          <h3>{es ? "Por qué están en dip" : "Why they are in a dip"}</h3>
          <p>{es ? "Están un 10 % o más bajo su máximo del último año y baratas frente a sus múltiplos de siempre. Pulsa una para ver de dónde sale su nota." : "They are 10% or more below their one-year high and cheap against their usual multiples. Select one to see where its score comes from."}</p>
        </div>
        <button type="button" className="sc-ghost" aria-expanded={how} onClick={() => setHow((v) => !v)}>{es ? "Cómo se calcula" : "How it works"}<ChevronDown size={15} strokeWidth={2.2} /></button>
      </header>
      {how && <dl className="dt-how">{HOW[L].map(([h, b]) => <div key={h}><dt>{h}</dt><dd>{b}</dd></div>)}</dl>}

      {phone ? (
        <>
          <div className="dt-sort"><SortSelect value={sort.id} onChange={onSort} label={es ? "Ordenar" : "Sort"} options={[...(SORTS.some((s) => s.id === sort.id) ? [] : [{ id: sort.id, label: es ? "Otro orden" : "Other order" }]), ...SORTS.map((s) => ({ id: s.id, label: es ? s.es : s.en }))]} /></div>
          <div className="mr-list">
            {rows.slice(0, limit).map(({ r, d }) => (
              <StockRow
                key={r.t}
                logo={<CompanyLogo ticker={r.t} name={r.name} size="md" />}
                title={r.t} badge={tag(d)}
                sub={`${pct(d.disc)} ${es ? "vs. lo habitual" : "vs. usual"} · ${es ? "PER" : "P/E"} ${fx(d.pe.v)}`}
                value={<span style={{ color: dipColor(d.score, light) }}>{d.score}</span>}
                valueSub={d.penalty ? `${es ? "riesgo" : "risk"} −${d.penalty}` : undefined}
                onClick={() => setOpen(r.t)}
              />
            ))}
          </div>
          {picked && (
            <Sheet onClose={() => setOpen(null)} label={picked.r.t} title={<span className="dt-title"><CompanyLogo ticker={picked.r.t} name={picked.r.name} size="md" />{picked.r.t}<span style={{ color: dipColor(picked.d.score, light) }}>{picked.d.score}</span></span>}>
              <Why d={picked.d} es={es} light={light} />
              <button type="button" className="ms-cta" onClick={() => { onOpenTicker(picked.r.t, "valuation"); setOpen(null); }}>{es ? "Ver su valoración" : "See its valuation"}</button>
            </Sheet>
          )}
        </>
      ) : (
        <div className="sc-card sc-scroll">
          <table id="dip-table">
            <thead>
              <tr>
                <Th id="name" sort={sort} onSort={onSort}>{es ? "Empresa" : "Company"}</Th>
                <Th id="dip" sort={sort} onSort={onSort}>Dip Score</Th>
                <Th id="disc" sort={sort} onSort={onSort} num title={es ? "Precio frente al que tendría a los múltiplos a los que suele cotizar (mediana de 5 años). No es un objetivo: cuando el descuento pasaba del 33 %, solo 9 de cada 100 estaban en ese precio un año después." : "Price against where it would be at the multiples it usually trades at (5-year median). Not a target: when the discount exceeded 33%, only 9 out of 100 were at that price a year later."}>{es ? "Vs. habitual" : "Vs. usual"}</Th>
                <th scope="col" className="dt-wide">{es ? "PER, 5 años" : "P/E, 5 years"}</th>
                <Th id="epsQ" sort={sort} onSort={onSort} num title={es ? "Último trimestre frente al de hace un año: beneficio por acción y, debajo, ventas" : "Latest quarter against a year ago: earnings per share and, below, sales"}>{es ? "BPA / ventas" : "EPS / sales"}</Th>
                <Th id="high" sort={sort} onSort={onSort} num className="dt-high" title={es ? "Lo que ha caído desde su máximo de 52 semanas y, debajo, el cambio en tres meses" : "Drop from its 52-week high and, below, the change over three months"}>{es ? "Máx. / 3 meses" : "High / 3M"}</Th>
                <Th id="gap" sort={sort} onSort={onSort} num className="dt-mid" title={es ? "Crecimiento anual que descuenta el precio (DCF inverso) y, debajo, el que ha tenido" : "Annual growth the price implies (reverse DCF) and, below, what it has delivered"}>{es ? "Pide / logrado" : "Implied / actual"}</Th>
                <th scope="col">{es ? "Señales" : "Signals"}</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map(({ r, d }) => {
                const on = open === r.t;
                return (
                  <React.Fragment key={r.t}>
                    <tr onClick={() => setOpen(on ? null : r.t)} data-open={on || undefined}>
                      <th scope="row"><button type="button" className="sc-who" aria-expanded={on} onClick={(e) => { e.stopPropagation(); setOpen(on ? null : r.t); }}><CompanyLogo ticker={r.t} name={r.name} size="sm" /><span><b>{r.t}</b><small>{r.name}</small>{tag(d)}</span></button></th>
                      <td><Score d={d} es={es} light={light} /></td>
                      <td className="sc-num"><b data-tone={d.disc ? (d.disc < 0 ? "up" : "down") : undefined}>{pct(d.disc)}</b>{d.fairPrice !== null && <small>{es ? "habitual" : "usual"} ${d.fairPrice.toFixed(0)}</small>}</td>
                      <td className="dt-wide"><span className="dt-pe"><Spark s={d.peSpark ?? []} med={d.pe.med5} light={light} /><small>{fx(d.pe.v)}<br />med. {fx(d.pe.med5)}</small></span></td>
                      <td className="sc-num"><Growth v={num(d.f.epsQYoY) ?? num(d.f.niQYoY)} note={quarterNote(d as unknown as MapRow)} es={es} light={light} format={pct} /><small>{pct(num(d.f.revQYoY))}</small></td>
                      <td className="sc-num dt-high"><b>{pct(d.live.dd52)}</b><small data-tone={tone(d.live.m3)}>{pct(d.live.m3)}</small></td>
                      <td className="sc-num dt-mid"><b>{pct(d.impliedG)}</b><small>{pct(d.histG)}</small></td>
                      <td><span className="dt-end"><Signals d={d} max={2} es={es} /><ChevronDown size={16} strokeWidth={2.2} aria-hidden="true" /></span></td>
                    </tr>
                    {on && (
                      <tr className="dt-open">
                        <td colSpan={8}>
                          <Why d={d} es={es} light={light} />
                          <button type="button" className="sc-ghost" onClick={() => onOpenTicker(r.t, "valuation")}>{es ? `Ver la valoración de ${r.t}` : `See ${r.t}'s valuation`}<ArrowUpRight size={15} strokeWidth={2.2} /></button>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > limit && <button type="button" className="sc-ghost sc-more" onClick={() => setLimit((n) => n + 30)}>{es ? `Ver ${Math.min(30, rows.length - limit)} más` : `Show ${Math.min(30, rows.length - limit)} more`}</button>}
      <p className="sc-foot">{mins !== null && (es ? `Precios de hace ${mins} min. ` : `Prices from ${mins} min ago. `)}{es ? "Es un cribado con datos de la SEC y Yahoo, no una recomendación de inversión." : "A screen built on SEC and Yahoo data, not investment advice."}</p>
    </section>
  );
}

/** La nota y, debajo, sus tres partes (precio, salud y expectativas) y lo que resta el riesgo de trampa. */
function Score({ d, es, light }: { d: FullDip; es: boolean; light: boolean }) {
  const tip = [...DIP_PARTS.map((p) => `${es ? p.es : p.en} (${p.w}${es ? " %" : "%"}): ${d.comps[p.k] ?? "—"}`), `${es ? "Riesgo de trampa" : "Trap risk"}: ${d.penalty ? `−${d.penalty}` : 0}`].join("\n");
  return (
    <span className="dt-score" title={tip}>
      <b style={{ color: dipColor(d.score, light) }}>{d.score}</b>
      <span>
        {DIP_PARTS.map(({ k }) => { const v = d.comps[k]; return <i key={k}><i style={{ width: `${v ?? 50}%`, background: typeof v === "number" ? dipColor(v, light) : undefined }} /></i>; })}
        {!!d.penalty && <em style={{ color: dipColor(0, light) }}>−{d.penalty}</em>}
      </span>
    </span>
  );
}

function Signals({ d, max, es }: { d: FullDip; max: number; es: boolean }) {
  const all = [...d.flags, ...(d.positives ?? []), ...(d.notes ?? [])].filter((k) => SIGNALS[k]);
  return (
    <span className="dt-sigs">
      {all.slice(0, max).map((k) => {
        const s = SIGNALS[k], smart = k === "smart_money";
        const who = smart ? `\n${d.smart.map((x) => `${x.name} (${x.act === "new" ? (es ? "nueva" : "new") : x.act})`).join("\n")}` : "";
        return <span key={k} className="dt-sig" data-k={s.kind} title={(es ? s.tipES : s.tipEN) + who}>{smart && <Users size={11} />}{s.kind === "trap" && <ShieldAlert size={11} />}{es ? s.ES : s.EN}{smart && d.smart.length > 1 ? ` ×${d.smart.length}` : ""}</span>;
      })}
      {all.length > max && <em>+{all.length - max}</em>}
    </span>
  );
}

/** Todo lo que hay detrás de una nota: las partes, las señales, qué le pasa al negocio y sus cifras. */
function Why({ d, es, light }: { d: FullDip; es: boolean; light: boolean }) {
  const f = d.f as Record<string, number | undefined>, q = quarterNote(d as unknown as MapRow);
  const p1 = (v?: number) => (v === undefined ? "—" : `${(v * 100).toFixed(1)}%`);
  const mv = (label: string, x: MV, isPct = false): [string, React.ReactNode] => {
    const s = (v: number | null) => (v === null ? "—" : isPct ? `${v.toFixed(2)}%` : v.toFixed(1));
    return [label, <>{s(x.v)} <small>{es ? "suele" : "usually"} {s(x.med5)}</small></>];
  };
  const blocks: [string, [string, React.ReactNode][]][] = [
    [es ? "Múltiplos, hoy y su mediana de 5 años" : "Multiples, now and 5-year median", [
      mv(es ? "PER" : "P/E", d.pe),
      ...(d.fin ? [] : [mv("P/FCF", d.pfcf), mv("EV/EBITDA", d.ev)]),
      mv(es ? "Precio / ventas" : "Price / sales", d.ps),
      ...(d.fin ? [mv(es ? "Precio / valor contable" : "Price / book", d.pb)] : []),
      ...(d.dy.v !== null ? [mv(es ? "Dividendo" : "Dividend yield", d.dy, true)] : []),
    ]],
    [es ? "Negocio" : "Business", [
      [es ? "BPA, 12 meses" : "EPS, 12 months", <Growth v={f.epsTtmYoY} note={d.g?.epsTtm} es={es} light={light} format={pct} />],
      [es ? "BPA al año, 3 y 5 años" : "EPS a year, 3 and 5 years", `${pct(f.epsCagr3)} / ${pct(f.epsCagr5)}`],
      [es ? "Ventas al año, 3 y 5 años" : "Sales a year, 3 and 5 years", `${pct(f.revCagr3)} / ${pct(f.revCagr5)}`],
      [es ? "Trimestres con BPA al alza" : "Quarters with EPS up", f.epsN8 ? `${f.epsUp8} ${es ? "de" : "of"} ${f.epsN8}` : "—"],
      [es ? "Margen operativo" : "Operating margin", <>{p1(f.opMargin)} <small>{es ? "hace 3 años" : "3 years ago"} {p1(f.opMargin3y)}</small></>],
    ]],
    [es ? "Caja, balance y precio" : "Cash, balance sheet and price", [
      ...(d.fin
        ? [["ROE", p1(f.roe)] as [string, React.ReactNode]]
        : [[es ? "Beneficio que llega a caja" : "Earnings turned into cash", f.fcfConv !== undefined ? `${(f.fcfConv * 100).toFixed(0)}%` : "—"], [es ? "Deuda neta / EBITDA" : "Net debt / EBITDA", f.ndEbitda === undefined || f.ndEbitda === null ? "—" : `${fx(f.ndEbitda)}×`]] as [string, React.ReactNode][]),
      [es ? "Frente a su media de 200 sesiones" : "Against its 200-day average", <span data-tone={tone(d.live.ma200)}>{pct(d.live.ma200, 1)}</span>],
      ["RSI", fx(d.live.rsi, 0)],
      [es ? "3 meses, frente a su sector" : "3 months, against its sector", <span data-tone={tone(d.relSector3m)}>{pct(d.relSector3m, 1)}</span>],
    ]],
  ];
  return (
    <div className="dt-why">
      <DipScoreWhy r={d} language={es ? "ES" : "EN"} light={light} />
      <Signals d={d} max={20} es={es} />
      <div className="dt-lines">
        {d.profile && <p><b>{profileOf(d.profile.id)?.name[es ? 0 : 1]}.</b> {profileSentence(d.profile, es)}</p>}
        {q && <p><b>{num(f.epsQYoY) !== undefined ? (es ? "BPA del trimestre" : "Quarterly EPS") : es ? "Beneficio del trimestre" : "Quarterly net income"}.</b> {noteSentence(q, es, num(f.epsQYoY) ?? num(f.niQYoY), f.revQYoY)}</p>}
        {d.g?.epsTtm && <p><b>{es ? "BPA de 12 meses" : "12-month EPS"}.</b> {noteSentence(d.g.epsTtm, es, f.epsTtmYoY, f.revTtmYoY)}</p>}
      </div>
      <div className="dt-facts">
        {blocks.map(([h, items]) => <div key={h}><h5>{h}</h5><dl>{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></div>)}
      </div>
    </div>
  );
}

/** PER mes a mes en cinco años, con su mediana a rayas. */
function Spark({ s, med, light }: { s: (number | null)[]; med: number | null; light: boolean }) {
  const vals = s.filter((v): v is number => typeof v === "number");
  if (vals.length < 6) return <span className="sc-none">—</span>;
  const W = 68, H = 32;
  // Escala sin los picos de los años con BPA casi nulo (PER de 200+), que aplastarían la línea
  const sorted = [...vals].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
  const lo = Math.min(q(0.03), med ?? Infinity), hi = Math.max(Math.min(q(0.95) * 1.05, med ? med * 2.2 : Infinity), med ?? -Infinity, vals[vals.length - 1] * 1.05);
  const span = hi - lo || 1;
  const x = (i: number) => (i / (s.length - 1)) * W;
  const y = (v: number) => H - 3 - ((Math.max(lo, Math.min(hi, v)) - lo) / span) * (H - 6);
  let d = "";
  s.forEach((v, i) => {
    if (typeof v !== "number") return;
    d += `${d && typeof s[i - 1] === "number" ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  const lastI = s.length - 1 - [...s].reverse().findIndex((v) => typeof v === "number");
  const last = s[lastI] as number;
  const below = med !== null && last < med;
  return (
    <svg width={W} height={H} className="block">
      {med !== null && <line x1={0} x2={W} y1={y(med)} y2={y(med)} stroke={light ? "#a8a294" : "#64748b"} strokeDasharray="3 3" strokeWidth={1} />}
      <path d={d} fill="none" stroke={light ? "#0f766e" : "#34d399"} strokeWidth={1.5} />
      <circle cx={x(lastI)} cy={y(last)} r={3} fill={below ? "#10b981" : "#f43f5e"} stroke={light ? "#fff" : "#0b0d13"} strokeWidth={1} />
    </svg>
  );
}
