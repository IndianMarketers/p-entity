import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-2 text-center">
      <h1 className="text-lg font-semibold">Not found</h1>
      <p className="text-sm text-slate-500">This record does not exist or you do not have access to it.</p>
      <Link href="/dashboard" className="text-sm text-brand-600 underline">
        Back to dashboard
      </Link>
    </div>
  );
}
