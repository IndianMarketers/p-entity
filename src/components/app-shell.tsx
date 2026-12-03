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
  PieChart,
  Download,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Moon,
  Sun,
  LogOut,
  Menu,
  CircleAlert,
} from "lucide-react";
import { cn, Select } from "./ui";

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
}
const AppCtx = createContext<ShellCtx>({ ai: { configured: false, provider: "none", model: "", missing: [], embeddings: false, grounding: false }, role: "viewer", active: null });
export const useApp = () => useContext(AppCtx);

const NAV: Array<{ href: string; label: string; icon: React.ComponentType<{ className?: string }>; project?: boolean }> = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/clients", label: "Clients", icon: Building2 },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/libraries", label: "Industry Libraries", icon: Library },
  { href: "entities", label: "Entity Master", icon: Boxes, project: true },
  { href: "variables", label: "Decision Variables", icon: SlidersHorizontal, project: true },
  { href: "weighting", label: "Entity Weighting", icon: Scale, project: true },
  { href: "prompts", label: "Prompt Mapping", icon: MessageSquareText, project: true },
  { href: "context", label: "Context Mapping", icon: MapPinned, project: true },
  { href: "relationships", label: "Entity Relationships", icon: Share2, project: true },
  { href: "topics", label: "Topic Generator", icon: Sparkles, project: true },
  { href: "review", label: "Topic Review", icon: ListChecks, project: true },
  { href: "coverage", label: "Coverage Dashboard", icon: PieChart, project: true },
  { href: "exports", label: "Exports", icon: Download, project: true },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppShell({
  children,
  user,
  clients,
  active,
  ai,
}: {
  children: React.ReactNode;
  user: { name: string; email: string; role: string; workspace: string };
  clients: Array<{ id: string; name: string; projects: Array<{ id: string; name: string }> }>;
  active: ShellCtx["active"];
  ai: AiInfo;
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

  const nav = (
    <nav aria-label="Main navigation" className="flex-1 space-y-0.5 overflow-y-auto px-2 py-3">
      {NAV.map((item, i) => {
        const href = item.project ? (active ? `/p/${active.projectId}/${item.href}` : `/projects?select=${item.href}`) : item.href;
        const isActive = item.project ? pathname.startsWith(`/p/`) && pathname.split("/")[3] === item.href : pathname === item.href || pathname.startsWith(item.href + "/");
        const Icon = item.icon;
        return (
          <div key={item.label}>
            {i === 4 && !collapsed && <div className="mt-3 mb-1 px-2 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">Project workspace</div>}
            {i === 14 && <div className="my-2 border-t border-slate-200 dark:border-slate-800" />}
            <Link
              href={href}
              onClick={() => setMobileOpen(false)}
              title={collapsed ? item.label : item.project && !active ? `${item.label} (select a project first)` : undefined}
              className={cn(
                "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] font-medium",
                isActive ? "bg-brand-700 text-white dark:bg-brand-600" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100",
                item.project && !active && "opacity-60",
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </Link>
          </div>
        );
      })}
    </nav>
  );

  return (
    <AppCtx.Provider value={{ ai, role: user.role, active }}>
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
                title={ai.configured ? `AI provider: ${ai.provider} (${ai.model})` : "No AI provider configured - manual structured import is available"}
              >
                {!ai.configured && <CircleAlert className="h-3 w-3" />}
                {ai.configured ? `AI: ${ai.provider} · ${ai.model}` : "AI not configured"}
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
