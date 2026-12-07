"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Trees, FilePlus2, Search, LogOut } from "lucide-react";

const CITIZEN_NAV = [
  { label: "Report a Hazard", href: "/report", icon: FilePlus2 },
  { label: "Track Report", href: "/report/track", icon: Search },
];

export function CitizenShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  const handleSwitchPortal = async () => {
    await fetch("/api/auth/session", { method: "DELETE" }).catch(() => {});
    router.push("/login");
  };

  return (
    <div className="min-h-screen bg-transparent flex flex-col font-sans text-slate-900">
      <header className="sticky top-0 z-40 min-h-14 py-2 bg-white/55 backdrop-blur-md border-b border-white/70 px-3 sm:px-8 flex flex-wrap items-center justify-between gap-2 w-full">
        <div className="flex items-center gap-3">
          <Link href="/" className="flex items-center gap-2 hover:opacity-80 transition-opacity">
            <div className="w-6 h-6 rounded-md bg-[#84cc16] text-slate-950 flex items-center justify-center">
              <Trees className="w-3.5 h-3.5" />
            </div>
            <span className="font-mono font-semibold text-sm tracking-tight text-slate-950">
              everleafdb
            </span>
          </Link>
          <span className="text-xs text-slate-400 hidden sm:inline">/</span>
          <span className="text-xs font-medium text-slate-600 hidden sm:inline">
            Citizen Portal
          </span>
        </div>

        <nav className="order-3 sm:order-2 w-full sm:w-auto flex items-center gap-2 sm:gap-5">
          {CITIZEN_NAV.map((item) => {
            const isActive = pathname === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`min-h-10 sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs sm:text-[13px] transition-colors ${
                  isActive
                    ? "bg-white/95 text-slate-950 font-medium border border-black/5"
                    : "text-slate-700 hover:text-slate-950 hover:bg-white/50"
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={handleSwitchPortal}
          className="order-2 sm:order-3 min-h-10 sm:min-h-0 inline-flex items-center gap-1.5 rounded-full border border-black/5 bg-white/95 hover:bg-white px-3.5 sm:px-4 py-2 text-xs font-medium text-slate-800 transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Switch Portal</span>
        </button>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-3 sm:px-6 py-5 sm:py-8 [&_h1]:font-serif [&_h1]:font-normal [&_h1]:tracking-tight">
        {children}
      </main>
    </div>
  );
}
