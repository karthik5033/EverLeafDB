"use client";

import React, { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface WardOption {
  ward_id: number;
  ward_number: string;
  name: string;
  zone?: string | null;
}

interface AdminInfo {
  user_id: string;
  username: string;
  full_name: string;
  email: string;
}

interface StaffMember {
  user_id: string;
  username: string;
  full_name?: string;
  email: string;
  role: string;
  zone?: string | null;
  assigned_ward_id: number | null;
  assigned_ward_name: string | null;
  assigned_wards: WardOption[];
  open_work_orders: number;
  overdue_work_orders: number;
}

interface RollupRow {
  rollup_level: "ward" | "zone";
  ward_id: number | null;
  ward_number: string | null;
  ward_name: string | null;
  zone: string;
  total_reports: number;
  open_count: number;
  resolved_count: number;
  escalated_count: number;
  avg_resolution_hours: number | null;
  sla_breach_count: number;
}

interface EscalatedReport {
  report_id: string;
  tracking_code: string;
  ward_id: number | null;
  ward_name: string | null;
  ward_zone: string | null;
  hazard_category: string;
  urgency_level: string;
  description: string;
  status: string;
  sla_due_at: string | null;
  escalated_at: string | null;
  supervisor_name: string | null;
  routed_inspector_id: string | null;
  inspector_name: string | null;
}

export default function AdminStaffPage() {
  const [admin, setAdmin] = useState<AdminInfo | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [wards, setWards] = useState<WardOption[]>([]);
  const [rollup, setRollup] = useState<RollupRow[]>([]);
  const [escalatedReports, setEscalatedReports] = useState<EscalatedReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editingSupervisor, setEditingSupervisor] = useState<StaffMember | null>(null);
  const [selectedWardIds, setSelectedWardIds] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  // Escalated report Reassign / Close modals
  const [reassignTarget, setReassignTarget] = useState<EscalatedReport | null>(null);
  const [reassignInspectorId, setReassignInspectorId] = useState("");
  const [reassignNotes, setReassignNotes] = useState("");

  const [closeTarget, setCloseTarget] = useState<EscalatedReport | null>(null);
  const [closeStatus, setCloseStatus] = useState<"RESOLVED" | "REJECTED">("RESOLVED");
  const [closeSummary, setCloseSummary] = useState("");

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/staff");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load staff.");
      setAdmin(data.admin || null);
      setStaff(data.staff || []);
      setWards(data.wards || []);
      setRollup(data.rollup || []);
      setEscalatedReports(data.escalated_reports || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load staff.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const openAssignDialog = (member: StaffMember) => {
    setEditingSupervisor(member);
    const currentIds =
      member.assigned_wards.length > 0
        ? member.assigned_wards.map((w) => w.ward_id)
        : member.assigned_ward_id
        ? [member.assigned_ward_id]
        : [];
    setSelectedWardIds(currentIds);
  };

  const toggleWard = (wardId: number) => {
    setSelectedWardIds((prev) =>
      prev.includes(wardId) ? prev.filter((id) => id !== wardId) : [...prev, wardId]
    );
  };

  const handleSaveWards = async () => {
    if (!editingSupervisor) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/staff", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_id: editingSupervisor.user_id,
          ward_ids: selectedWardIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update wards.");
      setEditingSupervisor(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update wards.");
    } finally {
      setSaving(false);
    }
  };

  const openReassignDialog = (rep: EscalatedReport) => {
    setReassignTarget(rep);
    const inspectors = staff.filter((m) => m.role === "field_inspector");
    const wardInsp = inspectors.find((i) => i.assigned_ward_id === rep.ward_id);
    setReassignInspectorId(rep.routed_inspector_id || wardInsp?.user_id || inspectors[0]?.user_id || "");
    setReassignNotes("");
  };

  const handleReassignSubmit = async () => {
    if (!reassignTarget || !reassignInspectorId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/staff", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reassign_report",
          report_id: reassignTarget.report_id,
          assigned_to_user_id: reassignInspectorId,
          notes: reassignNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to reassign report.");
      setReassignTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reassign report.");
    } finally {
      setSaving(false);
    }
  };

  const openCloseDialog = (rep: EscalatedReport) => {
    setCloseTarget(rep);
    setCloseStatus("RESOLVED");
    setCloseSummary("");
  };

  const handleCloseSubmit = async () => {
    if (!closeTarget) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/staff", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "close_report",
          report_id: closeTarget.report_id,
          status: closeStatus,
          resolution_summary: closeSummary,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to close report.");
      setCloseTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to close report.");
    } finally {
      setSaving(false);
    }
  };

  const supervisors = staff.filter((m) => m.role === "supervisor");
  const inspectors = staff.filter((m) => m.role === "field_inspector");

  const zoneRollupByZone = new Map<string, RollupRow>();
  const wardRollupById = new Map<number, RollupRow>();
  for (const r of rollup) {
    if (r.rollup_level === "zone") zoneRollupByZone.set(r.zone, r);
    else if (r.ward_id !== null) wardRollupById.set(r.ward_id, r);
  }

  const cityTotals = rollup
    .filter((r) => r.rollup_level === "zone")
    .reduce(
      (acc, r) => ({
        open: acc.open + r.open_count,
        resolved: acc.resolved + r.resolved_count,
        escalated: acc.escalated + r.escalated_count,
      }),
      { open: 0, resolved: 0, escalated: 0 }
    );

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <h1 className="text-2xl text-slate-900">Staff &amp; Command Hierarchy</h1>
            <p className="text-xs text-slate-500 mt-1">
              City &gt; Zone Supervisor &gt; Wards &gt; Field Inspector with rollup counts and city escalations.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={loadData} disabled={loading}>
            Refresh
          </Button>
        </div>

        {error && (
          <div className="border border-border bg-white px-4 py-2.5 text-xs text-red-700 rounded-md">
            {error}
          </div>
        )}

        {/* 3-Level Command Hierarchy Tree */}
        <div className="bg-white border border-border rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-slate-50">
            <div>
              <div className="text-xs text-slate-500">Level 1 · City Authority</div>
              <div className="text-sm font-medium text-slate-900 break-words">
                {admin?.full_name || "Dr. S. Ramanathan"}{" "}
                <span className="font-mono text-xs text-slate-500 break-all">({admin?.email || "admin@everleaf.gov.in"})</span>
              </div>
            </div>
            <div className="text-xs font-mono text-slate-700">
              Open: {cityTotals.open} · Resolved: {cityTotals.resolved} · Escalated: {cityTotals.escalated}
            </div>
          </div>

          {loading ? (
            <div className="p-6 text-center text-xs text-slate-500">Loading command hierarchy...</div>
          ) : supervisors.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No zone supervisors found.</div>
          ) : (
            <div className="divide-y divide-border">
              {supervisors.map((sup) => {
                const zoneName = sup.zone || sup.assigned_wards[0]?.zone || "Unassigned";
                const zr = zoneRollupByZone.get(zoneName);
                const supWards =
                  sup.assigned_wards.length > 0
                    ? sup.assigned_wards
                    : wards.filter((w) => w.zone === zoneName);

                return (
                  <div key={sup.user_id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs text-slate-500">Level 2 · Zone Supervisor ({zoneName})</div>
                        <div className="text-sm font-medium text-slate-900 break-words">
                          {sup.full_name || sup.username}{" "}
                          <span className="font-mono text-xs text-slate-500 break-all">({sup.email})</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="text-xs font-mono text-slate-700">
                          Open: {zr?.open_count ?? 0} · Resolved: {zr?.resolved_count ?? 0} · Escalated: {zr?.escalated_count ?? 0}
                          {zr?.avg_resolution_hours != null ? ` · Avg ${zr.avg_resolution_hours}h` : ""}
                        </div>
                        <Button variant="outline" size="sm" onClick={() => openAssignDialog(sup)}>
                          Assign Wards
                        </Button>
                      </div>
                    </div>

                    <div className="sm:ml-4 sm:border-l border-border sm:pl-4 overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Ward</TableHead>
                            <TableHead>Field Inspector (Level 3)</TableHead>
                            <TableHead className="text-right">Open Reports</TableHead>
                            <TableHead className="text-right">Resolved</TableHead>
                            <TableHead className="text-right">Escalated</TableHead>
                            <TableHead className="text-right">Open Orders</TableHead>
                            <TableHead className="text-right">Overdue Orders</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {supWards.length === 0 ? (
                            <TableRow>
                              <TableCell colSpan={7} className="text-xs text-slate-500 py-3">
                                No wards assigned to this zone supervisor.
                              </TableCell>
                            </TableRow>
                          ) : (
                            supWards.map((w) => {
                              const wr = wardRollupById.get(w.ward_id);
                              const insp = inspectors.find((i) => i.assigned_ward_id === w.ward_id);
                              return (
                                <TableRow key={w.ward_id}>
                                  <TableCell className="text-xs">
                                    <span className="font-medium text-slate-900">{w.name}</span>{" "}
                                    <span className="font-mono text-slate-500">(#{w.ward_id})</span>
                                  </TableCell>
                                  <TableCell className="text-xs">
                                    {insp ? (
                                      <>
                                        <span className="text-slate-900">{insp.full_name || insp.username}</span>{" "}
                                        <span className="font-mono text-slate-500">({insp.email})</span>
                                      </>
                                    ) : (
                                      <span className="text-slate-400">Unassigned</span>
                                    )}
                                  </TableCell>
                                  <TableCell className="text-right text-xs tabular-nums">{wr?.open_count ?? 0}</TableCell>
                                  <TableCell className="text-right text-xs tabular-nums">{wr?.resolved_count ?? 0}</TableCell>
                                  <TableCell className="text-right text-xs tabular-nums">{wr?.escalated_count ?? 0}</TableCell>
                                  <TableCell className="text-right text-xs tabular-nums">{insp?.open_work_orders ?? 0}</TableCell>
                                  <TableCell className="text-right text-xs tabular-nums">{insp?.overdue_work_orders ?? 0}</TableCell>
                                </TableRow>
                              );
                            })
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Escalated to City Queue */}
        <div className="bg-white border border-border rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-border flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-700">Escalated to City ({escalatedReports.length})</span>
            <span className="text-[11px] text-slate-500">SLA-breached reports requiring city admin intervention</span>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tracking</TableHead>
                <TableHead>Ward &amp; Zone</TableHead>
                <TableHead>Category &amp; Urgency</TableHead>
                <TableHead>Zone Supervisor / Inspector</TableHead>
                <TableHead>SLA Due</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {escalatedReports.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-xs text-slate-500 py-6">
                    No reports currently escalated to city level.
                  </TableCell>
                </TableRow>
              ) : (
                escalatedReports.map((rep) => (
                  <TableRow key={rep.report_id}>
                    <TableCell className="font-mono text-xs">{rep.tracking_code}</TableCell>
                    <TableCell className="text-xs">
                      <div className="text-slate-900">{rep.ward_name || "—"}</div>
                      <div className="text-slate-500">{rep.ward_zone || "—"}</div>
                    </TableCell>
                    <TableCell className="text-xs">
                      <div>{rep.hazard_category}</div>
                      <div className="text-slate-500">{rep.urgency_level}</div>
                    </TableCell>
                    <TableCell className="text-xs">
                      <div>Sup: {rep.supervisor_name || "—"}</div>
                      <div className="text-slate-500">Insp: {rep.inspector_name || "—"}</div>
                    </TableCell>
                    <TableCell className="text-xs font-mono">
                      {rep.sla_due_at ? new Date(rep.sla_due_at).toLocaleString() : "—"}
                    </TableCell>
                    <TableCell className="text-right space-x-2 whitespace-nowrap">
                      <Button variant="outline" size="sm" onClick={() => openReassignDialog(rep)}>
                        Reassign
                      </Button>
                      <Button size="sm" onClick={() => openCloseDialog(rep)}>
                        Close
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        {/* Assign Wards Dialog */}
        <Dialog open={Boolean(editingSupervisor)} onOpenChange={(o) => !o && setEditingSupervisor(null)}>
          <DialogContent className="max-w-md bg-white">
            <DialogHeader>
              <DialogTitle className="text-base font-medium">
                Assign Wards — {editingSupervisor?.full_name || editingSupervisor?.username}
              </DialogTitle>
            </DialogHeader>
            <div className="max-h-72 overflow-y-auto divide-y divide-border border border-border rounded-md">
              {wards.map((w) => {
                const checked = selectedWardIds.includes(w.ward_id);
                return (
                  <label
                    key={w.ward_id}
                    className="flex items-center gap-3 px-3 py-2.5 min-h-10 text-xs cursor-pointer hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleWard(w.ward_id)}
                      className="rounded border-slate-300"
                    />
                    <span className="font-mono text-slate-500">{w.ward_number}</span>
                    <span className="text-slate-900">{w.name}</span>
                    {w.zone && <span className="ml-auto text-slate-400">{w.zone}</span>}
                  </label>
                );
              })}
            </div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setEditingSupervisor(null)}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleSaveWards} disabled={saving}>
                {saving ? "Saving..." : "Save"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Reassign Escalated Report Dialog */}
        <Dialog open={Boolean(reassignTarget)} onOpenChange={(o) => !o && setReassignTarget(null)}>
          <DialogContent className="max-w-md bg-white">
            <DialogHeader>
              <DialogTitle className="text-base font-medium">
                Reassign Escalated Report — {reassignTarget?.tracking_code}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Field Inspector</label>
                <select
                  value={reassignInspectorId}
                  onChange={(e) => setReassignInspectorId(e.target.value)}
                  className="w-full min-h-10 sm:min-h-0 rounded-md border border-border px-2.5 py-2 bg-white text-base sm:text-xs"
                >
                  {inspectors.map((i) => (
                    <option key={i.user_id} value={i.user_id}>
                      {i.full_name || i.username} ({i.assigned_ward_name || "Unassigned"})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Admin Directive</label>
                <Textarea
                  rows={3}
                  value={reassignNotes}
                  onChange={(e) => setReassignNotes(e.target.value)}
                  placeholder="Instructions for reassigned inspector..."
                  className="text-base sm:text-xs"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setReassignTarget(null)}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleReassignSubmit} disabled={saving || !reassignInspectorId}>
                {saving ? "Saving..." : "Confirm Reassign"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Close Escalated Report Dialog */}
        <Dialog open={Boolean(closeTarget)} onOpenChange={(o) => !o && setCloseTarget(null)}>
          <DialogContent className="max-w-md bg-white">
            <DialogHeader>
              <DialogTitle className="text-base font-medium">
                Close Escalated Report — {closeTarget?.tracking_code}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Final Outcome</label>
                <select
                  value={closeStatus}
                  onChange={(e) => setCloseStatus(e.target.value as "RESOLVED" | "REJECTED")}
                  className="w-full min-h-10 sm:min-h-0 rounded-md border border-border px-2.5 py-2 bg-white text-base sm:text-xs"
                >
                  <option value="RESOLVED">RESOLVED</option>
                  <option value="REJECTED">REJECTED</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Resolution Summary</label>
                <Textarea
                  rows={3}
                  value={closeSummary}
                  onChange={(e) => setCloseSummary(e.target.value)}
                  placeholder="Enter final city admin resolution note..."
                  className="text-base sm:text-xs"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setCloseTarget(null)}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleCloseSubmit} disabled={saving}>
                {saving ? "Closing..." : "Confirm Close"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </DashboardShell>
  );
}
