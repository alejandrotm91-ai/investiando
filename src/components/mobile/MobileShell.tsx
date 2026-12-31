import React, { useEffect, useRef, useState } from "react";
import {
  Briefcase, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Crown, Eye, LogOut, Menu, Moon, Pencil,
  Plus, RefreshCw, Route, Search, Sun, Trash2, TrendingDown, SlidersHorizontal, TrendingUp, UserRound, Users, Check, FileText, type LucideIcon,
} from "lucide-react";
import type { SidebarTabType, UserPortfolio } from "../../types";
import { openUpgrade, usePlan } from "../../lib/billing";
import { scrollAppTo } from "../../lib/appNav";
import Sheet from "./Sheet";

// Armazón de la app en móvil y tableta en vertical (< 1024 px): cabecera compacta con el título de la
// pantalla, barra de pestañas inferior y hoja "Más". En ordenador manda la barra lateral (Sidebar.tsx).
// Estilos en src/mobile.css (prefijos mh-, mt-, ms-, ml-).

type Lang = "EN" | "ES";

const initialsOf = (name: string) => name.split(/[\s@.]+/).map((n) => n[0]).filter(Boolean).join("").slice(0, 2).toUpperCase() || "IN";

// ---------------------------------------------------------------- cabecera

export function MobileHeader({
  title, status, onTitle, onBack, backLabel, onRefresh, refreshing, onAccount, userName, language, children,
}: {
  title: string;
  status?: { text: string; on: boolean } | null;
  onTitle?: () => void;
  onBack?: () => void;
  backLabel?: string;
  onRefresh?: () => void;
  refreshing?: boolean;
  onAccount: () => void;
  userName: string;
  language: Lang;
  children?: React.ReactNode;
}) {
  const es = language === "ES";
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 6);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <header className="mh" data-scrolled={scrolled || undefined}>
      <div className="mh-bar">
        {onBack && (
          <button type="button" className="mh-icon mh-back" onClick={onBack} aria-label={backLabel || (es ? "Atrás" : "Back")}>
            <ChevronLeft size={26} strokeWidth={2.2} />
          </button>
        )}
        <div className="mh-titles">
          {onTitle ? (
            <button type="button" className="mh-title mh-title-btn" onClick={onTitle}>
              <span>{title}</span>
              <ChevronDown size={18} strokeWidth={2.4} />
            </button>
          ) : (
            <h1 className="mh-title"><span>{title}</span></h1>
          )}
          {status && (
            <p className="mh-status" data-on={status.on || undefined}>
              <i aria-hidden="true" />
              {status.text}
            </p>
          )}
        </div>
        {onRefresh && (
          <button type="button" className="mh-icon" onClick={onRefresh} disabled={refreshing} aria-label={es ? "Actualizar precios" : "Refresh prices"}>
            <RefreshCw size={19} className={refreshing ? "animate-spin" : ""} />
          </button>
        )}
        <button type="button" className="mh-avatar" onClick={onAccount} aria-label={es ? "Mi cuenta" : "Account"}>
          {initialsOf(userName)}
        </button>
      </div>
      {children}
    </header>
  );
}

// ---------------------------------------------------------------- barra de pestañas

export function MobileTabBar({
  tab, portfolioId, language, onGo, onPortfolio, moreOpen, onMore,
}: {
  tab: SidebarTabType;
  portfolioId: string;
  language: Lang;
  onGo: (t: SidebarTabType) => void;
  onPortfolio: () => void;
  moreOpen: boolean;
  onMore: () => void;
}) {
  const es = language === "ES";
  const items: { id: string; label: string; icon: LucideIcon; on: boolean; go: () => void }[] = [
    { id: "market", label: es ? "Mercado" : "Market", icon: TrendingUp, on: tab === "market", go: () => onGo("market") },
    { id: "portfolio", label: es ? "Cartera" : "Portfolio", icon: Briefcase, on: tab === "portfolios" && portfolioId === "user", go: onPortfolio },
    { id: "stocks", label: es ? "Buscar" : "Search", icon: Search, on: tab === "stocks", go: () => onGo("stocks") },
    { id: "dipfinder", label: "Dip Finder", icon: TrendingDown, on: tab === "dipfinder", go: () => onGo("dipfinder") },
  ];
  const inMore = moreOpen || !items.some((i) => i.on);
  return (
    <nav className="mt" aria-label={es ? "Navegación principal" : "Main navigation"}>
      {items.map((i) => (
        <button
          key={i.id}
          type="button"
          className="mt-item"
          aria-current={i.on ? "page" : undefined}
          data-on={(i.on && !moreOpen) || undefined}
          // Tocar la pestaña en la que ya se está vuelve arriba, como en las apps del sistema
          onClick={() => (i.on ? scrollAppTo(0, true) : i.go())}
        >
          <span className="mt-ico"><i.icon size={22} strokeWidth={i.on && !moreOpen ? 2.3 : 1.9} /></span>
          <span className="mt-label">{i.label}</span>
        </button>
      ))}
      <button type="button" className="mt-item" data-on={inMore || undefined} aria-haspopup="dialog" aria-expanded={moreOpen} onClick={onMore}>
        <span className="mt-ico"><Menu size={22} strokeWidth={inMore ? 2.3 : 1.9} /></span>
        <span className="mt-label">{es ? "Más" : "More"}</span>
      </button>
    </nav>
  );
}

