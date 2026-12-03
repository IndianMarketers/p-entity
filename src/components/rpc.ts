"use client";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { useToast } from "./ui/toast";

export class RpcError extends Error {
  constructor(
    message: string,
    public status: number,
    public details?: unknown,
  ) {
    super(message);
  }
}

export async function rpc<T = unknown>(action: string, input: unknown): Promise<T> {
  const res = await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (res.status === 401) {
    window.location.href = "/login";
    throw new RpcError("Session expired", 401);
  }
  if (!res.ok) throw new RpcError(body.error ?? `Request failed (${res.status})`, res.status, body.details);
  return body.result as T;
}

/** Runs an action with loading state, toast feedback and a server refresh. */
export function useAction() {
  const router = useRouter();
  const { push } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async <T = unknown,>(action: string, input: unknown, opts: { success?: string | ((r: T) => string); refresh?: boolean; key?: string; silent?: boolean } = {}) => {
      setBusy(opts.key ?? action);
      try {
        const r = await rpc<T>(action, input);
        if (opts.success) push({ kind: "success", title: typeof opts.success === "function" ? opts.success(r) : opts.success });
        if (opts.refresh !== false) router.refresh();
        return r;
      } catch (e) {
        if (!opts.silent) push({ kind: "error", title: "Action failed", detail: (e as Error).message });
        throw e;
      } finally {
        setBusy(null);
      }
    },
    [push, router],
  );
  return { run, busy };
}

export async function uploadForParse(file: File, allowed?: string[]) {
  const fd = new FormData();
  fd.append("file", file);
  if (allowed) fd.append("allowed", allowed.join(","));
  const res = await fetch("/api/upload/parse", { method: "POST", body: fd });
  const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(body.error ?? "Upload failed");
  return body.result as
    | { kind: "text"; filename: string; text: string }
    | { kind: "table"; filename: string; sheets: Array<{ name: string; headers: string[]; rows: Array<Record<string, string>>; rowNumbers: number[] }> };
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
