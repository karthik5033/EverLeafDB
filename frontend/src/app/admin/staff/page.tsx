"use client";

import React, { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface WardOption {
  ward_id: number;
  ward_number: string;
  name: string;
}

interface StaffMember {
  user_id: string;
  username: string;
  email: string;
  role: string;
  assigned_ward_id: number | null;
  assigned_ward_name: string | null;
  assigned_wards: WardOption[];
  open_work_orders: number;
  overdue_work_orders: number;
}

export default function AdminStaffPage() {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [wards, setWards] = useState<WardOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editingSupervisor, setEditingSupervisor] = useState<StaffMember | null>(null);
  const [selectedWardIds, setSelectedWardIds] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/staff");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load staff.");
      setStaff(data.staff || []);
      setWards(data.wards || []);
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

  return (
    <DashboardShell>
      <div className="p-6 max-w-6xl mx-auto space-y-6">
        <div className="flex items-center justify-between border-b border-border pb-4">
          <div>
            <h1 className="text-2xl text-slate-900">Staff &amp; Assignments</h1>
            <p className="text-xs text-slate-500 mt-1">
              Supervisors and field inspectors with ward jurisdiction and work-order load.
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

        <div className="bg-white border border-border rounded-lg overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Ward(s)</TableHead>
                <TableHead className="text-right">Open Orders</TableHead>
                <TableHead className="text-right">Overdue</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-xs text-slate-500 py-8">
                    Loading staff...
                  </TableCell>
                </TableRow>
              ) : staff.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-xs text-slate-500 py-8">
                    No staff accounts found.
                  </TableCell>
                </TableRow>
              ) : (
                staff.map((m) => {
                  const wardText =
                    m.role === "supervisor"
                      ? m.assigned_wards.length > 0
                        ? m.assigned_wards.map((w) => w.name).join(", ")
                        : m.assigned_ward_name || "Unassigned"
                      : m.assigned_ward_name || "Unassigned";

                  return (
                    <TableRow key={m.user_id}>
                      <TableCell>
                        <div className="text-sm font-medium text-slate-900">{m.username}</div>
                        <div className="text-xs text-slate-500">{m.email}</div>
                      </TableCell>
                      <TableCell className="text-xs font-mono text-slate-700">{m.role}</TableCell>
                      <TableCell className="text-xs text-slate-700 max-w-xs">{wardText}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{m.open_work_orders}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{m.overdue_work_orders}</TableCell>
                      <TableCell className="text-right">
                        {m.role === "supervisor" ? (
                          <Button variant="outline" size="sm" onClick={() => openAssignDialog(m)}>
                            Assign Wards
                          </Button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>

        <Dialog open={Boolean(editingSupervisor)} onOpenChange={(o) => !o && setEditingSupervisor(null)}>
          <DialogContent className="max-w-md bg-white">
            <DialogHeader>
              <DialogTitle className="text-base font-medium">
                Assign Wards — {editingSupervisor?.username}
              </DialogTitle>
            </DialogHeader>
            <div className="max-h-72 overflow-y-auto divide-y divide-border border border-border rounded-md">
              {wards.map((w) => {
                const checked = selectedWardIds.includes(w.ward_id);
                return (
                  <label
                    key={w.ward_id}
                    className="flex items-center gap-3 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleWard(w.ward_id)}
                      className="rounded border-slate-300"
                    />
                    <span className="font-mono text-slate-500">{w.ward_number}</span>
                    <span className="text-slate-900">{w.name}</span>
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
      </div>
    </DashboardShell>
  );
}