// ---------------------------------------------------------------- hoja "Más"

function Row({ icon: Icon, label, note, tint, onClick, danger, on }: { icon: LucideIcon; label: string; note?: string; tint?: string; onClick: () => void; danger?: boolean; on?: boolean }) {
  return (
    <button type="button" className="ml-row" data-danger={danger || undefined} aria-current={on ? "page" : undefined} onClick={onClick}>
      <span className="ml-ico" style={tint ? { background: tint, color: "#fff" } : undefined}><Icon size={17} /></span>
      <span className="ml-text">
        <span>{label}</span>
        {note && <small>{note}</small>}
      </span>
      {!danger && <ChevronRight size={17} className="ml-go" />}
    </button>
  );
}

function Switch<T extends string>({ label, icon: Icon, value, options, onChange }: { label: string; icon: LucideIcon; value: T; options: { id: T; text: React.ReactNode; aria: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="ml-row ml-static">
      <span className="ml-ico"><Icon size={17} /></span>
      <span className="ml-text"><span>{label}</span></span>
      <span className="ml-seg" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.id} type="button" aria-pressed={value === o.id} aria-label={o.aria} onClick={() => onChange(o.id)}>{o.text}</button>
        ))}
      </span>
    </div>
  );
}

export function MoreSheet({
  onClose, tab, portfolioId, language, onLanguage, theme, onTheme, onGo, onInvestors, onTour, onGuide, userName, userEmail,
}: {
  onClose: () => void;
  tab: SidebarTabType;
  portfolioId: string;
  language: Lang;
  onLanguage: (l: Lang) => void;
  theme: "dark" | "light";
  onTheme: (t: "dark" | "light") => void;
  onGo: (t: SidebarTabType) => void;
  onInvestors: () => void;
  onTour: () => void;
  onGuide: () => void;
  userName: string;
  userEmail: string;
}) {
  const es = language === "ES";
  const { info, isPro } = usePlan();
  const go = (f: () => void) => () => { f(); onClose(); };
  const showUpgrade = info && info.reason !== "unconfigured" && !isPro;
  return (
    <Sheet onClose={onClose} label={es ? "Más opciones" : "More options"}>
      <button type="button" className="ml-user" onClick={go(() => onGo("account"))}>
        <span className="mh-avatar ml-avatar">{initialsOf(userName)}</span>
        <span className="ml-text">
          <span>{userName}</span>
          <small>{userEmail !== userName ? userEmail : es ? "Mi cuenta" : "My account"}</small>
        </span>
        <ChevronRight size={17} className="ml-go" />
      </button>
      {showUpgrade && (
        <button type="button" className="ml-pro" onClick={() => { onClose(); openUpgrade(); }}>
          <Crown size={18} />
          <span className="ml-text"><span>Investiando Pro</span><small>{es ? "7 días gratis" : "7 days free"}</small></span>
          <ChevronRight size={17} />
        </button>
      )}
      <div className="ml-group">
        <Row icon={SlidersHorizontal} tint="#0c6b47" label="Stock Screener" note={es ? "Filtra empresas por sus cifras" : "Filter companies by their figures"} on={tab === "screener"} onClick={go(() => onGo("screener"))} />
        <Row icon={Users} tint="#8a6a1f" label={es ? "Superinversores" : "Superinvestors"} note={es ? "Buffett, Ackman y 10 más" : "Buffett, Ackman and 10 more"} on={tab === "portfolios" && portfolioId !== "user"} onClick={go(onInvestors)} />
        <Row icon={Eye} tint="#2b5fa8" label={es ? "Lista de seguimiento" : "Watchlist"} on={tab === "watchlist"} onClick={go(() => onGo("watchlist"))} />
        <Row icon={CalendarDays} tint="#a3452f" label={es ? "Calendario de resultados" : "Earnings calendar"} on={tab === "earnings"} onClick={go(() => onGo("earnings"))} />
      </div>
      <div className="ml-group">
        <Switch label={es ? "Tema" : "Theme"} icon={theme === "light" ? Sun : Moon} value={theme} onChange={onTheme} options={[{ id: "light", text: <Sun size={15} />, aria: es ? "Claro" : "Light" }, { id: "dark", text: <Moon size={15} />, aria: es ? "Oscuro" : "Dark" }]} />
        <Switch label={es ? "Idioma" : "Language"} icon={FileText} value={language} onChange={onLanguage} options={[{ id: "ES", text: "ES", aria: "Español" }, { id: "EN", text: "EN", aria: "English" }]} />
      </div>
      <div className="ml-group">
        <Row icon={UserRound} label={es ? "Mi cuenta" : "Account"} on={tab === "account"} onClick={go(() => onGo("account"))} />
        <Row icon={CircleHelp} label={es ? "Ayuda y soporte" : "Help and support"} on={tab === "support"} onClick={go(() => onGo("support"))} />
        <Row icon={Route} label={es ? "Recorrido guiado" : "Guided tour"} onClick={go(onTour)} />
        <Row icon={FileText} label={es ? "Qué es investiando" : "What is investiando"} onClick={go(onGuide)} />
      </div>
      <div className="ml-group">
        <Row icon={LogOut} label={es ? "Cerrar sesión" : "Log out"} danger onClick={go(() => onGo("logout"))} />
      </div>
      <p className="ml-legal">
        <a href="/terms">{es ? "Términos" : "Terms"}</a>
        <a href="/privacy">{es ? "Privacidad" : "Privacy"}</a>
        <a href="/refunds">{es ? "Reembolsos" : "Refunds"}</a>
        <span>{es ? "Datos: SEC EDGAR, Yahoo Finance y Nasdaq" : "Data: SEC EDGAR, Yahoo Finance and Nasdaq"}</span>
      </p>
    </Sheet>
  );
}

