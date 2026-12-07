"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Search,
  LayoutDashboard,
  Trees,
  MapPin,
  ShieldAlert,
  Wrench,
  Database,
  Terminal,
  FileCheck2,
  PanelLeft,
  Menu,
  X,
  Leaf,
} from "lucide-react";

const HERO_NAV_LINKS = [
  { label: "Features", href: "#features" },
  { label: "Spatial Map", href: "/map" },
  { label: "Triage", href: "/alerts" },
  { label: "Analytics", href: "/analytics" },
  { label: "Console", href: "/console" },
];

const OVERVIEW_ROWS = [
  {
    label: "Tracked Trees",
    value: "142,850",
    note: "3NF registry",
  },
  {
    label: "Healthy Canopy",
    value: "89.4%",
    note: "Verified audits",
  },
  {
    label: "Active Alerts",
    value: "38",
    note: "Pending triage",
  },
  {
    label: "Vector Matches",
    value: "1,240",
    note: "HNSW indexed",
  },
  {
    label: "Work Orders",
    value: "64",
    note: "Field queue",
  },
];

const RECENT_INSPECTIONS = [
  {
    species: "Ficus benghalensis",
    tag: "BLR-KRM-0402",
    date: "2026-11-28",
    type: "Canopy & Root Check",
    dbh: "118 cm",
    status: "Healthy",
  },
  {
    species: "Azadirachta indica",
    tag: "BLR-IND-0118",
    date: "2026-11-27",
    type: "Fungal Similarity",
    dbh: "74 cm",
    status: "Triage",
  },
];

