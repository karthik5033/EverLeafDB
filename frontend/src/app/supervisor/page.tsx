"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface Ward {
  ward_id: number;
  ward_number: string;
  name: string;
}

interface CitizenReport {
  report_id: string;
  tracking_code: string;
  hazard_category: string;
  urgency_level: string;
  description: string;
  address_landmark: string | null;
  ward_id: number | null;
  ward_name: string | null;
  status: string;
  routed_inspector_id?: string | null;
  sla_due_at?: string | null;
  escalation_level?: number;
  escalated_at?: string | null;
  created_at: string;
  nearest_tree_id: string | null;
  nearest_tree_tag: string | null;
}

interface TriagedAlert {
  alert_id: string;
  tree_id: string;
  tree_tag: string;
  ward_id: number;
  ward_name: string;
  reason: string;
  similarity_score: number;
  severity: string;
  status: string;
  created_at: string;
}

interface Inspector {
  user_id: string;
  username: string;
  full_name?: string;
  email: string;
  assigned_ward_id: number | null;
  ward_name: string | null;
}

interface ReviewOrder {
  order_id: string;
  tree_id: string;
  tree_tag: string;
  ward_id: number;
  ward_name: string;
  priority: string;
  status: string;
  due_date: string;
  assigned_to_user_id: string;
  inspector_username: string;
  completion_notes: string | null;
  completion_inspection_id: string | null;
  review_status: string;
  review_comment: string | null;
  closed_at: string | null;
}

interface ActiveOrder {
  order_id: string;
  tree_id: string;
  tree_tag: string;
  ward_id: number;
  ward_name: string;
  priority: string;
  status: string;
  due_date: string;
  assigned_to_user_id: string;
  inspector_username: string;
  assignment_notes: string | null;
  review_status: string;
}

interface WardTree {
  tree_id: string;
  tag_number: string;
  ward_id: number;
}

interface OverdueOrder {
  order_id: string;
  tree_id: string;
  tree_tag: string;
  ward_id: number;
  ward_name: string;
  priority: string;
  status: string;
  due_date: string;
  overdue_flagged_at: string | null;
  assigned_to_user_id: string;
  inspector_username: string;
  assignment_notes: string | null;
}

interface ResolvedReport {
  report_id: string;
  tracking_code: string;
  ward_id: number | null;
  ward_name: string | null;
  hazard_category: string;
  urgency_level: string;
  resolved_at: string | null;
  resolved_by_name: string | null;
  resolution_summary: string | null;
}

type AssignTarget =
  | { mode: "create_report"; report: CitizenReport }
  | { mode: "create_alert"; alert: TriagedAlert }
  | { mode: "reassign_order"; order: ActiveOrder | OverdueOrder };

