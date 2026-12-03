import { redirect } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { getSessionUser } from "@/server/session";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage() {
  const u = await getSessionUser().catch(() => null);
  if (u) redirect("/dashboard");
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      {/* Brand panel */}
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-brand-600 via-brand-700 to-indigo-950 p-12 text-white lg:flex lg:flex-col">
        <div aria-hidden className="absolute -top-24 -right-24 h-96 w-96 rounded-full bg-white/10 blur-3xl" />
        <div aria-hidden className="absolute bottom-0 -left-20 h-72 w-72 rounded-full bg-indigo-400/20 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-sm font-bold ring-1 ring-white/30">PE</div>
          <div className="leading-tight">
            <div className="font-semibold">P-Entity Intelligence Engine</div>
            <div className="text-xs text-brand-100">Indian Marketers</div>
          </div>
        </div>
        <div className="relative mt-auto max-w-md">
          <h1 className="text-3xl font-semibold tracking-tight">From business understanding to validated-ready topic ideas.</h1>
          <ul className="mt-6 space-y-3 text-[15px] text-brand-50">
            {["Build the entity framework your customers actually think in", "Score what matters with clear, fixed decision factors", "Export a clean Excel workbook for manual SEO validation"].map((t) => (
              <li key={t} className="flex gap-2.5">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative mt-auto pt-10 text-xs text-brand-200">Internal tool · authorised team members only</div>
      </div>

      {/* Form */}
      <div className="flex items-center justify-center bg-[#f5f6fa] px-6 py-12 dark:bg-[#0b0e17]">
        <div className="pe-fade-in w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-sm font-bold text-white shadow-md shadow-brand-600/30">PE</div>
          </div>
          <h2 className="text-2xl font-semibold tracking-tight">Welcome back</h2>
          <p className="mt-1 text-sm text-slate-500">Sign in to continue to your projects.</p>
          <div className="mt-8">
            <LoginForm mode={process.env.AUTH_MODE === "supabase" ? "supabase" : "local"} />
          </div>
          <p className="mt-6 text-center text-xs text-slate-400">Trouble signing in? Ask a workspace admin to reset your account.</p>
        </div>
      </div>
    </div>
  );
}
