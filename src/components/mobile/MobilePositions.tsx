import React, { useMemo, useState } from "react";
import { ArrowUpRight, BrainCircuit, ChevronRight, Pencil } from "lucide-react";
import type { Position } from "../../types";
import { CompanyLogo, activityBadge, getDividendPerShare, getSectorSpanish, getTickerSector } from "../HoldingsTable";
import { getAnalystData } from "../../utils/analystData";
import { typeLabel } from "../../utils/i18nLabels";
import { FV_RANGES, type DcfScenario, type FvRange } from "../../utils/holdingsValuation";
import { Chips, GroupToggle, ScoreRing, SortSelect, StockRow, money, pct, toneOf, type Lang } from "./Lists";
import Sheet from "./Sheet";

// Posiciones en el teléfono: una lista con una cifra a la vez (se elige con las fichas) y el detalle en una
// hoja al tocar la fila. Sustituye a las tarjetas y a la tabla, que siguen en tableta y ordenador.

export type PositionsMode = "basis" | "valuation" | "health" | "financials";
type BasisView = "day" | "total" | "weight" | "dividend" | "13f";
type ValueView = "target" | "dcf" | "fair" | "multiples" | "ma";
type SortKey = "value" | "metric" | "name";
type Valued = Record<string, { dcf: number | null; fv: number | null; fvMultiple?: number | null } | undefined>;

interface Props {
  positions: Position[];
  mode: PositionsMode;
  language: Lang;
  scored: Map<string, any>;
  valuation: Valued;
  valLoading: boolean;
  multiplesOf: (p: Position) => { pe: number | null; fwdPe: number | null; peg: number | null };
  dcfScenario: DcfScenario;
  onDcfScenario: (s: DcfScenario) => void;
  fvRange: FvRange;
  onFvRange: (r: FvRange) => void;
  activityOf?: (ticker: string) => string | undefined;
  onOpen: (ticker: string) => void;
  onAIReport?: () => void;
  onEdit?: () => void;
}

const T = {
  day: ["Hoy", "Today"], total: ["Ganancia", "Return"], weight: ["Peso", "Weight"], dividend: ["Dividendo", "Dividend"],
} as const;
const upside = (v: number | null | undefined, price: number) => (typeof v === "number" && v > 0 && price > 0 ? (v / price - 1) * 100 : null);
const num = (v: number | null | undefined, d = 1) => (typeof v === "number" && v > 0 ? v.toFixed(d) : "—");
const shares = (n: number, es: boolean) => `${n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : 3 })} ${es ? "acc." : "sh"}`;

