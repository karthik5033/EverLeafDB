"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import type { Tree } from "@/lib/db";
import { useCatalog } from "@/lib/use-catalog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import {
  Trees,
  Plus,
  Search,
  Filter,
  MapPin,
  ArrowRight,
  ShieldCheck,
  AlertTriangle,
  Database,
  Activity
} from "lucide-react";

export default function TreesDirectoryPage() {
  const { wards, trees: catalogTrees, loading: catalogLoading } = useCatalog();
  const [apiTrees, setApiTrees] = useState<Tree[] | null>(null);
  const trees = apiTrees ?? catalogTrees;
  const [search, setSearch] = useState("");
  const [selectedWard, setSelectedWard] = useState<string>("all");
  const [selectedStatus, setSelectedStatus] = useState<string>("all");

  useEffect(() => {
    if (wards.length === 1) {
      setSelectedWard(wards[0].ward_id);
    }
  }, [wards]);

  // Load the registry from the API (PostgreSQL when DATABASE_URL is set).
  useEffect(() => {
    let cancelled = false;
    fetch("/api/trees")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.success && Array.isArray(data.trees)) setApiTrees(data.trees);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredTrees = trees.filter((tree) => {
    const matchesSearch =
      tree.tag_number.toLowerCase().includes(search.toLowerCase()) ||
      tree.species_common.toLowerCase().includes(search.toLowerCase()) ||
      tree.species_scientific.toLowerCase().includes(search.toLowerCase());

    const matchesWard = selectedWard === "all" || tree.ward_id === selectedWard;
    const matchesStatus = selectedStatus === "all" || tree.health_status === selectedStatus;

    return matchesSearch && matchesWard && matchesStatus;
  });

  const totalHealthy = trees.filter((t) => t.health_status === "HEALTHY").length;
  const totalMonitor = trees.filter((t) => t.health_status === "MONITOR").length;
  const totalCritical = trees.filter(
    (t) => t.health_status === "CRITICAL" || t.health_status === "DISEASED"
  ).length;

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 md:p-8 max-w-7xl mx-auto space-y-6 pb-20">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200/80">
          <div>
            <h1 className="font-serif text-3xl sm:text-4xl text-slate-950 tracking-tight">
              Tree Directory
            </h1>
            <p className="text-sm text-slate-500 mt-1 max-w-2xl">
              3NF lifecycle records, dendrometric girth measurements, and PostGIS WGS-84 coordinates.
            </p>
          </div>

          <Link href="/trees/new" className="w-full sm:w-auto">
            <Button className="w-full sm:w-auto bg-[#1e3a42] hover:bg-[#162d33] text-white font-medium h-10 sm:h-9 text-xs rounded-full px-5">
              <Plus className="w-3.5 h-3.5 mr-1.5" />
              Register New Tree
            </Button>
          </Link>
        </div>

        {/* Flat Overview Summary Strip */}
        <div className="rounded-2xl border border-slate-200/80 bg-[#fafafa] p-4 grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-0 md:divide-x md:divide-slate-200/80">
          <div className="md:pr-4">
            <div className="text-xs text-slate-500">Cataloged Specimens</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 tabular-nums">
              {trees.length.toLocaleString()}
            </div>
            <div className="text-xs text-slate-400 mt-0.5">3NF relational records</div>
          </div>

          <div className="md:px-4">
            <div className="text-xs text-slate-500">Optimal Health</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 tabular-nums">
              {totalHealthy}
            </div>
            <div className="text-xs text-slate-400 mt-0.5">Condition score 5/5</div>
          </div>

          <div className="md:px-4">
            <div className="text-xs text-slate-500">Under Monitoring</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 tabular-nums">
              {totalMonitor}
            </div>
            <div className="text-xs text-slate-400 mt-0.5">Follow-up scheduled</div>
          </div>

          <div className="md:pl-4">
            <div className="text-xs text-slate-500">Critical Hazards</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 tabular-nums">
              {totalCritical}
            </div>
            <div className="text-xs text-slate-400 mt-0.5">Active alerts raised</div>
          </div>
        </div>

        {/* Filter Toolbar */}
        <Card className="p-3 bg-white border border-slate-200 shadow-xs rounded-xl">
          <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                placeholder="Search by specimen tag, common name, or scientific taxon..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-10 sm:h-9 text-base sm:text-xs bg-white border-slate-200 text-slate-900 placeholder:text-slate-400"
              />
            </div>

            <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2">
              <select
                value={selectedWard}
                onChange={(e) => setSelectedWard(e.target.value)}
                className="w-full sm:w-auto min-h-10 sm:min-h-0 bg-white border border-slate-200 text-base sm:text-xs rounded-lg px-3 py-2 text-slate-700 font-medium focus:outline-none focus:ring-1 focus:ring-slate-400"
              >
                {wards.length !== 1 && <option value="all">All Wards in Scope</option>}
                {catalogLoading && wards.length === 0 ? (
                  <option disabled>Loading…</option>
                ) : (
                  wards.map((w) => (
                    <option key={w.ward_id} value={w.ward_id}>
                      {w.name} (#{w.ward_number})
                    </option>
                  ))
                )}
              </select>

              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="w-full sm:w-auto min-h-10 sm:min-h-0 bg-white border border-slate-200 text-base sm:text-xs rounded-lg px-3 py-2 text-slate-700 font-medium focus:outline-none focus:ring-1 focus:ring-slate-400"
              >
                <option value="all">All Health States</option>
                <option value="HEALTHY">HEALTHY</option>
                <option value="MONITOR">MONITOR</option>
                <option value="DISEASED">DISEASED</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </div>
          </div>
        </Card>

        {/* Trees Data Table */}
        <Card className="bg-white border border-slate-200 shadow-xs rounded-xl overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50/80 border-b border-slate-200 hover:bg-slate-50/80">
                <TableHead className="text-[11px] font-bold text-slate-500 uppercase tracking-wider py-3">
                  Specimen Tag
                </TableHead>
                <TableHead className="text-[11px] font-bold text-slate-500 uppercase tracking-wider py-3">
                  Botanical Taxon
                </TableHead>
                <TableHead className="text-[11px] font-bold text-slate-500 uppercase tracking-wider py-3">
                  Municipal Ward
                </TableHead>
                <TableHead className="text-[11px] font-bold text-slate-500 uppercase tracking-wider py-3">
                  Coordinates (EPSG:4326)
                </TableHead>
                <TableHead className="text-[11px] font-bold text-slate-500 uppercase tracking-wider py-3">
                  Height / DBH
                </TableHead>
                <TableHead className="text-[11px] font-bold text-slate-500 uppercase tracking-wider py-3">
                  Health State
                </TableHead>
                <TableHead className="text-[11px] font-bold text-slate-500 uppercase tracking-wider py-3 text-right">
                  Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {catalogLoading && apiTrees === null && trees.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-10 text-slate-400 text-xs">
                    Loading…
                  </TableCell>
                </TableRow>
              ) : filteredTrees.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-10 text-slate-400 text-xs">
                    No registered specimens match the selected filters.
                  </TableCell>
                </TableRow>
              ) : (
                filteredTrees.map((tree) => {
                  const healthStateBadge = (status: string) => {
                    switch (status.toUpperCase()) {
                      case "HEALTHY":
                        return (
                          <Badge className="bg-slate-100 text-slate-800 border-slate-200 text-[10px] font-semibold">
                            HEALTHY
                          </Badge>
                        );
                      case "MONITOR":
                        return (
                          <Badge className="bg-amber-50 text-amber-800 border-amber-200 text-[10px] font-semibold">
                            MONITOR
                          </Badge>
                        );
                      case "CRITICAL":
                      case "DISEASED":
                        return (
                          <Badge className="bg-red-50 text-red-700 border-red-200 text-[10px] font-semibold">
                            {status.toUpperCase()}
                          </Badge>
                        );
                      default:
                        return (
                          <Badge variant="outline" className="text-[10px] text-slate-600">
                            {status}
                          </Badge>
                        );
                    }
                  };

                  return (
                    <TableRow key={tree.tree_id} className="border-b border-slate-100 hover:bg-slate-50/70 transition-colors">
                      <TableCell className="py-3">
                        <Link
                          href={`/trees/${tree.tree_id}`}
                          className="font-mono font-bold text-xs text-slate-900 hover:text-slate-600 hover:underline"
                        >
                          {tree.tag_number}
                        </Link>
                      </TableCell>
                      <TableCell className="py-3">
                        <div className="font-semibold text-xs text-slate-900">{tree.species_common}</div>
                        <div className="text-[11px] italic text-slate-500">{tree.species_scientific}</div>
                      </TableCell>
                      <TableCell className="py-3">
                        <div className="text-xs font-medium text-slate-800">{tree.ward_name}</div>
                        <div className="text-[10px] font-mono text-slate-400">{tree.ward_id}</div>
                      </TableCell>
                      <TableCell className="py-3 font-mono text-xs text-slate-600">
                        {tree.latitude.toFixed(4)}, {tree.longitude.toFixed(4)}
                      </TableCell>
                      <TableCell className="py-3 text-xs text-slate-700">
                        {tree.height_m}m / {tree.dbh_cm}cm
                      </TableCell>
                      <TableCell className="py-3">
                        {healthStateBadge(tree.health_status)}
                      </TableCell>
                      <TableCell className="py-3 text-right">
                        <Link
                          href={`/trees/${tree.tree_id}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-950 transition-colors"
                        >
                          Inspect <ArrowRight className="w-3 h-3 text-slate-400" />
                        </Link>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </Card>
      </div>
    </DashboardShell>
  );
}