export default function SupervisorConsolePage() {
  const [wards, setWards] = useState<Ward[]>([]);
  const [counts, setCounts] = useState({
    open_reports: 0,
    pending_triage: 0,
    overdue_inspections: 0,
    pending_review_orders: 0,
  });
  const [reports, setReports] = useState<CitizenReport[]>([]);
  const [alerts, setAlerts] = useState<TriagedAlert[]>([]);
  const [inspectors, setInspectors] = useState<Inspector[]>([]);
  const [reviewOrders, setReviewOrders] = useState<ReviewOrder[]>([]);
  const [activeOrders, setActiveOrders] = useState<ActiveOrder[]>([]);
  const [wardTrees, setWardTrees] = useState<WardTree[]>([]);
  const [escalatedReports, setEscalatedReports] = useState<CitizenReport[]>([]);
  const [overdueOrders, setOverdueOrders] = useState<OverdueOrder[]>([]);
  const [resolvedReports, setResolvedReports] = useState<ResolvedReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Assign modal state
  const [assignTarget, setAssignTarget] = useState<AssignTarget | null>(null);
  const [selectedInspectorId, setSelectedInspectorId] = useState("");
  const [selectedTreeId, setSelectedTreeId] = useState("");
  const [priority, setPriority] = useState("HIGH");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Send-back review modal state
  const [sendBackOrder, setSendBackOrder] = useState<ReviewOrder | null>(null);
  const [reviewComment, setReviewComment] = useState("");

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/supervisor/dashboard");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load supervisor dashboard.");
      setWards(data.wards || []);
      setCounts(data.counts || { open_reports: 0, pending_triage: 0, overdue_inspections: 0, pending_review_orders: 0 });
      setReports(data.citizen_reports || []);
      setAlerts(data.triaged_alerts || []);
      setInspectors(data.inspectors || []);
      setReviewOrders(data.review_orders || []);
      setActiveOrders(data.active_orders || []);
      setWardTrees(data.ward_trees || []);
      setEscalatedReports(data.escalated_reports || []);
      setOverdueOrders(data.overdue_orders || []);
      setResolvedReports(data.resolved_reports || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  const defaultDueDate = () => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().slice(0, 10);
  };

  const wardIdForTarget = (t: AssignTarget | null): number | null => {
    if (!t) return null;
    if (t.mode === "create_report") return t.report.ward_id;
    if (t.mode === "create_alert") return t.alert.ward_id;
    return t.order.ward_id;
  };

  const openAssign = (target: AssignTarget) => {
    setAssignTarget(target);
    const wId = wardIdForTarget(target);
    const wardInspectors = inspectors.filter((i) => i.assigned_ward_id === wId);
    const pool = wardInspectors.length > 0 ? wardInspectors : inspectors;

    if (target.mode === "create_report") {
      const preselected =
        target.report.routed_inspector_id && inspectors.some((i) => i.user_id === target.report.routed_inspector_id)
          ? target.report.routed_inspector_id
          : pool[0]?.user_id || "";
      setSelectedInspectorId(preselected);
      setSelectedTreeId(target.report.nearest_tree_id || "");
      setPriority(target.report.urgency_level === "MODERATE" ? "MEDIUM" : target.report.urgency_level);
      setDueDate(defaultDueDate());
      setNotes(target.report.description);
    } else if (target.mode === "create_alert") {
      setSelectedInspectorId(pool[0]?.user_id || "");
      setSelectedTreeId(target.alert.tree_id);
      setPriority(target.alert.severity === "CRITICAL" ? "EMERGENCY" : "HIGH");
      setDueDate(defaultDueDate());
      setNotes(target.alert.reason);
    } else {
      setSelectedInspectorId(target.order.assigned_to_user_id || pool[0]?.user_id || "");
      setSelectedTreeId(target.order.tree_id);
      setPriority(target.order.priority);
      setDueDate(target.order.due_date?.slice(0, 10) || defaultDueDate());
      setNotes(target.order.assignment_notes || "");
    }
  };

  const handleAssignSubmit = async () => {
    if (!assignTarget) return;
    setSubmitting(true);
    setError(null);
    try {
      let res: Response;
      if (assignTarget.mode === "reassign_order") {
        res = await fetch("/api/work-orders", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: assignTarget.order.order_id,
            assigned_to_user_id: selectedInspectorId,
            priority,
            due_date: dueDate,
            notes,
          }),
        });
      } else {
        res = await fetch("/api/supervisor/dashboard", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source_type: assignTarget.mode === "create_report" ? "citizen_report" : "alert",
            source_id: assignTarget.mode === "create_report" ? assignTarget.report.report_id : assignTarget.alert.alert_id,
            tree_id: selectedTreeId || undefined,
            assigned_to_user_id: selectedInspectorId,
            priority,
            due_date: dueDate,
            notes,
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Assignment failed.");
      setAssignTarget(null);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Assignment failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (orderId: string, reviewAction: "approve" | "send_back", comment?: string) => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/work-orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: orderId,
          review_action: reviewAction,
          review_comment: comment,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Review action failed.");
      setSendBackOrder(null);
      setReviewComment("");
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review action failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const targetWardId = wardIdForTarget(assignTarget);
  const filteredInspectors = inspectors.filter((i) => !targetWardId || i.assigned_ward_id === targetWardId);
  const inspectorOptions = filteredInspectors.length > 0 ? filteredInspectors : inspectors;
  const treesInWard = wardTrees.filter((t) => t.ward_id === targetWardId);

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <h1 className="text-2xl text-slate-900">Supervisor Console</h1>
            <p className="text-xs text-slate-500 mt-1">
              Wards: {wards.length > 0 ? wards.map((w) => w.name).join(", ") : "None assigned"}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={loadDashboard} disabled={loading}>
            Refresh
          </Button>
        </div>

        {error && (
          <div className="border border-border bg-white px-4 py-2.5 text-xs text-red-700 rounded-md">
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="bg-white border border-border rounded-lg p-3">
            <div className="text-slate-500">Open Reports</div>
            <div className="text-lg font-medium text-slate-900 tabular-nums mt-0.5">{counts.open_reports}</div>
          </div>
          <div className="bg-white border border-border rounded-lg p-3">
            <div className="text-slate-500">Pending Triage</div>
            <div className="text-lg font-medium text-slate-900 tabular-nums mt-0.5">{counts.pending_triage}</div>
          </div>
          <div className="bg-white border border-border rounded-lg p-3">
            <div className="text-slate-500">Overdue Inspections</div>
            <div className="text-lg font-medium text-slate-900 tabular-nums mt-0.5">{counts.overdue_inspections}</div>
          </div>
          <div className="bg-white border border-border rounded-lg p-3">
            <div className="text-slate-500">Pending Review</div>
            <div className="text-lg font-medium text-slate-900 tabular-nums mt-0.5">{counts.pending_review_orders}</div>
          </div>
        </div>

        <Tabs defaultValue="queue" className="space-y-4">
          <TabsList className="w-full justify-start overflow-x-auto no-scrollbar h-auto min-h-10 max-w-full">
            <TabsTrigger value="queue" className="min-h-9 shrink-0">Unassigned Queue ({reports.length + alerts.length})</TabsTrigger>
            <TabsTrigger value="active" className="min-h-9 shrink-0">Active Work Orders ({activeOrders.length})</TabsTrigger>
            <TabsTrigger value="review" className="min-h-9 shrink-0">Verify &amp; Close ({reviewOrders.length})</TabsTrigger>
            <TabsTrigger value="escalations" className="min-h-9 shrink-0">
              Escalations &amp; Overdue ({escalatedReports.length + overdueOrders.length})
            </TabsTrigger>
            <TabsTrigger value="resolved" className="min-h-9 shrink-0">
              Resolved &rarr; Sent up to Admin ({resolvedReports.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="queue" className="space-y-6">
            <div className="bg-white border border-border rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-border text-xs font-medium text-slate-700">
                Citizen Reports
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tracking</TableHead>
                    <TableHead>Ward</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Urgency</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reports.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-xs text-slate-500 py-6">
                        No open citizen reports in your wards.
                      </TableCell>
                    </TableRow>
                  ) : (
                    reports.map((r) => (
                      <TableRow key={r.report_id}>
                        <TableCell className="font-mono text-xs">{r.tracking_code}</TableCell>
                        <TableCell className="text-xs">{r.ward_name || "—"}</TableCell>
                        <TableCell className="text-xs">{r.hazard_category}</TableCell>
                        <TableCell className="text-xs">{r.urgency_level}</TableCell>
                        <TableCell className="text-xs text-slate-600 max-w-xs truncate">{r.description}</TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" variant="outline" onClick={() => openAssign({ mode: "create_report", report: r })}>
                            Assign
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            <div className="bg-white border border-border rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-border text-xs font-medium text-slate-700">
                Triaged Risk Alerts
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tree</TableHead>
                    <TableHead>Ward</TableHead>
                    <TableHead>Severity</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {alerts.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-xs text-slate-500 py-6">
                        No pending alerts in your wards.
                      </TableCell>
                    </TableRow>
                  ) : (
                    alerts.map((a) => (
                      <TableRow key={a.alert_id}>
                        <TableCell className="font-mono text-xs">
                          <Link href={`/trees/${a.tree_id}`} className="underline">
                            {a.tree_tag}
                          </Link>
                        </TableCell>
                        <TableCell className="text-xs">{a.ward_name}</TableCell>
                        <TableCell className="text-xs">{a.severity}</TableCell>
                        <TableCell className="text-xs text-slate-600 max-w-sm truncate">{a.reason}</TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" variant="outline" onClick={() => openAssign({ mode: "create_alert", alert: a })}>
                            Assign
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </TabsContent>

          <TabsContent value="active">
            <div className="bg-white border border-border rounded-lg overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tree</TableHead>
                    <TableHead>Ward</TableHead>
                    <TableHead>Inspector</TableHead>
                    <TableHead>Priority</TableHead>
                    <TableHead>Due Date</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {activeOrders.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center text-xs text-slate-500 py-6">
                        No active work orders in your wards.
                      </TableCell>
                    </TableRow>
                  ) : (
                    activeOrders.map((o) => (
                      <TableRow key={o.order_id}>
                        <TableCell className="font-mono text-xs">
                          <Link href={`/trees/${o.tree_id}`} className="underline">
                            {o.tree_tag}
                          </Link>
                        </TableCell>
                        <TableCell className="text-xs">{o.ward_name}</TableCell>
                        <TableCell className="text-xs">{o.inspector_username}</TableCell>
                        <TableCell className="text-xs">{o.priority}</TableCell>
                        <TableCell className="text-xs font-mono">{o.due_date?.slice(0, 10)}</TableCell>
                        <TableCell className="text-xs">{o.status}</TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" variant="outline" onClick={() => openAssign({ mode: "reassign_order", order: o })}>
                            Assign
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </TabsContent>

          <TabsContent value="review">
            <div className="bg-white border border-border rounded-lg overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tree</TableHead>
                    <TableHead>Ward</TableHead>
                    <TableHead>Inspector</TableHead>
                    <TableHead>Findings</TableHead>
                    <TableHead className="text-right">Verify / Close</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reviewOrders.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-xs text-slate-500 py-6">
                        No completed work orders awaiting review.
                      </TableCell>
                    </TableRow>
                  ) : (
                    reviewOrders.map((o) => (
                      <TableRow key={o.order_id}>
                        <TableCell className="font-mono text-xs">
                          <Link href={`/trees/${o.tree_id}`} className="underline">
                            {o.tree_tag}
                          </Link>
                        </TableCell>
                        <TableCell className="text-xs">{o.ward_name}</TableCell>
                        <TableCell className="text-xs">{o.inspector_username}</TableCell>
                        <TableCell className="text-xs text-slate-600 max-w-sm">
                          {o.completion_notes || "No completion notes provided."}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-wrap justify-end gap-2">
                            <Button
                              size="sm"
                              onClick={() => handleReview(o.order_id, "approve")}
                              disabled={submitting}
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setSendBackOrder(o);
                                setReviewComment("");
                              }}
                              disabled={submitting}
                            >
                              Send Back
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </TabsContent>

          <TabsContent value="escalations" className="space-y-6">
            <div className="bg-white border border-border rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-border text-xs font-medium text-slate-700">
                SLA-Breached &amp; Escalated Citizen Reports
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tracking</TableHead>
                    <TableHead>Ward</TableHead>
                    <TableHead>Urgency</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>SLA Due</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {escalatedReports.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-xs text-slate-500 py-6">
                        No SLA-breached reports in your zone.
                      </TableCell>
                    </TableRow>
                  ) : (
                    escalatedReports.map((r) => (
                      <TableRow key={r.report_id}>
                        <TableCell className="font-mono text-xs">{r.tracking_code}</TableCell>
                        <TableCell className="text-xs">{r.ward_name || "—"}</TableCell>
                        <TableCell className="text-xs">{r.urgency_level}</TableCell>
                        <TableCell className="text-xs font-mono">{r.status}</TableCell>
                        <TableCell className="text-xs font-mono">
                          {r.sla_due_at ? new Date(r.sla_due_at).toLocaleString() : "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" variant="outline" onClick={() => openAssign({ mode: "create_report", report: r })}>
                            Assign
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            <div className="bg-white border border-border rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-border text-xs font-medium text-slate-700">
                Overdue Work Orders
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tree</TableHead>
                    <TableHead>Ward</TableHead>
                    <TableHead>Inspector</TableHead>
                    <TableHead>Due Date</TableHead>
                    <TableHead>Flagged</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {overdueOrders.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center text-xs text-slate-500 py-6">
                        No overdue work orders in your zone.
                      </TableCell>
                    </TableRow>
                  ) : (
                    overdueOrders.map((o) => (
                      <TableRow key={o.order_id}>
                        <TableCell className="font-mono text-xs">
                          <Link href={`/trees/${o.tree_id}`} className="underline">
                            {o.tree_tag}
                          </Link>
                        </TableCell>
                        <TableCell className="text-xs">{o.ward_name}</TableCell>
                        <TableCell className="text-xs">{o.inspector_username}</TableCell>
                        <TableCell className="text-xs font-mono">{o.due_date?.slice(0, 10)}</TableCell>
                        <TableCell className="text-xs font-mono">
                          {o.overdue_flagged_at ? new Date(o.overdue_flagged_at).toLocaleDateString() : "Past due"}
                        </TableCell>
                        <TableCell className="text-xs">{o.status}</TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" variant="outline" onClick={() => openAssign({ mode: "reassign_order", order: o })}>
                            Reassign
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </TabsContent>

          <TabsContent value="resolved">
            <div className="bg-white border border-border rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-border text-xs font-medium text-slate-700">
                Resolved &rarr; Sent up to Admin
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tracking</TableHead>
                    <TableHead>Ward</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Reviewed / Resolved By</TableHead>
                    <TableHead>Resolved At</TableHead>
                    <TableHead>Resolution Summary</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {resolvedReports.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-xs text-slate-500 py-6">
                        No resolved reports in your zone yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    resolvedReports.map((r) => (
                      <TableRow key={r.report_id}>
                        <TableCell className="font-mono text-xs">{r.tracking_code}</TableCell>
                        <TableCell className="text-xs">{r.ward_name || "—"}</TableCell>
                        <TableCell className="text-xs">{r.hazard_category}</TableCell>
                        <TableCell className="text-xs">{r.resolved_by_name || "—"}</TableCell>
                        <TableCell className="text-xs font-mono">
                          {r.resolved_at ? new Date(r.resolved_at).toLocaleDateString() : "—"}
                        </TableCell>
                        <TableCell className="text-xs text-slate-600 max-w-sm">
                          {r.resolution_summary || "Approved and closed."}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </TabsContent>
        </Tabs>

        <Dialog open={Boolean(assignTarget)} onOpenChange={(o) => !o && setAssignTarget(null)}>
          <DialogContent className="max-w-md bg-white">
            <DialogHeader>
              <DialogTitle className="text-base font-medium">Assign Work Order</DialogTitle>
            </DialogHeader>
            <div className="space-y-3 text-xs">
              {assignTarget?.mode === "create_report" && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tree in Ward</label>
                  <select
                    value={selectedTreeId}
                    onChange={(e) => setSelectedTreeId(e.target.value)}
                    className="w-full min-h-10 sm:min-h-0 rounded-md border border-border px-2.5 py-2 bg-white text-base sm:text-xs"
                  >
                    <option value="">Nearest tree in ward</option>
                    {treesInWard.map((t) => (
                      <option key={t.tree_id} value={t.tree_id}>
                        {t.tag_number}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Field Inspector {filteredInspectors.length > 0 ? "(Ward-matched)" : "(All wards)"}
                </label>
                <select
                  value={selectedInspectorId}
                  onChange={(e) => setSelectedInspectorId(e.target.value)}
                  className="w-full min-h-10 sm:min-h-0 rounded-md border border-border px-2.5 py-2 bg-white text-base sm:text-xs"
                >
                  {inspectorOptions.map((i) => (
                    <option key={i.user_id} value={i.user_id}>
                      {i.full_name || i.username} ({i.ward_name || "Unassigned"})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Priority</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                    className="w-full min-h-10 sm:min-h-0 rounded-md border border-border px-2.5 py-2 bg-white text-base sm:text-xs"
                  >
                    <option value="LOW">LOW</option>
                    <option value="STANDARD">STANDARD</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="HIGH">HIGH</option>
                    <option value="EMERGENCY">EMERGENCY</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Due Date</label>
                  <Input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="h-10 sm:h-9 text-base sm:text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Notes</label>
                <Textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="text-base sm:text-xs"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setAssignTarget(null)}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleAssignSubmit} disabled={submitting || !selectedInspectorId}>
                {submitting ? "Saving..." : "Confirm Assignment"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(sendBackOrder)} onOpenChange={(o) => !o && setSendBackOrder(null)}>
          <DialogContent className="max-w-md bg-white">
            <DialogHeader>
              <DialogTitle className="text-base font-medium">
                Send Back — {sendBackOrder?.tree_tag}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-2 text-xs">
              <label className="block font-medium text-slate-700">Review Comment</label>
              <Textarea
                rows={3}
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="Explain what needs follow-up..."
                className="text-base sm:text-xs"
              />
            </div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setSendBackOrder(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={() => sendBackOrder && handleReview(sendBackOrder.order_id, "send_back", reviewComment)}
                disabled={submitting || !reviewComment.trim()}
              >
                {submitting ? "Sending..." : "Send Back"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </DashboardShell>
  );
}
