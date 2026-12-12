"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Trees,
  Compass,
  Layers,
  Database,
  ShieldAlert,
  ClipboardList,
  Wrench,
  BarChart3,
  Settings,
  Menu,
  ChevronLeft,
  ChevronRight,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sparkles,
  User,
  ShieldCheck,
  Stethoscope,
  Building2,
  Flame,
  Clock,
  Megaphone,
  Activity,
  Users,
  HeartPulse,
  TrendingUp
} from "lucide-react";
import { homePathForRole, isRouteAllowedForRole, type UserRole } from "@/lib/auth-rbac";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { NewReportAlert } from "@/components/NewReportAlert";

interface NavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: UserRole[];
  badge?: string;
  badgeVariant?: "default" | "secondary" | "destructive" | "outline" | "emerald" | "critical";
}

interface NavSection {
  title: string;
  items: NavItem[];
}

const NAV_SECTIONS: NavSection[] = [
  {
    title: "Canopy & Field",
    items: [
      {
        title: "Analytics",
        href: "/analytics",
        icon: Activity,
        roles: ["admin"]
      },
      {
        title: "Treatment Efficacy",
        href: "/analytics/treatment-efficacy",
        icon: TrendingUp,
        roles: ["admin"]
      },
      {
        title: "Supervisor Console",
        href: "/supervisor",
        icon: ShieldCheck,
        roles: ["supervisor"]
      },
      {
        title: "My Work",
        href: "/inspector",
        icon: Wrench,
        roles: ["field_inspector"]
      },
      {
        title: "Trees",
        href: "/trees",
        icon: Trees,
        roles: ["admin", "supervisor", "field_inspector"]
      },
      {
        title: "Spatial Map",
        href: "/map",
        icon: Compass,
        roles: ["admin", "supervisor", "field_inspector"]
      },
      {
        title: "Inspections",
        href: "/inspections",
        icon: Stethoscope,
        roles: ["admin", "supervisor", "field_inspector"]
      },
      {
        title: "Treatments & Diagnoses",
        href: "/treatments",
        icon: HeartPulse,
        roles: ["admin", "supervisor", "field_inspector"]
      },
      {
        title: "Triage",
        href: "/alerts",
        icon: ShieldAlert,
        roles: ["admin", "supervisor"]
      },
      {
        title: "Work Orders",
        href: "/work-orders",
        icon: Wrench,
        roles: ["admin", "supervisor"]
      }
    ]
  },
  {
    title: "Administration",
    items: [
      {
        title: "Staff & Assignments",
        href: "/admin/staff",
        icon: Users,
        roles: ["admin"]
      },
      {
        title: "SQL Console",
        href: "/console",
        icon: Database,
        roles: ["admin"]
      },
      {
        title: "Similarity Lab",
        href: "/similarity",
        icon: Layers,
        roles: ["admin", "supervisor"]
      },
      {
        title: "Query Planner",
        href: "/planner",
        icon: BarChart3,
        roles: ["admin", "supervisor"]
      },
      {
        title: "Database",
        href: "/admin/database",
        icon: ClipboardList,
        roles: ["admin"]
      },
      {
        title: "Citizen Reports",
        href: "/admin/reports",
        icon: Megaphone,
        roles: ["admin"]
      },
      {
        title: "System Audit",
        href: "/admin/audit",
        icon: ShieldCheck,
        roles: ["admin"]
      }
    ]
  }
];

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sessionUser, setSessionUser] = useState<{
    user_id: string;
    name: string;
    role: UserRole;
    zone?: string | null;
    assigned_ward_id: string | null;
    assigned_ward_name: string | null;
  } | null>(null);
  const [scopeMeta, setScopeMeta] = useState<{
    scope: "ward" | "zone" | "city";
    label: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/session")
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json();
      })
      .then(async (data) => {
        if (!active) return;
        const user = data?.session?.user;
        if (!user || user.role === "citizen_reporter") {
          router.replace("/login");
          return;
        }
        if (!isRouteAllowedForRole(pathname, user.role as UserRole)) {
          router.replace(homePathForRole(user.role as UserRole));
          return;
        }
        setSessionUser(user);

        const wardsData = await fetch("/api/wards")
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        if (!active) return;

        const scope: "ward" | "zone" | "city" =
          wardsData?.scope === "ward" || wardsData?.scope === "zone" || wardsData?.scope === "city"
            ? wardsData.scope
            : user.role === "field_inspector"
              ? "ward"
              : user.role === "supervisor"
                ? "zone"
                : "city";
        const features = Array.isArray(wardsData?.data?.features) ? wardsData.data.features : [];
        const wardNames: string[] = Array.isArray(wardsData?.ward_names)
          ? wardsData.ward_names
          : features.map((f: any) => String(f?.properties?.name ?? "")).filter(Boolean);

        let label = "City-wide";
        if (scope === "zone") {
          const zoneName = wardsData?.zone || user.zone || features[0]?.properties?.zone || "Zone";
          const count = wardNames.length || features.length || Number(wardsData?.count) || 0;
          label = count > 0 ? `${zoneName} zone (${count} ${count === 1 ? "ward" : "wards"})` : `${zoneName} zone`;
        } else if (scope === "ward") {
          const firstId = String(features[0]?.properties?.ward_id || user.assigned_ward_id || "");
          const wardNumMatch = firstId.match(/(\d+)$/);
          const wardNum = wardNumMatch ? Number(wardNumMatch[1]) : null;
          const wardName = wardNames[0] || features[0]?.properties?.name || user.assigned_ward_name || "Assigned Ward";
          label = wardNum ? `Ward ${wardNum} · ${wardName}` : wardName;
        }
        setScopeMeta({ scope, label });
      })
      .catch(() => {
        if (active) router.replace("/login");
      });
    return () => {
      active = false;
    };
  }, [router, pathname]);

  // The login cookie is shared by every tab: signing in elsewhere silently changes who this tab is.
  // Re-check on return to the tab and reload under the new identity instead of showing a stale one.
  useEffect(() => {
    if (!sessionUser) return;
    const recheck = () => {
      if (document.visibilityState !== "visible") return;
      fetch("/api/auth/session")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.session?.user?.user_id !== sessionUser.user_id) window.location.reload();
        })
        .catch(() => {});
    };
    document.addEventListener("visibilitychange", recheck);
    return () => document.removeEventListener("visibilitychange", recheck);
  }, [sessionUser]);

  const visibleSections = sessionUser
    ? NAV_SECTIONS.map((s) => ({
        ...s,
        items: s.items.filter((i) => i.roles.includes(sessionUser.role))
      })).filter((s) => s.items.length > 0)
    : [];

  const routeAllowed = sessionUser ? isRouteAllowedForRole(pathname, sessionUser.role) : false;

  const handleSignOut = async () => {
    await fetch("/api/auth/session", { method: "DELETE" }).catch(() => {});
    router.push("/login");
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setIsCollapsed((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <TooltipProvider delayDuration={0}>
      <div className="h-dvh bg-transparent flex flex-col font-sans text-slate-900 overflow-hidden">
        {/* Full-bleed Edge-to-Edge Workspace */}
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Top App Bar */}
          <header className="shrink-0 z-40 min-h-14 py-2 bg-white/55 backdrop-blur-md border-b border-white/70 px-3 sm:px-4 md:px-6 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Mobile Navigation Sheet */}
            <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Open navigation menu"
                  className="md:hidden h-10 w-10 text-slate-700 shrink-0"
                >
                  <Menu className="w-5 h-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="p-0 w-72 max-w-full bg-[#fbfbfa] flex flex-col">
                <div className="p-4 border-b border-border flex items-center gap-2.5 bg-white shrink-0">
                  <div className="w-7 h-7 bg-[#65a30d] text-slate-950 rounded-md flex items-center justify-center">
                    <Trees className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-mono font-semibold text-sm tracking-tight text-slate-900">everleafdb</div>
                    <div className="text-xs text-slate-500">Urban Forestry DBMS</div>
                  </div>
                </div>
                <div className="p-3 space-y-4 overflow-y-auto flex-1">
                  {visibleSections.map((section) => (
                    <div key={section.title} className="space-y-1">
                      <div className="px-3 text-xs font-medium text-slate-400 mb-1">
                        {section.title}
                      </div>
                      {section.items.map((item) => {
                        const isActive = pathname === item.href;
                        const Icon = item.icon;
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            onClick={() => setMobileMenuOpen(false)}
                            className={`flex items-center gap-2.5 px-3 py-2.5 min-h-10 rounded-lg text-sm transition-colors ${
                              isActive
                                ? "bg-white text-slate-900 border border-border font-medium"
                                : "text-slate-600 hover:bg-white/70 hover:text-slate-900"
                            }`}
                          >
                            <Icon className={`w-4 h-4 shrink-0 ${isActive ? "text-slate-900" : "text-slate-400"}`} />
                            <span className="truncate">{item.title}</span>
                          </Link>
                        );
                      })}
                    </div>
                  ))}
                </div>
                <div className="p-3.5 border-t border-[#e5eef0] bg-[#f4f8f9] text-xs shrink-0 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-400">Authority Session</div>
                    <div className="font-medium text-slate-900 truncate text-xs">
                      {scopeMeta ? scopeMeta.label : "Loading scope..."}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      handleSignOut();
                    }}
                    className="shrink-0 min-h-10 rounded-full border border-border bg-white hover:bg-secondary px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors"
                  >
                    Switch
                  </button>
                </div>
              </SheetContent>
            </Sheet>

            {/* Brand Logo & Desktop Sidebar Toggle */}
            <div className="flex items-center gap-2.5">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsCollapsed(!isCollapsed)}
                className="hidden md:flex h-8 w-8 text-slate-500 hover:text-slate-900 hover:bg-secondary rounded-lg"
                title={isCollapsed ? "Expand Sidebar (Ctrl+B)" : "Collapse Sidebar (Ctrl+B)"}
                aria-label={isCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
              >
                {isCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
              </Button>

              <Link href="/" className="flex items-center gap-2 hover:opacity-80 transition-opacity">
                <div className="w-6 h-6 rounded-md bg-[#84cc16] text-slate-950 flex items-center justify-center">
                  <Trees className="w-3.5 h-3.5" />
                </div>
                <span className="font-mono font-semibold text-sm tracking-tight text-slate-950">everleafdb</span>
              </Link>
            </div>
          </div>

          {sessionUser?.role === "admin" && (
            <div className="flex items-center sm:order-3 shrink-0">
              <Link href="/console">
                <Button size="sm" className="bg-[#1e3a42] hover:bg-[#162d33] text-white text-xs h-10 sm:h-8 px-3.5 sm:px-4 rounded-full">
                  SQL Console
                </Button>
              </Link>
            </div>
          )}

          {/* Right Header Controls: User / Role / Scope */}
          <div className="w-full sm:w-auto sm:ml-auto sm:order-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
            <span className="text-xs font-mono text-slate-600 truncate max-w-full">
              {sessionUser ? `${sessionUser.name} · ${sessionUser.role}` : "Verifying session..."}
            </span>
            {sessionUser && scopeMeta && (
              <span className="rounded-md border border-[#dce8eb] bg-[#f4f8f9] px-2 py-0.5 text-[11px] font-mono text-slate-700 truncate max-w-full">
                Scope: {scopeMeta.label}
              </span>
            )}
          </div>
        </header>

        {/* Master Workspace Layout */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Desktop Collapsible Clean Sidebar */}
          <aside
            className={`hidden md:flex flex-col border-r border-white/70 bg-white/45 backdrop-blur-sm transition-all duration-200 shrink-0 h-full relative z-30 ${
              isCollapsed ? "w-16" : "w-60"
            }`}
          >
            {/* Sidebar Navigation Items */}
            <div className="p-3 pb-6 space-y-5 flex-1 overflow-y-auto custom-scrollbar">
              {visibleSections.map((section) => (
                <div key={section.title} className="space-y-0.5">
                  {!isCollapsed && (
                    <div className="px-3 text-[11px] font-medium text-slate-400 mb-1.5">
                      {section.title}
                    </div>
                  )}

                  {section.items.map((item) => {
                    const isActive = pathname === item.href;
                    const Icon = item.icon;

                    if (isCollapsed) {
                      return (
                        <Tooltip key={item.href}>
                          <TooltipTrigger asChild>
                            <Link
                              href={item.href}
                              className={`w-10 h-10 mx-auto rounded-lg flex items-center justify-center transition-colors ${
                                isActive
                                  ? "bg-white text-slate-900 border border-border"
                                  : "text-slate-500 hover:bg-white/70 hover:text-slate-900"
                              }`}
                            >
                              <Icon className="w-4 h-4" />
                            </Link>
                          </TooltipTrigger>
                          <TooltipContent side="right" className="bg-[#141618] text-white text-xs">
                            <span>{item.title}</span>
                          </TooltipContent>
                        </Tooltip>
                      );
                    }

                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={`flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-[13px] transition-colors group ${
                          isActive
                            ? "bg-white text-slate-900 border border-border font-medium"
                            : "text-slate-600 hover:bg-white/70 hover:text-slate-900 font-normal"
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 transition-colors ${
                            isActive ? "text-slate-900" : "text-slate-400 group-hover:text-slate-700"
                          }`}
                        />
                        <span className="truncate">{item.title}</span>
                      </Link>
                    );
                  })}
                </div>
              ))}
            </div>

            {/* Sidebar User Tenant Footer */}
            {!isCollapsed && (
              <div className="p-3.5 border-t border-[#e5eef0] bg-[#f4f8f9] text-xs shrink-0 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-400">Authority Session</div>
                  <div className="font-medium text-slate-900 truncate text-xs">
                    {scopeMeta ? scopeMeta.label : "Loading scope..."}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="shrink-0 rounded-full border border-border bg-white hover:bg-secondary px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors"
                >
                  Switch
                </button>
              </div>
            )}
          </aside>

          {/* Main Content Viewport */}
          <main className="flex-1 min-w-0 overflow-y-auto bg-transparent [&_h1]:font-serif [&_h1]:font-normal [&_h1]:tracking-tight">
            {routeAllowed ? (
              children
            ) : (
              <div className="p-8 text-xs text-slate-500">Loading workspace...</div>
            )}
          </main>
        </div>
        </div>
      </div>
      {(sessionUser?.role === "supervisor" || sessionUser?.role === "admin") && (
        <NewReportAlert role={sessionUser.role} userId={sessionUser.user_id} />
      )}
    </TooltipProvider>
  );
}
