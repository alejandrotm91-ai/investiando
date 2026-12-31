import { useMemo } from "react";
import { ChevronDown } from "lucide-react";
import EarningsPriceScatter from "../EarningsPriceScatter";
import { X_METRICS, XMetricOptions, Y_LABEL, Y_WINS, mapPoints, type MapRow, type XMetric, type YWin } from "../dip/mapMetrics";
import { METRIC, type ScreenDip, type ScreenRow } from "../../utils/screener";
import { SortSelect } from "../mobile/Lists";
import { pick } from "./screenText";

// Resultados del Stock Screener en el mapa del Dip Finder: una cifra del negocio frente a lo que ha hecho el precio.

/** Con más empresas los logos se tapan: se ven las primeras según el orden elegido, y se dice. */
const MAX = 80, MAX_PHONE = 36;
const ORDERS = ["cap", "score", "revTtm", "epsTtm", "op", "roic", "pe", "yield", "dip", "y1"];

interface Props {
  list: ScreenRow[];
  dipOf: Map<string, ScreenDip>;
  x: XMetric;
  y: YWin;
  onX: (x: XMetric) => void;
  onY: (y: YWin) => void;
  sort: { id: string; dir: 1 | -1 };
  onSort: (id: string) => void;
  language: "EN" | "ES";
  theme: "dark" | "light";
  phone: boolean;
  onOpenTicker: (t: string) => void;
}

export default function ScreenMatrix({ list, dipOf, x, y, onX, onY, sort, onSort, language, theme, phone, onOpenTicker }: Props) {
  const es = language === "ES";
  const def = X_METRICS.find((m) => m.id === x)!;
  const { all, missing } = useMemo(() => {
    const rows = list.flatMap((r) => { const d = dipOf.get(r.t); return d ? [{ ...d, name: r.name } as unknown as MapRow] : []; });
    const all = mapPoints(rows, def, y, es), have = new Set(all.map((p) => p.t));
    return { all, missing: list.filter((r) => !have.has(r.t)).map((r) => r.t) };
  }, [list, dipOf, def, y, es]);
  const max = phone ? MAX_PHONE : MAX, cut = all.length > max;
  const points = useMemo(() => (cut ? all.slice(0, max) : all), [all, cut, max]);
  const orders = METRIC.has(sort.id) && !ORDERS.includes(sort.id) ? [...ORDERS, sort.id] : ORDERS;

  return (
    <div className="sc-card sc-matrix">
      <div className="sc-axes">
        <label className="sc-axis">
          <span>{es ? "Eje horizontal" : "Horizontal axis"}</span>
          {/* La opción dice "BPA" dentro de su grupo; cerrada, hace falta el nombre entero con su periodo */}
          <span className="sc-pick"><b>{es ? def.es : def.en}</b><ChevronDown size={15} strokeWidth={2.4} /><select value={x} onChange={(e) => onX(e.target.value as XMetric)}><XMetricOptions es={es} /></select></span>
        </label>
        <div className="sc-axis">
          <span>{es ? "Precio en" : "Price over"}</span>
          <div className="dv-seg" role="group" aria-label={es ? "Periodo del precio" : "Price period"}>
            {Y_WINS.map((w) => <button key={w.id} type="button" aria-pressed={y === w.id} onClick={() => onY(w.id)}>{w.label}</button>)}
          </div>
        </div>
      </div>
      {cut && (
        <p className="sc-cut">
          {es ? `Se ven ${max} de ${all.length}, las primeras por` : `Showing ${max} of ${all.length}, the first by`}{" "}
          <SortSelect value={METRIC.has(sort.id) ? sort.id : ""} onChange={onSort} label={es ? "Qué empresas se ven" : "Which companies to show"} options={[...(METRIC.has(sort.id) ? [] : [{ id: "", label: sort.id === "name" ? (es ? "Nombre" : "Name") : es ? "Tipo" : "Type" }]), ...orders.map((id) => ({ id, label: pick(METRIC.get(id)!.name, es) }))]} />
          <span>{sort.dir === 1 ? (es ? "de menor a mayor" : "low to high") : es ? "de mayor a menor" : "high to low"}</span>
        </p>
      )}
      {points.length ? (
        <EarningsPriceScatter
          points={points} language={language} theme={theme}
          title={es ? def.titleEs : def.titleEn}
          xLabel={es ? def.es : def.en} xWord={es ? def.wordEs : def.wordEn} xUnit={def.unit === "pp" ? "pp" : "%"}
          yLabel={Y_LABEL[y][es ? 0 : 1]}
          onPick={onOpenTicker}
        />
      ) : <p className="sc-empty">{es ? "Ninguna tiene este dato. Prueba con otro eje." : "None of them has this figure. Try another axis."}</p>}
      {missing.length > 0 && <p className="sc-miss">{es ? "Sin dato para este mapa: " : "No figure for this map: "}{missing.slice(0, 12).join(", ")}{missing.length > 12 ? (es ? ` y ${missing.length - 12} más` : ` and ${missing.length - 12} more`) : ""}.</p>}
    </div>
  );
}
