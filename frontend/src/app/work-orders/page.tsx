"use client";

import React, { useState, useEffect } from "react";
import {
  Wrench,
  Clock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ArrowRight,
  RotateCcw,
  UserCheck,
  MapPin,
  TreeDeciduous,
  Filter,
  Search,
  RefreshCw,
  Play,
  Check,
  DollarSign,
  Layers,
  ShieldAlert,
  Flame,
  Calendar,
  Eye,
  Building2,
  Info
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter
} from "@/components/ui/dialog";
import {
  KanbanWorkOrderItem,
  KanbanBoardData,
  KanbanColumnId,
  MUNICIPAL_CREWS
} from "@/lib/work-order-engine";
import { DashboardShell } from "@/components/DashboardShell";

export default function WorkOrdersKanbanPage() {
  const [boardData, setBoardData] = useState<KanbanBoardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);

  // Filters State
  const [selectedCrew, setSelectedCrew] = useState("ALL");
  const [selectedWard, setSelectedWard] = useState("ALL");
  const [selectedPriority, setSelectedPriority] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  // Detailed Modal State
  const [activeItem, setActiveItem] = useState<KanbanWorkOrderItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  // Fetch Board Data
  const fetchBoardData = async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (selectedCrew !== "ALL") params.append("assigned_crew", selectedCrew);
      if (selectedWard !== "ALL") params.append("ward_id", selectedWard);
      if (selectedPriority !== "ALL") params.append("priority", selectedPriority);
      if (searchQuery.trim() !== "") params.append("search_query", searchQuery);

      const res = await fetch(`/api/work-orders?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setBoardData(data);
      }
    } catch (err) {
      console.error("Failed to load Kanban board data:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBoardData();
  }, [selectedCrew, selectedWard, selectedPriority, searchQuery]);

  // Handle Status Transition
  const handleTransition = async (orderId: string, newStatus: string) => {
    try {
      setActionLoading(true);
      const res = await fetch("/api/work-orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: orderId,
          new_status: newStatus,
          notes: `Moved to ${newStatus} via municipal crew dispatch Kanban board.`
        })
      });
      const data = await res.json();
      if (data.success) {
        await fetchBoardData();
        if (activeItem && activeItem.order_id === orderId) {
          setActiveItem(data.work_order);
        }
      } else {
        alert(data.error || "Failed to update work order status.");
      }
    } catch (err) {
      console.error("Transition failed:", err);
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Crew Reassignment
  const handleReassignCrew = async (orderId: string, newCrew: string) => {
    try {
      setActionLoading(true);
      const res = await fetch("/api/work-orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: orderId,
          new_crew: newCrew
        })
      });
      const data = await res.json();
      if (data.success) {
        await fetchBoardData();
      }
    } catch (err) {
      console.error("Reassign failed:", err);
    } finally {
      setActionLoading(false);
    }
  };

  const openDetailsModal = (item: KanbanWorkOrderItem) => {
    setActiveItem(item);
    setModalOpen(true);
  };

  const getPriorityBadge = (priority: string) => {
    return (
      <span className="rounded-full border border-[#dce8eb] bg-[#f4f8f9] text-slate-700 text-[10px] uppercase font-mono px-2 py-0.5 whitespace-nowrap">
        {priority}
      </span>
    );
  };

  const COLUMN_CONFIG: {
    id: KanbanColumnId;
    title: string;
    description: string;
    color: string;
    border: string;
    bg: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      id: "PENDING",
      title: "Pending Dispatch",
      description: "Dispatched orders awaiting field crew arrival",
      color: "text-slate-600",
      border: "border-white/90",
      bg: "bg-white/60 backdrop-blur-sm",
      icon: Clock
    },
    {
      id: "IN_PROGRESS",
      title: "In Progress",
      description: "Active therapeutic remediations on-site",
      color: "text-slate-700",
      border: "border-white/90",
      bg: "bg-white/60 backdrop-blur-sm",
      icon: Play
    },
    {
      id: "COMPLETED",
      title: "Completed",
      description: "Remediation verified & closed out",
      color: "text-slate-700",
      border: "border-white/90",
      bg: "bg-white/60 backdrop-blur-sm",
      icon: CheckCircle2
    },
    {
      id: "CANCELLED",
      title: "Cancelled",
      description: "Aborted, non-viable, or duplicate orders",
      color: "text-slate-500",
      border: "border-white/90",
      bg: "bg-white/60 backdrop-blur-sm",
      icon: XCircle
    }
  ];

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 md:p-8 max-w-7xl mx-auto space-y-5 pb-12">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-5">
          <div>
            <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-slate-950">
              Work Orders
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Task orchestration for municipal tree response teams and field crews.
            </p>
          </div>

          {/* Live Controls */}
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={fetchBoardData}
              disabled={loading}
              className="gap-1.5 rounded-full px-4 h-10 sm:h-8 text-xs w-full sm:w-auto"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh Board
            </Button>
          </div>
        </div>

        {/* Flat Overview Summary Strip */}
        {boardData && (
          <div className="rounded-2xl bg-white/80 backdrop-blur-sm border border-white/90 p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 md:gap-0 md:divide-x md:divide-[#dce8eb]">
            <div className="md:pr-5">
              <div className="text-xs text-slate-500">Total Managed</div>
              <div className="text-xl font-semibold text-slate-950 mt-1 tabular-nums">
                {boardData.kpis.total_orders} Orders
              </div>
              <div className="text-xs text-slate-400 mt-0.5">Field crews in scope</div>
            </div>

            <div className="md:px-5">
              <div className="text-xs text-slate-500">Active In-Progress</div>
              <div className="text-xl font-semibold text-slate-950 mt-1 tabular-nums">
                {boardData.kpis.in_progress_count} On-Site
              </div>
              <div className="text-xs text-slate-400 mt-0.5">Under active treatment</div>
            </div>

            <div className="md:px-5">
              <div className="text-xs text-slate-500">Emergency SLA Queue</div>
              <div className="text-xl font-semibold text-slate-950 mt-1 tabular-nums">
                {boardData.kpis.emergency_sla_count} Critical
              </div>
              <div className="text-xs text-slate-400 mt-0.5">24h SLA mandate</div>
            </div>

            <div className="md:pl-5">
              <div className="text-xs text-slate-500">Completed Cures</div>
              <div className="text-xl font-semibold text-slate-950 mt-1 tabular-nums">
                {boardData.kpis.completed_count} Cured
              </div>
              <div className="text-xs text-slate-400 mt-0.5">${boardData.kpis.total_cost_allocated} USD</div>
            </div>
          </div>
        )}

        {/* Filter and Search Bar */}
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 bg-white/80 backdrop-blur-sm p-3 rounded-2xl border border-white/90">
          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
            {/* Crew Filter */}
            <div className="flex items-center gap-1.5 text-xs w-full sm:w-auto">
              <span className="text-muted-foreground font-medium shrink-0">Crew:</span>
              <Select value={selectedCrew} onValueChange={setSelectedCrew}>
                <SelectTrigger className="w-full sm:w-[180px] h-10 sm:h-8 text-base sm:text-xs bg-background">
                  <SelectValue placeholder="All Crews" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Field Crews</SelectItem>
                  {boardData?.all_crews.map((crew) => (
                    <SelectItem key={crew} value={crew} className="text-xs">
                      {crew}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Ward Filter */}
            <div className="flex items-center gap-1.5 text-xs w-full sm:w-auto">
              <span className="text-muted-foreground font-medium shrink-0">Ward:</span>
              <Select value={selectedWard} onValueChange={setSelectedWard}>
                <SelectTrigger className="w-full sm:w-[170px] h-10 sm:h-8 text-base sm:text-xs bg-background">
                  <SelectValue placeholder="All Wards" />
                </SelectTrigger>
                <SelectContent>
                  {boardData && boardData.all_wards.length === 1 ? (
                    <SelectItem value="ALL">{boardData.all_wards[0].ward_name}</SelectItem>
                  ) : (
                    <>
                      <SelectItem value="ALL">All Wards in Scope</SelectItem>
                      {boardData?.all_wards.map((w) => (
                        <SelectItem key={w.ward_id} value={w.ward_id} className="text-xs">
                          {w.ward_name}
                        </SelectItem>
                      ))}
                    </>
                  )}
                </SelectContent>
              </Select>
            </div>

            {/* Priority Filter */}
            <div className="flex items-center gap-1.5 text-xs w-full sm:w-auto">
              <span className="text-muted-foreground font-medium shrink-0">Priority:</span>
              <Select value={selectedPriority} onValueChange={setSelectedPriority}>
                <SelectTrigger className="w-full sm:w-[130px] h-10 sm:h-8 text-base sm:text-xs bg-background">
                  <SelectValue placeholder="All Priorities" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Priorities</SelectItem>
                  <SelectItem value="EMERGENCY">Emergency Only</SelectItem>
                  <SelectItem value="HIGH">High Only</SelectItem>
                  <SelectItem value="STANDARD">Standard Only</SelectItem>
                  <SelectItem value="LOW">Low Only</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Text Search Input */}
          <div className="relative w-full md:w-64">
            <Search className="absolute left-2.5 top-3 sm:top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              type="text"
              placeholder="Search order ID, tree tag, species..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 h-10 sm:h-8 text-base sm:text-xs bg-background"
            />
          </div>
        </div>

        {/* 4-Column Kanban Board - Natural Adaptive Height */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
          {COLUMN_CONFIG.map((col) => {
            const items = boardData ? boardData.columns[col.id] : [];
            const Icon = col.icon;

            return (
              <div
                key={col.id}
                className={`rounded-2xl border ${col.border} ${col.bg} p-3 flex flex-col space-y-3 transition-all`}
              >
                {/* Column Header */}
                <div className="flex items-center justify-between pb-2 border-b border-border/40">
                  <div className="flex items-center gap-2">
                    <Icon className={`h-4 w-4 ${col.color}`} />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">{col.title}</h3>
                  </div>
                  <Badge variant="outline" className={`font-mono text-[10px] font-bold ${col.color} border-current/30 px-1.5 py-0`}>
                    {items.length}
                  </Badge>
                </div>

                {/* Card List Container */}
                <div className="space-y-2.5 overflow-y-auto pr-1 custom-scrollbar" style={{ maxHeight: "70vh" }}>
                  {items.length === 0 ? (
                    <div className="p-4 text-center text-xs text-muted-foreground border border-dashed border-border/40 rounded-xl bg-card/20">
                      No orders in this stage
                    </div>
                  ) : (
                    items.map((item) => (
                    <Card
                      key={item.order_id}
                      className="bg-white/95 hover:bg-white transition-colors border-[#dce8eb] rounded-xl relative group"
                    >
                      <CardHeader className="p-3.5 pb-2">
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="space-y-1 flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-xs font-bold text-foreground whitespace-nowrap" title={item.order_id}>
                                WO-{item.order_id.slice(0, 8).toUpperCase()}
                              </span>
                              {getPriorityBadge(item.priority)}
                            </div>
                            <div className="text-xs text-muted-foreground flex items-center gap-1.5 truncate">
                              <TreeDeciduous className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                              <span className="font-mono font-medium">{item.tree_tag}</span>
                              <span className="text-muted-foreground/60">•</span>
                              <span className="truncate font-medium text-foreground/80">{item.species_common}</span>
                            </div>
                          </div>

                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-10 w-10 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground shrink-0"
                            onClick={() => openDetailsModal(item)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </CardHeader>

                      <CardContent className="p-3.5 pt-0 space-y-3">
                        {/* Protocol & Disease */}
                        <div className="bg-[#f4f8f9] p-2.5 rounded-lg border border-[#e5eef0] text-xs space-y-1">
                          <span className="font-medium text-slate-900 block line-clamp-2 leading-snug">
                            {item.protocol}
                          </span>
                          <span className="text-slate-500 text-xs block">
                            Target: {item.disease_name}
                          </span>
                        </div>

                        {/* Location & Crew */}
                        <div className="space-y-1.5 text-xs text-muted-foreground">
                          <div className="flex items-center justify-between">
                            <span className="flex items-center gap-1.5 truncate flex-1 min-w-0 pr-2">
                              <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                              <span className="truncate">{item.ward_name}</span>
                            </span>
                            <span className="font-mono text-xs font-bold text-foreground shrink-0">
                              ${item.cost_estimate_usd}
                            </span>
                          </div>

                          <div className="flex items-center justify-between text-xs pt-1.5 border-t border-border/40">
                            <span className="flex items-center gap-1.5 truncate flex-1 min-w-0 pr-2">
                              <UserCheck className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                              <span className="truncate">
                                {item.assigned_crew}
                                {item.assigned_by_name && <span className="text-slate-400"> · by {item.assigned_by_name}</span>}
                              </span>
                            </span>

                            {/* SLA */}
                            {col.id !== "COMPLETED" && col.id !== "CANCELLED" && (
                              <span className="font-mono text-xs font-medium text-slate-600 shrink-0">
                                {item.is_overdue
                                  ? "OVERDUE"
                                  : `${item.sla_remaining_hours}h SLA`}
                              </span>
                            )}
                            {col.id === "COMPLETED" && (
                              <span className="text-slate-700 font-mono text-xs font-medium shrink-0">
                                CURED
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Status Transition Action Buttons */}
                        <div className="pt-2.5 border-t border-[#eef5f7] flex items-center justify-between gap-2">
                          {col.id === "PENDING" && (
                            <Button
                              size="sm"
                              disabled={actionLoading}
                              onClick={() => handleTransition(item.order_id, "IN_PROGRESS")}
                              className="w-full h-10 sm:h-8 text-xs font-medium bg-[#1e3a42] hover:bg-[#162d33] text-white rounded-full gap-1.5"
                            >
                              <Play className="h-3.5 w-3.5" />
                              Start Work
                            </Button>
                          )}

                          {col.id === "IN_PROGRESS" && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={actionLoading}
                                onClick={() => handleTransition(item.order_id, "PENDING")}
                                className="h-10 sm:h-8 text-xs font-medium px-2.5 text-muted-foreground hover:text-foreground"
                              >
                                <RotateCcw className="h-3 w-3 mr-1" />
                                Hold
                              </Button>
                              <Button
                                size="sm"
                                disabled={actionLoading}
                                onClick={() => handleTransition(item.order_id, "COMPLETED")}
                                className="flex-1 h-10 sm:h-8 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white gap-1"
                              >
                                <Check className="h-3.5 w-3.5" />
                                Complete
                              </Button>
                            </>
                          )}

                          {col.id === "COMPLETED" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={actionLoading}
                              onClick={() => handleTransition(item.order_id, "IN_PROGRESS")}
                              className="w-full h-10 sm:h-8 text-xs font-medium border-border/60 hover:bg-muted text-muted-foreground gap-1.5"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Reopen Case
                            </Button>
                          )}

                          {col.id === "CANCELLED" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={actionLoading}
                              onClick={() => handleTransition(item.order_id, "PENDING")}
                              className="w-full h-10 sm:h-8 text-xs font-medium border-border/60 hover:bg-muted text-muted-foreground gap-1.5"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Reactivate Order
                            </Button>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Work Order Inspection & Detail Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-lg">
          {activeItem && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-mono text-sm sm:text-base font-bold text-foreground break-all">
                      {activeItem.order_id}
                    </span>
                    {getPriorityBadge(activeItem.priority)}
                  </div>
                  <Badge variant="outline" className="font-mono text-xs">
                    Status: {activeItem.status}
                  </Badge>
                </div>
                <DialogDescription className="text-xs">
                  Municipal Field Crew Work Order & Relational Audit Details
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-2 text-xs">
                {/* Botanical & Tree Info */}
                <div className="bg-muted/40 p-3 rounded-lg border border-border/40 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <span className="text-muted-foreground block">Specimen Tag:</span>
                    <span className="font-mono font-bold text-foreground">{activeItem.tree_tag}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Species:</span>
                    <span className="font-semibold text-foreground">{activeItem.species_common}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Ward:</span>
                    <span className="font-medium text-foreground">{activeItem.ward_name}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Target Disease:</span>
                    <span className="font-semibold text-amber-500">{activeItem.disease_name}</span>
                  </div>
                </div>

                {/* Treatment Protocol */}
                <div className="space-y-1">
                  <span className="text-muted-foreground font-semibold">Prescribed Protocol:</span>
                  <div className="bg-slate-100 border border-slate-200 p-2.5 rounded-lg text-slate-800 font-medium">
                    {activeItem.protocol}
                  </div>
                </div>

                {/* Reassign Crew Selector */}
                <div className="space-y-1.5">
                  <span className="text-muted-foreground font-semibold">Assigned Response Crew:</span>
                  <Select
                    value={activeItem.assigned_crew}
                    onValueChange={(val) => {
                      handleReassignCrew(activeItem.order_id, val);
                      setActiveItem({ ...activeItem, assigned_crew: val });
                    }}
                  >
                    <SelectTrigger className="text-xs bg-background">
                      <SelectValue placeholder="Select Response Crew" />
                    </SelectTrigger>
                    <SelectContent>
                      {MUNICIPAL_CREWS.map((c) => (
                        <SelectItem key={c} value={c} className="text-xs">
                          {c}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Timeline Metrics */}
                <div className="bg-background p-3 rounded-lg border border-border/60 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Dispatched At:</span>
                    <span>{new Date(activeItem.dispatched_at).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">SLA Window:</span>
                    <span>{activeItem.sla_hours} Hours</span>
                  </div>
                  {activeItem.closed_at && (
                    <div className="flex justify-between text-slate-800 font-semibold">
                      <span>Closed / Cured At:</span>
                      <span>{new Date(activeItem.closed_at).toLocaleString()}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Standard Remediation Cost:</span>
                    <span>${activeItem.cost_estimate_usd} USD</span>
                  </div>
                </div>
              </div>

              <DialogFooter className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between sm:justify-between gap-2 w-full">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    handleTransition(activeItem.order_id, "CANCELLED");
                    setModalOpen(false);
                  }}
                  className="text-xs text-red-500 hover:text-red-600 border-red-500/30"
                >
                  Cancel Order
                </Button>

                <Button
                  size="sm"
                  className="text-xs bg-slate-950 hover:bg-slate-800 text-white"
                  onClick={() => setModalOpen(false)}
                >
                  Close Details
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      </div>
    </DashboardShell>
  );
}

