"use client";

import React, { useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription
} from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator
} from "@/components/ui/dropdown-menu";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import {
  Sparkles,
  Layers,
  Compass,
  Database,
  CheckCircle2,
  AlertTriangle,
  Trees,
  MoreVertical,
  Plus
} from "lucide-react";
import type { Ward } from "@/lib/db";
import { useCatalog } from "@/lib/use-catalog";
import WardSelector from "@/components/WardSelector";

export default function ShowcasePage() {
  const { trees, loading } = useCatalog();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedWard, setSelectedWard] = useState<Ward | null>(null);

  return (
    <DashboardShell>
      <div className="p-4 md:p-8 max-w-7xl mx-auto space-y-8">
        {/* Header */}
        <div className="bg-card p-6 rounded-2xl border border-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <Badge variant="outline" className="font-mono text-[10px] bg-slate-100 text-slate-700 border-slate-200">Municipal Design System</Badge>
              <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
                Municipal Forestry Design System
              </h1>
            </div>
            <p className="text-xs text-muted-foreground max-w-2xl">
              Strictly configured Enterprise Slate &amp; Zinc design tokens, Radix UI primitives, and atomic components ready for multi-model forestry DBMS replication.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogTrigger asChild>
                <Button size="sm">
                  <Plus className="w-4 h-4 mr-1.5" /> Register Specimen (Dialog)
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Register New Tree Specimen</DialogTitle>
                  <DialogDescription>
                    PostGIS coordinate validation (ST_Contains) will automatically verify ward containment.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-3 py-2 text-xs">
                  <div>
                    <label className="text-muted-foreground block mb-1">Common Species Name</label>
                    <Input placeholder="e.g. Heritage Banyan" defaultValue="Heritage Banyan" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-muted-foreground block mb-1">Latitude</label>
                      <Input defaultValue="12.9716" />
                    </div>
                    <div>
                      <label className="text-muted-foreground block mb-1">Longitude</label>
                      <Input defaultValue="77.5946" />
                    </div>
                  </div>
                  <div>
                    <label className="text-muted-foreground block mb-1">Dendrometric Observation Notes</label>
                    <Textarea placeholder="Condition score, canopy chlorosis, bark conk symptoms..." defaultValue="Basidiocarp detected on trunk base; sample collected." />
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" size="sm" onClick={() => setDialogOpen(false)}>Cancel</Button>
                  <Button size="sm" onClick={() => setDialogOpen(false)}>Commit Transaction</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <Sheet>
              <SheetTrigger asChild>
                <Button variant="outline" size="sm">
                  Open Drawer (Sheet)
                </Button>
              </SheetTrigger>
              <SheetContent>
                <SheetHeader>
                  <SheetTitle>Audit Trail Snapshot</SheetTitle>
                  <SheetDescription>
                    Immutable PostgreSQL JSONB diffs from active triggers.
                  </SheetDescription>
                </SheetHeader>
                <div className="py-4 space-y-3 text-xs font-mono">
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-muted-foreground block text-[10px]">Operation</span>
                    <strong className="text-foreground">UPDATE on trees (tree_id = &apos;tree_1084&apos;)</strong>
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-muted-foreground block text-[10px]">NEW_VALUES</span>
                    <span className="text-slate-900 font-bold">{`{"status": "under_treatment", "score": 1}`}</span>
                  </div>
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>

        {/* Section 1: Buttons & Badges */}
        <Card>
          <CardHeader>
            <CardTitle>1. Buttons &amp; Badges (Forestry Palette)</CardTitle>
            <CardDescription>Atomic button variants and contextual status indicators</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="default">Primary Slate</Button>
              <Button variant="outline">Enterprise Outline</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="destructive">Destructive</Button>
              <Button variant="ghost">Ghost</Button>
              <Button size="sm">Small Size</Button>
              <Button size="lg">Large Size</Button>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
              <Badge variant="outline" className="bg-slate-100 text-slate-800 border-slate-200">PostGIS 4326 GiST</Badge>
              <Badge variant="default">pgvector 512-d</Badge>
              <Badge variant="secondary">3NF Relational</Badge>
              <Badge variant="outline">RLS Active</Badge>
              <Badge variant="critical">Critical Flag (0.892)</Badge>
              <Badge variant="warning">Monitor Required</Badge>
            </div>
          </CardContent>
        </Card>

        {/* Section 2: Form Controls (Input, Select, Textarea) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <Card className="col-span-1 md:col-span-2">
            <CardHeader>
              <CardTitle>2. Input &amp; Selection Controls</CardTitle>
              <CardDescription>Radix select, masked coordinates, and descriptive text areas</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">Target Municipal Ward</label>
                  <Select defaultValue="ward_03">
                    <SelectTrigger>
                      <SelectValue placeholder="Choose ward..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ward_01">Ward 01 (Central Business District)</SelectItem>
                      <SelectItem value="ward_02">Ward 02 (Vishveshwara Puram)</SelectItem>
                      <SelectItem value="ward_03">Ward 03 (Sampangiram Nagar)</SelectItem>
                      <SelectItem value="ward_04">Ward 04 (Indiranagar Forest)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">Spatial Proximity Threshold</label>
                  <Input placeholder="500" defaultValue="500 meters" />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">CLIP Vision Query Prompt</label>
                <Textarea placeholder="Extract embedding vector from visual symptoms..." defaultValue="Ganoderma lucidum basidiocarp conk with reddish-brown concentric zones and white margin." />
              </div>
            </CardContent>
          </Card>

          {/* Skeletons & Dropdowns */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Dropdown &amp; Skeletons</CardTitle>
                <CardDescription>Lazy loading placeholders</CardDescription>
              </div>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon">
                    <MoreVertical className="w-4 h-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Database Actions</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem>Run EXPLAIN ANALYZE</DropdownMenuItem>
                  <DropdownMenuItem>Verify GiST Index</DropdownMenuItem>
                  <DropdownMenuItem>Trigger HNSW Rebuild</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="text-xs text-muted-foreground">Vector re-ranking buffer:</div>
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
            </CardContent>
          </Card>
        </div>

        {/* Section 3: Data Table & Tabs */}
        <Card>
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle>3. Table &amp; Tabs Component Integration</CardTitle>
                <CardDescription>Cataloged specimen inventory with health state indicators</CardDescription>
              </div>
              <Tabs defaultValue="all" className="w-auto">
                <TabsList>
                  <TabsTrigger value="all">All Specimens</TabsTrigger>
                  <TabsTrigger value="critical">Critical Flagged</TabsTrigger>
                  <TabsTrigger value="healthy">Healthy</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tag ID</TableHead>
                  <TableHead>Species Common</TableHead>
                  <TableHead>Scientific Taxon</TableHead>
                  <TableHead>Ward Jurisdiction</TableHead>
                  <TableHead>Height / DBH</TableHead>
                  <TableHead>Health Classification</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && trees.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-6 text-xs text-muted-foreground">
                      Loading…
                    </TableCell>
                  </TableRow>
                ) : (
                  trees.map((tree) => (
                    <TableRow key={tree.tree_id}>
                      <TableCell className="font-mono font-bold text-foreground">{tree.tag_number}</TableCell>
                      <TableCell className="font-semibold">{tree.species_common}</TableCell>
                      <TableCell className="italic text-muted-foreground text-xs">{tree.species_scientific}</TableCell>
                      <TableCell>{tree.ward_name}</TableCell>
                      <TableCell className="font-mono text-xs">{tree.height_m}m / {tree.dbh_cm}cm</TableCell>
                      <TableCell>
                        {tree.health_status === "CRITICAL" ? (
                          <Badge variant="critical">{tree.health_status}</Badge>
                        ) : tree.health_status === "MONITOR" ? (
                          <Badge variant="warning">{tree.health_status}</Badge>
                        ) : (
                          <Badge variant="outline" className="bg-slate-100 text-slate-800 border-slate-200">{tree.health_status}</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* Section 4: Ward Selector & PostGIS Boundary Inspection */}
        <Card>
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Compass className="w-5 h-5 text-slate-700" />
                  <span>4. PostGIS Administrative Ward Geofence Layer</span>
                </CardTitle>
                <CardDescription>
                  Spatial polygon boundary selector with SRID 4326 real-time canopy analytics
                </CardDescription>
              </div>
              <Badge variant="outline" className="font-mono bg-slate-100 text-slate-800 border-slate-200 w-fit">
                PostGIS GiST
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
              <div className="space-y-3">
                <label className="text-sm font-semibold text-foreground">
                  Select Administrative Ward
                </label>
                <WardSelector
                  selectedWardId={selectedWard?.ward_id || "ward_03"}
                  onSelectWard={(ward) => setSelectedWard(ward)}
                />
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Automatically extracts boundary polygon coordinates, validates point-in-polygon containment via PostGIS <code className="font-mono text-slate-800">ST_Contains()</code>, and displays vector thumbnail.
                </p>
              </div>

              {selectedWard && (
                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-slate-900">
                      {selectedWard.name} Telemetry
                    </span>
                    <Badge variant="outline" className="bg-slate-100 text-slate-800 border-slate-200">Active Geofence</Badge>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center pt-2 border-t border-slate-200 font-mono">
                    <div className="p-2 bg-white rounded-lg border border-slate-200">
                      <div className="text-[10px] text-muted-foreground uppercase">Area</div>
                      <div className="text-sm font-bold text-foreground">{selectedWard.area_sq_km} km²</div>
                    </div>
                    <div className="p-2 bg-white rounded-lg border border-slate-200">
                      <div className="text-[10px] text-muted-foreground uppercase">Canopy</div>
                      <div className="text-sm font-bold text-slate-900">{selectedWard.canopy_cover_percent}%</div>
                    </div>
                    <div className="p-2 bg-white rounded-lg border border-slate-200">
                      <div className="text-[10px] text-muted-foreground uppercase">Trees</div>
                      <div className="text-sm font-bold text-foreground">{selectedWard.tree_count.toLocaleString()}</div>
                    </div>
                  </div>
                  <div className="text-[11px] text-muted-foreground font-mono truncate">
                    Centroid: [{selectedWard.centroid[0]}, {selectedWard.centroid[1]}] | Vertex Count: {selectedWard.polygon.length}
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </DashboardShell>
  );
}

