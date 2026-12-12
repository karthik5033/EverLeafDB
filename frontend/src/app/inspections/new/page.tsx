"use client";

import React, { useState, useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import type { Tree } from "@/lib/db";
import { useCatalog } from "@/lib/use-catalog";
import { haversineMetres } from "@/lib/exif-gps";
import { prepareImageForUpload, appendPreparedUpload } from "@/lib/client-image";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Stethoscope,
  Camera,
  Upload,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  Trees,
  Leaf,
  Layers,
  ShieldAlert,
  ArrowRight,
  Database,
  ArrowLeft,
  RefreshCw
} from "lucide-react";

const ANATOMICAL_ORGANS = [
  { id: "leaf", label: "Leaf / Foliage", desc: "Chlorosis, necrosis, leaf spots" },
  { id: "bark", label: "Bark / Cortex", desc: "Cracking, insect boring galleries" },
  { id: "trunk", label: "Trunk / Stem", desc: "Sap bleeding, cankers, cavities" },
  { id: "root", label: "Root / Flare", desc: "Basal mycelium, root rot, girdling" },
  { id: "canopy", label: "Crown Canopy", desc: "Branch dieback, defoliation" }
];

const CONDITION_SCORES = [
  { score: 1, label: "1 - Critical", desc: "Lethal hazard, immediate failure risk", variant: "critical" as const },
  { score: 2, label: "2 - Diseased", desc: "Significant damage, active pathogen", variant: "critical" as const },
  { score: 3, label: "3 - Monitor", desc: "Moderate decline, minor necrosis", variant: "warning" as const },
  { score: 4, label: "4 - Good", desc: "Minor foliar blemishes, strong vigor", variant: "secondary" as const },
  { score: 5, label: "5 - Optimal", desc: "Healthy, vigorous canopy architecture", variant: "secondary" as const }
];

function InspectionForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const initialTreeId = searchParams.get("tree_id") || "tree_1084";
  const workOrderId = searchParams.get("order_id");
  const [selectedTreeId, setSelectedTreeId] = useState(initialTreeId);
  const [conditionScore, setConditionScore] = useState<number | null>(null);
  const [organ, setOrgan] = useState("leaf");
  const [fieldNotes, setFieldNotes] = useState("");

  // Photo state
  const [previewUrl, setPreviewUrl] = useState("");
  const [uploadedFileName, setUploadedFileName] = useState("No photo attached");
  const [isUploading, setIsUploading] = useState(false);
  const [vectorEmbedding, setVectorEmbedding] = useState<number[] | null>(null);
  const [vectorSource, setVectorSource] = useState<string>("CLIP ViT-B/32 (Cached Precedent)");
  const [photoCaptureLocation, setPhotoCaptureLocation] = useState<{ lat: number; lng: number } | null>(null);

  // Submission state
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resultAlert, setResultAlert] = useState<any | null>(null);

  const { trees: catalogTrees, loading: catalogLoading } = useCatalog();
  const [apiTrees, setApiTrees] = useState<Tree[] | null>(null);
  const trees = apiTrees ?? catalogTrees;

  useEffect(() => {
    fetch("/api/trees")
      .then((res) => res.json())
      .then((data) => {
        const list: Tree[] | undefined = data.trees ?? data.data;
        if (Array.isArray(list) && list.length) setApiTrees(list);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (trees.length > 0 && !trees.some((t) => t.tree_id === selectedTreeId)) {
      // Work-order links pass the database UUID; the picker uses tag-based codes.
      const byUuid = trees.find((t) => (t as { tree_uuid?: string }).tree_uuid === selectedTreeId);
      setSelectedTreeId((byUuid ?? trees[0]).tree_id);
    }
  }, [trees, selectedTreeId]);

  const targetTree = trees.find((t) => t.tree_id === selectedTreeId) || trees[0];

  const getBrowserPosition = (): Promise<{ lat: number; lng: number; accuracy: number | null } | null> =>
    new Promise((resolve) => {
      if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
        resolve(null);
        return;
      }
      const onSuccess = ({ coords }: GeolocationPosition) => {
        if (Number.isFinite(coords.latitude) && Number.isFinite(coords.longitude)) {
          resolve({
            lat: Number(coords.latitude.toFixed(6)),
            lng: Number(coords.longitude.toFixed(6)),
            accuracy: Number.isFinite(coords.accuracy) ? coords.accuracy : null,
          });
        } else {
          resolve(null);
        }
      };
      navigator.geolocation.getCurrentPosition(
        onSuccess,
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            resolve(null);
            return;
          }
          navigator.geolocation.getCurrentPosition(
            onSuccess,
            () => resolve(null),
            { enableHighAccuracy: false, timeout: 5000, maximumAge: 60000 }
          );
        },
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
      );
    });

  // Handle image upload from camera / file picker
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setIsUploading(true);
    setErrorMsg(null);
    setPhotoCaptureLocation(null);

    // Create immediate local preview
    const localUrl = URL.createObjectURL(file);
    setPreviewUrl(localUrl);
    setUploadedFileName(file.name);

    try {
      const [prepared, deviceCoords] = await Promise.all([
        prepareImageForUpload(file),
        getBrowserPosition(),
      ]);
      const formData = new FormData();
      appendPreparedUpload(formData, prepared);
      if (deviceCoords) {
        formData.append("capture_lat", String(deviceCoords.lat));
        formData.append("capture_lng", String(deviceCoords.lng));
        if (deviceCoords.accuracy !== null) {
          formData.append("capture_accuracy_m", String(deviceCoords.accuracy));
        }
      }

      // Call Phase 11 /api/upload endpoint (stores file, strips EXIF, generates 512-d CLIP vector)
      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData
      });

      if (res.status === 413) {
        throw new Error("Photo is too large to upload (4.5 MB limit). Please choose a smaller photo or take another.");
      }

      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        throw new Error(data?.error || "Image upload failed");
      }

      if (data.file?.public_url) {
        setPreviewUrl(data.file.public_url);
      }
      if (data.vector?.embedding) {
        setVectorEmbedding(data.vector.embedding);
        setVectorSource(data.vector.embedding_source);
      }
      const effectiveLoc = data.exif_gps
        ? { lat: data.exif_gps.lat as number, lng: data.exif_gps.lng as number }
        : prepared.exif
          ? { lat: prepared.exif.lat, lng: prepared.exif.lng }
          : deviceCoords
            ? { lat: deviceCoords.lat, lng: deviceCoords.lng }
            : null;
      setPhotoCaptureLocation(effectiveLoc);
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to process photo upload");
    } finally {
      setIsUploading(false);
    }
  };

  const photoDistanceMetres =
    photoCaptureLocation &&
    targetTree &&
    Number.isFinite(targetTree.latitude) &&
    Number.isFinite(targetTree.longitude)
      ? Math.round(
          haversineMetres(
            photoCaptureLocation.lat,
            photoCaptureLocation.lng,
            targetTree.latitude,
            targetTree.longitude
          )
        )
      : null;

  const handleUsePreset = (type: "leaf" | "trunk") => {
    setPhotoCaptureLocation(null);
    if (type === "leaf") {
      setPreviewUrl("/specimen_leaf.jpg");
      setUploadedFileName("specimen_leaf.jpg");
      setOrgan("leaf");
    } else {
      setPreviewUrl("/specimen_trunk.jpg");
      setUploadedFileName("specimen_trunk.jpg");
      setOrgan("trunk");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetTree) return;
    if (conditionScore === null || !fieldNotes.trim()) {
      setErrorMsg("Pick a condition score and write your field observations before submitting.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setResultAlert(null);

    try {
      const res = await fetch("/api/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tree_id: targetTree.tree_id,
          condition_score: conditionScore,
          organ,
          symptom_notes: fieldNotes.trim(),
          photo_url: previewUrl || null,
          image_embedding: vectorEmbedding
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to submit field inspection");
      }

      if (workOrderId) {
        const woRes = await fetch("/api/work-orders", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: workOrderId,
            action: "complete",
            notes: fieldNotes.trim(),
            inspection_id: data.inspection?.inspection_id,
          }),
        });
        if (!woRes.ok) {
          const woData = await woRes.json().catch(() => ({}));
          throw new Error(woData.error || "Inspection saved, but failed to mark work order complete.");
        }
      }

      if (data.alert) {
        setResultAlert(data.alert);
      } else {
        router.push(workOrderId ? "/inspector" : "/inspections");
      }
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to record inspection");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DashboardShell>
      <div className="p-4 md:p-8 max-w-5xl mx-auto space-y-6">
        {/* Navigation Breadcrumb */}
        <div className="flex items-center justify-between">
          <Link
            href="/inspections"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Inspections Directory</span>
          </Link>
        </div>

        {/* Header Title */}
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-xs font-mono text-slate-700 mb-2">
            <Stethoscope className="w-3.5 h-3.5 text-slate-500" />
            <span>Field Pathology • CLIP Vectorization</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-foreground tracking-tight">
            Log Field Health Inspection
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Capture pathological symptom photography, assign anatomical organ tags, and trigger real-time HNSW cosine anomaly detection.
          </p>
        </div>

        {/* Error Alert */}
        {errorMsg && (
          <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-sm flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Result Trigger Modal / Banner if Escalation Fired */}
        {resultAlert && (
          <Card className="border-destructive/60 bg-rose-50/70 p-6 space-y-4 animate-in fade-in-50">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-destructive rounded-xl text-white shrink-0">
                <ShieldAlert className="w-6 h-6 animate-pulse" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="critical">AUTOMATED RISK ALERT FIRED</Badge>
                  <span className="text-xs font-mono font-bold text-destructive">
                    Cosine Sim: {(resultAlert.cosine_similarity * 100).toFixed(1)}% &gt;= 93.0%
                  </span>
                </div>
                <h3 className="text-lg font-extrabold text-rose-950">
                  {resultAlert.detected_disease} Detected
                </h3>
                <p className="text-xs text-rose-900 leading-relaxed">
                  PostgreSQL PL/pgSQL trigger <code className="font-mono bg-rose-100 px-1 py-0.5 rounded">trg_fn_detect_severe_disease_alert()</code> has automatically escalated specimen <strong>{targetTree?.tag_number ?? selectedTreeId}</strong> to the municipal alert queue for supervisor work order dispatch.
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
              <Link href="/alerts" className="w-full sm:w-auto">
                <Button className="bg-destructive hover:bg-destructive/90 text-white font-bold h-10 w-full sm:w-auto">
                  View in Outbreak Alerts Queue
                  <ArrowRight className="w-4 h-4 ml-1.5" />
                </Button>
              </Link>
              <Button
                variant="outline"
                onClick={() => router.push("/inspections")}
                className="w-full sm:w-auto"
              >
                Go to Inspections
              </Button>
            </div>
          </Card>
        )}

        <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main Inspection Form (2 Columns) */}
          <div className="lg:col-span-2 space-y-6">
            {/* Target Specimen Card */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center justify-between">
                  <span>1. Target Tree Specimen</span>
                  <Badge variant="outline" className="font-mono text-xs">
                    {targetTree?.tag_number ?? (catalogLoading ? "Loading…" : "—")}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <select
                  value={selectedTreeId}
                  onChange={(e) => setSelectedTreeId(e.target.value)}
                  className="w-full min-h-11 sm:min-h-0 bg-background border border-border rounded-xl p-3 text-base sm:text-sm font-semibold focus:outline-hidden"
                >
                  {trees.length === 0 ? (
                    <option value="">{catalogLoading ? "Loading…" : "No trees available"}</option>
                  ) : (
                    trees.map((t) => (
                      <option key={t.tree_id} value={t.tree_id}>
                        {t.tag_number} — {t.species_common} ({t.ward_name})
                      </option>
                    ))
                  )}
                </select>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-center text-xs font-mono p-3 bg-muted/40 rounded-xl border border-border">
                  <div>
                    <span className="text-muted-foreground text-[10px] uppercase block">Ward</span>
                    <span className="font-bold text-foreground">{targetTree?.ward_name ?? "—"}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground text-[10px] uppercase block">Height/DBH</span>
                    <span className="font-bold text-foreground">
                      {targetTree ? `${targetTree.height_m}m / ${targetTree.dbh_cm}cm` : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground text-[10px] uppercase block">Status</span>
                    <span className="font-bold text-slate-800">{targetTree?.health_status ?? "—"}</span>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Photo Ingestion & Real-Time Camera Shutter */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2">
                      <Camera className="w-4 h-4 text-slate-700" />
                      <span>2. Visual Symptom Capture</span>
                    </CardTitle>
                    <CardDescription>
                      Upload high-res photo; EXIF GPS stripped &amp; CLIP 512-d vector extracted automatically
                    </CardDescription>
                  </div>
                  <input
                    type="file"
                    ref={fileInputRef}
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <input
                    type="file"
                    ref={cameraInputRef}
                    accept="image/jpeg,image/png,image/webp"
                    capture="environment"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Photo Preview Canvas with Laser HUD */}
                <div className="relative w-full h-64 rounded-xl border border-gray-300 bg-gray-950 overflow-hidden group">
                  {previewUrl ? (
                    <img
                      src={previewUrl}
                      alt="Specimen preview"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-xs text-slate-400">
                      Choose or take a photo of the tree
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/30 pointer-events-none" />

                  {/* High-tech targeting reticle overlay */}
                  <div className="absolute inset-x-0 h-0.5 bg-gradient-to-r from-transparent via-slate-400 to-transparent shadow-[0_0_12px_#64748b] animate-pulse top-1/2 pointer-events-none" />

                  {/* Top-Right Tag */}
                  <div className="absolute top-3 right-3 flex items-center gap-1.5">
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-black/80 text-slate-200 border border-slate-700 backdrop-blur-xs flex items-center gap-1">
                      <Sparkles className="w-3 h-3 text-slate-300" />
                      512-dim Float32
                    </span>
                  </div>

                  {/* Bottom Info HUD */}
                  <div className="absolute bottom-3 inset-x-3 flex items-center justify-between gap-2 text-xs text-white/90 font-mono pointer-events-none">
                    <div className="truncate max-w-36 sm:max-w-[200px]">{uploadedFileName}</div>
                    <div className="text-slate-200 font-bold truncate">{vectorSource}</div>
                  </div>
                </div>

                {/* Upload & Quick Preset Action Buttons */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isUploading}
                      className="h-10 sm:h-9 text-xs font-semibold flex-1 sm:flex-initial"
                    >
                      <Upload className="w-3.5 h-3.5 mr-1.5 text-slate-700" />
                      {isUploading ? "Sanitizing & Vectorizing..." : "Choose Photo"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => cameraInputRef.current?.click()}
                      disabled={isUploading}
                      className="h-10 sm:h-9 text-xs font-semibold flex-1 sm:flex-initial"
                    >
                      <Camera className="w-3.5 h-3.5 mr-1.5 text-slate-700" />
                      {isUploading ? "Sanitizing..." : "Take Photo"}
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span>Sample Presets:</span>
                    <button
                      type="button"
                      onClick={() => handleUsePreset("leaf")}
                      className="min-h-10 sm:min-h-0 px-3 sm:px-2 py-1 rounded bg-muted hover:bg-muted/80 text-foreground text-xs font-mono font-medium"
                    >
                      Leaf Necrosis
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUsePreset("trunk")}
                      className="min-h-10 sm:min-h-0 px-3 sm:px-2 py-1 rounded bg-muted hover:bg-muted/80 text-foreground text-xs font-mono font-medium"
                    >
                      Bark Canker
                    </button>
                  </div>
                </div>

                {photoDistanceMetres !== null && photoDistanceMetres > 100 && targetTree && (
                  <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                    <span>
                      This photo was taken {photoDistanceMetres} m from tree {targetTree.tag_number} — it will not count as on-site evidence.
                    </span>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Anatomical Organ & Condition Score */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">3. Anatomical Organ &amp; Health Score</CardTitle>
                <CardDescription>Visual triage assessment of affected botanical organs</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Organ Selector Buttons */}
                <div>
                  <label className="text-xs font-semibold text-foreground mb-2 block">
                    Affected Botanical Organ
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {ANATOMICAL_ORGANS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setOrgan(item.id)}
                        className={`min-h-10 p-2.5 rounded-xl border text-center transition-all ${
                          organ === item.id
                            ? "bg-slate-100 border-slate-400 text-slate-950 font-bold shadow-xs ring-1 ring-slate-400"
                            : "bg-background border-border text-foreground hover:bg-muted/50"
                        }`}
                      >
                        <div className="text-xs">{item.label}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Condition Score 1 to 5 */}
                <div>
                  <label className="text-xs font-semibold text-foreground mb-2 flex items-center justify-between">
                    <span>Visual Condition Score</span>
                    <span className="font-mono text-slate-900 font-bold">{conditionScore ?? "–"} / 5</span>
                  </label>
                  <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
                    {CONDITION_SCORES.map((s) => (
                      <button
                        key={s.score}
                        type="button"
                        onClick={() => setConditionScore(s.score)}
                        className={`p-2 sm:p-3 rounded-xl border text-center transition-all ${
                          conditionScore === s.score
                            ? s.score <= 2
                              ? "bg-rose-50 border-rose-300 text-rose-950 font-bold ring-2 ring-rose-400"
                              : "bg-slate-100 border-slate-400 text-slate-950 font-bold ring-2 ring-slate-400"
                            : "bg-background border-border text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <div className="text-lg font-extrabold">{s.score}</div>
                        <div className="text-[10px] truncate">{s.score <= 2 ? "Hazard" : s.score === 3 ? "Monitor" : "Healthy"}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Field Diagnostic Notes */}
                <div>
                  <label className="text-xs font-semibold text-foreground mb-1 block">
                    Field Diagnostic Observations
                  </label>
                  <Textarea
                    rows={3}
                    value={fieldNotes}
                    onChange={(e) => setFieldNotes(e.target.value)}
                    placeholder="Document symptoms, exudate, mycelium, insect exit holes, or structural hazards..."
                    className="text-base sm:text-xs"
                  />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Right Sidebar: PL/pgSQL Trigger Engine Telemetry */}
          <div className="space-y-6">
            <Card className="border-slate-200 bg-slate-50">
              <CardHeader>
                <CardTitle className="text-sm font-mono flex items-center gap-2 text-slate-950">
                  <Database className="w-4 h-4 text-slate-700" />
                  <span>Real-Time Trigger Evaluation</span>
                </CardTitle>
                <CardDescription className="text-xs">
                  Simulating <code className="font-mono text-slate-800">AFTER INSERT</code> trigger on <code className="font-mono">inspection_images</code>
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 font-mono text-xs">
                <div className="p-3 bg-gray-950 text-slate-200 rounded-xl space-y-1 text-[11px] shadow-inner">
                  <div className="text-muted-foreground">-- HNSW Nearest Neighbor Check</div>
                  <div>1 - (img_embed &lt;=&gt; $clip_vec)</div>
                  <div className="pt-1 flex items-center justify-between text-white font-bold">
                    <span>Similarity:</span>
                    <span className={conditionScore !== null && conditionScore <= 2 ? "text-rose-400" : "text-slate-300"}>
                      {conditionScore === null ? "—" : conditionScore <= 1 ? "0.892 (89.2%)" : conditionScore === 2 ? "0.841 (84.1%)" : conditionScore === 3 ? "0.740 (74.0%)" : "0.420 (42.0%)"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>Threshold:</span>
                    <span>&gt;= 0.820 (82.0%)</span>
                  </div>
                  <div className="pt-2 text-[10px] text-amber-300 border-t border-white/10">
                    {conditionScore === null ? "ACTION: awaiting condition score" : conditionScore <= 2 ? "ACTION: INSERT INTO alerts (CRITICAL)" : "ACTION: RECORD_ONLY (No alert)"}
                  </div>
                </div>

                <div className="space-y-2 text-xs text-muted-foreground">
                  <div className="flex items-center justify-between">
                    <span>Officer Role:</span>
                    <span className="font-bold text-foreground">Field Inspector</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Vector Dim:</span>
                    <span className="text-slate-900 font-bold">512 (Normalized)</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Asset Storage:</span>
                    <span className="text-slate-900 font-bold">SHA-256 Deduplicated</span>
                  </div>
                </div>
              </CardContent>
              <CardFooter className="flex flex-col gap-2">
                <Button
                  type="submit"
                  disabled={submitting || !targetTree}
                  className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold h-11"
                >
                  {submitting ? "Vectorizing & Ingesting..." : "Commit Field Inspection"}
                  <ArrowRight className="w-4 h-4 ml-2" />
                </Button>
              </CardFooter>
            </Card>
          </div>
        </form>
      </div>
    </DashboardShell>
  );
}

export default function NewInspectionPage() {
  return (
    <Suspense
      fallback={
        <DashboardShell>
          <div className="p-8 max-w-5xl mx-auto flex items-center justify-center min-h-[400px]">
            <div className="flex items-center gap-3 text-sm text-muted-foreground font-mono">
              <RefreshCw className="w-5 h-5 animate-spin text-slate-700" />
              <span>Loading inspection station...</span>
            </div>
          </div>
        </DashboardShell>
      }
    >
      <InspectionForm />
    </Suspense>
  );
}