export default function MobilePositions(p: Props) {
  const es = p.language === "ES";
  const has13f = !!p.activityOf;
  const [picked, setBasis] = useState<BasisView | null>(null);
  const basis: BasisView = picked ?? (has13f ? "13f" : "day");
  const [val, setVal] = useState<ValueView>("target");
  const [sort, setSort] = useState<SortKey>("value");
  const [grouped, setGrouped] = useState(() => {
    try { return localStorage.getItem("investiando_m_group") === "1"; } catch { return false; }
  });
  const v = (t: string) => p.valuation[t.toUpperCase()];

  // Cifra de la ficha elegida: la que se ve en la píldora y por la que se puede ordenar
  const metric = (x: Position): number | null => {
    if (x.isCash) return null;
    if (p.mode === "health") return p.scored.get(x.ticker.toUpperCase())?.scores?.balanced ?? null;
    if (p.mode === "valuation") {
      if (val === "target") return upside(getAnalystData(x).avgTarget, x.price);
      if (val === "dcf") return upside(v(x.ticker)?.dcf, x.price);
      if (val === "fair") return upside(v(x.ticker)?.fv, x.price);
      if (val === "ma") return x.twoHundredDayAverage ? (x.price / x.twoHundredDayAverage - 1) * 100 : null;
      const pe = p.multiplesOf(x).pe;
      return pe && pe > 0 ? pe : null;
    }
    if (basis === "day") return x.chgPct;
    if (basis === "total") return x.returnPct;
    if (basis === "dividend") return (getDividendPerShare(x) ?? 0) * x.shares;
    return x.weight;
  };

  const list = useMemo(() => {
    const stocks = p.positions.filter((x) => !x.isCash);
    stocks.sort((a, b) =>
      sort === "name" ? a.ticker.localeCompare(b.ticker) : sort === "metric" ? (metric(b) ?? -Infinity) - (metric(a) ?? -Infinity) : b.mktValue - a.mktValue
    );
    return stocks;
  }, [p.positions, p.scored, p.valuation, p.mode, basis, val, sort]);
  const cash = p.positions.filter((x) => x.isCash && x.mktValue > 0);

  const row = (x: Position, i: number) => {
    const k = `${x.ticker}-${x.isMargin ? "m" : ""}-${i}`;
    const m = metric(x);
    const common = {
      logo: <CompanyLogo ticker={x.ticker} name={x.name} isCash={x.isCash} size="lg" />,
      title: x.ticker,
      badge: x.isMargin ? <i className="mr-tag" data-tone="warn">{es ? "Margen" : "Margin"}</i> : undefined,
      onClick: () => p.onOpen(x.ticker),
    };
    if (p.mode === "health") {
      const r = p.scored.get(x.ticker.toUpperCase());
      const f = r?.factors ?? {};
      const four: [string, number | null][] = [
        [es ? "Crec" : "Gro", f.growth], [es ? "Cal" : "Qua", f.quality], [es ? "Est" : "Sta", f.stability], ["Val", f.valuation],
      ];
      return (
        <button key={k} type="button" className="mr-row" onClick={common.onClick}>
          <span className="mr-logo">{common.logo}</span>
          <span className="mr-main">
            <span className="mr-title"><b>{x.ticker}</b><i className="mr-type">{typeLabel(r?.type, p.language)}</i></span>
            <span className="mr-factors">
              {four.map(([l, s]) => (
                <span key={l} data-tone={typeof s !== "number" ? "flat" : s >= 65 ? "up" : s >= 45 ? "mid" : "down"}>
                  <i style={{ transform: `scaleX(${(typeof s === "number" ? s : 0) / 100})` }} />
                  {l} {typeof s === "number" ? Math.round(s) : "—"}
                </span>
              ))}
            </span>
          </span>
          <ScoreRing score={m} />
        </button>
      );
    }
    if (p.mode === "valuation") {
      const d = getAnalystData(x);
      const mu = p.multiplesOf(x);
      const waiting = p.valLoading && !v(x.ticker);
      const target = val === "target" ? d.avgTarget : val === "dcf" ? v(x.ticker)?.dcf : val === "fair" ? v(x.ticker)?.fv : val === "ma" ? x.twoHundredDayAverage : null;
      if (val === "multiples")
        return <StockRow key={k} {...common} sub={`${es ? "PER previsto" : "Fwd P/E"} ${num(mu.fwdPe)} · PEG ${num(mu.peg, 2)}`} value={num(mu.pe)} valueSub={es ? "PER" : "P/E"} />;
      return (
        <StockRow
          key={k} {...common}
          sub={`${es ? "Precio" : "Price"} ${money(x.price, { cents: true })}`}
          value={target ? money(target, { cents: target < 1000 }) : waiting && (val === "dcf" || val === "fair") ? "…" : "—"}
          pill={pct(m, 1)} tone={toneOf(m)}
        />
      );
    }
    const act = basis === "13f" ? activityBadge(p.activityOf?.(x.ticker), p.language) : null;
    return (
      <StockRow
        key={k} {...common}
        sub={`${shares(x.shares, es)} · ${money(x.price, { cents: true })}`}
        value={basis === "dividend" ? money((getDividendPerShare(x) ?? 0) * x.shares, { cents: true }) : money(x.mktValue, { cents: x.mktValue < 100 })}
        pill={
          basis === "13f" ? act?.label ?? "—"
          : basis === "weight" ? `${x.weight.toFixed(1)}%`
          : basis === "dividend" ? `${(((getDividendPerShare(x) ?? 0) / (x.price || 1)) * 100).toFixed(2)}%`
          : <>{money(basis === "day" ? x.dailyPnL : x.returnAmt, { sign: true, cents: false })}<em>{pct(basis === "day" ? x.chgPct : x.returnPct, 1)}</em></>
        }
        tone={basis === "13f" ? (/^▲|New|Nueva/.test(act?.label ?? "") ? "up" : /^▼/.test(act?.label ?? "") ? "down" : "flat") : basis === "weight" || basis === "dividend" ? "flat" : toneOf(m)}
      />
    );
  };

  const groups: [string, Position[]][] = grouped
    ? [...list.reduce((a, x) => {
        const s = getTickerSector(x.ticker, false);
        return a.set(s, [...(a.get(s) ?? []), x]);
      }, new Map<string, Position[]>())].sort((a, b) => b[1].reduce((s, x) => s + x.mktValue, 0) - a[1].reduce((s, x) => s + x.mktValue, 0))
    : [["", list]];

  return (
    <section id="mobile-positions" className="mp" aria-label={es ? "Posiciones" : "Holdings"}>
      {p.mode === "basis" && (
        <Chips
          label={es ? "Cifra que se muestra" : "Figure shown"} value={basis} onChange={setBasis}
          options={[
            ...(has13f ? [{ id: "13f" as const, label: es ? "Cambio 13F" : "13F change" }] : []),
            ...(["day", "total", "weight", "dividend"] as const).map((id) => ({ id: id as BasisView, label: T[id][es ? 0 : 1] })),
          ]}
        />
      )}
      {p.mode === "valuation" && (
        <>
          <Chips
            label={es ? "Método de valoración" : "Valuation method"} value={val} onChange={setVal}
            options={[
              { id: "target", label: es ? "Analistas" : "Analysts" }, { id: "dcf", label: "DCF" }, { id: "fair", label: es ? "Valor razonable" : "Fair value" },
              { id: "multiples", label: es ? "Múltiplos" : "Multiples" }, { id: "ma", label: es ? "Media 200" : "200-day" },
            ]}
          />
          <p className="mp-note">
            {val === "target" ? (es ? "Objetivo medio de los analistas y potencial frente al precio." : "Average analyst target and upside from the current price.")
              : val === "dcf" ? (es ? "Valor por acción por flujos de caja descontados." : "Discounted cash flow value per share.")
              : val === "fair" ? (es ? "BPA de 12 meses × PER mediano del periodo." : "TTM EPS × median P/E of the period.")
              : val === "multiples" ? (es ? "Precio entre beneficios de los últimos 12 meses." : "Price to trailing 12-month earnings.")
              : (es ? "Media de 200 sesiones y distancia del precio." : "200-day average and distance to price.")}
          </p>
          {val === "dcf" && (
            <div data-toggle className="mp-seg">
              {(["bear", "base", "bull"] as DcfScenario[]).map((s) => (
                <button key={s} type="button" aria-pressed={p.dcfScenario === s} onClick={() => p.onDcfScenario(s)}>
                  {s === "bear" ? (es ? "Bajista" : "Bear") : s === "base" ? "Base" : es ? "Alcista" : "Bull"}
                </button>
              ))}
            </div>
          )}
          {val === "fair" && (
            <div data-toggle className="mp-seg">
              {FV_RANGES.map((r) => (
                <button key={r} type="button" aria-pressed={p.fvRange === r} onClick={() => p.onFvRange(r)}>{r === "ALL" ? (es ? "Todo" : "All") : r}</button>
              ))}
            </div>
          )}
        </>
      )}

      <div className="mp-bar">
        <span>{list.length} {es ? (list.length === 1 ? "posición" : "posiciones") : list.length === 1 ? "holding" : "holdings"}</span>
        <GroupToggle
          on={grouped} label={es ? "Sectores" : "Sectors"}
          onChange={(g) => {
            setGrouped(g);
            try { localStorage.setItem("investiando_m_group", g ? "1" : "0"); } catch {}
          }}
        />
        <SortSelect
          label={es ? "Ordenar" : "Sort"} value={sort} onChange={setSort}
          options={[
            { id: "value", label: es ? "Por valor" : "By value" },
            { id: "metric", label: es ? "Por la cifra elegida" : "By shown figure" },
            { id: "name", label: es ? "Por nombre" : "By name" },
          ]}
        />
      </div>

      {groups.map(([s, ps]) => (
        <React.Fragment key={s || "all"}>
          {s && (
            <div className="mp-group">
              <span>{es ? getSectorSpanish(s) : s}</span>
              <span>{money(ps.reduce((a, x) => a + x.mktValue, 0))} · {ps.reduce((a, x) => a + x.weight, 0).toFixed(1)}%</span>
            </div>
          )}
          <div className="mr-list">{ps.map(row)}</div>
        </React.Fragment>
      ))}
      {cash.length > 0 && p.mode === "basis" && (
        <div className="mr-list">
          {cash.map((x, i) => (
            <StockRow key={i} logo={<CompanyLogo ticker={x.ticker} isCash size="lg" />} title={es ? "Efectivo" : "Cash"} sub={es ? "Disponible para invertir" : "Available to invest"} value={money(x.mktValue)} pill={`${x.weight.toFixed(1)}%`} />
          ))}
        </div>
      )}
      {p.mode === "basis" && (p.onEdit || p.onAIReport) && (
        <div className="ml-group mp-actions">
          {p.onEdit && (
            <button type="button" className="ml-row" onClick={p.onEdit}>
              <span className="ml-ico"><Pencil size={16} /></span>
              <span className="ml-text"><span>{es ? "Editar posiciones" : "Edit positions"}</span></span>
              <ChevronRight size={18} className="ml-go" />
            </button>
          )}
          {p.onAIReport && (
            <button type="button" className="ml-row" onClick={p.onAIReport}>
              <span className="ml-ico"><BrainCircuit size={17} /></span>
              <span className="ml-text"><span>{es ? "Informe con IA" : "AI report"}</span></span>
              <ChevronRight size={18} className="ml-go" />
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** Detalle de una posición en una hoja: tus cifras, la valoración y, debajo, la ficha del valor. */
export function PositionSheet({
  pos, language, onClose, onOpenTicker, scored, valuation, activity, children,
}: {
  pos: Position;
  language: Lang;
  onClose: () => void;
  onOpenTicker?: (t: string) => void;
  scored?: any;
  valuation?: { dcf: number | null; fv: number | null } | null;
  activity?: string;
  children?: React.ReactNode;
}) {
  const es = language === "ES";
  const d = getAnalystData(pos);
  const div = getDividendPerShare(pos);
  const score = scored?.scores?.balanced ?? null;
  const act = activityBadge(activity, language);
  const facts: [string, React.ReactNode, (number | null)?][] = [
    [es ? "Acciones" : "Shares", pos.shares.toLocaleString("en-US", { maximumFractionDigits: 4 })],
    [es ? "Costo medio" : "Average cost", money(pos.avgCost, { cents: true })],
    [es ? "Hoy" : "Today", `${money(pos.dailyPnL, { sign: true })} (${pct(pos.chgPct)})`, pos.dailyPnL],
    [es ? "Ganancia total" : "Total return", `${money(pos.returnAmt, { sign: true })} (${pct(pos.returnPct, 1)})`, pos.returnAmt],
    [es ? "Peso en la cartera" : "Portfolio weight", `${pos.weight.toFixed(1)}%`],
    [es ? "Dividendo al año" : "Yearly dividend", div === null ? "—" : `${money(div * pos.shares, { cents: true })} (${((div / (pos.price || 1)) * 100).toFixed(2)}%)`],
    ...(act ? [[es ? "Último 13F" : "Latest 13F", act.title] as [string, React.ReactNode]] : []),
  ];
  const targets: [string, number | null | undefined][] = [
    [es ? "Objetivo medio" : "Average target", d.avgTarget],
    [es ? "Objetivo alto" : "High target", d.highTarget],
    ...(valuation?.dcf ? [["DCF", valuation.dcf] as [string, number]] : []),
    ...(valuation?.fv ? [[es ? "Valor razonable" : "Fair value", valuation.fv] as [string, number]] : []),
  ];
  return (
    <Sheet onClose={onClose} label={pos.ticker}>
      <header className="ps-head">
        <CompanyLogo ticker={pos.ticker} name={pos.name} size="lg" />
        <div>
          <h2>{pos.ticker}</h2>
          <p>{pos.name}</p>
        </div>
        {score !== null && <ScoreRing score={score} size={42} />}
      </header>
      <div className="ps-big">
        <b>{money(pos.mktValue, { cents: pos.mktValue < 1e6 })}</b>
        <span className="mr-pill" data-tone={toneOf(pos.chgPct)}>{pct(pos.chgPct)}</span>
      </div>
      <dl className="ps-facts">
        {facts.map(([l, v, t]) => (
          <div key={l}><dt>{l}</dt><dd data-tone={t === undefined ? undefined : toneOf(t)}>{v}</dd></div>
        ))}
      </dl>
      {targets.some(([, v]) => v) && (
        <dl className="ps-targets">
          {targets.filter(([, v]) => v).map(([l, v]) => (
            <div key={l}>
              <dt>{l}</dt>
              <dd>{money(v as number, { cents: (v as number) < 1000 })}</dd>
              <span data-tone={toneOf(upside(v, pos.price))}>{pct(upside(v, pos.price), 1)}</span>
            </div>
          ))}
        </dl>
      )}
      {onOpenTicker && (
        <button type="button" className="ms-cta" onClick={() => { onOpenTicker(pos.ticker); onClose(); }}>
          {es ? "Ver análisis completo" : "Open full analysis"}
          <ArrowUpRight size={18} />
        </button>
      )}
      {children}
    </Sheet>
  );
}
