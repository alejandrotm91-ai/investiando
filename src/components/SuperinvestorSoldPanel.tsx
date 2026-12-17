import React from "react";

type Sold = { ticker: string | null; company: string; shares: number; valueM: number };

/** Posiciones vendidas del todo en el último 13F (valor al cierre del trimestre anterior). */
export default function SuperinvestorSoldPanel({
  sold,
  period,
  previousPeriod,
  language,
  theme,
}: {
  sold: Sold[];
  period?: string;
  previousPeriod?: string | null;
  language: "EN" | "ES";
  theme: "light" | "dark";
}) {
  const light = theme === "light";
  const c = light
    ? { bg: "#ffffff", border: "#e5e1d6", text: "#1f2937", muted: "#6b7280", row: "#f1eee6", red: "#b91c1c", redBg: "#fee2e2" }
    : { bg: "rgba(15,23,42,0.6)", border: "#1e293b", text: "#e2e8f0", muted: "#94a3b8", row: "#1e293b", red: "#fb7185", redBg: "rgba(244,63,94,0.12)" };
  const short = (p?: string | null) => {
    if (!p) return "";
    const d = /^(\d{4})-(\d{2})-\d{2}$/.exec(p.trim());
    return d ? `Q${Math.ceil(Number(d[2]) / 3)} ${d[1]}` : p.replace(/\s*\(.*\)\s*$/, "");
  };
  const fmtShares = (n: number) => new Intl.NumberFormat(language === "EN" ? "en-US" : "es-ES").format(Math.round(n));
  const fmtValue = (m: number) =>
    m >= 1000 ? `$${(m / 1000).toFixed(2)}B` : m >= 1 ? `$${m.toFixed(1)}M` : `$${(m * 1000).toFixed(0)}K`;
  const rows = [...sold].sort((a, b) => b.valueM - a.valueM);

  return (
    <section
      id="superinvestor-sold"
      className="rounded-2xl p-4 md:p-5 mt-4"
      style={{ background: c.bg, border: `1px solid ${c.border}`, color: c.text }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h3 className="text-sm font-bold uppercase tracking-wider">
          {language === "EN" ? "Sold out" : "Vendidas del todo"}{" "}
          <span style={{ color: c.muted }} className="font-normal normal-case tracking-normal">({rows.length})</span>
        </h3>
        <p className="text-xs" style={{ color: c.muted }}>
          {language === "EN"
            ? `In ${short(previousPeriod)}, not in ${short(period)} · value at ${short(previousPeriod)} close`
            : `En ${short(previousPeriod)}, ya no en ${short(period)} · valor al cierre de ${short(previousPeriod)}`}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm" style={{ color: c.muted }}>
          {language === "EN" ? "No positions were sold out this quarter." : "No vendió ninguna posición entera este trimestre."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs md:text-sm">
            <thead>
              <tr style={{ color: c.muted, borderBottom: `1px solid ${c.border}` }} className="text-[10px] md:text-xs uppercase tracking-wider">
                <th className="py-2 px-2 font-semibold">Ticker</th>
                <th className="py-2 px-2 font-semibold">{language === "EN" ? "Company" : "Empresa"}</th>
                <th className="py-2 px-2 font-semibold text-right">{language === "EN" ? "Shares sold" : "Acciones vendidas"}</th>
                <th className="py-2 px-2 font-semibold text-right">{language === "EN" ? "Prior value" : "Valor anterior"}</th>
                <th className="py-2 px-2 font-semibold text-center">13F</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.ticker || r.company}-${i}`} style={{ borderTop: i ? `1px solid ${c.row}` : undefined }}>
                  <td className="py-2 px-2 font-bold font-mono">{r.ticker || "—"}</td>
                  <td className="py-2 px-2" style={{ color: c.muted }}>{r.company}</td>
                  <td className="py-2 px-2 text-right font-mono">{fmtShares(r.shares)}</td>
                  <td className="py-2 px-2 text-right font-mono">{fmtValue(r.valueM)}</td>
                  <td className="py-2 px-2 text-center">
                    <span className="inline-block px-1.5 py-0.5 rounded-md text-[10px] md:text-[11px] font-semibold" style={{ color: c.red, background: c.redBg }}>
                      {language === "EN" ? "Sold" : "Vendida"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
