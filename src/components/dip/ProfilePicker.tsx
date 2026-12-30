import React from "react";
import type { ProfileId } from "../../utils/businessProfile";
import { PROFILES } from "./profileText";

// Grupos de empresas según el análisis de sus cuentas: al elegir uno se ve en el mapa y filtra la tabla de abajo.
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
  /** Cuántas del grupo se ven en el mapa; null si el mapa muestra otra selección. */
  shown: number | null;
  /** Del grupo, las que no tienen la cifra del eje elegido. */
  noData: number;
  onPick: (id: ProfileId) => void;
}

export default function ProfilePicker({ es, counts, waiting, active, onlyDips, onOnlyDips, shown, noData, onPick }: Props) {
  const i = es ? 0 : 1, cur = active ? PROFILES.find((p) => p.id === active) : null, n = active ? counts.get(active) : undefined;
  const total = n ? (onlyDips ? n.dips : n.all) : 0;
  return (
    <section id="dip-profiles" className="pf" aria-label={es ? "Empresas según sus cuentas" : "Companies by their accounts"}>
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
            <span>
              {shown === null
                ? <button type="button" className="pf-link" onClick={() => onPick(cur.id)}>{es ? "Volver a ver el grupo en el mapa" : "Show the group on the map again"}</button>
                : shown < total
                  ? onlyDips ? (es ? `En el mapa, las ${shown} con mayor Dip Score. Todas, en la tabla.` : `On the map, the ${shown} with the highest Dip Score. All of them are in the table.`)
                    : es ? `En el mapa, las ${shown} mayores. Todas, en la tabla.` : `On the map, the ${shown} largest. All of them are in the table.`
                  : es ? "Todas en el mapa y en la tabla." : "All on the map and in the table."}
              {shown !== null && noData > 0 && (es ? ` Sin dato para este eje: ${noData}.` : ` No data for this axis: ${noData}.`)}
            </span>
          </div>
        </div>
      )}
      {waiting > 0 && <p className="pf-wait">{es ? `Faltan ${waiting} empresas por clasificar; se completan solas en la próxima hora y media.` : `${waiting} companies still to classify; this completes by itself within the next hour and a half.`}</p>}
    </section>
  );
}
