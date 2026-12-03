"use client";
import { useState } from "react";
import { Button, Input, Label, Notice } from "@/components/ui";

export function LoginForm({ mode }: { mode: "local" | "supabase" }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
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
        <Label htmlFor="email">Email</Label>
        <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div>
        <Label htmlFor="password">Password</Label>
        <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <Button type="submit" variant="primary" className="w-full" loading={busy}>
        Sign in
      </Button>
      <p className="text-[11px] text-slate-500">{mode === "supabase" ? "Credentials are verified by Supabase Auth." : "Local authentication. Accounts are created by a workspace admin."}</p>
    </form>
  );
}
