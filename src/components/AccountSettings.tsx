import React, { lazy, Suspense } from "react";
import { User, Shield, Key } from "lucide-react";
import { SubscriptionCard } from "./ProUpgrade";
import AccountSecurity from "./AccountSecurity";
import { usePlan } from "../lib/billing";
import type { SessionUserInfo } from "../lib/session";

const AdminPanel = lazy(() => import("./AdminPanel"));

interface Props {
  language: "EN" | "ES";
  user: SessionUserInfo;
  theme?: "dark" | "light";
  onLogout: () => void;
  onAccountDeleted: () => void;
}

export default function AccountSettings({ language, user, theme = "dark", onLogout, onAccountDeleted }: Props) {
  const plan = usePlan();
  const createdAt = user.createdAt ?? null;

  const t = {
    EN: {
      title: "MY ACCOUNT PROFILE",
      desc: "Your plan and account details",
      subPreferences: "Account Info",
      pEmail: "Account Email",
      pTier: "Account Level",
      pJoined: "Member Since"
    },
    ES: {
      title: "PERFIL DE MI CUENTA",
      desc: "Tu plan y los datos de tu cuenta",
      subPreferences: "Información de la Cuenta",
      pEmail: "Correo de Cuenta",
      pTier: "Nivel de Cuenta",
      pJoined: "Miembro Desde",
    }
  }[language];

  const isES = language === "ES";
  const info = plan.info;
  const tierLabel = !info
    ? "—"
    : info.reason === "admin"
      ? (isES ? "Pro (administrador)" : "Pro (admin)")
      : info.plan === "pro"
        ? info.status === "trialing" ? (isES ? "Pro (prueba)" : "Pro (trial)") : "Pro"
        : (isES ? "Gratis" : "Free");
  const joinedLabel = createdAt
    ? new Date(createdAt).toLocaleDateString(isES ? "es-ES" : "en-US", { month: "long", year: "numeric" })
    : "—";


  return (
    <div className="space-y-6">
      {/* Title block */}
      <div className="max-lg:hidden flex flex-col md:flex-row md:items-center justify-between gap-4 bg-[#0a0c14]/40 border border-slate-900/40 p-6 rounded-2xl">
        <div>
          <h2 className="text-xl font-display font-bold text-white tracking-wide uppercase flex items-center gap-2">
            <User className="text-blue-400" size={20} />
            {t.title}
          </h2>
          <p className="text-xs text-slate-400 mt-1">{t.desc}</p>
        </div>
      </div>

      {/* Suscripción (plan gratuito / Pro con Paddle) */}
      <SubscriptionCard language={language} theme={theme} />

      <div className="grid grid-cols-1 gap-6">
        {/* Profile Card */}
        <div className="bg-[#0f111a]/80 backdrop-blur-md border border-slate-900/60 p-6 rounded-2xl flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-white tracking-wide mb-2 flex items-center gap-2 border-b border-slate-900/60 pb-3">
              <Shield size={15} className="text-emerald-400" />
              {t.subPreferences}
            </h3>

            <div className="space-y-4 mt-4 font-sans text-xs">
              <div className="flex justify-between items-center bg-slate-950/40 p-3 rounded-xl border border-slate-900">
                <span className="text-slate-500 font-semibold uppercase text-[10px]">{t.pEmail}</span>
                <span className="font-mono text-slate-200 font-medium">{user.email}</span>
              </div>

              <div className="flex justify-between items-center bg-slate-950/40 p-3 rounded-xl border border-slate-900">
                <span className="text-slate-500 font-semibold uppercase text-[10px]">{t.pTier}</span>
                <span className="font-semibold text-emerald-400 tracking-wide uppercase text-[10px] bg-emerald-500/10 px-2.5 py-0.5 rounded-full border border-emerald-500/20">
                  {tierLabel}
                </span>
              </div>

              <div className="flex justify-between items-center bg-slate-950/40 p-3 rounded-xl border border-slate-900">
                <span className="text-slate-500 font-semibold uppercase text-[10px]">{t.pJoined}</span>
                <span className="text-slate-300 font-medium">{joinedLabel}</span>
              </div>

            </div>
          </div>

          <div className="flex items-center gap-2.5 text-[10px] font-mono text-slate-500 bg-slate-950/40 p-3 rounded-xl border border-slate-900 mt-6 justify-center">
            <Key size={12} className="text-slate-600" />
            <span>{language === "ES" ? "Conexión cifrada (HTTPS)" : "Encrypted connection (HTTPS)"}</span>
          </div>
        </div>
      </div>

      <AccountSecurity language={language} theme={theme} user={user} onLogout={onLogout} onAccountDeleted={onAccountDeleted} />

      {user.isAdmin && (
        <Suspense fallback={null}>
          <AdminPanel language={language} />
        </Suspense>
      )}
    </div>
  );
}
