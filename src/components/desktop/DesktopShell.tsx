import React, { useEffect, useRef, useState } from "react";
import {
  Briefcase, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronsUpDown, CircleHelp, Eye, FileText, LogOut, Moon, Pencil, Plus,
  RefreshCw, Route, Search, Sun, Trash2, TrendingDown, SlidersHorizontal, TrendingUp, UserRound, Users, type LucideIcon,
} from "lucide-react";
import type { SidebarTabType, UserPortfolio } from "../../types";
import { SidebarPlanCard } from "../ProUpgrade";
import { TopTickersMarquee } from "../TopTickersMarquee";
import { pct, toneOf } from "../mobile/Lists";
import Popover from "./Popover";

// Armazón de la app en ordenador (≥ 1024 px): barra lateral, barra superior con buscador global y cabecera de cada
// pantalla. En teléfono y tableta manda mobile/MobileShell.tsx. Estilos en src/desktop.css (prefijo dk-).

type Lang = "EN" | "ES";
type Theme = "dark" | "light";

export const modKey = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl ";
const initialsOf = (name: string) => name.split(/[\s@.]+/).map((n) => n[0]).filter(Boolean).join("").slice(0, 2).toUpperCase() || "IN";

// ---------------------------------------------------------------- barra lateral

export function DesktopNav({
  tab, portfolioId, dayPct, language, onLanguage, theme, onTheme, onGo, onPortfolio, onInvestors, onTour, onGuide, userName, userEmail,
}: {
  tab: SidebarTabType;
  portfolioId: string;
  /** Cambio del día de la cartera propia; se ve junto a su entrada desde cualquier pantalla */
  dayPct: number | null;
  language: Lang;
  onLanguage: (l: Lang) => void;
  theme: Theme;
  onTheme: (t: Theme) => void;
  onGo: (t: SidebarTabType) => void;
  onPortfolio: () => void;
  onInvestors: () => void;
  onTour: () => void;
  onGuide: () => void;
  userName: string;
  userEmail: string;
}) {
  const es = language === "ES";
  const own = tab === "portfolios" && portfolioId === "user";
  const groups: { title: string; items: { label: string; icon: LucideIcon; on: boolean; go: () => void; extra?: React.ReactNode }[] }[] = [
    {
      title: "",
      items: [
        { label: es ? "Mercado" : "Market", icon: TrendingUp, on: tab === "market", go: () => onGo("market") },
        { label: es ? "Tu portafolio" : "Your portfolio", icon: Briefcase, on: own, go: onPortfolio, extra: dayPct !== null ? <em data-tone={toneOf(dayPct)}>{pct(dayPct)}</em> : null },
        { label: es ? "Seguimiento" : "Watchlist", icon: Eye, on: tab === "watchlist", go: () => onGo("watchlist") },
      ],
    },
    {
      title: es ? "Investigar" : "Research",
      items: [
        { label: es ? "Buscador de acciones" : "Stock explorer", icon: Search, on: tab === "stocks", go: () => onGo("stocks") },
        { label: "Dip Finder", icon: TrendingDown, on: tab === "dipfinder", go: () => onGo("dipfinder") },
        { label: "Stock Screener", icon: SlidersHorizontal, on: tab === "screener", go: () => onGo("screener") },
        { label: es ? "Superinversores" : "Superinvestors", icon: Users, on: tab === "portfolios" && portfolioId !== "user", go: onInvestors },
        { label: es ? "Resultados" : "Earnings", icon: CalendarDays, on: tab === "earnings", go: () => onGo("earnings") },
      ],
    },
  ];
  return (
    <div className="dk-nav">
      <button type="button" className="dk-brand" onClick={() => onGo("market")} aria-label="investiando.app">
        <img src="/mascot.png" alt="" width={34} height={34} />
        <span>investiando</span>
      </button>
      <nav aria-label={es ? "Navegación principal" : "Main navigation"}>
        {groups.map((g) => (
          <div key={g.title || "main"} className="dk-nav-group">
            {g.title && <p>{g.title}</p>}
            {g.items.map((i) => (
              <button key={i.label} type="button" className="dk-nav-item" aria-current={i.on ? "page" : undefined} onClick={i.go}>
                <i.icon size={17} strokeWidth={i.on ? 2.3 : 1.9} />
                <span>{i.label}</span>
                {i.extra}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="dk-nav-foot">
        <SidebarPlanCard language={language} theme={theme} />
        <Popover
          label={es ? "Cuenta y ajustes" : "Account and settings"}
          side="top"
          width={252}
          triggerClass="dk-user"
          trigger={
            <>
              <span className="dk-avatar">{initialsOf(userName)}</span>
              <span className="dk-user-name">{userName}</span>
              <ChevronsUpDown size={15} />
            </>
          }
        >
          {(close) => {
            const item = (Icon: LucideIcon, label: string, go: () => void, danger = false) => (
              <button type="button" className="dk-menu-item" data-danger={danger || undefined} onClick={() => { close(); go(); }}><Icon size={16} />{label}</button>
            );
            return (
              <>
                {userEmail && userEmail !== userName && <p className="dk-menu-note">{userEmail}</p>}
                <div className="dk-menu-row">
                  <span>{es ? "Tema" : "Theme"}</span>
                  <span className="dk-seg" role="group" aria-label={es ? "Tema" : "Theme"}>
                    <button type="button" aria-pressed={theme === "light"} aria-label={es ? "Claro" : "Light"} onClick={() => onTheme("light")}><Sun size={15} /></button>
                    <button type="button" aria-pressed={theme === "dark"} aria-label={es ? "Oscuro" : "Dark"} onClick={() => onTheme("dark")}><Moon size={15} /></button>
                  </span>
                </div>
                <div className="dk-menu-row">
                  <span>{es ? "Idioma" : "Language"}</span>
                  <span className="dk-seg" role="group" aria-label={es ? "Idioma" : "Language"}>
                    <button type="button" aria-pressed={es} aria-label="Español" onClick={() => onLanguage("ES")}>ES</button>
                    <button type="button" aria-pressed={!es} aria-label="English" onClick={() => onLanguage("EN")}>EN</button>
                  </span>
                </div>
                <hr />
                {item(UserRound, es ? "Mi cuenta" : "Account", () => onGo("account"))}
                {item(CircleHelp, es ? "Ayuda y soporte" : "Help and support", () => onGo("support"))}
                {item(Route, es ? "Recorrido guiado" : "Guided tour", onTour)}
                {item(FileText, es ? "Qué es investiando" : "What is investiando", onGuide)}
                <hr />
                {item(LogOut, es ? "Cerrar sesión" : "Log out", () => onGo("logout"), true)}
              </>
            );
          }}
        </Popover>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- barra superior

export function DesktopTopBar({
  language, marketOpen, refreshing, onRefresh, onSearch, onPick,
}: {
  language: Lang;
  marketOpen: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onSearch: () => void;
  onPick: (ticker: string) => void;
}) {
  const es = language === "ES";
  return (
    <header className="dk-top">
      <button type="button" className="dk-search" onClick={onSearch} aria-keyshortcuts="Meta+K Control+K">
        <Search size={16} />
        <span>{es ? "Buscar una acción o ir a…" : "Search a stock or jump to…"}</span>
        <kbd>{modKey}K</kbd>
      </button>
      <TopTickersMarquee onPick={onPick} />
      <p className="dk-status" data-on={marketOpen || undefined}><i aria-hidden="true" />{marketOpen ? (es ? "Mercado abierto" : "Market open") : es ? "Mercado cerrado" : "Market closed"}</p>
      <button type="button" className="dk-icon" onClick={onRefresh} disabled={refreshing} title={es ? "Actualizar precios" : "Refresh prices"} aria-label={es ? "Actualizar precios" : "Refresh prices"}>
        <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
      </button>
    </header>
  );
}

// ---------------------------------------------------------------- cabecera de pantalla

export function PageHead({ title, sub, onBack, backLabel, children }: { title: React.ReactNode; sub?: React.ReactNode; onBack?: () => void; backLabel?: string; children?: React.ReactNode }) {
  return (
    <div className="dk-head">
      <div>
        {onBack && <button type="button" className="dk-back" onClick={onBack}><ChevronLeft size={16} />{backLabel}</button>}
        {typeof title === "string" ? <h1>{title}</h1> : title}
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="dk-head-actions">{children}</div>}
    </div>
  );
}

/** Nombre de la cartera como título, con el selector para cambiar, renombrar, borrar o crear. */
export function PortfolioTitle({
  portfolios, activeId, language, onSelect, onRename, onDelete, onAdd,
}: {
  portfolios: UserPortfolio[];
  activeId: string;
  language: Lang;
  onSelect: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (p: UserPortfolio) => void;
  onAdd: () => void;
}) {
  const es = language === "ES";
  const active = portfolios.find((p) => p.id === activeId) ?? portfolios[0];
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (renaming) input.current?.select(); }, [renaming]);
  const save = () => { if (renaming && name.trim()) onRename(renaming, name.trim()); setRenaming(null); };
  return (
    <Popover
      label={es ? "Cambiar de cartera" : "Switch portfolio"}
      width={320}
      triggerClass="dk-title-btn"
      trigger={<><h1>{active?.name ?? (es ? "Tu portafolio" : "Your portfolio")}</h1><ChevronDown size={20} strokeWidth={2.2} /></>}
    >
      {(close) => (
        <>
          {portfolios.map((p) => (
            <div key={p.id} className="dk-pf">
              {renaming === p.id ? (
                <form onSubmit={(e) => { e.preventDefault(); save(); }}>
                  <input ref={input} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setRenaming(null); } }} aria-label={es ? "Nombre de la cartera" : "Portfolio name"} />
                  <button type="submit" className="dk-icon" aria-label={es ? "Guardar nombre" : "Save name"}><Check size={16} /></button>
                </form>
              ) : (
                <>
                  <button type="button" className="dk-pf-pick" aria-current={p.id === active?.id ? "true" : undefined} onClick={() => { onSelect(p.id); close(); }}>
                    <Check size={15} strokeWidth={2.6} />
                    <span>{p.name}<small>{p.holdings.length} {es ? "posiciones" : "positions"}</small></span>
                  </button>
                  <button type="button" className="dk-icon" title={es ? "Renombrar" : "Rename"} aria-label={`${es ? "Renombrar" : "Rename"} ${p.name}`} onClick={() => { setName(p.name); setRenaming(p.id); }}><Pencil size={14} /></button>
                  <button type="button" className="dk-icon" title={es ? "Eliminar" : "Delete"} aria-label={`${es ? "Eliminar" : "Delete"} ${p.name}`} onClick={() => { close(); onDelete(p); }}><Trash2 size={14} /></button>
                </>
              )}
            </div>
          ))}
          <hr />
          {portfolios.length < 2 ? (
            <button type="button" id="add-portfolio-btn" className="dk-menu-item" onClick={() => { close(); onAdd(); }}><Plus size={16} />{es ? "Añadir cartera" : "Add portfolio"}</button>
          ) : (
            <p className="dk-menu-note">{es ? "Tienes las 2 carteras que permite tu cuenta" : "You have the 2 portfolios your account allows"}</p>
          )}
        </>
      )}
    </Popover>
  );
}
