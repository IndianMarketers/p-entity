"use client";
import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button, Input, Label, Notice } from "@/components/ui";

export function LoginForm({ mode }: { mode: "local" | "supabase" }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        const res = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
        const body = await res.json().catch(() => ({}));
        setBusy(false);
        if (!res.ok) setError(body.error ?? "Sign-in failed");
        else window.location.href = "/dashboard";
      }}
    >
      <div>
        <Label htmlFor="email">Work email</Label>
        <Input id="email" type="email" autoComplete="username" required autoFocus placeholder="you@agency.com" className="h-11" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div>
        <Label htmlFor="password">Password</Label>
        <div className="relative">
          <Input id="password" type={show ? "text" : "password"} autoComplete="current-password" required className="h-11 pr-10" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
            {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <Button type="submit" variant="primary" className="h-11 w-full text-sm" loading={busy}>
        Sign in
      </Button>
      <p className="text-center text-[11px] text-slate-500">{mode === "supabase" ? "Credentials are verified by Supabase Auth." : "Accounts are created by a workspace admin in Settings."}</p>
    </form>
  );
}
