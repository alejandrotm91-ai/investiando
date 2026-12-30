// Valor intrínseco de un ETF o fondo: la suma de lo que valen sus empresas (utils/fundValue.ts). Arriba, valor frente a
// precio; debajo, la cuenta entera: del precio de hoy al valor, empresa por empresa, con lo que suma o resta cada una.
import { useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { loadFund, valueFund, type CompanySkip, type FundBlock, type FundData, type FundRow } from "../../utils/fundValue";
import type { DcfScenarioId } from "../../utils/threeStatementModel";
import { CompanyLogo } from "../HoldingsTable";
import { ValueHero } from "./DcfValue";
import { usd } from "./dcfText";

interface Props {
  key?: string;
  ticker: string;
  price: number;
  scenario: DcfScenarioId;
  onScenario: (s: DcfScenarioId) => void;
  peersVersion: number;
  onSelect: (ticker: string) => void;
  es: boolean;
}

/** Empresas a la vista antes de plegar las que menos mueven. */
const TOP = 8;
const signed = (v: number) => `${v < 0 ? "−" : "+"}${usd(Math.abs(v))}`;
const n1 = (v: number) => `${v.toFixed(1)}%`;

const BLOCK: Record<FundBlock, [string, string, string, string]> = {
  leveraged: ["{t} multiplica o invierte lo que hace su índice cada día", "Lo que valen sus empresas no dice cuánto vale el fondo: su resultado depende del camino que siga el precio, no solo de dónde acabe.", "{t} multiplies or reverses what its index does each day", "What its companies are worth doesn't tell you what the fund is worth: its result depends on the path the price takes, not only on where it ends."],
  no_holdings: ["No hay una cartera de acciones de {t}", "No encontramos qué empresas lleva dentro. Pasa con los fondos de oro, materias primas o cripto, y con los muy nuevos.", "No stock portfolio for {t}", "We couldn't find which companies it holds. That's the case for gold, commodity and crypto funds, and for very new ones."],
  not_stocks: ["{t} no es un fondo de acciones", "Más de la mitad de su cartera son bonos, derivados u otros activos, y esos no tienen valor intrínseco aquí.", "{t} isn't a stock fund", "More than half of its portfolio is bonds, derivatives or other assets, which have no intrinsic value here."],
  too_spread: ["{t} está demasiado repartido", "Ninguna de sus empresas pesa lo bastante para mover su valor. Habría que valorar cientos, y cada una cambiaría el resultado unos céntimos.", "{t} is too spread out", "None of its companies weighs enough to move its value. Hundreds would need valuing, and each would change the result by cents."],
  uncovered: ["No hay valor para bastante parte de {t}", "Las empresas que más pesan no se pueden valorar o suman muy poco del fondo. La cifra saldría casi igual al precio y no diría nada.", "Too little of {t} can be valued", "The companies with the most weight can't be valued, or add up to too little of the fund. The figure would come out almost equal to the price and tell you nothing."],
};
export const COMPANY_SKIP: Record<CompanySkip, [string, string]> = {
  unknown: ["no cotiza en EE. UU. o no es una acción", "not listed in the US, or not a stock"],
  foreign: ["publica en otra moneda y no se ha podido convertir", "reports in another currency and couldn't be converted"],
  no_data: ["sin estados financieros", "no financial statements"],
  failed: ["sus datos no han llegado; prueba más tarde", "its data didn't arrive; try again later"],
  few_methods: ["no hay al menos dos formas de valorarla", "fewer than two ways to value it"],
};

export default function FundValue({ ticker, price, scenario, onScenario, peersVersion, onSelect, es }: Props) {
  const [data, setData] = useState<FundData | null>(null);
  const [step, setStep] = useState<[number, number] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let on = true;
    loadFund(ticker, (d, n) => on && setStep([d, n]))
      .then((d) => on && setData(d))
      .catch(() => on && setData({ ticker, block: "no_holdings", companies: [], rest: 0, asOf: null, via: null, partial: false }));
    return () => { on = false; };
  }, [ticker]);
  const fv = useMemo(() => (data ? valueFund(data, price) : null), [data, price, peersVersion]);

  if (!fv || !data)
    return (
      <div className="dv-skel dv-fund-wait" aria-busy="true">
        <p role="status">
          {step ? (es ? `Valorando las ${step[1]} empresas que mueven ${ticker}: ${step[0]} de ${step[1]}` : `Valuing the ${step[1]} companies that move ${ticker}: ${step[0]} of ${step[1]}`) : es ? `Mirando qué lleva ${ticker} dentro` : `Looking at what ${ticker} holds`}
          <span className="dv-track" aria-hidden="true"><i style={{ left: 0, width: `${step ? Math.max(3, (step[0] / step[1]) * 100) : 3}%` }} /></span>
        </p>
        <i /><i />
      </div>
    );

  const out = fv.rows.filter((r) => !r.adds);
  if (fv.block || !fv.value) {
    const b = BLOCK[fv.block ?? "uncovered"], fill = (s: string) => s.replace("{t}", ticker);
    return (
      <section className="dv-hero dv-blocked">
        <h3>{fill(b[es ? 0 : 2])}</h3>
        <p className="dv-say">{fill(b[es ? 1 : 3])}{fv.valued > 0 && (es ? ` Solo se ha podido valorar el ${n1(fv.valuedPct)}.` : ` Only ${n1(fv.valuedPct)} could be valued.`)}</p>
      </section>
    );
  }

  const s = scenario === "custom" ? "base" : scenario;
  const ok = fv.rows.filter((r) => r.adds);
  const fold = ok.length > TOP + 2 && !all;
  const shown = fold ? ok.slice(0, TOP) : ok, folded = fold ? ok.slice(TOP) : [];
  const foldedAdds = folded.reduce((x, r) => x + r.adds![s], 0);
  const max = Math.max(...ok.map((r) => Math.abs(r.adds![s])), Math.abs(foldedAdds), 0.01);
  const day = data.asOf ? new Date(`${data.asOf.slice(0, 10)}T12:00:00Z`).toLocaleDateString(es ? "es-ES" : "en-US", { day: "numeric", month: "short", year: "numeric" }) : null;
  const bar = (v: number) => (
    <span className="dv-both" aria-hidden="true"><i data-tone={v < 0 ? "down" : "up"} style={v < 0 ? { right: "50%", width: `${(-v / max) * 50}%` } : { left: "50%", width: `${(v / max) * 50}%` }} /></span>
  );
  const gap = (g: number) => { const p = Math.round(g * 100); return `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p)}%`; };
  // Si casi todo viene de una sola empresa, la cifra es sobre todo una opinión sobre ella
  const change = fv.value[s] - price, one = ok[0], alone = Math.abs(change) > price * 0.05 && one.adds![s] / change > 0.5;
  const company = (r: FundRow) => (
    <li key={r.ticker}>
      <button type="button" className="dv-co" onClick={() => onSelect(r.ticker!)} aria-label={es ? `Ver ${r.ticker}: ${signed(r.adds![s])} por acción del fondo` : `Open ${r.ticker}: ${signed(r.adds![s])} per fund share`}>
        <CompanyLogo ticker={r.ticker!} size="sm" />
        <span><b>{r.ticker}</b><small>{es ? "Pesa" : "Weighs"} {n1(r.pct)} · {es ? "valor" : "value"} {gap(r.gap![s])}</small></span>
        {bar(r.adds![s])}
        <strong data-tone={r.adds![s] < 0 ? "down" : "up"}>{signed(r.adds![s])}</strong>
      </button>
    </li>
  );

  return (
    <div className="dv-page">
      <div className="dv-top" data-fund="">
        <ValueHero label={es ? `Valor intrínseco por acción · a partir de sus ${fv.valued} empresas con más peso` : `Intrinsic value per share · from its ${fv.valued} heaviest companies`} ticker={ticker} price={price} now={fv.value[s]} range={fv.value} scenario={s} onScenario={onScenario} es={es}>
          {alone && (es ? `La mayor parte viene de ${one.ticker}: sin contarla, el valor sería de ${usd(fv.value[s] - one.adds![s])}. ` : `Most of it comes from ${one.ticker}: without it, the value would be ${usd(fv.value[s] - one.adds![s])}. `)}
          {es ? `Las empresas valoradas son el ${fv.valuedPct.toFixed(0)}% del fondo.` : `The companies valued make up ${fv.valuedPct.toFixed(0)}% of the fund.`}
        </ValueHero>
        <section className="dv-card dv-fund" id="fund-value-steps">
          <header>
            <h3>{es ? "Del precio al valor, empresa por empresa" : "From price to value, company by company"}</h3>
            <p>{es ? "Lo que suma o resta cada empresa a una acción del fondo, según lo que pesa y lo que se aleja su valor de su precio. Pulsa una para ver cómo se valora." : "What each company adds to or takes from one share of the fund, given its weight and how far its value is from its price. Select one to see how it's valued."}</p>
          </header>
          <ol className="dv-cos">
            <li className="dv-co" data-plain=""><span><b>{es ? "Precio de hoy" : "Today's price"}</b></span><strong>{usd(price)}</strong></li>
            {shown.map(company)}
            {fold && (
              <li>
                <button type="button" className="dv-co" onClick={() => setAll(true)} aria-expanded="false">
                  <em><ChevronDown size={16} aria-hidden="true" /></em>
                  <span><b>{es ? `Otras ${folded.length} empresas` : `${folded.length} more companies`}</b><small>{es ? "Pesan" : "They weigh"} {n1(folded.reduce((x, r) => x + r.pct, 0))}</small></span>
                  {bar(foldedAdds)}
                  <strong data-tone={foldedAdds < 0 ? "down" : "up"}>{signed(foldedAdds)}</strong>
                </button>
              </li>
            )}
            <li className="dv-co" data-plain="" data-total=""><span><b>{es ? "Valor intrínseco" : "Intrinsic value"}</b></span><strong>{usd(fv.value[s])}</strong></li>
          </ol>
          {(fv.rest > 0 || out.length > 0) && (
            <div className="dv-unused">
              <h4>{fv.valuedPct > 99 ? (es ? "Cuenta a su precio" : "Counted at its price") : es ? `El otro ${(100 - fv.valuedPct).toFixed(0)}% cuenta a su precio de mercado` : `The other ${(100 - fv.valuedPct).toFixed(0)}% counts at its market price`}</h4>
              {fv.rest > 0 && (
                <p>
                  {data.partial
                    ? es ? "Este fondo no publica su cartera completa en la SEC: solo se conocen sus mayores posiciones." : "This fund doesn't file its full portfolio with the SEC: only its largest holdings are known."
                    : es ? `${fv.rest.toLocaleString("es-ES")} posiciones que pesan menos de un ${fv.minPct.toFixed(1)}%. Lo normal es que cada una moviera el valor menos de ${usd((price * fv.minPct * 0.23) / 100)}, así que no se valoran.` : `${fv.rest.toLocaleString("en-US")} holdings that weigh less than ${fv.minPct.toFixed(1)}%. Each would typically move the value by less than ${usd((price * fv.minPct * 0.23) / 100)}, so they aren't valued.`}
                </p>
              )}
              {out.length > 0 && (
                <ul className="dv-outs">
                  {out.map((r) => <li key={r.ticker ?? r.name}><b>{r.ticker ?? r.name}</b> {n1(r.pct)} · {COMPANY_SKIP[r.skip!][es ? 0 : 1]}</li>)}
                </ul>
              )}
            </div>
          )}
          <p className="dv-note">
            {data.via && (es ? `${ticker} no publica su cartera; se usa la de ${data.via}, que sigue el mismo índice. ` : `${ticker} doesn't publish its portfolio; this uses ${data.via}, which tracks the same index. `)}
            {day && (es ? `Pesos del ${day}, los últimos presentados a la SEC. ` : `Weights as of ${day}, the latest filed with the SEC. `)}
            {es ? "Es una estimación, no una recomendación." : "This is an estimate, not advice."}
          </p>
        </section>
      </div>
    </div>
  );
}
