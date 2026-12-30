import React from "react";
import type { ProfileId } from "../../utils/businessProfile";
import { PROFILES } from "./profileText";

// Grupos de empresas según el análisis de sus cuentas: al elegir uno se ven todas
// sus empresas, en lista o en el mapa, y se filtra la tabla de abajo.
// Reglas en utils/businessProfile.ts; estilos pf-* en dcf.css.

interface Props {
  es: boolean;
  /** Empresas de cada perfil y cuántas están en dip. */
  counts: Map<ProfileId, { all: number; dips: number }>;
  /** Empresas del universo que aún no tienen perfil calculado. */
  waiting: number;
  active: ProfileId | null;
  onlyDips: boolean;
  onOnlyDips: (v: boolean) => void;
  /** Lista de empresas o mapa de precio frente a beneficio. */
  map: boolean;
  onMap: (v: boolean) => void;
  list: React.ReactNode;
  /** El mapa muestra el grupo y no una selección hecha a mano. */
  linked: boolean;
  /** Del grupo, las que no tienen la cifra del eje elegido. */
  noData: number;
  onPick: (id: ProfileId) => void;
}

export default function ProfilePicker({ es, counts, waiting, active, onlyDips, onOnlyDips, map, onMap, list, linked, noData, onPick }: Props) {
  const i = es ? 0 : 1, cur = active ? PROFILES.find((p) => p.id === active) : null, n = active ? counts.get(active) : undefined;
  const done = [...counts.values()].reduce((s, c) => s + c.all, 0);
  return (
    <section id="dip-profiles" className="pf" aria-label={es ? "Empresas según sus cuentas" : "Companies by their accounts"}>
      {waiting > 0 && <p className="pf-wait" role="status">{es ? `Clasificando: ${done} de ${done + waiting} empresas. Los grupos se completan solos en menos de dos horas.` : `Classifying: ${done} of ${done + waiting} companies. The groups complete themselves in under two hours.`}</p>}
      <div className="pf-grid m-hscroll">
        {PROFILES.map((p) => {
          const c = counts.get(p.id) ?? { all: 0, dips: 0 };
          return (
            <button key={p.id} type="button" className="pf-card" aria-pressed={active === p.id} disabled={!c.all} onClick={() => onPick(p.id)} title={p.what[i]}>
              <span className="pf-name">{p.name[i]}</span>{" "}
              <span className="pf-sub">{p.sub[i]}</span>{" "}
              <span className="pf-n"><b>{c.all}</b>{" "}{c.dips > 0 && <em>{c.dips} {es ? "en dip" : "in dip"}</em>}</span>
            </button>
          );
        })}
      </div>
      {cur && n && (
        <div className="pf-info">
          <p>{cur.what[i]}</p>
          <div className="pf-row">
            <div data-toggle className="pf-seg" role="group" aria-label={es ? "Qué empresas del grupo" : "Which companies in the group"}>
              <button type="button" aria-pressed={!onlyDips} onClick={() => onOnlyDips(false)}>{es ? "Todas" : "All"} {n.all}</button>
              <button type="button" aria-pressed={onlyDips} disabled={!n.dips} onClick={() => onOnlyDips(true)}>{es ? "En dip" : "In dip"} {n.dips}</button>
            </div>
            <div data-toggle className="pf-seg" role="group" aria-label={es ? "Cómo verlas" : "How to see them"}>
              <button type="button" aria-pressed={!map} onClick={() => onMap(false)}>{es ? "Lista" : "List"}</button>
              <button type="button" aria-pressed={map} onClick={() => onMap(true)}>{es ? "Mapa" : "Map"}</button>
            </div>
            {map && (!linked
              ? <button type="button" className="pf-link" onClick={() => onPick(cur.id)}>{es ? "Volver a ver el grupo en el mapa" : "Show the group on the map again"}</button>
              : noData > 0 && <span>{es ? `Sin dato para este eje: ${noData}.` : `No data for this axis: ${noData}.`}</span>)}
          </div>
          {!map && list}
        </div>
      )}
    </section>
  );
}
