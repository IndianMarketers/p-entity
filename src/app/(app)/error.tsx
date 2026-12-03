"use client";
import { Button, Notice } from "@/components/ui";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-xl py-10">
      <Notice tone="error" title="Something went wrong loading this page">
        {error.message || "Unexpected error."} {error.digest && <span className="opacity-70">(ref {error.digest})</span>}
      </Notice>
      <Button className="mt-3" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
