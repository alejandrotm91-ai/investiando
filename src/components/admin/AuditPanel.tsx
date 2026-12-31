import React, { useCallback, useEffect, useMemo, useState } from "react";
import { fieldName, figure, periodName, ruleName, ruleWhat, type Lang } from "./auditText";

// Avisos del auditor de las cuentas (GET /api/admin/audit): cifras que no pueden ser o que habría que mirar, empresa por
// empresa. "No es un error" las aparta hasta que aparezca un periodo nuevo.

interface Issue { ticker: string; name: string; rank: number | null; rule: string; field: string; periods: string[]; got: number | null; want: number | null; level: 1 | 2 | 3; ok: boolean; note: string | null }
interface Report { checked: number; total: number; clean: number; issues: Issue[]; errors: { ticker: string; error: string }[] }
type View = "now" | "old" | "doubt" | "ok";
const PAGE = 25;

export default function AuditPanel({ language }: { language: Lang }) {
  const es = language === "ES";
  const [data, setData] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>("now");
  const [find, setFind] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/audit");
      if (!r.ok) throw new Error();
      setData(await r.json()); setFailed(false);
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const lists = useMemo(() => {
    const all = data?.issues ?? [], open = all.filter((i) => !i.ok);
    return { now: open.filter((i) => i.level === 3), old: open.filter((i) => i.level === 2), doubt: open.filter((i) => i.level === 1), ok: all.filter((i) => i.ok) } as Record<View, Issue[]>;
  }, [data]);
  const q = find.trim().toUpperCase();
  // Una tarjeta por empresa, en el orden que da el servidor (las mayores primero)
  const groups = useMemo(() => {
    const m = new Map<string, Issue[]>();
    for (const i of lists[view]) if (!q || i.ticker.startsWith(q) || i.name.toUpperCase().includes(q)) (m.get(i.ticker) ?? m.set(i.ticker, []).get(i.ticker)!).push(i);
    return [...m.values()];
  }, [lists, view, q]);

  const mark = async (i: Issue, undo: boolean) => {
    const id = `${i.ticker}|${i.rule}|${i.field}`;
    setBusy(id);
    try {
      const r = await fetch("/api/admin/audit/ok", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticker: i.ticker, rule: i.rule, field: i.field, periods: i.periods, undo }) });
      if (r.ok) setData((d) => d && { ...d, issues: d.issues.map((x) => (x.ticker === i.ticker && x.rule === i.rule && x.field === i.field ? { ...x, ok: !undo } : x)) });
      else setFailed(true);
    } catch { setFailed(true); }
    setBusy(null);
  };

  const views: [View, string][] = [["now", es ? "Imposibles" : "Impossible"], ["old", es ? "Antiguas" : "Older"], ["doubt", es ? "Dudosas" : "Doubtful"], ["ok", es ? "Revisadas" : "Reviewed"]];
  const hint: Record<View, string> = es
    ? { now: "Cifras que no pueden ser, de los dos últimos años: cambian los modelos.", old: "Cifras que no pueden ser, de hace más de dos años.", doubt: "Raras, pero posibles.", ok: "Marcadas como correctas. Vuelven si aparece un periodo nuevo." }
    : { now: "Figures that can't be right, from the last two years: they affect the models.", old: "Figures that can't be right, more than two years old.", doubt: "Odd, but possible.", ok: "Marked as correct. They come back if a new period shows up." };

  return (
    <section id="admin-audit" className="au">
      <header className="au-head">
        <div>
          <h3>{es ? "Auditor de las cuentas" : "Accounts auditor"}</h3>
          <p>{data
            ? es ? `${data.checked} de ${data.total} empresas revisadas · ${data.clean} sin avisos` : `${data.checked} of ${data.total} companies checked · ${data.clean} with no warnings`
            : failed ? "" : "…"}</p>
        </div>
        <input type="search" value={find} onChange={(e) => { setFind(e.target.value); setShown(PAGE); }} placeholder={es ? "Buscar empresa" : "Find a company"} aria-label={es ? "Buscar empresa" : "Find a company"} />
      </header>
      {failed && <p className="au-fail" role="alert">{es ? "No se han podido cargar o guardar los avisos." : "The warnings couldn't be loaded or saved."} <button type="button" onClick={load}>{es ? "Reintentar" : "Try again"}</button></p>}
      {data && (
        <>
          <div className="au-views" data-toggle>
            {views.map(([k, label]) => <button key={k} type="button" aria-pressed={view === k} onClick={() => { setView(k); setShown(PAGE); }}>{label} <span>{lists[k].length}</span></button>)}
          </div>
          <p className="au-hint">{hint[view]}</p>
          {!groups.length && <p className="au-none">{q ? (es ? "Ninguna empresa con ese nombre en esta lista." : "No company with that name in this list.") : es ? "Nada por aquí." : "Nothing here."}</p>}
          <ul className="au-list">
            {groups.slice(0, shown).map((g) => (
              <li key={g[0].ticker}>
                <a href={`#/stock/${encodeURIComponent(g[0].ticker)}`}><b>{g[0].ticker}</b> <span>{g[0].name}</span></a>
                {g.map((i) => {
                  const id = `${i.ticker}|${i.rule}|${i.field}`;
                  return (
                    <div key={id} className="au-row">
                      <div>
                        <p className="au-what"><b>{fieldName(i.field, language)}</b> · {ruleName(i.rule, language)}</p>
                        <p className="au-why">{ruleWhat(i.rule, language)}</p>
                        <p className="au-when">{i.periods.slice(0, 4).map((p) => periodName(p, language)).join(", ")}{i.periods.length > 4 ? ` +${i.periods.length - 4}` : ""}</p>
                      </div>
                      <p className="au-fig"><span>{es ? "Guardado" : "Stored"} <b>{figure(i.field, i.got, language)}</b></span><span>{i.rule === "q4" || i.rule === "hole" || i.rule === "missing" ? (es ? "Lo habitual" : "Usual") : es ? "Esperado" : "Expected"} <b>{figure(i.field, i.want, language)}</b></span></p>
                      <button type="button" disabled={busy === id} onClick={() => mark(i, i.ok)}>{i.ok ? (es ? "Volver a avisar" : "Warn again") : es ? "No es un error" : "Not an error"}</button>
                    </div>
                  );
                })}
              </li>
            ))}
          </ul>
          {groups.length > shown && <button type="button" className="au-more" onClick={() => setShown((n) => n + PAGE)}>{es ? `Ver más (${groups.length - shown})` : `Show more (${groups.length - shown})`}</button>}
          {data.errors.length > 0 && (
            <details className="au-errors">
              <summary>{es ? `${data.errors.length} empresas no se han podido cargar de la SEC` : `${data.errors.length} companies couldn't be loaded from the SEC`}</summary>
              <ul>{data.errors.map((e) => <li key={e.ticker}><b>{e.ticker}</b> {e.error}</li>)}</ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
