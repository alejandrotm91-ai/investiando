import React, { useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Search, type LucideIcon } from "lucide-react";
import type { Position } from "../../types";
import { CompanyLogo } from "../HoldingsTable";
import { money, pct, toneOf, type Lang } from "../mobile/Lists";

// Buscador global (⌘K / Ctrl K, o "/"): acciones de cualquier bolsa, posiciones de la cartera, pantallas y acciones.
// Se abre y se cierra sin animación: es un gesto de teclado que se repite muchas veces al día.

export interface Command { id: string; label: string; hint?: string; icon: LucideIcon; keywords?: string; /** solo aparece al escribir */ only?: boolean; run: () => void }
interface Hit { symbol: string; name: string; exchange?: string }
interface Row { key: string; group: string; title: string; sub?: string; icon: React.ReactNode; right?: React.ReactNode; run: () => void }

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export default function CommandPalette({ onClose, commands, positions, language, onTicker }: {
  onClose: () => void;
  commands: Command[];
  positions: Position[];
  language: Lang;
  onTicker: (ticker: string) => void;
}) {
  const es = language === "ES";
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [searching, setSearching] = useState(false);
  const [cursor, setCursor] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const before = useRef<Element | null>(null);

  useEffect(() => {
    before.current = document.activeElement;
    return () => { if (before.current instanceof HTMLElement) before.current.focus({ preventScroll: true }); };
  }, []);

  useEffect(() => {
    const term = q.trim();
    setCursor(0);
    if (!term) { setHits([]); setSearching(false); return; }
    setSearching(true);
    const abort = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: abort.signal });
        const data = r.ok ? await r.json() : [];
        const seen = new Set<string>();
        setHits((Array.isArray(data) ? data : data?.results ?? []).filter((h: Hit) => h?.symbol && !seen.has(h.symbol) && seen.add(h.symbol)).slice(0, 7));
        setSearching(false);
      } catch {
        if (!abort.signal.aborted) { setHits([]); setSearching(false); }
      }
    }, 180);
    return () => { clearTimeout(t); abort.abort(); };
  }, [q]);

  const rows = useMemo<Row[]>(() => {
    const term = fold(q.trim());
    const stocks = positions.filter((p) => !p.isCash);
    const own = [...new Map(stocks.map((p) => [p.ticker, p])).values()]
      .filter((p) => !term || fold(p.ticker).startsWith(term) || fold(p.name || "").includes(term))
      .sort((a, b) => (term ? b.mktValue - a.mktValue : Math.abs(b.chgPct) - Math.abs(a.chgPct)))
      .slice(0, term ? 4 : 5);
    const ownSet = new Set(own.map((p) => p.ticker));
    const out: Row[] = own.map((p) => ({
      key: `p-${p.ticker}`,
      group: term ? (es ? "En tu cartera" : "In your portfolio") : es ? "Lo que más se mueve en tu cartera" : "Biggest movers in your portfolio",
      title: p.ticker, sub: p.name, icon: <CompanyLogo ticker={p.ticker} name={p.name} size="sm" />,
      right: <><b>{money(p.price, { cents: true })}</b><em data-tone={toneOf(p.chgPct)}>{pct(p.chgPct)}</em></>,
      run: () => onTicker(p.ticker),
    }));
    const cmds = commands
      .filter((c) => !term ? !c.only : fold(`${c.label} ${c.keywords ?? ""}`).split(/\s+/).some((w) => w.startsWith(term)) || fold(c.label).includes(term))
      .map<Row>((c) => ({ key: `c-${c.id}`, group: es ? "Ir a" : "Go to", title: c.label, icon: <span className="dk-cmd-ico"><c.icon size={16} /></span>, right: c.hint ? <span>{c.hint}</span> : null, run: c.run }));
    const found = hits.filter((h) => !ownSet.has(h.symbol)).map<Row>((h) => ({
      key: `h-${h.symbol}`, group: es ? "Acciones y fondos" : "Stocks and funds", title: h.symbol, sub: h.name,
      icon: <CompanyLogo ticker={h.symbol} name={h.name} size="sm" />, right: h.exchange ? <span>{h.exchange}</span> : null, run: () => onTicker(h.symbol),
    }));
    // Un nombre de pantalla escrito a medias ("dip", "resul") va antes que las acciones que se le parecen
    return term.length >= 3 && cmds.length && !own.length ? [...cmds, ...found] : [...out, ...found, ...cmds];
  }, [q, hits, positions, commands, es, onTicker]);

  const at = Math.min(cursor, Math.max(0, rows.length - 1));
  useEffect(() => { list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" }); }, [at]);
  const choose = (r?: Row) => { if (!r) return; onClose(); r.run(); };

  return (
    <div className="dk-cmd-dim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dk-cmd" role="dialog" aria-modal="true" aria-label={es ? "Buscar" : "Search"}>
        <label className="dk-cmd-input">
          <Search size={19} />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setCursor((at + 1) % Math.max(1, rows.length)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setCursor((at - 1 + rows.length) % Math.max(1, rows.length)); }
              else if (e.key === "Enter") { e.preventDefault(); choose(rows[at]); }
              else if (e.key === "Escape") { e.preventDefault(); onClose(); }
              else if (e.key === "Tab") e.preventDefault();
            }}
            placeholder={es ? "Empresa, ticker o pantalla" : "Company, ticker or screen"}
            aria-label={es ? "Buscar" : "Search"}
            aria-controls="dk-cmd-list"
            aria-activedescendant={rows.length ? `dk-cmd-${at}` : undefined}
            role="combobox"
            aria-expanded="true"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd>esc</kbd>
        </label>
        <div className="dk-cmd-list" id="dk-cmd-list" role="listbox" ref={list}>
          {rows.map((r, i) => (
            <React.Fragment key={r.key}>
              {r.group !== rows[i - 1]?.group && <p>{r.group}</p>}
              <button type="button" role="option" id={`dk-cmd-${i}`} data-i={i} aria-selected={i === at} tabIndex={-1} onPointerMove={() => { if (i !== at) setCursor(i); }} onClick={() => choose(r)}>
                {r.icon}
                <span className="dk-cmd-text"><b>{r.title}</b>{r.sub && <small>{r.sub}</small>}</span>
                <span className="dk-cmd-right">{r.right}</span>
                <CornerDownLeft size={14} className="dk-cmd-go" />
              </button>
            </React.Fragment>
          ))}
          {!rows.length && <div className="dk-cmd-empty">{searching ? (es ? "Buscando…" : "Searching…") : es ? `Nada coincide con "${q.trim()}". Prueba con el ticker.` : `Nothing matches "${q.trim()}". Try the ticker.`}</div>}
        </div>
      </div>
    </div>
  );
}
