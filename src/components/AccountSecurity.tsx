import React, { useState } from "react";
import { Download, KeyRound, Loader2, LogOut, MonitorSmartphone, ShieldCheck, Trash2 } from "lucide-react";
import { apiErrorMessage, readJson } from "../lib/apiErrors";

// Mi Cuenta → Seguridad y datos: cambiar la contraseña, cerrar las demás sesiones, descargar los datos y
// eliminar la cuenta. Colores propios por tema (como ProUpgrade.tsx).

type Lang = "EN" | "ES";
interface Props {
  language: Lang;
  theme: "dark" | "light";
  user: { name: string; email: string; isAdmin?: boolean };
  onLogout: () => void;
  onAccountDeleted: () => void;
}
type Panel = "password" | "devices" | "delete" | null;

const palette = (theme: "dark" | "light") =>
  theme === "light"
    ? { panel: "#fbfaf7", card: "#ffffff", line: "#e3ded2", text: "#1b1917", muted: "#6b665a", input: "#ffffff", cta: "#2b2a2e", ctaText: "#ffffff", accent: "#047857", accentSoft: "#e6f4ec", danger: "#be123c", dangerSoft: "#fff1f2", dangerLine: "#fecdd3" }
    : { panel: "#0f111a", card: "#151826", line: "#262b3b", text: "#f1f5f9", muted: "#94a3b8", input: "#0b0d15", cta: "#10b981", ctaText: "#04130d", accent: "#34d399", accentSoft: "rgba(52,211,153,0.12)", danger: "#fb7185", dangerSoft: "rgba(244,63,94,0.10)", dangerLine: "rgba(244,63,94,0.35)" };

async function post(path: string, body: unknown, language: Lang): Promise<string | null> {
  try {
    const res = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return null;
    return apiErrorMessage(await readJson(res), res.status, language);
  } catch {
    return language === "ES" ? "Sin conexión. Inténtalo de nuevo." : "Connection error. Try again.";
  }
}

