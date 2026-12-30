import React, { useMemo, useState } from "react";
import type { Profile } from "../../utils/businessProfile";
import { cents } from "../financials/analysisText";
import { CompanyLogo } from "../HoldingsTable";

// Todas las empresas de un grupo del Dip Finder, sin cortes: cuánto más venden que hace un año, cuánto les queda de cada
// 100 $ y si están en dip. Al pulsar una se abren sus cuentas. Estilos pf-co en dcf.css.

export interface ProfileCompany { t: string; name: string | null; rank?: number; score: number; isDip: boolean; profile?: Profile | null }
type Sort = "size" | "sales" | "margin" | "score" | "name";
const SORTS: { id: Sort; name: [string, string] }[] = [
  { id: "size", name: ["Tamaño", "Size"] },
  { id: "sales", name: ["Más crecimiento", "Most growth"] },
  { id: "margin", name: ["Más margen", "Highest margin"] },
  { id: "score", name: ["Dip Score", "Dip Score"] },
  { id: "name", name: ["A-Z", "A-Z"] },
];

export default function ProfileList({ rows, onOpen, es }: { rows: ProfileCompany[]; onOpen: (t: string) => void; es: boolean }) {
  const i = es ? 0 : 1;
  const [sort, setSort] = useState<Sort>("size");
  const list = useMemo(() => {
    const by: Record<Sort, (a: ProfileCompany, b: ProfileCompany) => number> = {
      size: (a, b) => (a.rank ?? 9999) - (b.rank ?? 9999),
      sales: (a, b) => (b.profile?.g ?? -999) - (a.profile?.g ?? -999),
      margin: (a, b) => (b.profile?.m ?? -999) - (a.profile?.m ?? -999),
      score: (a, b) => b.score - a.score,
      name: (a, b) => a.t.localeCompare(b.t),
    };
    return [...rows].sort(by[sort]);
  }, [rows, sort]);
  return (
    <div className="pf-list">
      <div className="pf-list-top">
        <p>{es ? "Ventas frente a hace un año y lo que les queda de cada $100 que venden." : "Sales against a year ago, and what they keep of every $100 they sell."}</p>
        <label>{es ? "Ordenar" : "Sort"}
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            {SORTS.map((s) => <option key={s.id} value={s.id}>{s.name[i]}</option>)}
          </select>
        </label>
      </div>
      <ul>
        {list.map((r) => {
          const g = r.profile?.g ?? 0, m = r.profile?.m ?? null;
          return (
            <li key={r.t}>
              <button type="button" className="pf-co" onClick={() => onOpen(r.t)}>
                <CompanyLogo ticker={r.t} name={r.name || r.t} size="sm" />
                <span className="pf-who"><b>{r.t}</b>{r.isDip && <em>{es ? "En dip" : "In dip"}</em>} <small>{r.name}</small></span>
                <span className="pf-num">
                  <b data-tone={g < -0.5 ? "down" : g > 0.5 ? "up" : undefined}>{g > 0 ? "+" : g < 0 ? "−" : ""}{Math.abs(g).toFixed(0)}%</b>{" "}
                  <small>{m === null ? "—" : `${m < 0 ? (es ? "pierde " : "loses ") : ""}${cents(Math.abs(m))}`}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
