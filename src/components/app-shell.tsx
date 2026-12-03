"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import {
  LayoutDashboard,
  Building2,
  FolderKanban,
  Library,
  Boxes,
  SlidersHorizontal,
  Scale,
  MessageSquareText,
  MapPinned,
  Share2,
  Sparkles,
  ListChecks,
  Download,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Moon,
  Sun,
  LogOut,
  Menu,
  CircleAlert,
  Check,
} from "lucide-react";
import { cn, Select } from "./ui";
import { STEPS, STATUS_TEXT, stepHref, type StepStatus } from "@/lib/steps";

export interface AiInfo {
  configured: boolean;
  provider: string;
  model: string;
  missing: string[];
  embeddings: boolean;
  grounding: boolean;
}
interface ShellCtx {
  ai: AiInfo;
  role: string;
  active: { projectId: string; projectName: string; clientId: string; clientName: string } | null;
  stepStatus: Record<string, StepStatus>;
}
const AppCtx = createContext<ShellCtx>({ ai: { configured: false, provider: "none", model: "", missing: [], embeddings: false, grounding: false }, role: "viewer", active: null, stepStatus: {} });
export const useApp = () => useContext(AppCtx);

const TOP_NAV: Array<{ href: string; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { href: "/dashboard", label: "Home", icon: LayoutDashboard },
  { href: "/clients", label: "Clients", icon: Building2 },
  { href: "/projects", label: "Projects", icon: FolderKanban },
];
const BOTTOM_NAV = [
  { href: "/libraries", label: "Industry libraries", icon: Library },
  { href: "/settings", label: "Settings", icon: Settings },
];
const STEP_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  profile: Building2,
  entities: Boxes,
  variables: SlidersHorizontal,
  weighting: Scale,
  prompts: MessageSquareText,
  context: MapPinned,
  relationships: Share2,
  topics: Sparkles,
  review: ListChecks,
  export: Download,
};

function StatusDot({ status }: { status: StepStatus | undefined }) {
  const s = status ?? "todo";
  const cls: Record<StepStatus, string> = {
    done: "bg-emerald-500 text-white",
    attention: "bg-amber-500 text-white",
    progress: "bg-sky-500 text-white",
    failed: "bg-red-500 text-white",
    todo: "bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-300",
    skipped: "bg-slate-200 text-slate-400 dark:bg-slate-700",
  };
  return (
    <span title={STATUS_TEXT[s]} className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold", cls[s])}>
      {s === "done" ? <Check className="h-2.5 w-2.5" /> : s === "attention" ? "!" : s === "failed" ? "×" : s === "skipped" ? "–" : ""}
    </span>
  );
}

