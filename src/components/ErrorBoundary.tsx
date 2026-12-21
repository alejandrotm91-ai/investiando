import React from "react";

// Si una pantalla falla al pintarse, se muestra este aviso en su lugar en vez de dejar la app en blanco.
// `resetKey`: al cambiar (otra pestaña) se vuelve a intentar.

declare global { interface Window { reloadForUpdate?: () => boolean } }

/** Falta un trozo de código: se acaba de publicar otra versión. Cada navegador lo dice a su manera. */
const isMissingCode = (e: Error) => /dynamically imported module|importing a module script|module script failed|preload CSS/i.test(e.message);

interface Props { children: React.ReactNode; resetKey?: string; language?: "EN" | "ES" }
interface State { error: Error | null; updating: boolean }

export class ErrorBoundary extends React.Component<Props, State> {
  declare props: Props;
  declare setState: (s: Partial<State>) => void;
  state: State = { error: null, updating: false };

  static getDerivedStateFromError(error: Error): State {
    return { error, updating: isMissingCode(error) && !!window.reloadForUpdate?.() };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("UI error:", error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null, updating: false });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const lang = this.props.language ?? (document.documentElement.lang === "es" ? "ES" : "EN");
    const es = lang === "ES";
    const dark = document.documentElement.classList.contains("dark");
    const c = dark
      ? { bg: "#0f111a", line: "#262b3b", text: "#f1f5f9", muted: "#94a3b8", btn: "#10b981", on: "#04130d" }
      : { bg: "#ffffff", line: "#e3ded2", text: "#1b1917", muted: "#787366", btn: "#2b2a2e", on: "#ffffff" };
    if (this.state.updating) {
      return <p role="status" style={{ margin: "96px auto", textAlign: "center", fontSize: 14, color: c.muted }}>{es ? "Actualizando a la última versión…" : "Updating to the latest version…"}</p>;
    }
    return (
      <section role="alert" style={{ maxWidth: 520, margin: "64px auto", padding: 28, borderRadius: 20, background: c.bg, border: `1px solid ${c.line}`, textAlign: "center" }}>
        <h2 style={{ fontSize: 17, fontWeight: 700, color: c.text, margin: 0 }}>{es ? "Esta pantalla ha fallado" : "This screen failed to load"}</h2>
        <p style={{ fontSize: 14, lineHeight: 1.6, color: c.muted, margin: "10px 0 20px" }}>
          {es ? "Tus datos están a salvo. Recarga la página para seguir; si vuelve a pasar, escríbenos a hola@investiando.app." : "Your data is safe. Reload the page to continue; if it happens again, write to hola@investiando.app."}
        </p>
        <button type="button" onClick={() => window.location.reload()} style={{ minHeight: 44, padding: "0 20px", borderRadius: 12, border: 0, background: c.btn, color: c.on, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>
          {es ? "Recargar" : "Reload"}
        </button>
      </section>
    );
  }
}
