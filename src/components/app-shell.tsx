"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutDashboard,
  Building2,
  FolderKanban,
  Library,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Moon,
  Sun,
  LogOut,
  Menu,
  Check,
  ChevronsUpDown,
  ChevronRight,
  Search,
  X,
  CornerDownLeft,
} from "lucide-react";
import { cn } from "./ui";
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

type ClientList = Array<{ id: string; name: string; projects: Array<{ id: string; name: string }> }>;
type IconT = React.ComponentType<{ className?: string; strokeWidth?: number }>;

const TOP_NAV: Array<{ href: string; label: string; icon: IconT }> = [
  { href: "/dashboard", label: "Home", icon: LayoutDashboard },
  { href: "/clients", label: "Clients", icon: Building2 },
  { href: "/projects", label: "Projects", icon: FolderKanban },
];
const BOTTOM_NAV: Array<{ href: string; label: string; icon: IconT }> = [
  { href: "/libraries", label: "Industry libraries", icon: Library },
  { href: "/settings", label: "Settings", icon: Settings },
];

export const initials = (s: string) =>
  s
    .replace(/\([^)]*\)/g, " ")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((x) => x[0]!.toUpperCase())
    .join("") || "U";

async function postSelect(projectId: string | null) {
  await fetch("/api/select-project", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId }) });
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
  user: { name: string; email: string; role: string; workspace: string; canSignOut?: boolean };
  clients: ClientList;
  active: ShellCtx["active"];
  ai: AiInfo;
  stepStatus: Record<string, StepStatus>;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dark, setDark] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("pe-sidebar") === "1");
    } catch {
      /* ignore */
    }
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  // Ctrl/Cmd + K opens quick search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Keep the active workspace in sync with /p/<projectId>/... URLs.
  const urlProject = pathname.match(/^\/p\/([^/]+)/)?.[1] ?? null;
  useEffect(() => {
    if (urlProject && urlProject !== active?.projectId) postSelect(urlProject).then(() => router.refresh());
  }, [urlProject, active?.projectId, router]);

  const openProject = async (projectId: string, keepSection = true) => {
    await postSelect(projectId);
    const section = keepSection ? pathname.match(/^\/p\/[^/]+\/([^/?]+)/)?.[1] : undefined;
    router.push(section ? `/p/${projectId}/${section}` : `/p/${projectId}`);
    router.refresh();
    setMobileOpen(false);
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

  const doneCount = active ? STEPS.filter((s) => ["done", "skipped"].includes(stepStatus[s.key] ?? "todo")).length : 0;
  const section = pathname.match(/^\/p\/[^/]+\/([^/?]+)/)?.[1];
  const currentStep = STEPS.find((s) => (s.href === "client" ? !!active && pathname === `/clients/${active.clientId}` : section === s.href || (s.key === "export" && section === "coverage")));

  const sidebar = (mobile: boolean) => {
    const mini = collapsed && !mobile;
    return (
      <div className="flex h-full flex-col">
        {/* Brand */}
        <div className={cn("flex h-14 shrink-0 items-center gap-2.5 px-4", mini && "justify-center px-0")}>
          <div className="font-display flex h-7 w-7 shrink-0 items-center justify-center rounded bg-slate-900 text-[13px] font-semibold text-[#f7f5f1] dark:bg-slate-100 dark:text-slate-900">P</div>
          {!mini && (
            <div className="min-w-0 leading-tight">
              <div className="font-display truncate text-[16px] font-semibold text-slate-900 dark:text-white">P-Entity</div>
              <div className="truncate text-[11px] text-slate-500">Indian Marketers</div>
            </div>
          )}
          {mobile && (
            <button className="ml-auto rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close menu" onClick={() => setMobileOpen(false)}>
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <nav aria-label="Main navigation" className="scroll-thin flex-1 overflow-y-auto px-3 pb-3">
          <div className="space-y-0.5">
            {TOP_NAV.map((item) => (
              <NavLink key={item.href} item={item} mini={mini} active={pathname === item.href || (item.href !== "/clients" && pathname.startsWith(item.href + "/"))} onClick={() => setMobileOpen(false)} />
            ))}
          </div>

          {/* Project picker */}
          <div className="mt-5">
            {!mini && <div className="mb-1.5 px-2 text-[11px] text-slate-500">Current project</div>}
            <ProjectPicker clients={clients} active={active} mini={mini} onPick={(id) => openProject(id)} doneCount={doneCount} />
          </div>

          {/* Steps as a connected checklist */}
          <div className="mt-4">
            {!mini && <div className="mb-1.5 px-2 text-[11px] text-slate-500">Steps</div>}
            <ol className="relative">
              {STEPS.map((step, i) => {
                const st: StepStatus = active ? stepStatus[step.key] ?? "todo" : "todo";
                const isCurrent = currentStep?.key === step.key;
                const href = active ? stepHref(step, active.projectId, active.clientId) : "/projects";
                return (
                  <li key={step.key} className="relative">
                    <Link
                      href={href}
                      onClick={() => setMobileOpen(false)}
                      title={mini ? `${i + 1}. ${step.label} - ${STATUS_TEXT[st]}` : !active ? "Pick a project first" : STATUS_TEXT[st]}
                      aria-current={isCurrent ? "page" : undefined}
                      className={cn(
                        "group relative flex items-center gap-2.5 rounded px-2 py-[6px] text-[13px] transition-colors",
                        mini && "justify-center",
                        isCurrent ? "bg-slate-200/70 font-medium text-slate-900 dark:bg-slate-800 dark:text-white" : "text-slate-600 hover:bg-slate-200/50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100",
                        !active && "opacity-50",
                      )}
                    >
                      <StepBullet n={i + 1} status={st} current={isCurrent} />
                      {!mini && (
                        <span className="min-w-0 flex-1 truncate">
                          {step.label}
                          {step.optional && <span className="ml-1 text-[11px] font-normal text-slate-400 italic">optional</span>}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ol>
          </div>

          <div className="mt-5 space-y-0.5 border-t border-slate-200 pt-3 dark:border-slate-800">
            {BOTTOM_NAV.map((item) => (
              <NavLink key={item.href} item={item} mini={mini} active={pathname === item.href || pathname.startsWith(item.href + "/")} onClick={() => setMobileOpen(false)} />
            ))}
          </div>
        </nav>

        {!mobile && (
          <button
            onClick={() => {
              setCollapsed(!collapsed);
              try {
                localStorage.setItem("pe-sidebar", collapsed ? "0" : "1");
              } catch {
                /* ignore */
              }
            }}
            className={cn("flex h-10 shrink-0 items-center gap-2 border-t border-slate-200 px-5 text-xs text-slate-500 hover:text-slate-800 dark:border-slate-800 dark:hover:text-slate-200", mini && "justify-center px-0")}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            {!mini && "Collapse"}
          </button>
        )}
      </div>
    );
  };

  return (
    <AppCtx.Provider value={{ ai, role: user.role, active, stepStatus }}>
      <div className="flex min-h-screen">
        <aside className={cn("sticky top-0 hidden h-screen shrink-0 border-r border-slate-200 bg-[#efece6] transition-[width] duration-150 md:block dark:border-slate-800 dark:bg-[#1a1714]", collapsed ? "w-[60px]" : "w-60")}>
          {sidebar(false)}
        </aside>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 md:hidden">
            <div className="absolute inset-0 bg-slate-900/40" onClick={() => setMobileOpen(false)} />
            <aside className="pe-fade-in absolute top-0 left-0 h-full w-72 bg-[#efece6] shadow-pop dark:bg-[#1a1714]">{sidebar(true)}</aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-slate-200 bg-[#f7f5f1] px-4 md:px-8 dark:border-slate-800 dark:bg-[#141210]">
            <button className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-200/60 md:hidden dark:text-slate-300" aria-label="Open navigation" onClick={() => setMobileOpen(true)}>
              <Menu className="h-5 w-5" />
            </button>
            <Breadcrumbs active={active} step={currentStep?.label} pathname={pathname} />
            <div className="ml-auto flex items-center gap-2">
              <button
                onClick={() => setPaletteOpen(true)}
                className="hidden h-8 items-center gap-2 rounded-md border border-slate-300 bg-white px-2.5 text-[13px] text-slate-500 hover:text-slate-800 sm:flex dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
                aria-label="Quick search (Ctrl+K)"
              >
                <Search className="h-4 w-4" />
                <span className="hidden lg:inline">Jump to…</span>
                <kbd className="ml-2 hidden rounded border border-slate-200 bg-slate-50 px-1.5 font-sans text-[10px] text-slate-500 lg:inline dark:border-slate-700 dark:bg-slate-800">Ctrl K</kbd>
              </button>
              <button className="rounded-lg p-2 text-slate-500 hover:bg-slate-200/60 sm:hidden dark:hover:bg-slate-800" aria-label="Quick search" onClick={() => setPaletteOpen(true)}>
                <Search className="h-4 w-4" />
              </button>
              <Link
                href="/settings"
                className="hidden h-8 items-center gap-2 rounded-md px-2 text-xs text-slate-600 hover:bg-slate-200/60 sm:flex dark:text-slate-300 dark:hover:bg-slate-800"
                title={ai.configured ? `AI provider: ${ai.provider} (${ai.model})` : "No AI API key set. AI steps work by copy & paste into ChatGPT / Claude / Gemini."}
              >
                <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", ai.configured ? "bg-emerald-600" : "bg-amber-500")} />
                {ai.configured ? `AI: ${ai.provider}` : "AI: copy & paste"}
              </Link>
              <button onClick={toggleTheme} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} className="rounded-md p-2 text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800">
                {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
              <UserMenu user={user} />
            </div>
          </header>
          <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-7 md:px-10">{children}</main>
        </div>
      </div>
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} clients={clients} active={active} onOpenProject={(id) => openProject(id, false)} />}
    </AppCtx.Provider>
  );
}

function NavLink({ item, mini, active, onClick }: { item: { href: string; label: string; icon: IconT }; mini: boolean; active: boolean; onClick: () => void }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onClick}
      title={mini ? item.label : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2.5 rounded px-2 py-1.5 text-[13px] transition-colors",
        mini && "justify-center",
        active ? "bg-slate-200/70 font-medium text-slate-900 dark:bg-slate-800 dark:text-white" : "text-slate-600 hover:bg-slate-200/50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
      {!mini && <span className="truncate">{item.label}</span>}
    </Link>
  );
}

function StepBullet({ n, status, current }: { n: number; status: StepStatus; current: boolean }) {
  // Plain step numbers; status is a small mark beside them, not a coloured badge.
  const mark =
    status === "done" ? <Check className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" strokeWidth={2.5} /> :
    status === "attention" ? <span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> :
    status === "failed" ? <span className="h-1.5 w-1.5 rounded-full bg-red-600" /> :
    status === "progress" ? <span className="h-1.5 w-1.5 rounded-full bg-brand-500" /> :
    status === "skipped" ? <span className="text-[11px] text-slate-400">–</span> : null;
  return (
    <span className="flex shrink-0 items-center gap-1">
      <span className={cn("w-4 text-right text-[12px] tabular-nums", current ? "font-semibold text-slate-900 dark:text-white" : "text-slate-400")}>{n}</span>
      <span className="flex w-3.5 items-center justify-center">{mark}</span>
    </span>
  );
}

function ProjectPicker({ clients, active, mini, onPick, doneCount }: { clients: ClientList; active: ShellCtx["active"]; mini: boolean; onPick: (id: string) => void; doneCount: number }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const filtered = clients
    .map((c) => ({ ...c, projects: c.projects.filter((p) => !q || `${c.name} ${p.name}`.toLowerCase().includes(q.toLowerCase())) }))
    .filter((c) => c.projects.length);
  const pct = Math.round((doneCount / STEPS.length) * 100);
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={mini ? (active ? `${active.clientName} / ${active.projectName}` : "Pick a project") : undefined}
        className={cn(
          "w-full rounded-md border text-left transition-colors",
          active ? "border-slate-300 bg-[#f7f5f1] hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900" : "border-dashed border-slate-400 hover:bg-[#f7f5f1] dark:border-slate-600",
          mini ? "flex h-10 items-center justify-center" : "px-2.5 py-2",
        )}
      >
        {mini ? (
          <FolderKanban className="h-4 w-4 text-slate-600" strokeWidth={1.75} />
        ) : active ? (
          <>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11px] text-slate-500">{active.clientName}</div>
                <div className="truncate text-[13px] font-semibold text-slate-900 dark:text-white">{active.projectName}</div>
              </div>
              <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            </div>
            <div className="mt-2 flex items-center gap-2">
              <div className="h-[3px] flex-1 overflow-hidden bg-slate-200 dark:bg-slate-800">
                <div className="h-full bg-emerald-700 transition-all dark:bg-emerald-500" style={{ width: `${pct}%` }} />
              </div>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {doneCount} of {STEPS.length}
              </span>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 text-[13px] font-medium text-slate-700 dark:text-slate-200">
            <FolderKanban className="h-4 w-4" /> Pick a project to start
            <ChevronsUpDown className="ml-auto h-4 w-4 opacity-60" />
          </div>
        )}
      </button>
      {open && (
        <div className="pe-fade-in absolute top-full left-0 z-50 mt-1.5 w-72 rounded-xl border border-slate-200 bg-white p-1.5 shadow-pop dark:border-slate-700 dark:bg-slate-900" role="listbox">
          <div className="relative mb-1">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-400" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a project…" className="h-9 w-full rounded-lg bg-slate-50 pr-2 pl-8 text-[13px] outline-none focus:ring-2 focus:ring-brand-200 dark:bg-slate-800" />
          </div>
          <div className="scroll-thin max-h-72 overflow-y-auto">
            {filtered.length === 0 && (
              <div className="px-3 py-4 text-center text-xs text-slate-500">
                No projects.{" "}
                <Link href="/clients" className="text-brand-600 underline" onClick={() => setOpen(false)}>
                  Create one
                </Link>
              </div>
            )}
            {filtered.map((c) => (
              <div key={c.id} className="py-1">
                <div className="px-2.5 py-1 text-[11px] text-slate-500">{c.name}</div>
                {c.projects.map((p) => (
                  <button
                    key={p.id}
                    role="option"
                    aria-selected={active?.projectId === p.id}
                    onClick={() => {
                      setOpen(false);
                      onPick(p.id);
                    }}
                    className={cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-slate-100 dark:hover:bg-slate-800", active?.projectId === p.id && "bg-brand-50 font-medium text-brand-800 dark:bg-brand-900/40 dark:text-brand-100")}
                  >
                    <span className="flex-1 truncate">{p.name}</span>
                    {active?.projectId === p.id && <Check className="h-3.5 w-3.5" />}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <Link href="/clients" onClick={() => setOpen(false)} className="mt-1 block rounded-lg border-t border-slate-100 px-2.5 py-2 text-xs text-brand-600 hover:bg-slate-50 dark:border-slate-800 dark:text-brand-300 dark:hover:bg-slate-800">
            + New client or project
          </Link>
        </div>
      )}
    </div>
  );
}

function Breadcrumbs({ active, step, pathname }: { active: ShellCtx["active"]; step?: string; pathname: string }) {
  const crumbs: string[] = [];
  if (pathname.startsWith("/p/") && active) crumbs.push(active.clientName, active.projectName);
  else if (pathname.startsWith("/clients/") && active && step) crumbs.push(active.clientName);
  if (step) crumbs.push(step);
  else if (pathname === "/dashboard") crumbs.push("Home");
  else if (pathname.startsWith("/clients")) crumbs.push("Clients");
  else if (pathname.startsWith("/projects")) crumbs.push("Projects");
  else if (pathname.startsWith("/libraries")) crumbs.push("Industry libraries");
  else if (pathname.startsWith("/settings")) crumbs.push("Settings");
  else if (pathname.startsWith("/p/")) crumbs.push("Overview");
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1 text-[13px]">
      {crumbs.map((c, i) => (
        <span key={i} className="flex min-w-0 items-center gap-1">
          {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300 dark:text-slate-600" />}
          <span className={cn("truncate", i === crumbs.length - 1 ? "font-semibold text-slate-900 dark:text-white" : "hidden text-slate-500 sm:inline")}>{c}</span>
        </span>
      ))}
    </nav>
  );
}

function UserMenu({ user }: { user: { name: string; email: string; role: string; workspace: string; canSignOut?: boolean } }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(!open)} aria-label="Account menu" aria-expanded={open} className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-300 text-[11px] font-semibold text-slate-700 hover:bg-slate-200/60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
        {initials(user.name)}
      </button>
      {open && (
        <div className="pe-fade-in absolute top-full right-0 z-50 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-1.5 shadow-pop dark:border-slate-700 dark:bg-slate-900">
          <div className="px-3 py-2.5">
            <div className="truncate text-[13px] font-semibold">{user.name}</div>
            <div className="truncate text-xs text-slate-500">{user.email}</div>
            <div className="mt-1.5 inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 capitalize dark:bg-slate-800 dark:text-slate-300">
              {user.role} · {user.workspace}
            </div>
          </div>
          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          <Link href="/settings" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] hover:bg-slate-100 dark:hover:bg-slate-800">
            <Settings className="h-4 w-4 text-slate-400" /> Settings & team
          </Link>
          {user.canSignOut && (
            <button
              onClick={async () => {
                await fetch("/api/auth/logout", { method: "POST" });
                window.location.href = "/login";
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
            >
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* --------------------------- Ctrl+K quick search --------------------------- */

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  run: () => void;
}

function CommandPalette({ onClose, clients, active, onOpenProject }: { onClose: () => void; clients: ClientList; active: ShellCtx["active"]; onOpenProject: (id: string) => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const go = (href: string) => () => {
    router.push(href);
    onClose();
  };
  const items: PaletteItem[] = useMemo(() => {
    const list: PaletteItem[] = [];
    if (active)
      STEPS.forEach((s, i) => list.push({ id: `step-${s.key}`, group: `Steps · ${active.projectName}`, label: `${i + 1}. ${s.label}`, hint: s.what, run: go(stepHref(s, active.projectId, active.clientId)) }));
    if (active) list.push({ id: "coverage", group: `Steps · ${active.projectName}`, label: "Coverage dashboard", run: go(`/p/${active.projectId}/coverage`) });
    for (const c of clients)
      for (const p of c.projects)
        list.push({
          id: `proj-${p.id}`,
          group: "Projects",
          label: `${c.name} / ${p.name}`,
          run: () => {
            onOpenProject(p.id);
            onClose();
          },
        });
    for (const c of clients) list.push({ id: `client-${c.id}`, group: "Clients", label: c.name, run: go(`/clients/${c.id}`) });
    [...TOP_NAV, ...BOTTOM_NAV].forEach((n) => list.push({ id: `nav-${n.href}`, group: "Pages", label: n.label, run: go(n.href) }));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clients, active]);
  const filtered = items.filter((i) => !q || `${i.label} ${i.group}`.toLowerCase().includes(q.toLowerCase())).slice(0, 40);
  useEffect(() => setIdx(0), [q]);
  const groups = [...new Set(filtered.map((f) => f.group))];
  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center bg-slate-900/40 px-4 pt-[12vh]" onMouseDown={onClose}>
      <div
        className="pe-fade-in w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-pop dark:border-slate-700 dark:bg-slate-900"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Quick search"
      >
        <div className="flex items-center gap-2 border-b border-slate-100 px-4 dark:border-slate-800">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setIdx((i) => Math.min(i + 1, filtered.length - 1));
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setIdx((i) => Math.max(i - 1, 0));
              }
              if (e.key === "Enter" && filtered[idx]) filtered[idx].run();
            }}
            placeholder="Jump to a step, project, client or page…"
            className="h-14 flex-1 bg-transparent text-[15px] outline-none placeholder:text-slate-400 focus-visible:outline-none"
          />
          <kbd className="rounded border border-slate-200 px-1.5 text-[10px] text-slate-400 dark:border-slate-700">Esc</kbd>
        </div>
        <div className="scroll-thin max-h-[55vh] overflow-y-auto p-2">
          {filtered.length === 0 && <div className="py-8 text-center text-sm text-slate-500">Nothing found.</div>}
          {groups.map((g) => (
            <div key={g} className="mb-1">
              <div className="px-2.5 py-1.5 text-[11px] text-slate-500">{g}</div>
              {filtered
                .filter((f) => f.group === g)
                .map((f) => {
                  const i = filtered.indexOf(f);
                  return (
                    <button
                      key={f.id}
                      onMouseEnter={() => setIdx(i)}
                      onClick={f.run}
                      className={cn("flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left", i === idx ? "bg-brand-50 text-brand-900 dark:bg-brand-900/40 dark:text-white" : "text-slate-700 dark:text-slate-300")}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-medium">{f.label}</span>
                        {f.hint && <span className="block truncate text-xs text-slate-500">{f.hint}</span>}
                      </span>
                      {i === idx && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                    </button>
                  );
                })}
            </div>
          ))}
        </div>
        <div className="flex items-center gap-3 border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400 dark:border-slate-800">
          <span>↑ ↓ to move</span>
          <span>Enter to open</span>
          <span className="ml-auto">Ctrl K to toggle</span>
        </div>
      </div>
    </div>
  );
}