export function AppShell({
  children,
  user,
  clients,
  active,
  ai,
  stepStatus,
}: {
  children: React.ReactNode;
  user: { name: string; email: string; role: string; workspace: string };
  clients: Array<{ id: string; name: string; projects: Array<{ id: string; name: string }> }>;
  active: ShellCtx["active"];
  ai: AiInfo;
  stepStatus: Record<string, StepStatus>;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("pe-sidebar") === "1");
    } catch {
      /* ignore */
    }
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  // Keep the active workspace in sync with /p/<projectId>/... URLs.
  const urlProject = pathname.match(/^\/p\/([^/]+)/)?.[1] ?? null;
  useEffect(() => {
    if (urlProject && urlProject !== active?.projectId) {
      fetch("/api/select-project", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId: urlProject }) }).then(() => router.refresh());
    }
  }, [urlProject, active?.projectId, router]);

  const selectProject = async (projectId: string) => {
    await fetch("/api/select-project", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId: projectId || null }) });
    if (projectId) {
      const section = pathname.match(/^\/p\/[^/]+\/([^/?]+)/)?.[1];
      router.push(section ? `/p/${projectId}/${section}` : `/p/${projectId}`);
    }
    router.refresh();
  };

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("pe-theme", next ? "dark" : "light");
    } catch {
      /* ignore */
    }
  };

  const linkCls = (isActive: boolean) =>
    cn(
      "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] font-medium",
      isActive ? "bg-brand-700 text-white dark:bg-brand-600" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100",
    );
  const simpleLink = (item: { href: string; label: string; icon: React.ComponentType<{ className?: string }> }) => {
    const Icon = item.icon;
    const isActive = pathname === item.href || pathname.startsWith(item.href + "/");
    return (
      <Link key={item.href} href={item.href} onClick={() => setMobileOpen(false)} title={collapsed ? item.label : undefined} className={linkCls(isActive)}>
        <Icon className="h-4 w-4 shrink-0" />
        {!collapsed && <span className="truncate">{item.label}</span>}
      </Link>
    );
  };
  const section = pathname.match(/^\/p\/[^/]+\/([^/?]+)/)?.[1];
  const nav = (
    <nav aria-label="Main navigation" className="flex-1 space-y-0.5 overflow-y-auto px-2 py-3">
      {TOP_NAV.map(simpleLink)}
      <div className="mt-4 mb-1 px-2">
        {!collapsed && (
          <>
            <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">Project steps</div>
            <div className="truncate text-[11px] text-slate-500">{active ? `${active.clientName} / ${active.projectName}` : "Pick a project at the top first"}</div>
          </>
        )}
      </div>
      {STEPS.map((step, i) => {
        const Icon = STEP_ICONS[step.key];
        const href = active ? stepHref(step, active.projectId, active.clientId) : `/projects?select=${step.href === "client" ? "" : step.href}`;
        const isActive = step.href === "client" ? !!active && pathname === `/clients/${active.clientId}` : section === step.href || (step.key === "export" && section === "coverage");
        return (
          <Link
            key={step.key}
            href={href}
            onClick={() => setMobileOpen(false)}
            title={collapsed ? `${i + 1}. ${step.label}` : !active ? "Pick a project first" : STATUS_TEXT[stepStatus[step.key] ?? "todo"]}
            className={cn(linkCls(isActive), !active && "opacity-60")}
          >
            {collapsed ? <Icon className="h-4 w-4 shrink-0" /> : <StatusDot status={active ? stepStatus[step.key] : undefined} />}
            {!collapsed && (
              <span className="truncate">
                {i + 1}. {step.label}
                {step.optional && <span className="ml-1 text-[10px] opacity-60">(optional)</span>}
              </span>
            )}
          </Link>
        );
      })}
      <div className="my-3 border-t border-slate-200 dark:border-slate-800" />
      {BOTTOM_NAV.map(simpleLink)}
    </nav>
  );

  return (
    <AppCtx.Provider value={{ ai, role: user.role, active, stepStatus }}>
      <div className="flex min-h-screen">
        {/* Desktop sidebar */}
        <aside className={cn("sticky top-0 hidden h-screen shrink-0 flex-col border-r border-slate-200 bg-white transition-[width] md:flex dark:border-slate-800 dark:bg-slate-900", collapsed ? "w-14" : "w-60")}>
          <div className="flex h-14 items-center gap-2 border-b border-slate-200 px-3 dark:border-slate-800">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-brand-700 text-[11px] font-bold text-white">PE</div>
            {!collapsed && (
              <div className="min-w-0 leading-tight">
                <div className="truncate text-[13px] font-semibold">P-Entity Intelligence</div>
                <div className="truncate text-[11px] text-slate-500">Indian Marketers</div>
              </div>
            )}
          </div>
          {nav}
          <button
            onClick={() => {
              setCollapsed(!collapsed);
              try {
                localStorage.setItem("pe-sidebar", collapsed ? "0" : "1");
              } catch {
                /* ignore */
              }
            }}
            className="flex items-center gap-2 border-t border-slate-200 px-4 py-2.5 text-xs text-slate-500 hover:text-slate-800 dark:border-slate-800"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            {!collapsed && "Collapse"}
          </button>
        </aside>
        {/* Mobile sidebar */}
        {mobileOpen && (
          <div className="fixed inset-0 z-50 md:hidden">
            <div className="absolute inset-0 bg-slate-900/40" onClick={() => setMobileOpen(false)} />
            <aside className="absolute top-0 left-0 flex h-full w-64 flex-col bg-white dark:bg-slate-900">{nav}</aside>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
            <button className="md:hidden" aria-label="Open navigation" onClick={() => setMobileOpen(true)}>
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2">
              <span className="hidden text-xs text-slate-500 sm:inline">Workspace</span>
              <Select aria-label="Active client and project" value={active?.projectId ?? ""} onChange={(e) => selectProject(e.target.value)} className="h-8 w-[min(360px,55vw)]">
                <option value="">Select client / project...</option>
                {clients.map((c) => (
                  <optgroup key={c.id} label={c.name}>
                    {c.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {c.name} / {p.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            </div>
            {active && (
              <div className="hidden min-w-0 items-center gap-1.5 text-xs lg:flex">
                <span className="rounded bg-brand-50 px-2 py-1 font-medium text-brand-700 dark:bg-slate-800 dark:text-brand-100">Client: {active.clientName}</span>
                <span className="rounded bg-slate-100 px-2 py-1 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">Project: {active.projectName}</span>
              </div>
            )}
            <div className="ml-auto flex items-center gap-2">
              <Link
                href="/settings"
                className={cn("hidden items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium sm:flex", ai.configured ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300")}
                title={ai.configured ? `AI provider: ${ai.provider} (${ai.model})` : "No AI API key set. AI steps work by copying a prompt into ChatGPT / Claude / Gemini and pasting the answer back. Add a key in .env.local to run them automatically."}
              >
                {!ai.configured && <CircleAlert className="h-3 w-3" />}
                {ai.configured ? `AI: ${ai.provider} · ${ai.model}` : "AI: copy-paste mode"}
              </Link>
              <button onClick={toggleTheme} aria-label="Toggle dark mode" className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
                {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
              <div className="hidden text-right leading-tight sm:block">
                <div className="text-xs font-medium">{user.name}</div>
                <div className="text-[11px] text-slate-500">
                  {user.workspace} · {user.role}
                </div>
              </div>
              <button
                aria-label="Sign out"
                title="Sign out"
                onClick={async () => {
                  await fetch("/api/auth/logout", { method: "POST" });
                  window.location.href = "/login";
                }}
                className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </header>
          <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 md:px-6">{children}</main>
        </div>
      </div>
    </AppCtx.Provider>
  );
}