// ---------------------------------------------------------------- hoja de carteras

export function PortfolioSheet({
  onClose, portfolios, activeId, language, onSelect, onRename, onDelete, onAdd, onEdit,
}: {
  onClose: () => void;
  portfolios: UserPortfolio[];
  activeId: string;
  language: Lang;
  onSelect: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (p: UserPortfolio) => void;
  onAdd: () => void;
  onEdit: () => void;
}) {
  const es = language === "ES";
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (renaming) input.current?.select(); }, [renaming]);
  const save = () => { if (renaming && name.trim()) onRename(renaming, name); setRenaming(null); };
  return (
    <Sheet onClose={onClose} title={es ? "Tus carteras" : "Your portfolios"} label={es ? "Tus carteras" : "Your portfolios"}>
      <div className="ml-group">
        {portfolios.map((p) => (
          <div key={p.id} className="ml-row ml-static" aria-current={p.id === activeId ? "true" : undefined}>
            {renaming === p.id ? (
              <form className="ml-rename" onSubmit={(e) => { e.preventDefault(); save(); }}>
                <input ref={input} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} enterKeyHint="done" aria-label={es ? "Nombre de la cartera" : "Portfolio name"} />
                <button type="submit" aria-label={es ? "Guardar nombre" : "Save name"}><Check size={18} /></button>
              </form>
            ) : (
              <>
                <button type="button" className="ml-pick" onClick={() => { onSelect(p.id); onClose(); }}>
                  <span className="ml-radio" aria-hidden="true">{p.id === activeId && <Check size={13} strokeWidth={3} />}</span>
                  <span className="ml-text"><span>{p.name}</span><small>{p.holdings.length} {es ? "posiciones" : "positions"}</small></span>
                </button>
                <button type="button" className="ml-act" onClick={() => { setName(p.name); setRenaming(p.id); }} aria-label={`${es ? "Renombrar" : "Rename"} ${p.name}`}><Pencil size={16} /></button>
                <button type="button" className="ml-act ml-del" onClick={() => { onClose(); onDelete(p); }} aria-label={`${es ? "Eliminar" : "Delete"} ${p.name}`}><Trash2 size={16} /></button>
              </>
            )}
          </div>
        ))}
      </div>
      <div className="ml-group">
        {portfolios.length > 0 && <Row icon={Pencil} label={es ? "Editar posiciones" : "Edit positions"} onClick={() => { onClose(); onEdit(); }} />}
        {portfolios.length < 2 && <Row icon={Plus} label={es ? "Añadir cartera" : "Add portfolio"} note={es ? `${portfolios.length} de 2 en uso` : `${portfolios.length} of 2 in use`} onClick={() => { onClose(); onAdd(); }} />}
      </div>
    </Sheet>
  );
}