export default function AccountSecurity({ language, theme, user, onLogout, onAccountDeleted }: Props) {
  const es = language === "ES";
  const p = palette(theme);
  const [open, setOpen] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const toggle = (k: Panel) => {
    setOpen((o) => (o === k ? null : k));
    setMsg(null);
    setCurrent("");
    setNext("");
    setRepeat("");
    setConfirmDelete(false);
  };

  const run = async (fn: () => Promise<string | null>, okText: string, after?: () => void) => {
    setBusy(true);
    setMsg(null);
    const err = await fn();
    setBusy(false);
    if (err) return setMsg({ ok: false, text: err });
    after?.();
    setMsg({ ok: true, text: okText });
  };

  const changePassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (next.length < 8) return setMsg({ ok: false, text: es ? "La contraseña nueva debe tener al menos 8 caracteres." : "The new password must be at least 8 characters long." });
    if (next !== repeat) return setMsg({ ok: false, text: es ? "Las contraseñas nuevas no coinciden." : "The new passwords don't match." });
    void run(
      () => post("/api/user/change-password", { currentPassword: current, newPassword: next }, language),
      es ? "Contraseña cambiada. Hemos cerrado la sesión en tus demás dispositivos." : "Password changed. We signed you out on your other devices.",
      () => { setOpen(null); setCurrent(""); setNext(""); setRepeat(""); }
    );
  };

  const logoutOthers = () =>
    void run(
      () => post("/api/user/logout-others", {}, language),
      es ? "Sesión cerrada en los demás dispositivos. Puede tardar hasta 30 segundos en aplicarse." : "Signed out on your other devices. It can take up to 30 seconds to apply.",
      () => setOpen(null)
    );

  const download = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/user/get-cloud-data", { credentials: "same-origin" });
      const body = await readJson(res);
      if (!res.ok || !body?.data) throw new Error(apiErrorMessage(body, res.status, language));
      const url = URL.createObjectURL(new Blob([JSON.stringify(body.data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `investiando-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message || (es ? "No se pudieron descargar tus datos." : "Couldn't download your data.") });
    } finally {
      setBusy(false);
    }
  };

  const deleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmDelete) return;
    setBusy(true);
    setMsg(null);
    const err = await post("/api/user/delete-account", { password: current }, language);
    if (err) {
      setBusy(false);
      return setMsg({ ok: false, text: err });
    }
    onAccountDeleted();
  };

  const input: React.CSSProperties = { width: "100%", height: 42, borderRadius: 12, border: `1px solid ${p.line}`, background: p.input, color: p.text, padding: "0 12px", fontSize: 14 };
  const label: React.CSSProperties = { display: "block", fontSize: 12, fontWeight: 600, color: p.muted, marginBottom: 6 };
  const btn = (kind: "main" | "plain" | "danger"): React.CSSProperties => ({
    minHeight: 40, padding: "0 16px", borderRadius: 12, fontSize: 13, fontWeight: 700, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 7,
    ...(kind === "main" ? { background: p.cta, color: p.ctaText, border: "1px solid transparent" }
      : kind === "danger" ? { background: p.dangerSoft, color: p.danger, border: `1px solid ${p.dangerLine}` }
      : { background: p.card, color: p.text, border: `1px solid ${p.line}` }),
  });
  const spin = busy && <Loader2 size={14} className="animate-spin" />;

  const row = (icon: React.ReactNode, title: string, desc: string, action: React.ReactNode, panel?: React.ReactNode) => (
    <li style={{ listStyle: "none", borderTop: `1px solid ${p.line}`, padding: "16px 0" }}>
      <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 14 }}>
        <span aria-hidden="true" style={{ color: p.muted, flex: "none" }}>{icon}</span>
        <span style={{ flex: "1 1 240px", minWidth: 0 }}>
          <strong style={{ display: "block", fontSize: 14, color: p.text }}>{title}</strong>
          <span style={{ fontSize: 13, color: p.muted, lineHeight: 1.5 }}>{desc}</span>
        </span>
        {action}
      </span>
      {panel}
    </li>
  );

  return (
    <section id="account-security" aria-labelledby="account-security-title" className="rounded-2xl p-6" style={{ background: p.panel, border: `1px solid ${p.line}` }}>
      <span style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <span className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: p.accentSoft, color: p.accent, flex: "none" }}><ShieldCheck size={17} /></span>
        <h3 id="account-security-title" className="text-sm font-bold" style={{ color: p.text, margin: 0 }}>{es ? "Seguridad y datos" : "Security and data"}</h3>
      </span>

      {msg && (
        <p role="status" style={{ margin: "0 0 14px", padding: "10px 12px", borderRadius: 12, fontSize: 13, lineHeight: 1.5, background: msg.ok ? p.accentSoft : p.dangerSoft, color: msg.ok ? p.accent : p.danger }}>{msg.text}</p>
      )}

      <ul style={{ margin: 0, padding: 0 }}>
        {row(<KeyRound size={18} />, es ? "Contraseña" : "Password", es ? "Al cambiarla se cierra la sesión en tus demás dispositivos." : "Changing it signs you out on your other devices.",
          <button type="button" aria-expanded={open === "password"} style={btn("plain")} onClick={() => toggle("password")}>{open === "password" ? (es ? "Cancelar" : "Cancel") : es ? "Cambiar contraseña" : "Change password"}</button>,
          open === "password" && (
            <form onSubmit={changePassword} style={{ marginTop: 16, display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", alignItems: "end" }}>
              <input type="email" autoComplete="username" value={user.email} readOnly hidden />
              <label style={{ minWidth: 0 }}><span style={label}>{es ? "Contraseña actual" : "Current password"}</span>
                <input style={input} type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
              <label style={{ minWidth: 0 }}><span style={label}>{es ? "Contraseña nueva (mínimo 8)" : "New password (at least 8)"}</span>
                <input style={input} type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={next} onChange={(e) => setNext(e.target.value)} /></label>
              <label style={{ minWidth: 0 }}><span style={label}>{es ? "Repite la contraseña nueva" : "Repeat the new password"}</span>
                <input style={input} type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={repeat} onChange={(e) => setRepeat(e.target.value)} /></label>
              <button type="submit" disabled={busy} style={{ ...btn("main"), height: 42 }}>{spin}{es ? "Guardar" : "Save"}</button>
            </form>
          ))}
        {row(<MonitorSmartphone size={18} />, es ? "Otros dispositivos" : "Other devices", es ? "Cierra tu sesión en todos los navegadores menos en este." : "Sign out everywhere except this browser.",
          <button type="button" disabled={busy} style={btn("plain")} onClick={logoutOthers}>{es ? "Cerrar las demás sesiones" : "Sign out other devices"}</button>)}
        {row(<Download size={18} />, es ? "Tus datos" : "Your data", es ? "Descarga tus carteras, lista de seguimiento y simulaciones en un archivo JSON." : "Download your portfolios, watchlist and simulations as a JSON file.",
          <button type="button" disabled={busy} style={btn("plain")} onClick={() => void download()}>{es ? "Descargar" : "Download"}</button>)}
        {row(<LogOut size={18} />, es ? "Cerrar sesión" : "Sign out", es ? "También borra tus datos de este navegador. Tu cuenta los conserva." : "Also clears your data from this browser. Your account keeps it.",
          <button type="button" disabled={busy} style={btn("plain")} onClick={onLogout}>{es ? "Cerrar sesión" : "Sign out"}</button>)}
        {!user.isAdmin && row(<Trash2 size={18} />, es ? "Eliminar cuenta" : "Delete account", es ? "Borra tu cuenta y todos sus datos. No se puede deshacer." : "Deletes your account and all its data. This can't be undone.",
          <button type="button" aria-expanded={open === "delete"} style={btn(open === "delete" ? "plain" : "danger")} onClick={() => toggle("delete")}>{open === "delete" ? (es ? "Cancelar" : "Cancel") : es ? "Eliminar cuenta" : "Delete account"}</button>,
          open === "delete" && (
            <form onSubmit={(e) => void deleteAccount(e)} style={{ marginTop: 16, display: "grid", gap: 14, maxWidth: 420 }}>
              <input type="email" autoComplete="username" value={user.email} readOnly hidden />
              <label><span style={label}>{es ? "Escribe tu contraseña para confirmar" : "Enter your password to confirm"}</span>
                <input style={input} type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
              <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 13, color: p.text, lineHeight: 1.5 }}>
                <input type="checkbox" checked={confirmDelete} onChange={(e) => setConfirmDelete(e.target.checked)} style={{ marginTop: 3, width: 16, height: 16, flex: "none" }} />
                {es ? "Entiendo que se borrarán mis carteras, listas e informes y que no se pueden recuperar." : "I understand my portfolios, lists and reports will be deleted and can't be recovered."}
              </label>
              <button type="submit" disabled={busy || !confirmDelete || !current} style={{ ...btn("danger"), opacity: busy || !confirmDelete || !current ? 0.5 : 1 }}>{spin}{es ? "Eliminar mi cuenta para siempre" : "Delete my account forever"}</button>
            </form>
          ))}
      </ul>
    </section>
  );
}
