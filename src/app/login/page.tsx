import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/session";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage() {
  const u = await getSessionUser().catch(() => null);
  if (u) redirect("/dashboard");
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 dark:bg-slate-950">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-brand-700 text-sm font-bold text-white">PE</div>
          <h1 className="text-lg font-semibold">P-Entity Intelligence Engine</h1>
          <p className="text-xs text-slate-500">Indian Marketers · internal research application</p>
        </div>
        <LoginForm mode={process.env.AUTH_MODE === "supabase" ? "supabase" : "local"} />
        <p className="mt-4 text-center text-[11px] text-slate-400">Authorised Indian Marketers team members only.</p>
      </div>
    </div>
  );
}
