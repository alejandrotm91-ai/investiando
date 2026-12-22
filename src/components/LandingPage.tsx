import React, { useState, useEffect, useRef } from "react";
import LandingShowcase from "./LandingShowcase";
import { apiErrorMessage, readJson } from "../lib/apiErrors";
import type { SessionUserInfo } from "../lib/session";
import { Turnstile, type TurnstileHandle } from "../lib/turnstile";
import { 
  LogIn, 
  UserPlus, 
  Mail, 
  Lock, 
  User, 
  ShieldCheck, 
  ArrowRight, 
  RefreshCw, 
  Inbox, 
  CheckCircle, 
  ExternalLink,
  ChevronRight,
  TrendingUp,
  Brain,
  Sliders,
  Calendar,
  X,
  Sparkles,
  Eye,
  EyeOff
} from "lucide-react";

interface LandingPageProps {
  onAuthSuccess: (user: SessionUserInfo) => void;
  /** "expired": llega aquí porque su sesión caducó o se cerró desde otro dispositivo */
  notice?: "expired" | null;
  language: "EN" | "ES";
  theme?: "light" | "dark";
  onThemeChange?: (t: "light" | "dark") => void;
  onLanguageChange?: (l: "EN" | "ES") => void;
}

export default function LandingPage({ onAuthSuccess, notice, language, theme = "dark", onThemeChange, onLanguageChange }: LandingPageProps) {
  const [mode, setMode] = useState<"hero" | "signin" | "signup" | "verify" | "forgot_request" | "forgot_reset">("hero");
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [emailToVerify, setEmailToVerify] = useState("");

  const [resetEmail, setResetEmail] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);

  // Cloudflare Turnstile (anti-bots): token de un solo uso que acompaña a registro, reenvío,
  // recuperación e inicio de sesión. Sin configurar en el servidor, captchaOn = false y no se exige.
  // null = aún no se sabe si el servidor lo exige (hasta que responde /api/auth/config): se espera igual
  const [captchaOn, setCaptchaOn] = useState<boolean | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captchaRef = useRef<TurnstileHandle>(null);
  const captchaPending = captchaOn !== false && !captchaToken;
  const renewCaptcha = () => captchaRef.current?.reset();

  // Lock background scroll when modal is open
  useEffect(() => {
    if (isAuthModalOpen) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [isAuthModalOpen]);

  // Sesión caducada: se abre directamente el inicio de sesión con el motivo
  useEffect(() => {
    if (notice !== "expired") return;
    setMode("signin");
    setError(language === "EN" ? "Your session has expired. Sign in again to continue." : "Tu sesión ha caducado. Inicia sesión de nuevo para continuar.");
    setIsAuthModalOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice]);

  const openAuthModal = (targetMode: "signin" | "signup") => {
    setError(null);
    setSuccessMsg(null);
    setMode(targetMode);
    setIsAuthModalOpen(true);
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      setError(language === "EN" ? "Please fill in all fields" : "Por favor, completa todos los campos");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/auth/signin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, turnstileToken: captchaToken }),
      });

      const data = await readJson(res);

      if (!res.ok) {
        if (res.status === 403 && data?.code === "EMAIL_NOT_VERIFIED") {
          setError(language === "EN"
            ? "Account pending verification. Check your email — it may be in Spam."
            : "Cuenta pendiente de verificación. Revisa tu correo — puede estar en Spam.");
          setEmailToVerify(email);
          setMode("verify");
          return;
        }
        setError(data?.code === "BAD_CREDENTIALS"
          ? (language === "EN"
            ? "Wrong email or password. If you don't have an account yet, create one below."
            : "Correo o contraseña incorrectos. Si aún no tienes cuenta, créala abajo.")
          : apiErrorMessage(data, res.status, language, { EN: "We couldn't sign you in. Try again.", ES: "No pudimos iniciar tu sesión. Inténtalo de nuevo." }));
        return;
      }

      setIsAuthModalOpen(false);
      onAuthSuccess(data.user);
    } catch (err) {
      setError(language === "EN" ? "Connection error" : "Error de conexión");
    } finally {
      setLoading(false);
      renewCaptcha();
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !email || !password || !confirmPassword) {
      setError(language === "EN" ? "Please fill in all fields" : "Por favor, completa todos los campos");
      return;
    }

    if (password !== confirmPassword) {
      setError(language === "EN" ? "Passwords do not match" : "Las contraseñas no coinciden");
      return;
    }

    if (password.length < 8) {
      setError(language === "EN" ? "The password must be at least 8 characters long" : "La contraseña debe tener al menos 8 caracteres");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password, turnstileToken: captchaToken }),
      });

      const data = await readJson(res);

      if (!res.ok) {
        setError(apiErrorMessage(data, res.status, language, { EN: "Registration failed", ES: "Error al registrarse" }));
        return;
      }

      setEmailToVerify(data.email);
      if (data.emailSent === false) {
        // La cuenta existe, pero el correo no salió: se puede pedir otro código desde esta pantalla
        setSuccessMsg(null);
        setError(language === "EN"
          ? "Account created, but we couldn't send the verification email. Tap \"Resend\" in a few minutes."
          : "Cuenta creada, pero no pudimos enviar el correo de verificación. Pulsa \"Reenviar\" en unos minutos.");
      } else {
        setSuccessMsg(language === "EN" ? "Account created! Verification email sent to your inbox." : "¡Cuenta creada! Correo de verificación enviado a tu bandeja de entrada.");
      }
      setMode("verify");
    } catch (err) {
      setError(language === "EN" ? "Connection error" : "Error de conexión");
    } finally {
      setLoading(false);
      renewCaptcha();
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verificationCode) {
      setError(language === "EN" ? "Please enter the 6-digit code" : "Por favor, introduce el código de 6 dígitos");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailToVerify, code: verificationCode }),
      });

      const data = await readJson(res);

      if (!res.ok) {
        setError(apiErrorMessage(data, res.status, language, { EN: "Verification failed", ES: "Código incorrecto o vencido" }));
        return;
      }

      setSuccessMsg(null);
      setIsAuthModalOpen(false);
      onAuthSuccess(data.user);
    } catch (err) {
      setError(language === "EN" ? "Connection error" : "Error de conexión");
    } finally {
      setLoading(false);
    }
  };

  const handleResendCode = async () => {
    setLoading(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const res = await fetch("/api/auth/resend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailToVerify, turnstileToken: captchaToken }),
      });

      const data = await readJson(res);

      if (!res.ok) {
        setError(apiErrorMessage(data, res.status, language, { EN: "Failed to resend code", ES: "No se pudo reenviar el código" }));
        return;
      }

      setSuccessMsg(language === "EN" ? "New verification code sent!" : "¡Se ha enviado un nuevo código!");
    } catch (err) {
      setError(language === "EN" ? "Connection error" : "Error de conexión");
    } finally {
      setLoading(false);
      renewCaptcha();
    }
  };

  const handleForgotRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetEmail) {
      setError(language === "EN" ? "Please enter your email address" : "Por favor, introduce tu correo electrónico");
      return;
    }

    setLoading(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const res = await fetch("/api/auth/forgot-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: resetEmail, turnstileToken: captchaToken }),
      });

      const data = await readJson(res);

      if (!res.ok) {
        setError(apiErrorMessage(data, res.status, language, { EN: "Failed to send reset code", ES: "No se pudo enviar el código de restablecimiento" }));
        return;
      }

      setSuccessMsg(language === "EN" ? "Reset code sent! Check your email." : "¡Código enviado! Revisa tu correo.");
      setMode("forgot_reset");
    } catch (err) {
      setError(language === "EN" ? "Connection error" : "Error de conexión");
    } finally {
      setLoading(false);
      renewCaptcha();
    }
  };

  const handleForgotReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetCode || !newPassword || !confirmNewPassword) {
      setError(language === "EN" ? "Please fill in all fields" : "Por favor, completa todos los campos");
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setError(language === "EN" ? "Passwords do not match" : "Las contraseñas no coinciden");
      return;
    }

    if (newPassword.length < 8) {
      setError(language === "EN" ? "The password must be at least 8 characters long" : "La contraseña debe tener al menos 8 caracteres");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/auth/forgot-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: resetEmail, code: resetCode, newPassword }),
      });

      const data = await readJson(res);

      if (!res.ok) {
        setError(apiErrorMessage(data, res.status, language, { EN: "Failed to reset password", ES: "No se pudo restablecer la contraseña" }));
        return;
      }

      setSuccessMsg(language === "EN" ? "Password reset successfully! Please sign in with your new password." : "¡Contraseña restablecida con éxito! Inicia sesión con tu nueva contraseña.");
      setMode("signin");
      setEmail(resetEmail); // autofill signin email field
    } catch (err) {
      setError(language === "EN" ? "Connection error" : "Error de conexión");
    } finally {
      setLoading(false);
    }
  };

  // Render Authentication Forms (used for both desktop panel and popup modal)
  const renderAuthContent = (isInsideModal: boolean) => {
    return (
      <div className="w-full">
        {/* Main Hero Default Form state / Quick actions */}
        {mode === "hero" && (
          <div className="space-y-6 py-2 text-center">
            <h3 className="text-lg font-bold text-white uppercase tracking-wider font-display">
              {language === "EN" ? "Connect Your Terminal" : "Conecta tu Terminal"}
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed px-2">
              {language === "EN" 
                ? "Access full real-time market quote synchronization and custom portfolios by securing your profile terminal."
                : "Accede a sincronización en tiempo real de cotizaciones y administra portafolios personalizados asegurando tu perfil."}
            </p>

            <div className="space-y-3 pt-2">
              <button 
                onClick={() => { setError(null); setSuccessMsg(null); setMode("signup"); }}
                className="w-full py-3 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold rounded-xl text-xs uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                <UserPlus size={15} />
                {language === "EN" ? "Create Free Account" : "Crear Cuenta de Terminal"}
                <ArrowRight size={14} />
              </button>

              <button 
                onClick={() => { setError(null); setSuccessMsg(null); setMode("signin"); }}
                className="w-full py-3 bg-slate-900 hover:bg-slate-850 text-white font-bold rounded-xl text-xs uppercase tracking-wider transition-all border border-slate-800 cursor-pointer flex items-center justify-center gap-2"
              >
                <LogIn size={15} />
                {language === "EN" ? "Sign In to Terminal" : "Iniciar Sesión"}
              </button>
            </div>

            <div className="pt-2 border-t border-slate-900 text-[10px] text-slate-500 leading-relaxed">
              {language === "EN" 
                ? "🔒 Features security protocols including multi-factor email verification"
                : "🔒 Incluye protocolos de seguridad con verificación de correo electrónico"}
            </div>
          </div>
        )}

        {/* SIGN IN STATE */}
        {mode === "signin" && (
          <form onSubmit={handleSignIn} className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white uppercase tracking-wider font-mono">
                {language === "EN" ? "Sign In" : "Iniciar Sesión"}
              </h3>
              {!isInsideModal && (
                <button 
                  type="button"
                  onClick={() => setMode("hero")}
                  className="text-[10px] text-slate-500 hover:text-white transition-colors cursor-pointer"
                >
                  {language === "EN" ? "Back" : "Atrás"}
                </button>
              )}
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs text-left leading-normal">
                {error}
              </div>
            )}

            {successMsg && (
              <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/20 text-emerald-400 text-xs text-left leading-normal flex items-start gap-1.5">
                <CheckCircle size={14} className="mt-0.5 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            <div className="space-y-3.5">
              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1 text-left">
                  {language === "EN" ? "Email Address" : "Correo Electrónico"}
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                  <input
                    autoComplete="username"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={language === "ES" ? "p. ej. inversor@investiando.app" : "e.g. investor@investiando.app"}
                    className="w-full bg-[#05070e] border border-slate-900 rounded-xl pl-9 pr-4 py-2.5 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1 text-left">
                  {language === "EN" ? "Password" : "Contraseña"}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                  <input
                    autoComplete="current-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-[#05070e] border border-slate-900 rounded-xl pl-9 pr-10 py-2.5 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-300 transition-colors focus:outline-none cursor-pointer"
                    title={showPassword ? (language === "EN" ? "Hide password" : "Ocultar contraseña") : (language === "EN" ? "Show password" : "Ver contraseña")}
                  >
                    {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
                <div className="flex justify-end mt-1.5">
                  <button 
                    type="button"
                    onClick={() => { setError(null); setSuccessMsg(null); setResetEmail(email); setMode("forgot_request"); }}
                    className="text-[11px] text-emerald-400 hover:underline cursor-pointer"
                  >
                    {language === "EN" ? "Forgot your password?" : "¿Olvidaste tu contraseña?"}
                  </button>
                </div>
              </div>
            </div>

            <button 
              type="submit"
              disabled={loading}
              className="w-full mt-2 py-2.5 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-slate-950 font-bold rounded-xl text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? <RefreshCw size={12} className="animate-spin" /> : <LogIn size={13} />}
              {language === "EN" ? "Access Terminal" : "Acceder a Terminal"}
            </button>

            <div className="text-center pt-2 text-[10px] text-slate-500">
              {language === "EN" ? "Don't have an account?" : "¿No tienes una cuenta?"}{" "}
              <button 
                type="button" 
                onClick={() => { setError(null); setSuccessMsg(null); setMode("signup"); }}
                className="text-emerald-400 hover:underline cursor-pointer"
              >
                {language === "EN" ? "Sign Up" : "Regístrate"}
              </button>
            </div>
          </form>
        )}

        {/* SIGN UP STATE */}
        {mode === "signup" && (
          <form onSubmit={handleSignUp} className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white uppercase tracking-wider font-mono">
                {language === "EN" ? "Sign Up" : "Crear Cuenta"}
              </h3>
              {!isInsideModal && (
                <button 
                  type="button"
                  onClick={() => setMode("hero")}
                  className="text-[10px] text-slate-500 hover:text-white transition-colors cursor-pointer"
                >
                  {language === "EN" ? "Back" : "Atrás"}
                </button>
              )}
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs text-left leading-normal">
                {error}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1 text-left">
                  {language === "EN" ? "Full Name" : "Nombre Completo"}
                </label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                  <input
                    autoComplete="name"
                    maxLength={80}
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={language === "ES" ? "p. ej. Ana García" : "e.g. John Doe"}
                    className="w-full bg-[#05070e] border border-slate-900 rounded-xl pl-9 pr-4 py-2 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1 text-left">
                  {language === "EN" ? "Email Address" : "Correo Electrónico"}
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                  <input
                    autoComplete="username"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={language === "ES" ? "p. ej. ana@example.com" : "e.g. john@example.com"}
                    className="w-full bg-[#05070e] border border-slate-900 rounded-xl pl-9 pr-4 py-2 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1 text-left">
                  {language === "EN" ? "Password" : "Contraseña"}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                  <input
                    autoComplete="new-password"
                    maxLength={128}
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-[#05070e] border border-slate-900 rounded-xl pl-9 pr-10 py-2 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-300 transition-colors focus:outline-none cursor-pointer"
                    title={showPassword ? (language === "EN" ? "Hide password" : "Ocultar contraseña") : (language === "EN" ? "Show password" : "Ver contraseña")}
                  >
                    {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
                <p className="text-[10px] text-slate-500 mt-1 text-left leading-snug">
                  {language === "EN"
                    ? "At least 8 characters. Avoid common or leaked passwords; a phrase of several words works well."
                    : "Mínimo 8 caracteres. Evita contraseñas conocidas o filtradas; una frase de varias palabras funciona bien."}
                </p>
              </div>

              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1 text-left">
                  {language === "EN" ? "Confirm Password" : "Confirmar Contraseña"}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                  <input
                    autoComplete="new-password"
                    maxLength={128}
                    type={showConfirmPassword ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-[#05070e] border border-slate-900 rounded-xl pl-9 pr-10 py-2 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-300 transition-colors focus:outline-none cursor-pointer"
                    title={showConfirmPassword ? (language === "EN" ? "Hide password" : "Ocultar contraseña") : (language === "EN" ? "Show password" : "Ver contraseña")}
                  >
                    {showConfirmPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </div>

            <button 
              type="submit"
              disabled={loading || captchaPending}
              className="w-full mt-1 py-2.5 bg-[#10b981] hover:bg-[#059669] disabled:opacity-50 text-slate-950 font-bold rounded-xl text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? <RefreshCw size={12} className="animate-spin" /> : <UserPlus size={13} />}
              {language === "EN" ? "Create Account & Send Code" : "Crear Cuenta y Recibir Código"}
            </button>

            <div className="text-center pt-1 text-[10px] text-slate-500">
              {language === "EN" ? "Already have an account?" : "¿Ya tienes una cuenta?"}{" "}
              <button 
                type="button" 
                onClick={() => { setError(null); setSuccessMsg(null); setMode("signin"); }}
                className="text-emerald-400 hover:underline cursor-pointer"
              >
                {language === "EN" ? "Sign In" : "Inicia Sesión"}
              </button>
            </div>
          </form>
        )}

        {/* EMAIL VERIFICATION MODE */}
        {mode === "verify" && (
          <form onSubmit={handleVerify} className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white uppercase tracking-wider font-mono flex items-center gap-1.5 text-amber-400">
                <ShieldCheck size={16} />
                {language === "EN" ? "Verify Code" : "Verificar Código"}
              </h3>
            </div>

            {successMsg && (
              <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/20 text-emerald-400 text-xs text-left leading-normal flex items-start gap-1.5">
                <CheckCircle size={14} className="mt-0.5 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs text-left leading-normal">
                {error}
              </div>
            )}

            <p className="text-[11px] text-slate-400 leading-normal text-left">
              {language === "EN" 
                ? "We sent a 6-digit confirmation code to your email. Check your inbox (or spam) or use the quick test inbox below." 
                : "Enviamos un correo con tu código de confirmación de 6 dígitos. Revisa tu bandeja de entrada real (o spam) o usa el buzón de pruebas abajo."}
            </p>

            <div>
              <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1 text-left">
                {language === "EN" ? "6-Digit Verification Code" : "Código de Verificación de 6 Dígitos"}
              </label>
              <input
                autoComplete="one-time-code"
                inputMode="numeric"
                type="text"
                maxLength={6}
                value={verificationCode}
                onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, ""))}
                placeholder={language === "ES" ? "p. ej. 123456" : "e.g. 123456"}
                className="w-full text-center bg-[#05070e] border border-slate-900 rounded-xl py-3 text-lg font-mono font-bold text-emerald-400 tracking-[0.4em] placeholder:tracking-normal placeholder:text-xs placeholder:text-slate-700 focus:outline-none focus:border-emerald-500"
                required
              />
            </div>

            <div className="flex gap-2">
              <button 
                type="submit"
                disabled={loading}
                className="flex-1 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold rounded-xl text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {loading ? <RefreshCw size={12} className="animate-spin" /> : <ShieldCheck size={14} />}
                {language === "EN" ? "Verify Code" : "Verificar Código"}
              </button>

              <button 
                type="button"
                onClick={handleResendCode}
                disabled={loading || captchaPending}
                className="px-4 py-2.5 bg-slate-900 hover:bg-slate-850 border border-slate-800 text-slate-300 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                title={language === "EN" ? "Resend Verification Code" : "Reenviar Código de Verificación"}
              >
                {language === "EN" ? "Resend" : "Reenviar"}
              </button>
            </div>

            <div className="text-center pt-1">
              <button 
                type="button" 
                onClick={() => { setError(null); setSuccessMsg(null); setMode("signup"); }}
                className="text-slate-500 hover:text-white text-xs transition-colors cursor-pointer underline"
              >
                {language === "EN" ? "Change Email Address" : "Cambiar Correo Electrónico"}
              </button>
            </div>
          </form>
        )}

        {/* FORGOT PASSWORD REQUEST STATE */}
        {mode === "forgot_request" && (
          <form onSubmit={handleForgotRequest} className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white uppercase tracking-wider font-mono text-emerald-400">
                {language === "EN" ? "Reset Password" : "Recuperar Contraseña"}
              </h3>
              <button 
                type="button"
                onClick={() => { setError(null); setSuccessMsg(null); setMode("signin"); }}
                className="text-[10px] text-slate-500 hover:text-white transition-colors cursor-pointer"
              >
                {language === "EN" ? "Back to Login" : "Volver"}
              </button>
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs text-left leading-normal">
                {error}
              </div>
            )}

            {successMsg && (
              <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/20 text-emerald-400 text-xs text-left leading-normal flex items-start gap-1.5">
                <CheckCircle size={14} className="mt-0.5 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            <p className="text-[11px] text-slate-400 leading-normal text-left">
              {language === "EN" 
                ? "Enter your email address below. We will send a 6-digit password recovery code to your inbox." 
                : "Introduce tu correo electrónico. Te enviaremos un código de 6 dígitos para restablecer tu contraseña directamente a tu correo."}
            </p>

            <div>
              <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1 text-left">
                {language === "EN" ? "Email Address" : "Correo Electrónico"}
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                <input
                  autoComplete="username"
                  type="email"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder={language === "ES" ? "p. ej. ana@example.com" : "e.g. john@example.com"}
                  className="w-full bg-[#05070e] border border-slate-900 rounded-xl pl-9 pr-4 py-2.5 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                  required
                />
              </div>
            </div>

            <button 
              type="submit"
              disabled={loading || captchaPending}
              className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-slate-950 font-bold rounded-xl text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {loading ? <RefreshCw size={12} className="animate-spin" /> : <Mail size={13} />}
              {language === "EN" ? "Send Recovery Code" : "Enviar Código de Recuperación"}
            </button>
          </form>
        )}

        {/* FORGOT PASSWORD RESET STATE */}
        {mode === "forgot_reset" && (
          <form onSubmit={handleForgotReset} className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white uppercase tracking-wider font-mono text-emerald-400">
                {language === "EN" ? "Enter Reset Code" : "Ingresar Código"}
              </h3>
              <button 
                type="button"
                onClick={() => { setError(null); setSuccessMsg(null); setMode("forgot_request"); }}
                className="text-[10px] text-slate-500 hover:text-white transition-colors cursor-pointer"
              >
                {language === "EN" ? "Change Email" : "Cambiar Correo"}
              </button>
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs text-left leading-normal">
                {error}
              </div>
            )}

            {successMsg && (
              <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/20 text-emerald-400 text-xs text-left leading-normal flex items-start gap-1.5">
                <CheckCircle size={14} className="mt-0.5 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            <p className="text-[11px] text-slate-400 leading-normal text-left">
              {language === "EN" 
                ? "We have sent a 6-digit recovery code to your email. Enter the code and set your new password below." 
                : "Hemos enviado un código de recuperación de 6 dígitos a tu correo. Ingresa el código y define tu nueva contraseña abajo."}
            </p>

            <div className="space-y-3">
              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1 text-left">
                  {language === "EN" ? "6-Digit Reset Code" : "Código de Recuperación (6 dígitos)"}
                </label>
                <input
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  type="text"
                  maxLength={6}
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ""))}
                  placeholder={language === "ES" ? "p. ej. 123456" : "e.g. 123456"}
                  className="w-full text-center bg-[#05070e] border border-slate-900 rounded-xl py-2.5 text-md font-mono font-bold text-emerald-400 tracking-[0.3em] placeholder:tracking-normal placeholder:text-xs placeholder:text-slate-700 focus:outline-none focus:border-emerald-500"
                  required
                />
              </div>

              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1 text-left">
                  {language === "EN" ? "New Password" : "Nueva Contraseña"}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                  <input
                    autoComplete="new-password"
                    maxLength={128}
                    type={showNewPassword ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-[#05070e] border border-slate-900 rounded-xl pl-9 pr-10 py-2 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-300 transition-colors focus:outline-none cursor-pointer"
                    title={showNewPassword ? (language === "EN" ? "Hide password" : "Ocultar contraseña") : (language === "EN" ? "Show password" : "Ver contraseña")}
                  >
                    {showNewPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
                <p className="text-[10px] text-slate-500 mt-1 text-left leading-snug">
                  {language === "EN"
                    ? "At least 8 characters. Avoid common or leaked passwords; a phrase of several words works well."
                    : "Mínimo 8 caracteres. Evita contraseñas conocidas o filtradas; una frase de varias palabras funciona bien."}
                </p>
              </div>

              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1 text-left">
                  {language === "EN" ? "Confirm New Password" : "Confirmar Nueva Contraseña"}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                  <input
                    autoComplete="new-password"
                    maxLength={128}
                    type={showConfirmNewPassword ? "text" : "password"}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-[#05070e] border border-slate-900 rounded-xl pl-9 pr-10 py-2 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmNewPassword(!showConfirmNewPassword)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-300 transition-colors focus:outline-none cursor-pointer"
                    title={showConfirmNewPassword ? (language === "EN" ? "Hide password" : "Ocultar contraseña") : (language === "EN" ? "Show password" : "Ver contraseña")}
                  >
                    {showConfirmNewPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </div>

            <button 
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-slate-950 font-bold rounded-xl text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {loading ? <RefreshCw size={12} className="animate-spin" /> : <CheckCircle size={13} />}
              {language === "EN" ? "Reset Password" : "Restablecer Contraseña"}
            </button>
          </form>
        )}

        {/* Verificación anti-bots (Turnstile): un único widget para todas las pantallas que la usan */}
        {(mode === "signin" || mode === "signup" || mode === "verify" || mode === "forgot_request") && (
          <div className="mt-4 space-y-2">
            <Turnstile ref={captchaRef} theme={theme} language={language} onToken={setCaptchaToken} onEnabled={setCaptchaOn} />
            {captchaPending && mode !== "signin" && (
              <p className="text-[10px] text-slate-500 text-center flex items-center justify-center gap-1.5">
                <RefreshCw size={10} className="animate-spin" />
                {language === "EN" ? "Checking you're not a robot…" : "Comprobando que no eres un robot…"}
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="w-full">
      {/* Presentación por secciones (LandingShowcase); los botones abren el modal de acceso */}
      <LandingShowcase
        language={language}
        theme={theme}
        onThemeChange={(t) => onThemeChange?.(t)}
        onLanguageChange={onLanguageChange}
        onSignIn={() => openAuthModal("signin")}
        onSignUp={() => openAuthModal("signup")}
      />

      {/* AUTHENTICATION POP-UP MODAL (For Mobile & Header button clicks) */}
      {isAuthModalOpen && (
        <div className="m-sheet fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 md:p-6 bg-black/85 backdrop-blur-md animate-in fade-in duration-200 overscroll-contain">
          <div className="w-full max-w-md bg-[#0f111a] border border-slate-800/90 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] relative animate-in zoom-in-95 duration-200">
            
            {/* Modal Top Bar */}
            <div className="px-5 py-4 border-b border-slate-800/80 bg-slate-950/60 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 bg-emerald-500/15 border border-emerald-500/30 rounded-lg flex items-center justify-center text-emerald-400 shadow-sm shadow-emerald-500/10">
                  {mode === "signup" ? <UserPlus size={14} /> : mode === "verify" ? <ShieldCheck size={14} /> : <LogIn size={14} />}
                </div>
                <div>
                  <h4 className="text-xs font-bold font-display uppercase tracking-wider text-white">
                    {mode === "signup" 
                      ? (language === "EN" ? "Create Account" : "Crear Cuenta")
                      : mode === "verify"
                      ? (language === "EN" ? "Email Verification" : "Verificación de Correo")
                      : mode === "forgot_request" || mode === "forgot_reset"
                      ? (language === "EN" ? "Account Recovery" : "Recuperar Cuenta")
                      : (language === "EN" ? "Terminal Sign In" : "Iniciar Sesión")}
                  </h4>
                  <span className="text-[10px] text-slate-500 font-mono block">{language === "ES" ? "terminal de investiando.app" : "investiando.app terminal"}</span>
                </div>
              </div>
              <button
                onClick={() => setIsAuthModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/60 transition-colors cursor-pointer"
                title={language === "EN" ? "Close" : "Cerrar"}
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="p-5 sm:p-6 overflow-y-auto no-scrollbar scrollbar-none space-y-4 [touch-action:pan-y] [-webkit-overflow-scrolling:touch]">
              {renderAuthContent(true)}
            </div>

          </div>
        </div>
      )}


    </div>
  );
}