export function LandingHero() {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <section className="relative overflow-hidden bg-gradient-to-b from-[#d3e6e9] via-[#e9f2f0] to-[#f4efe3]">
      {/* Soft warm sunlight glow behind hero copy */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-12 mx-auto h-[460px] w-[780px] rounded-full bg-[radial-gradient(circle,rgba(255,250,235,0.85)_0%,rgba(255,250,235,0)_70%)] blur-2xl"
      />

      {/* Distant misty mountain silhouettes */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1440 420"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-0 bottom-24 sm:bottom-32 h-[320px] sm:h-[420px] w-full opacity-55"
      >
        <defs>
          <linearGradient id="mistMountainLeft" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#9ab0ae" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#e8efe9" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="mistMountainRight" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8fa8a6" stopOpacity="0.5" />
            <stop offset="100%" stopColor="#e8efe9" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M-40,340 Q120,170 290,230 T620,280 L620,420 L-40,420 Z"
          fill="url(#mistMountainLeft)"
        />
        <path
          d="M780,310 Q980,190 1160,210 T1480,150 L1480,420 L780,420 Z"
          fill="url(#mistMountainRight)"
        />
      </svg>

      {/* Transparent Floating Top Nav */}
      <header className="relative z-30 mx-auto flex max-w-6xl items-center justify-between px-5 sm:px-8 pt-5 pb-3">
        <Link
          href="/"
          className="flex items-center gap-2 text-slate-900 hover:opacity-80 transition-opacity"
        >
          <span className="font-mono text-sm font-semibold tracking-tight">
            everleafdb
          </span>
        </Link>

        <nav className="hidden md:flex items-center gap-7">
          {HERO_NAV_LINKS.map((item) => (
            <Link
              key={item.label}
              href={item.href}
              className="text-[13px] font-medium text-slate-700 hover:text-slate-950 transition-colors"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2.5">
          <Link
            href="/login"
            className="hidden sm:inline-flex items-center justify-center rounded-full bg-white/95 hover:bg-white px-4 py-2 text-xs font-medium text-slate-900 shadow-xs border border-black/5 transition-all"
          >
            Sign in
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label="Toggle navigation"
            className="md:hidden inline-flex items-center justify-center rounded-full bg-white/85 min-h-10 min-w-10 p-2 text-slate-800 border border-black/5"
          >
            {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Mobile Dropdown Menu */}
      {mobileOpen && (
        <div className="relative z-30 mx-5 mb-4 rounded-2xl bg-white/95 backdrop-blur-md p-4 shadow-lg border border-black/5 md:hidden">
          <div className="flex flex-col gap-2">
            {HERO_NAV_LINKS.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="min-h-10 flex items-center rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                {item.label}
              </Link>
            ))}
            <Link
              href="/login"
              onClick={() => setMobileOpen(false)}
              className="mt-1 min-h-10 inline-flex items-center justify-center rounded-full bg-[#141618] px-4 py-2 text-xs font-medium text-white"
            >
              Sign in
            </Link>
          </div>
        </div>
      )}

      {/* Centered Editorial Hero Copy */}
      <div className="relative z-20 mx-auto max-w-4xl px-5 pt-8 sm:pt-12 pb-8 text-center">
        <h1 className="font-serif text-[38px] sm:text-[52px] md:text-[62px] leading-[1.05] tracking-[-0.02em] text-[#14171a]">
          The database to understand your
          <br className="hidden sm:inline" />{" "}
          urban canopy <span className="italic">before it declines.</span>
        </h1>

        <p className="mx-auto mt-4 max-w-xl text-xs sm:text-[14px] leading-relaxed text-[#4a5568] font-normal">
          EverLeafDB unifies 3NF tree lifecycle records, PostGIS geospatial
          boundaries, and pgvector disease similarity search — before outbreaks
          spread across wards.
        </p>

        {/* Pill CTA Buttons */}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/login"
            className="inline-flex items-center gap-2 rounded-full bg-[#141618] hover:bg-black px-5 py-2.5 text-xs font-medium text-white shadow-md transition-all"
          >
            Start exploring <ArrowRight className="w-3.5 h-3.5" />
          </Link>
          <Link
            href="/map"
            className="inline-flex items-center gap-2 rounded-full bg-white/95 hover:bg-white px-5 py-2.5 text-xs font-medium text-[#141618] shadow-xs border border-black/5 transition-all"
          >
            Explore Spatial Map
          </Link>
        </div>
      </div>

      {/* Floating Dashboard Window Mockup */}
      <div className="relative z-10 mx-auto max-w-[940px] px-4 sm:px-6 mt-2">
        <div className="rounded-2xl bg-white/98 shadow-[0_28px_80px_-18px_rgba(15,23,42,0.24)] border border-white overflow-hidden">
          <div className="flex min-h-[340px] sm:min-h-[390px]">
            {/* Mockup Sidebar */}
            <aside className="hidden md:flex w-44 shrink-0 flex-col justify-between bg-[#fafafa] border-r border-slate-100 p-3.5 text-left">
              <div>
                <div className="flex items-center justify-between mb-5 px-1">
                  <div className="flex h-6 w-6 items-center justify-center rounded-md bg-[#84cc16] text-slate-950 shadow-2xs">
                    <Leaf className="w-3.5 h-3.5" />
                  </div>
                  <PanelLeft className="w-3.5 h-3.5 text-slate-400" />
                </div>

                <div className="text-[10px] font-medium text-slate-400 px-2 mb-1.5">
                  Main Menu
                </div>
                <div className="space-y-0.5 text-[11px] font-medium">
                  <Link
                    href="/analytics"
                    className="flex items-center gap-2 rounded-lg bg-white px-2.5 py-1.5 text-slate-900 shadow-2xs border border-slate-200/70"
                  >
                    <LayoutDashboard className="w-3.5 h-3.5 text-slate-700" />
                    Dashboard
                  </Link>
                  <Link
                    href="/trees"
                    className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100/70 transition-colors"
                  >
                    <Trees className="w-3.5 h-3.5" />
                    Tree Registry
                  </Link>
                  <Link
                    href="/map"
                    className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100/70 transition-colors"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    Spatial Map
                  </Link>
                  <Link
                    href="/alerts"
                    className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100/70 transition-colors"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Triage Alerts
                  </Link>
                  <Link
                    href="/work-orders"
                    className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100/70 transition-colors"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    Field Kanban
                  </Link>
                </div>

                <div className="text-[10px] font-medium text-slate-400 px-2 mt-4 mb-1.5">
                  Database
                </div>
                <div className="space-y-0.5 text-[11px] font-medium">
                  <Link
                    href="/console"
                    className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100/70 transition-colors"
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    SQL Console
                  </Link>
                  <Link
                    href="/similarity"
                    className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100/70 transition-colors"
                  >
                    <Database className="w-3.5 h-3.5" />
                    pgvector Lab
                  </Link>
                  <Link
                    href="/admin/audit"
                    className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100/70 transition-colors"
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    Audit Log
                  </Link>
                </div>
              </div>
            </aside>

            {/* Mockup Main Content */}
            <div className="flex-1 p-4 sm:p-6 bg-white text-left">
              {/* Top Breadcrumb + Search */}
              <div className="flex items-center justify-between gap-4 mb-4">
                <span className="text-[11px] text-slate-400 font-medium">
                  Dashboard / Overview
                </span>
                <div className="hidden sm:flex items-center gap-2 rounded-full bg-slate-50 border border-slate-200/70 px-3 py-1 text-[11px] text-slate-400 w-52">
                  <Search className="w-3 h-3 text-slate-400" />
                  <span>Search trees, wards...</span>
                </div>
              </div>

              {/* Greeting */}
              <div className="mb-4">
                <h2 className="text-base sm:text-lg font-semibold text-slate-900 tracking-tight">
                  Hello, Arborist 👋
                </h2>
                <p className="text-[11px] text-slate-400">
                  Here is a brief overview of your urban canopy &amp; PostGIS
                  telemetry
                </p>
              </div>

              {/* Clean Flat Overview Summary Strip */}
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 sm:p-4 grid grid-cols-2 sm:grid-cols-5 gap-3 sm:gap-0 sm:divide-x sm:divide-slate-200/80">
                {OVERVIEW_ROWS.map((item, idx) => (
                  <div
                    key={item.label}
                    className={idx > 0 ? "sm:pl-4" : ""}
                  >
                    <div className="text-[11px] font-medium text-slate-500 mb-1">
                      {item.label}
                    </div>
                    <div className="text-lg sm:text-[19px] font-semibold tracking-tight text-slate-900 tabular-nums">
                      {item.value}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      {item.note}
                    </div>
                  </div>
                ))}
              </div>

              {/* Lower Preview Row (partially tucked behind rolling green hills) */}
              <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-4 pb-16 sm:pb-24">
                <div className="md:col-span-2">
                  <div className="text-xs font-semibold text-slate-800 mb-2.5">
                    Recent Inspections
                  </div>
                  <div className="space-y-2">
                    {RECENT_INSPECTIONS.map((row) => (
                      <div
                        key={row.tag}
                        className="flex items-center justify-between gap-3 rounded-lg border border-slate-200/70 bg-white px-3 py-2 text-[11px]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="h-7 w-7 rounded-md bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                            <Trees className="w-3.5 h-3.5" />
                          </div>
                          <div className="truncate">
                            <div className="font-semibold text-slate-800 truncate">
                              {row.species}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {row.tag}
                            </div>
                          </div>
                        </div>
                        <span className="hidden sm:inline text-slate-500">
                          {row.date}
                        </span>
                        <span className="hidden sm:inline text-slate-600">
                          {row.type}
                        </span>
                        <span className="font-mono text-slate-700">
                          {row.dbh}
                        </span>
                        <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          {row.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3.5">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-slate-800">
                      Top Canopy Wards
                    </span>
                    <span className="h-5 w-5 rounded-full bg-slate-900 text-white text-[10px] flex items-center justify-center font-semibold">
                      4
                    </span>
                  </div>
                  <div className="space-y-2 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-600">Koramangala</span>
                      <span className="font-mono font-semibold text-slate-900">
                        42,180
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-600">Indiranagar</span>
                      <span className="font-mono font-semibold text-slate-900">
                        31,420
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sculptural Rolling Green Hills Overlapping Bottom of Mockup */}
      <div className="relative z-20 -mt-24 sm:-mt-32 md:-mt-40">
        <svg
          aria-hidden="true"
          viewBox="0 0 1440 340"
          preserveAspectRatio="none"
          className="block w-full h-[210px] sm:h-[260px] md:h-[310px]"
        >
          <defs>
            <linearGradient id="hillBack" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#94be32" />
              <stop offset="100%" stopColor="#4f7712" />
            </linearGradient>
            <linearGradient id="hillMid" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#a7cf3a" />
              <stop offset="45%" stopColor="#6c9a19" />
              <stop offset="100%" stopColor="#355509" />
            </linearGradient>
            <linearGradient id="hillFront" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#7cab1f" />
              <stop offset="45%" stopColor="#49700e" />
              <stop offset="100%" stopColor="#203705" />
            </linearGradient>
          </defs>

          {/* Back right sunlit ridge */}
          <path
            d="M420,250 C680,170 860,75 1110,85 C1290,92 1380,145 1440,170 L1440,340 L420,340 Z"
            fill="url(#hillBack)"
          />
          {/* Mid left sweeping crest */}
          <path
            d="M0,210 C180,140 340,100 560,155 C780,210 980,260 1440,190 L1440,340 L0,340 Z"
            fill="url(#hillMid)"
          />
          {/* Foreground deep shadowed valley & crest */}
          <path
            d="M0,265 C220,235 450,185 730,220 C1000,255 1210,205 1440,235 L1440,340 L0,340 Z"
            fill="url(#hillFront)"
          />
        </svg>

        {/* Powered-by / Stack Strip Overlaid on Dark Green Foreground */}
        <div className="bg-[#203705] pb-10 pt-1 px-5 text-center">
          <p className="text-[11px] font-medium text-white/70 mb-4 tracking-wide">
            Powered by enterprise spatial &amp; vector primitives
          </p>
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-x-8 sm:gap-x-12 gap-y-3 text-white/90">
            <span className="text-sm sm:text-base font-semibold tracking-tight">
              PostgreSQL 16
            </span>
            <span className="text-sm sm:text-base font-bold tracking-tight">
              PostGIS
            </span>
            <span className="text-sm sm:text-base font-mono font-semibold tracking-tight">
              pgvector
            </span>
            <span className="text-sm sm:text-base font-semibold tracking-tight">
              Next.js
            </span>
            <span className="text-sm sm:text-base font-serif italic font-semibold tracking-wide">
              Leaflet GIS
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
