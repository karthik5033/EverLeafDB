"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface InspectorWorkOrder {
  order_id: string;
  tree_id: string;
  tree_tag: string;
  species_common: string;
  ward_id: number;
  ward_name: string;
  latitude: number;
  longitude: number;
  priority: string;
  status: string;
  due_date: string;
  is_overdue: boolean;
  assignment_notes: string | null;
  accepted_at: string | null;
  started_at: string | null;
  review_status: string;
  review_comment: string | null;
}

interface IncomingWardReport {
  report_id: string;
  tracking_code: string;
  hazard_category: string;
  urgency_level: string;
  description: string;
  address_landmark: string | null;
  ward_id: number | null;
  ward_name: string | null;
  status: string;
  sla_due_at: string | null;
  escalation_level: number;
  created_at: string;
}

export default function InspectorConsolePage() {
  const [orders, setOrders] = useState<InspectorWorkOrder[]>([]);
  const [incomingReports, setIncomingReports] = useState<IncomingWardReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/inspector/work-orders");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load work orders.");
      setOrders(data.work_orders || []);
      setIncomingReports(data.incoming_reports || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load work orders.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
  }, []);

  const runAction = async (orderId: string, action: "accept" | "start") => {
    setBusyId(orderId);
    setError(null);
    try {
      const res = await fetch("/api/work-orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: orderId, action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Update failed.");
      await loadOrders();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <h1 className="text-2xl text-slate-900">My Work</h1>
            <p className="text-xs text-slate-500 mt-1">
              Work orders assigned to your account in your ward.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={loadOrders} disabled={loading}>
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
                <TableHead>Tree</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead>Due Date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-xs text-slate-500 py-8">
                    Loading assigned work orders...
                  </TableCell>
                </TableRow>
              ) : orders.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-xs text-slate-500 py-8">
                    No work orders assigned to you.
                  </TableCell>
                </TableRow>
              ) : (
                orders.map((o) => (
                  <TableRow key={o.order_id}>
                    <TableCell>
                      <Link href={`/trees/${o.tree_id}`} className="font-mono text-xs underline text-slate-900">
                        {o.tree_tag}
                      </Link>
                      <div className="text-xs text-slate-500">{o.species_common}</div>
                      {o.assignment_notes && (
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate" style={{ maxWidth: 200 }}>
                          {o.assignment_notes}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-slate-700">
                      <div>{o.ward_name}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {Number(o.latitude).toFixed(4)}, {Number(o.longitude).toFixed(4)}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">{o.priority}</TableCell>
                    <TableCell className="text-xs font-mono">
                      {o.due_date?.slice(0, 10)}
                      {o.is_overdue ? " (overdue)" : ""}
                    </TableCell>
                    <TableCell className="text-xs">
                      <div>{o.status}</div>
                      {o.review_status === "CHANGES_REQUESTED" && o.review_comment && (
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          Returned: {o.review_comment}
                        </div>
                      )}
                      {o.status === "COMPLETED" && (
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Review: {o.review_status}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right space-x-2 whitespace-nowrap">
                      {(o.status === "PENDING" || (o.status === "DISPATCHED" && !o.accepted_at)) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === o.order_id}
                          onClick={() => runAction(o.order_id, "accept")}
                        >
                          Accept
                        </Button>
                      )}
                      {(o.status === "PENDING" || o.status === "DISPATCHED") && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === o.order_id}
                          onClick={() => runAction(o.order_id, "start")}
                        >
                          Start
                        </Button>
                      )}
                      {(o.status === "DISPATCHED" || o.status === "IN_PROGRESS") && (
                        <Link href={`/inspections/new?tree_id=${o.tree_id}&order_id=${o.order_id}`}>
                          <Button size="sm">Mark Complete</Button>
                        </Link>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <div className="bg-white border border-border rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-border flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-700">Incoming in my ward</span>
            <span className="text-[11px] text-slate-500">Read-only · {incomingReports.length} open</span>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tracking</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Urgency</TableHead>
                <TableHead>Landmark &amp; Description</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>SLA Due</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-xs text-slate-500 py-6">
                    Loading ward reports...
                  </TableCell>
                </TableRow>
              ) : incomingReports.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-xs text-slate-500 py-6">
                    No open citizen reports routed to your ward.
                  </TableCell>
                </TableRow>
              ) : (
                incomingReports.map((r) => (
                  <TableRow key={r.report_id}>
                    <TableCell className="font-mono text-xs">{r.tracking_code}</TableCell>
                    <TableCell className="text-xs">{r.hazard_category}</TableCell>
                    <TableCell className="text-xs">{r.urgency_level}</TableCell>
                    <TableCell className="text-xs text-slate-600 max-w-sm">
                      {r.address_landmark && <div className="font-medium text-slate-800">{r.address_landmark}</div>}
                      <div className="truncate">{r.description}</div>
                    </TableCell>
                    <TableCell className="text-xs font-mono">{r.status}</TableCell>
                    <TableCell className="text-xs font-mono">
                      {r.sla_due_at ? new Date(r.sla_due_at).toLocaleString() : "—"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </DashboardShell>
  );
}
