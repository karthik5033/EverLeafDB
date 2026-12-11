"use client";

import React, { useState, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  AlertTriangle,
  MapPin,
  Camera,
  CheckCircle2,
  Clock,
  Compass,
  Send,
  Search,
  ShieldAlert,
  ArrowRight,
  Copy,
  Info,
  Sparkles,
  ExternalLink,
  Layers,
  UserCheck,
  Upload
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select";
import {
  CitizenHazardCategory,
  CitizenUrgencyLevel,
  CitizenReport
} from "@/lib/citizen-reporting";
import { CitizenShell } from "@/components/CitizenShell";
import { SimilarityAnalysisCard } from "@/components/SimilarityAnalysisCard";

const LeafletLocationPicker = dynamic(() => import("@/components/LeafletLocationPicker"), {
  ssr: false,
  loading: () => <div className="w-full h-72 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center text-xs text-slate-500">Loading street map…</div>,
});
import type { SimilarityAnalysis, VisionDiagnosis } from "@/lib/similarity-types";
import { prepareImageForUpload, appendPreparedUpload } from "@/lib/client-image";

const HAZARD_CATEGORIES: { id: CitizenHazardCategory; label: string; desc: string }[] = [
  { id: "FALLING_BRANCH", label: "Falling / Hanging Bough", desc: "Heavy broken branch dangling precariously over road or pathway." },
  { id: "TRUNK_DECAY_FUNGUS", label: "Trunk Decay / Basal Fungus", desc: "Bracket fungus conks, hollow cavities, or structural stem softening." },
  { id: "ROOT_EXCAVATION_DAMAGE", label: "Root Severance / Heaving", desc: "Utility trenching root damage or sidewalk buckling causing root instability." },
  { id: "PEST_INFESTATION", label: "Borer Pest Infestation", desc: "Frass accumulation, sawdust galleries, or active beetle emergence holes." },
  { id: "OVERHANGING_POWERLINE", label: "Overhanging Powerlines", desc: "Live high-voltage electric distribution line touching tree limbs." },
  { id: "DEAD_TREE_HAZARD", label: "Standing Dead Tree Hazard", desc: "Completely desiccant or severely leaning tree with imminent collapse hazard." },
  { id: "OTHER", label: "Other Community Hazard", desc: "General pathological decline or municipal obstruction." }
];

export default function CitizenReportingPage() {
  const [activeTab, setActiveTab] = useState<"submit" | "triage">("submit");

  // Form State
  const [reporterName, setReporterName] = useState("");
  const [reporterPhone, setReporterPhone] = useState("");
  const [reporterEmail, setReporterEmail] = useState("");
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [locationSource, setLocationSource] = useState<"device" | "exif" | "manual" | null>(null);
  const [locationAccuracyM, setLocationAccuracyM] = useState<number | null>(null);
  const [addressLandmark, setAddressLandmark] = useState("");
  const [hazardCategory, setHazardCategory] = useState<CitizenHazardCategory>("FALLING_BRANCH");
  const [urgencyLevel, setUrgencyLevel] = useState<CitizenUrgencyLevel>("MODERATE");
  const [description, setDescription] = useState("");
  // photoUrl: the stored /api/images/<blob_id> once uploaded; imageLink: what the user pasted
  const [photoUrl, setPhotoUrl] = useState("");
  const [photoBlobId, setPhotoBlobId] = useState<string | null>(null);
  const [photoExifGps, setPhotoExifGps] = useState<{ lat: number; lng: number; capturedAt: string | null } | null>(null);
  const [imageLink, setImageLink] = useState("");
  const [linkPreviewFailed, setLinkPreviewFailed] = useState(false);
  const [uploadInfo, setUploadInfo] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Gemini reads the stored photo and suggests category, urgency and description; the citizen can edit all of them.
  const [aiNote, setAiNote] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [similarityAnalysis, setSimilarityAnalysis] = useState<SimilarityAnalysis | null>(null);
  const [symptomCheck, setSymptomCheck] = useState<{ symptomatic: boolean; symptoms: string } | null>(null);
  const [visionDiagnosis, setVisionDiagnosis] = useState<VisionDiagnosis | null>(null);
  const [visionDescription, setVisionDescription] = useState<string | null>(null);
  const lastAiDescription = useRef("");
  const coordsRef = useRef<{ lat: number | null; lng: number | null }>({ lat: null, lng: null });
  coordsRef.current = { lat: latitude, lng: longitude };

  // Keep uploaded photo URL/blob across accidental reloads or dev fast-refreshes until submitted or removed.
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem("everleaf_report_photo_draft");
      if (saved && !photoUrl) {
        const parsed = JSON.parse(saved) as { url?: string; blobId?: string | null; info?: string | null };
        if (parsed.url) {
          setPhotoUrl(parsed.url);
          setPhotoBlobId(parsed.blobId ?? null);
          if (parsed.info) setUploadInfo(parsed.info);
        }
      }
    } catch {
      // Ignore storage errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const acquireAccuratePosition = (): Promise<{ lat: number; lng: number; accuracy: number | null }> =>
    new Promise((resolve, reject) => {
      if (!("geolocation" in navigator)) {
        reject(new Error("Geolocation unsupported"));
        return;
      }
      const finishWithBest = (initial: GeolocationPosition) => {
        let best = initial;
        if (best.coords.accuracy <= 35 || typeof navigator.geolocation.watchPosition !== "function") {
          resolve({
            lat: Number(best.coords.latitude.toFixed(6)),
            lng: Number(best.coords.longitude.toFixed(6)),
            accuracy: Number.isFinite(best.coords.accuracy) ? Math.round(best.coords.accuracy * 10) / 10 : null,
          });
          return;
        }
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          navigator.geolocation.clearWatch(watchId);
          clearTimeout(timer);
          resolve({
            lat: Number(best.coords.latitude.toFixed(6)),
            lng: Number(best.coords.longitude.toFixed(6)),
            accuracy: Number.isFinite(best.coords.accuracy) ? Math.round(best.coords.accuracy * 10) / 10 : null,
          });
        };
        const watchId = navigator.geolocation.watchPosition(
          (pos) => {
            if (pos.coords.accuracy < best.coords.accuracy) best = pos;
            if (best.coords.accuracy <= 25) done();
          },
          () => done(),
          { enableHighAccuracy: true, maximumAge: 0 }
        );
        const timer = setTimeout(done, 3500);
      };

      navigator.geolocation.getCurrentPosition(
        finishWithBest,
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            reject(err);
            return;
          }
          // Desktop browsers without GPS hardware often fail high-accuracy; fall back to network/Wi-Fi fix.
          navigator.geolocation.getCurrentPosition(
            finishWithBest,
            (fallbackErr) => reject(fallbackErr),
            { enableHighAccuracy: false, timeout: 4500, maximumAge: 300000 }
          );
        },
        { enableHighAccuracy: true, timeout: 4500, maximumAge: 30000 }
      );
    });

  const applyCoordinates = async (
    lat: number,
    lng: number,
    source: "device" | "exif" | "manual",
    accuracy: number | null,
    statusPrefix: string,
    overwriteAddress = false
  ) => {
    setLatitude(lat);
    setLongitude(lng);
    setLocationSource(source);
    setLocationAccuracyM(accuracy);
    let status = statusPrefix;
    if (overwriteAddress || !addressLandmark.trim()) {
      try {
        const res = await fetch(`/api/geocode?lat=${lat}&lng=${lng}`);
        const data = await res.json();
        if (res.ok && data?.success && data.address) setAddressLandmark(data.address);
        else status += " · address not found, enter it manually";
      } catch {
        status += " · address lookup failed, enter it manually";
      }
    }
    setGeoStatus(status);
  };

  const analyzePhoto = async (url: string) => {
    setIsAnalyzing(true);
    setAiNote(null);
    setSimilarityAnalysis(null);
    setSymptomCheck(null);
    setVisionDiagnosis(null);
    setVisionDescription(null);
    try {
      const res = await fetch("/api/reports/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          photo_url: url,
          latitude: coordsRef.current.lat ?? undefined,
          longitude: coordsRef.current.lng ?? undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAiNote({ tone: "warn", text: `Automatic fill unavailable: ${data.error || "analysis failed"}. Please fill the fields yourself.` });
        return;
      }
      const a = data.analysis;
      if (!a.shows_tree) {
        setAiNote({ tone: "warn", text: `Gemini could not see a tree in this photo, so nothing was filled. ${a.description}` });
        return;
      }
      setHazardCategory(a.hazard_category);
      setUrgencyLevel(a.urgency_level);
      const text = a.species ? `${a.species}: ${a.description}` : a.description;
      // Never overwrite something the citizen typed themselves.
      setDescription((current) => (!current.trim() || current === lastAiDescription.current ? text : current));
      lastAiDescription.current = text;
      setSimilarityAnalysis(data.similarity_analysis ?? null);
      setSymptomCheck(data.symptom_check ?? null);
      setVisionDiagnosis(data.vision_diagnosis ?? null);
      setVisionDescription(a.description ?? null);

      // If no coordinates are set yet and Gemini read a visible street/landmark clue, predict coordinates from it.
      if (a.location_clue && (coordsRef.current.lat === null || coordsRef.current.lng === null)) {
        try {
          const geoRes = await fetch(`/api/geocode?q=${encodeURIComponent(a.location_clue)}`);
          const geoData = await geoRes.json();
          if (geoRes.ok && geoData?.success && Number.isFinite(geoData.lat) && Number.isFinite(geoData.lng)) {
            setLatitude(geoData.lat);
            setLongitude(geoData.lng);
            setLocationSource("manual");
            setLocationAccuracyM(null);
            if (!addressLandmark.trim()) setAddressLandmark(geoData.address || a.location_clue);
            setGeoStatus(`Predicted location from visible photo clue "${a.location_clue}"`);
          }
        } catch {
          // Best-effort landmark geocoding
        }
      }
    } catch {
      setAiNote({ tone: "warn", text: "Automatic fill unavailable. Please fill the fields yourself." });
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Sends a file (multipart) or a link (JSON) to be stored in PostgreSQL; returns the stored URL or null.
  const uploadEvidence = async (input: File | string, analyze = true): Promise<string | null> => {
    setIsUploadingImage(true);
    setUploadError(null);
    try {
      let init: RequestInit;
      let clientExif: { lat: number; lng: number; capturedAt: string | null } | null = null;
      let deviceFix: { lat: number; lng: number; accuracy: number | null } | null = null;
      if (typeof input === "string") {
        init = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: input }) };
      } else {
        const prepared = await prepareImageForUpload(input);
        clientExif = prepared.exif;
        const formData = new FormData();
        appendPreparedUpload(formData, prepared);
        // If browser geolocation permission is already granted, attach live device fix for provenance & fallback.
        if (!clientExif && "permissions" in navigator) {
          try {
            const perm = await navigator.permissions.query({ name: "geolocation" as PermissionName });
            if (perm.state === "granted") {
              deviceFix = await acquireAccuratePosition().catch(() => null);
              if (deviceFix) {
                formData.append("capture_lat", String(deviceFix.lat));
                formData.append("capture_lng", String(deviceFix.lng));
                if (deviceFix.accuracy !== null) formData.append("capture_accuracy_m", String(deviceFix.accuracy));
              }
            }
          } catch {
            // Ignore permissions API errors
          }
        }
        init = { method: "POST", body: formData };
      }
      const res = await fetch("/api/reports/upload", init);
      if (res.status === 413) {
        setUploadError("Photo is too large to upload (4.5 MB limit). Please choose a smaller photo or take another.");
        return null;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setUploadError(data?.error || "Failed to upload image.");
        return null;
      }
      const resolvedExif = data.exif_gps ?? clientExif ?? null;
      const infoText = `Stored in PostgreSQL image_blobs · ${data.mime_type} · ${data.size_kb} KB${data.deduplicated ? " · identical image already stored, reused" : ""}`;
      setPhotoUrl(data.url);
      setPhotoBlobId(data.blob_id ?? null);
      setPhotoExifGps(resolvedExif);
      setUploadInfo(infoText);
      try {
        sessionStorage.setItem("everleaf_report_photo_draft", JSON.stringify({ url: data.url, blobId: data.blob_id ?? null, info: infoText }));
      } catch {
        // Ignore storage errors
      }
      // Automatically populate accurate location from photo EXIF GPS (priority) or granted device GPS when unset.
      if (resolvedExif && (coordsRef.current.lat === null || coordsRef.current.lng === null || locationSource === "exif")) {
        const lat = Number(resolvedExif.lat.toFixed(6));
        const lng = Number(resolvedExif.lng.toFixed(6));
        await applyCoordinates(lat, lng, "exif", null, `Location auto-detected from photo EXIF GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`, false);
      } else if (deviceFix && (coordsRef.current.lat === null || coordsRef.current.lng === null)) {
        await applyCoordinates(
          deviceFix.lat,
          deviceFix.lng,
          "device",
          deviceFix.accuracy,
          `Location auto-detected via device GPS${deviceFix.accuracy ? ` (±${Math.round(deviceFix.accuracy)}m accuracy)` : ""}`,
          false
        );
      }
      if (analyze) void analyzePhoto(data.url);
      return data.url as string;
    } catch {
      setUploadError("Failed to upload image.");
      return null;
    } finally {
      setIsUploadingImage(false);
    }
  };

  const clearEvidence = () => {
    try {
      sessionStorage.removeItem("everleaf_report_photo_draft");
    } catch {
      // Ignore
    }
    setPhotoUrl("");
    setPhotoBlobId(null);
    setPhotoExifGps(null);
    setImageLink("");
    setUploadInfo(null);
    setUploadError(null);
    setLinkPreviewFailed(false);
    setAiNote(null);
    setSimilarityAnalysis(null);
    setSymptomCheck(null);
    setVisionDiagnosis(null);
    setVisionDescription(null);
  };

  // Geo status
  const [isLocating, setIsLocating] = useState(false);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const pickerGeoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [assignedWard, setAssignedWard] = useState<{
    ward_id: number;
    ward_name: string;
    ward_zone: string;
    is_exact_match: boolean;
    distance_km: number;
  } | null>(null);

  // Inline citizen update lookup (status / resolution only)
  const [showUpdateLookup, setShowUpdateLookup] = useState(false);
  const [lookupCode, setLookupCode] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<CitizenReport | null>(null);

  const handleLookupReportUpdate = async (codeOverride?: string) => {
    const code = (codeOverride ?? lookupCode).trim().toUpperCase();
    if (!code) {
      setLookupError("Enter your tracking code.");
      return;
    }
    setLookupCode(code);
    setShowUpdateLookup(true);
    setLookupLoading(true);
    setLookupError(null);
    try {
      const res = await fetch(`/api/reports?code=${encodeURIComponent(code)}`);
      const data = await res.json();
      if (!res.ok || !data?.success || !data.report) {
        setLookupResult(null);
        setLookupError(data?.error || `No report found for '${code}'.`);
      } else {
        setLookupResult(data.report);
      }
    } catch {
      setLookupResult(null);
      setLookupError("Could not check report update right now.");
    } finally {
      setLookupLoading(false);
    }
  };

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("code");
    if (code?.trim()) {
      void handleLookupReportUpdate(code.trim());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Submission result
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedReport, setSubmittedReport] = useState<CitizenReport | null>(null);
  const [copySuccess, setCopySuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Supervisor triage queue state
  const [triageReports, setTriageReports] = useState<CitizenReport[]>([]);
  const [isLoadingTriage, setIsLoadingTriage] = useState(false);
  const [triageFilterStatus, setTriageFilterStatus] = useState("ALL");
  const [actioningId, setActioningId] = useState<string | null>(null);

  // Ask PostGIS (fn_detect_ward_for_coordinate) for the ward whenever coordinates settle
  useEffect(() => {
    if (latitude === null || longitude === null || isNaN(latitude) || isNaN(longitude)) {
      setAssignedWard(null);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/wards?lat=${latitude}&lng=${longitude}`, { signal: ctrl.signal });
        const data = await res.json();
        if (!data.success) return setAssignedWard(null);
        const w = data.matched_ward;
        const edge = w.distance_to_boundary_meters ?? 0;
        setAssignedWard({
          ward_id: w.ward_number, // KGIS ward number; w.ward_id is the internal "ward_01" key
          ward_name: w.name,
          ward_zone: w.zone,
          is_exact_match: edge === 0,
          distance_km: Math.round(edge / 100) / 10
        });
      } catch {
        if (!ctrl.signal.aborted) setAssignedWard(null);
      }
    }, 400);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [latitude, longitude]);

  // Load triage reports
  const fetchTriageReports = async () => {
    setIsLoadingTriage(true);
    try {
      const res = await fetch(`/api/reports${triageFilterStatus !== "ALL" ? `?status=${triageFilterStatus}` : ""}`);
      const data = await res.json();
      if (data.success && data.reports) {
        setTriageReports(data.reports);
      }
    } catch (err) {
      console.error("Failed to load triage reports", err);
    } finally {
      setIsLoadingTriage(false);
    }
  };

  useEffect(() => {
    if (activeTab === "triage") {
      fetchTriageReports();
    }
  }, [activeTab, triageFilterStatus]);

  // Live browser geolocation with accuracy refinement, then reverse-geocode via /api/geocode
  const handleDetectLocation = async () => {
    if (!("geolocation" in navigator)) {
      setGeoStatus("This browser does not support location access. Enter coordinates or use address lookup.");
      return;
    }
    setIsLocating(true);
    setGeoStatus(null);
    try {
      const fix = await acquireAccuratePosition();
      await applyCoordinates(
        fix.lat,
        fix.lng,
        "device",
        fix.accuracy,
        `GPS locked${fix.accuracy !== null ? ` (±${Math.round(fix.accuracy)}m accuracy)` : ""}`,
        true
      );
    } catch (err: any) {
      if (err?.code === 2 || err?.code === 3) {
        setShowMapPicker(true);
      }
      setGeoStatus(
        err?.code === 1
          ? "Location permission denied. Allow it in your browser, use address lookup, or pick on the map below."
          : err?.code === 3
            ? "Browser GPS timed out on this device. Search a Bengaluru address, upload a geotagged photo, or click a spot on the map below."
            : "Could not determine your location. Search an address or click a spot on the map below."
      );
    } finally {
      setIsLocating(false);
    }
  };

  const handleUsePhotoLocation = async () => {
    if (!photoExifGps) return;
    const lat = Number(photoExifGps.lat.toFixed(6));
    const lng = Number(photoExifGps.lng.toFixed(6));
    setLatitude(lat);
    setLongitude(lng);
    setLocationSource("exif");
    setLocationAccuracyM(null);
    let status = `Using photo EXIF GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
    if (!addressLandmark.trim()) {
      try {
        const res = await fetch(`/api/geocode?lat=${lat}&lng=${lng}`);
        const data = await res.json();
        if (res.ok && data?.success && data.address) setAddressLandmark(data.address);
      } catch {
        // Reverse geocode is best-effort
      }
    }
    setGeoStatus(status);
  };

  const handleLookupAddress = async () => {
    const q = addressLandmark.trim();
    if (!q) {
      setGeoStatus("Enter a street address or locality to look up coordinates.");
      return;
    }
    setIsLocating(true);
    setGeoStatus(null);
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setGeoStatus(data?.error || "Could not find coordinates for that address.");
        return;
      }
      setLatitude(data.lat);
      setLongitude(data.lng);
      setLocationSource("manual");
      setLocationAccuracyM(null);
      if (data.address) setAddressLandmark(data.address);
      setGeoStatus(`Coordinates resolved via ${data.provider === "google" ? "Google Maps" : "OpenStreetMap"}`);
    } catch {
      setGeoStatus("Address lookup failed. Check network connection.");
    } finally {
      setIsLocating(false);
    }
  };

  // Form submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (
      latitude === null ||
      longitude === null ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      setErrorMessage("Please set the hazard location using GPS, the photo's location, address lookup, or valid coordinates.");
      return;
    }
    if (!addressLandmark.trim()) {
      setErrorMessage("Please specify a nearby street address or landmark.");
      return;
    }
    if (description.trim().length < 10) {
      setErrorMessage("Please provide a description of at least 10 characters.");
      return;
    }

    setIsSubmitting(true);
    try {
      let storedPhotoUrl = photoUrl;
      if (!storedPhotoUrl && imageLink.trim()) {
        storedPhotoUrl = (await uploadEvidence(imageLink.trim(), false)) || "";
        if (!storedPhotoUrl) throw new Error("The image link could not be stored. Fix the link or remove it, then submit again.");
      }
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reporter_name: reporterName || "Anonymous Citizen",
          reporter_phone: reporterPhone || undefined,
          reporter_email: reporterEmail || undefined,
          latitude,
          longitude,
          location_source: locationSource ?? "manual",
          location_accuracy_m: locationSource === "device" ? locationAccuracyM : null,
          address_landmark: addressLandmark,
          hazard_category: hazardCategory,
          urgency_level: urgencyLevel,
          description,
          photo_url: storedPhotoUrl || undefined,
          photo_blob_id: photoBlobId ?? undefined,
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to submit report.");
      }

      setSubmittedReport(data.report);
      try {
        sessionStorage.removeItem("everleaf_report_photo_draft");
      } catch {
        // Ignore
      }
      try {
        const existing = JSON.parse(localStorage.getItem("everleaf_recent_reports") || "[]");
        const entry = {
          tracking_code: data.report.tracking_code,
          hazard_category: data.report.hazard_category,
          ward_name: data.report.ward_name,
          created_at: data.report.created_at,
        };
        const updated = [
          entry,
          ...(Array.isArray(existing) ? existing.filter((r: any) => r.tracking_code !== entry.tracking_code) : []),
        ].slice(0, 6);
        localStorage.setItem("everleaf_recent_reports", JSON.stringify(updated));
      } catch {
        // Ignore storage errors
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err: any) {
      setErrorMessage(err.message || "An unexpected error occurred.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyCode = () => {
    if (!submittedReport) return;
    navigator.clipboard.writeText(submittedReport.tracking_code);
    setCopySuccess(true);
    setTimeout(() => setCopySuccess(false), 2500);
  };

  // Quick triage status update
  const handleUpdateStatus = async (reportId: string, newStatus: string) => {
    setActioningId(reportId);
    try {
      const res = await fetch(`/api/reports/${reportId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: newStatus,
          supervisor_notes: `Status transitioned to ${newStatus} by Municipal Tree Supervisor on ${new Date().toLocaleDateString()}`
        })
      });
      if (res.ok) {
        await fetchTriageReports();
      }
    } catch (err) {
      console.error(err);
    } finally {
      setActioningId(null);
    }
  };

  return (
    <CitizenShell>
      <div className="space-y-6 pb-16">
        {/* Top Banner Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-border">
          <div>
            <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-slate-900">
              Report a Tree Hazard
            </h1>
            <p className="text-sm text-slate-500 mt-1 max-w-2xl">
              Submit fallen boughs, trunk decay, or powerline hazards. Reports are routed automatically to the appropriate municipal ward.
            </p>
          </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowUpdateLookup((v) => !v)}
            className="w-full sm:w-auto gap-2 rounded-full"
          >
            <Search className="w-4 h-4 text-slate-600" />
            {showUpdateLookup ? "Hide Report Update" : "Check Report Update"}
          </Button>
        </div>
      </div>

      {showUpdateLookup && (
        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base text-slate-900">Check Report Update</CardTitle>
            <CardDescription className="text-xs text-slate-500">
              Enter your tracking code to view the current status and resolution update.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleLookupReportUpdate();
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <Input
                value={lookupCode}
                onChange={(e) => setLookupCode(e.target.value)}
                placeholder="e.g., CR-2026-3080"
                className="font-mono text-sm"
              />
              <Button type="submit" disabled={lookupLoading} className="bg-slate-900 hover:bg-slate-800 text-white shrink-0">
                {lookupLoading ? "Checking..." : "Check Update"}
              </Button>
            </form>
            {lookupError && <p className="text-xs text-red-600">{lookupError}</p>}
            {lookupResult && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-bold text-slate-900">{lookupResult.tracking_code}</span>
                  <Badge variant="outline" className="bg-white font-mono">
                    {lookupResult.status.replace(/_/g, " ")}
                  </Badge>
                </div>
                <div className="text-slate-600">
                  Ward {lookupResult.ward_id} ({lookupResult.ward_name}) · {lookupResult.address_landmark}
                </div>
                {(lookupResult.routed_supervisor_name || lookupResult.routed_inspector_name) && (
                  <div className="text-slate-600">
                    {lookupResult.routed_supervisor_name ? `Supervisor: ${lookupResult.routed_supervisor_name}` : ""}
                    {lookupResult.routed_supervisor_name && lookupResult.routed_inspector_name ? " · " : ""}
                    {lookupResult.routed_inspector_name ? `Inspector: ${lookupResult.routed_inspector_name}` : ""}
                  </div>
                )}
                <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-slate-800">
                  <span className="font-semibold">Latest Update: </span>
                  {lookupResult.resolution_summary
                    ? lookupResult.resolution_summary
                    : lookupResult.status === "RESOLVED"
                      ? `Resolved${lookupResult.resolved_at ? ` on ${new Date(lookupResult.resolved_at).toLocaleString()}` : ""}.`
                      : lookupResult.status === "REJECTED"
                        ? "Report closed by municipal staff."
                        : lookupResult.status === "IN_PROGRESS"
                          ? "Field inspection or crew work is currently in progress."
                          : lookupResult.status === "ASSIGNED"
                            ? "Assigned to a field inspector for on-site verification."
                            : lookupResult.status === "ROUTED"
                              ? "Routed to the local ward supervisor for review."
                              : lookupResult.status === "ESCALATED"
                                ? "Escalated for priority municipal review."
                                : "Submitted and awaiting ward routing."}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* SUBMISSION TAB */}
      {activeTab === "submit" && (
        <>
          {submittedReport ? (
            /* Success Confirmation Card */
            <Card className="border-slate-300 bg-slate-50 shadow-md">
              <CardHeader className="text-center pb-4">
                <div className="w-16 h-16 bg-slate-900 text-white rounded-full flex items-center justify-center mx-auto mb-3">
                  <CheckCircle2 className="w-10 h-10" />
                </div>
                <CardTitle className="text-2xl text-slate-900">Report Successfully Submitted!</CardTitle>
                <CardDescription className="text-slate-600 text-sm">
                  Your hazard report has been logged and assigned to municipal field operations.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6 max-w-xl mx-auto">
                <div className="p-4 bg-white rounded-xl border border-slate-200 text-center shadow-sm">
                  <span className="text-xs uppercase font-semibold text-slate-500 tracking-wider">
                    Your Municipal Tracking Code
                  </span>
                  <div className="flex flex-wrap items-center justify-center gap-3 mt-1 mb-2">
                    <span className="text-2xl sm:text-3xl font-mono font-bold text-slate-900 tracking-wider break-all">
                      {submittedReport.tracking_code}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleCopyCode}
                      className="border-slate-300 text-slate-700 gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      {copySuccess ? "Copied!" : "Copy"}
                    </Button>
                  </div>
                  <p className="text-xs text-slate-500">
                    Save this code to check resolution progress, inspector notes, and crew dispatch status.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 bg-white rounded-lg border border-slate-200">
                    <span className="text-slate-500 block">Assigned Ward:</span>
                    <span className="font-semibold text-slate-900 mt-0.5 block">
                      Ward {submittedReport.ward_id} • {submittedReport.ward_name}
                    </span>
                  </div>
                  <div className="p-3 bg-white rounded-lg border border-slate-200">
                    <span className="text-slate-500 block">Urgency Status:</span>
                    <span className="font-semibold text-slate-900 mt-0.5 block">
                      {submittedReport.urgency_level} Priority
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-3 pt-2">
                  <Button
                    type="button"
                    onClick={() => void handleLookupReportUpdate(submittedReport.tracking_code)}
                    className="flex-1 bg-slate-900 hover:bg-slate-800 text-white gap-2"
                  >
                    <Search className="w-4 h-4" />
                    Check Report Update
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setSubmittedReport(null);
                      setDescription("");
                      setAddressLandmark("");
                      setLatitude(null);
                      setLongitude(null);
                      setLocationSource(null);
                      setLocationAccuracyM(null);
                      setGeoStatus(null);
                      clearEvidence();
                    }}
                    className="border-slate-300 text-slate-700"
                  >
                    Submit Another Report
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            /* Citizen Submission Form */
            <form onSubmit={handleSubmit} className="space-y-6">
              {errorMessage && (
                <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* Photo Evidence & Presets */}
              <Card className="border-slate-200 shadow-sm">
                <CardHeader className="pb-3">
                  <CardTitle className="text-lg flex items-center gap-2 text-slate-900">
                    <Camera className="w-5 h-5 text-slate-600" />
                    1. Photo (fills the form for you)
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500">
                    Upload or paste a photo first: Gemini reads it and fills in the hazard type, urgency and description below. You can correct anything.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <label className="text-xs font-medium text-slate-700 block mb-1">
                      Paste Image Link:
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <Input
                        type="url"
                        placeholder="https://example.com/tree-photo.jpg"
                        value={imageLink}
                        onChange={(e) => {
                          setImageLink(e.target.value);
                          setLinkPreviewFailed(false);
                          setPhotoUrl("");
                          setPhotoBlobId(null);
                          setPhotoExifGps(null);
                          setUploadInfo(null);
                          setUploadError(null);
                        }}
                        className="text-base sm:text-sm font-mono"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!imageLink.trim() || isUploadingImage || linkPreviewFailed || !!photoUrl}
                        onClick={() => uploadEvidence(imageLink.trim())}
                        className="shrink-0 w-full sm:w-auto"
                      >
                        <Upload className="w-3.5 h-3.5 mr-1.5" />
                        {isUploadingImage ? "Uploading..." : photoUrl ? "Uploaded" : "Upload"}
                      </Button>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-slate-700 block mb-1.5">
                      Or Upload from Device:
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center justify-center gap-2 min-h-10 px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-800 cursor-pointer w-full sm:w-fit">
                        <Upload className="w-3.5 h-3.5 shrink-0" />
                        <span>{isUploadingImage ? "Uploading..." : "Choose Image (JPEG, PNG, WebP)"}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          disabled={isUploadingImage}
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) {
                              setImageLink("");
                              uploadEvidence(f);
                            }
                          }}
                        />
                      </label>
                      <label className="inline-flex items-center justify-center gap-2 min-h-10 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-800 cursor-pointer w-full sm:w-fit">
                        <Camera className="w-3.5 h-3.5 shrink-0" />
                        <span>{isUploadingImage ? "Uploading..." : "Take Photo"}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          capture="environment"
                          disabled={isUploadingImage}
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) {
                              setImageLink("");
                              uploadEvidence(f);
                            }
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  {(photoUrl || imageLink.trim()) && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-medium text-slate-700">
                          {photoUrl ? "Stored evidence image" : "Preview (not uploaded yet)"}
                        </span>
                        <button type="button" onClick={clearEvidence} className="text-xs text-slate-500 hover:text-slate-800">
                          Remove
                        </button>
                      </div>
                      {linkPreviewFailed && !photoUrl ? (
                        <p className="text-xs text-red-600">
                          Couldn&apos;t load an image from that link. Use a direct link to a JPEG, PNG or WebP file.
                        </p>
                      ) : (
                        <img
                          src={photoUrl || imageLink.trim()}
                          alt="Evidence preview"
                          onError={() => !photoUrl && setLinkPreviewFailed(true)}
                          className="w-full max-h-72 object-contain rounded-lg bg-white border border-slate-200"
                        />
                      )}
                      {uploadInfo && photoUrl && (
                        <p className="text-[11px] text-slate-600 mt-2 font-mono break-all">
                          {uploadInfo} · {photoUrl}
                        </p>
                      )}
                      {photoExifGps && locationSource !== "device" && (
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
                          <span>
                            Photo EXIF GPS found ({photoExifGps.lat.toFixed(5)}, {photoExifGps.lng.toFixed(5)})
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={handleUsePhotoLocation}
                            className="h-7 text-xs"
                          >
                            Use photo&apos;s location
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                  {uploadError && <p className="text-xs text-red-600">{uploadError}</p>}
                  {isAnalyzing && <p className="text-xs text-slate-500">Gemini is reading the photo to fill the report…</p>}
                  {aiNote && (
                    <p className={`text-xs ${aiNote.tone === "ok" ? "text-emerald-700" : "text-amber-700"}`}>{aiNote.text}</p>
                  )}
                  {similarityAnalysis && (
                    <SimilarityAnalysisCard
                      analysis={similarityAnalysis}
                      symptomCheck={symptomCheck}
                      visionDiagnosis={visionDiagnosis}
                      fallbackDescription={visionDescription}
                      compact
                    />
                  )}
                </CardContent>
              </Card>

              {/* Spatial Location Card */}
              <Card className="border-slate-200 shadow-sm">
                <CardHeader className="pb-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-lg flex items-center gap-2 text-slate-900">
                        <MapPin className="w-5 h-5 text-slate-700 shrink-0" />
                        2. Hazard Location &amp; Spatial Ward Routing
                      </CardTitle>
                      <CardDescription className="text-xs text-slate-500">
                        Coordinates are analyzed via PostGIS ST_Contains to route directly to the local ward office.
                      </CardDescription>
                    </div>
                    <Badge variant="outline" className="border-[#dce8eb] bg-[#f4f8f9] text-slate-800 font-mono text-xs whitespace-normal sm:whitespace-nowrap text-left w-fit">
                      {latitude === null || longitude === null
                        ? "Ward: pick location"
                        : !assignedWard
                        ? "Ward: resolving…"
                        : assignedWard.is_exact_match
                        ? `Ward ${assignedWard.ward_id}: ${assignedWard.ward_name} (${assignedWard.ward_zone})`
                        : `Nearest Ward: #${assignedWard.ward_id} ${assignedWard.ward_name} (${assignedWard.distance_km} km)`}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleDetectLocation}
                        disabled={isLocating}
                        className="text-xs min-h-10 sm:h-7 gap-1 rounded-full"
                      >
                        <Compass className={`w-3.5 h-3.5 ${isLocating ? "animate-spin" : ""}`} />
                        {isLocating ? "Detecting GPS..." : "Detect Current GPS"}
                      </Button>
                      {photoExifGps && locationSource !== "device" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={handleUsePhotoLocation}
                          className="text-xs min-h-10 sm:h-7 gap-1 rounded-full"
                        >
                          <MapPin className="w-3.5 h-3.5" />
                          Use photo&apos;s location
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setShowMapPicker((v) => !v)}
                        className="text-xs min-h-10 sm:h-7 gap-1 rounded-full"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        {showMapPicker ? "Hide Bengaluru Map" : "Pick on Bengaluru Map"}
                      </Button>
                    </div>
                    {geoStatus ? (
                      <p className="text-xs text-slate-500 mt-2">{geoStatus}</p>
                    ) : latitude === null || longitude === null ? (
                      <p className="text-xs text-slate-500 mt-2">
                        Detect GPS, use the photo&apos;s EXIF location, look up an address, or pick on the map.
                      </p>
                    ) : null}
                  </div>

                  {showMapPicker && (
                    <div className="rounded-xl border border-slate-200 p-3 bg-slate-50/70">
                      <LeafletLocationPicker
                        latitude={latitude}
                        longitude={longitude}
                        onSelect={({ latitude: pLat, longitude: pLng, detectedWard }) => {
                          setLatitude(pLat);
                          setLongitude(pLng);
                          setLocationSource("manual");
                          setLocationAccuracyM(null);
                          setGeoStatus(
                            detectedWard
                              ? `Pinned in ${detectedWard.name} (${pLat.toFixed(5)}, ${pLng.toFixed(5)})`
                              : `Pinned (${pLat.toFixed(5)}, ${pLng.toFixed(5)})`
                          );
                          if (pickerGeoTimer.current) clearTimeout(pickerGeoTimer.current);
                          pickerGeoTimer.current = setTimeout(async () => {
                            try {
                              const res = await fetch(`/api/geocode?lat=${pLat}&lng=${pLng}`);
                              const data = await res.json();
                              if (res.ok && data?.success && data.address) setAddressLandmark(data.address);
                            } catch {
                              // Best-effort reverse geocode
                            }
                          }, 350);
                        }}
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="text-xs font-medium text-slate-700 block mb-1">
                        Latitude (EPSG:4326) *
                      </label>
                      <Input
                        type="number"
                        step="any"
                        placeholder="e.g., 12.9735"
                        value={latitude ?? ""}
                        onChange={(e) => {
                          const v = e.target.value.trim();
                          const n = v === "" ? null : parseFloat(v);
                          setLatitude(n !== null && Number.isFinite(n) ? n : null);
                          setLocationSource("manual");
                          setLocationAccuracyM(null);
                        }}
                        required
                        className="font-mono text-base sm:text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-700 block mb-1">
                        Longitude (EPSG:4326) *
                      </label>
                      <Input
                        type="number"
                        step="any"
                        placeholder="e.g., 77.6015"
                        value={longitude ?? ""}
                        onChange={(e) => {
                          const v = e.target.value.trim();
                          const n = v === "" ? null : parseFloat(v);
                          setLongitude(n !== null && Number.isFinite(n) ? n : null);
                          setLocationSource("manual");
                          setLocationAccuracyM(null);
                        }}
                        required
                        className="font-mono text-base sm:text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-700 block mb-1">
                        Nearest Street Address / Landmark *
                      </label>
                      <div className="flex gap-1.5">
                        <Input
                          placeholder="e.g., Pattanagere, Bengaluru"
                          value={addressLandmark}
                          onChange={(e) => setAddressLandmark(e.target.value)}
                          required
                          className="text-base sm:text-sm"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleLookupAddress}
                          disabled={isLocating}
                          title="Fetch latitude & longitude for this address"
                          className="shrink-0 h-10 w-10 sm:h-9 sm:w-auto px-2.5 text-xs"
                        >
                          <Search className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Hazard Classification Card */}
              <Card className="border-slate-200 shadow-sm">
                <CardHeader className="pb-3">
                  <CardTitle className="text-lg flex items-center gap-2 text-slate-900">
                    <AlertTriangle className="w-5 h-5 text-amber-500" />
                    3. Hazard Type & Severity Assessment
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500">
                    Select the physiological or structural threat observed to trigger appropriate inspection protocol.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {HAZARD_CATEGORIES.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setHazardCategory(cat.id)}
                        className={`p-3 rounded-xl border text-left transition-all ${
                          hazardCategory === cat.id
                            ? "border-slate-900 bg-slate-100 ring-1 ring-slate-900"
                            : "border-slate-200 bg-white hover:border-slate-300"
                        }`}
                      >
                        <div className="font-semibold text-xs text-slate-900 mb-1 flex items-center justify-between">
                          <span>{cat.label}</span>
                          {hazardCategory === cat.id && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-slate-900" />
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 leading-relaxed">{cat.desc}</p>
                      </button>
                    ))}
                  </div>

                  {/* Urgency Selector */}
                  <div className="pt-2">
                    <label className="text-xs font-medium text-slate-700 block mb-1.5">
                      Estimated Urgency Level:
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {(["LOW", "MODERATE", "HIGH", "EMERGENCY"] as CitizenUrgencyLevel[]).map((level) => {
                        const colors: Record<CitizenUrgencyLevel, string> = {
                          LOW: "hover:border-slate-400 text-slate-700",
                          MODERATE: "hover:border-amber-400 text-amber-800",
                          HIGH: "hover:border-orange-500 text-orange-800",
                          EMERGENCY: "hover:border-red-600 text-red-800"
                        };
                        const activeColors: Record<CitizenUrgencyLevel, string> = {
                          LOW: "bg-slate-100 border-slate-500 text-slate-900 ring-1 ring-slate-500",
                          MODERATE: "bg-amber-50 border-amber-500 text-amber-900 ring-1 ring-amber-500",
                          HIGH: "bg-orange-50 border-orange-500 text-orange-900 ring-1 ring-orange-500",
                          EMERGENCY: "bg-red-50 border-red-600 text-red-900 ring-1 ring-red-600 font-bold"
                        };
                        return (
                          <button
                            key={level}
                            type="button"
                            onClick={() => setUrgencyLevel(level)}
                            className={`min-h-10 py-2 px-3 text-xs rounded-lg border text-center transition-all ${
                              urgencyLevel === level ? activeColors[level] : `bg-white border-slate-200 ${colors[level]}`
                            }`}
                          >
                            {level}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Description */}
                  <div>
                    <label className="text-xs font-medium text-slate-700 block mb-1">
                      Detailed Observation Description *
                    </label>
                    <Textarea
                      rows={3}
                      placeholder="Describe the visible damage, proximity to vehicles or powerlines, tree species if known, and any immediate threats..."
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      required
                      className="text-base sm:text-sm"
                    />
                  </div>
                </CardContent>
              </Card>


              {/* Citizen Contact Info */}
              <Card className="border-slate-200 shadow-sm">
                <CardHeader className="pb-3">
                  <CardTitle className="text-lg flex items-center gap-2 text-slate-900">
                    <UserCheck className="w-5 h-5 text-slate-600" />
                    4. Reporter Contact Information (Optional)
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500">
                    Your contact information will only be used to send dispatch and resolution SMS notifications.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="text-xs font-medium text-slate-700 block mb-1">
                        Full Name
                      </label>
                      <Input
                        placeholder="e.g. Ramesh Kumar"
                        value={reporterName}
                        onChange={(e) => setReporterName(e.target.value)}
                        className="text-base sm:text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-700 block mb-1">
                        Mobile Phone Number
                      </label>
                      <Input
                        placeholder="+91-9876543210"
                        value={reporterPhone}
                        onChange={(e) => setReporterPhone(e.target.value)}
                        className="text-base sm:text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-700 block mb-1">
                        Email Address
                      </label>
                      <Input
                        type="email"
                        placeholder="citizen@example.com"
                        value={reporterEmail}
                        onChange={(e) => setReporterEmail(e.target.value)}
                        className="text-base sm:text-sm"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Inline Error Feedback Near Submit */}
              {errorMessage && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* Submit Action */}
              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-3 pt-2">
                <Button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full sm:w-auto bg-slate-900 hover:bg-slate-800 text-white px-8 gap-2 shadow-sm font-medium min-h-11 sm:min-h-10"
                >
                  <Send className="w-4 h-4" />
                  {isSubmitting ? "Routing Report..." : "Submit Hazard Report"}
                </Button>
              </div>
            </form>
          )}
        </>
      )}

      {/* SUPERVISOR TRIAGE TAB */}
      {activeTab === "triage" && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-slate-50 rounded-xl border border-slate-200">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Municipal Tree Supervisor Citizen Hazard Queue
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Review community hazard reports, verify photographic evidence, and dispatch field crews.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 font-medium">Filter Status:</span>
              <Select value={triageFilterStatus} onValueChange={setTriageFilterStatus}>
                <SelectTrigger className="w-40 h-8 text-xs bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Reports</SelectItem>
                  <SelectItem value="PENDING_TRIAGE">Pending Triage</SelectItem>
                  <SelectItem value="INVESTIGATING">Investigating</SelectItem>
                  <SelectItem value="ACTIONED">Actioned</SelectItem>
                  <SelectItem value="RESOLVED">Resolved</SelectItem>
                </SelectContent>
              </Select>
              <Button size="sm" variant="outline" onClick={fetchTriageReports} className="h-8 text-xs border-slate-300">
                Refresh
              </Button>
            </div>
          </div>

          {isLoadingTriage ? (
            <div className="py-16 text-center text-slate-500 text-sm">
              Loading incoming citizen reports...
            </div>
          ) : triageReports.length === 0 ? (
            <div className="py-16 text-center text-slate-500 text-sm">
              No reports found for the selected filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {triageReports.map((report) => {
                const urgencyBadgeColor: Record<CitizenUrgencyLevel, string> = {
                  EMERGENCY: "bg-red-100 text-red-800 border-red-300 font-bold",
                  HIGH: "bg-orange-100 text-orange-800 border-orange-300",
                  MODERATE: "bg-amber-100 text-amber-800 border-amber-300",
                  LOW: "bg-slate-100 text-slate-700 border-slate-300"
                };

                const statusBadgeColor: Record<string, string> = {
                  PENDING_TRIAGE: "bg-amber-50 text-amber-800 border-amber-200",
                  INVESTIGATING: "bg-blue-50 text-blue-800 border-blue-200",
                  ACTIONED: "bg-purple-50 text-purple-800 border-purple-200",
                  RESOLVED: "bg-slate-100 text-slate-800 border-slate-200",
                  DISMISSED: "bg-slate-50 text-slate-600 border-slate-200"
                };

                return (
                  <Card key={report.report_id} className="border-slate-200 shadow-sm overflow-hidden">
                    <div className="p-4 flex flex-col md:flex-row gap-4">
                      {/* Photo Thumbnail */}
                      {report.photo_url && (
                        <div className="w-full md:w-36 h-28 rounded-lg overflow-hidden shrink-0 border border-slate-200">
                          <img
                            src={report.photo_url}
                            alt="Hazard Evidence"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}

                      {/* Content */}
                      <div className="flex-1 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-sm text-slate-900">
                              {report.tracking_code}
                            </span>
                            <Badge variant="outline" className={urgencyBadgeColor[report.urgency_level]}>
                              {report.urgency_level}
                            </Badge>
                            <Badge variant="outline" className={statusBadgeColor[report.status]}>
                              {report.status.replace("_", " ")}
                            </Badge>
                            {report.is_sla_breached && (
                              <Badge className="bg-red-600 text-white font-mono text-[10px]">
                                SLA BREACHED (&gt;24H)
                              </Badge>
                            )}
                          </div>
                          <span className="text-xs text-slate-400 font-mono">
                            {new Date(report.created_at).toLocaleString()}
                          </span>
                        </div>

                        <div className="text-xs text-slate-600 font-medium flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-slate-600" />
                          <span>Ward {report.ward_id} ({report.ward_name})</span>
                          <span className="text-slate-300">•</span>
                          <span>{report.address_landmark}</span>
                        </div>

                        <p className="text-xs text-slate-800 line-clamp-2">
                          {report.description}
                        </p>

                        {report.supervisor_notes && (
                          <div className="p-2 bg-slate-50 rounded text-[11px] text-slate-600 border border-slate-200">
                            <span className="font-semibold text-slate-800">Supervisor Note: </span>
                            {report.supervisor_notes}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                          <span className="text-[11px] text-slate-500">
                            Reported by: <strong className="text-slate-700">{report.reporter_name}</strong>
                            {report.reporter_phone && ` (${report.reporter_phone})`}
                          </span>

                          {/* Quick Action Buttons for Supervisor */}
                          <div className="flex items-center gap-1.5">
                            {report.status === "PENDING_TRIAGE" && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={actioningId === report.report_id}
                                onClick={() => handleUpdateStatus(report.report_id, "INVESTIGATING")}
                                className="h-7 text-xs border-blue-300 text-blue-700 hover:bg-blue-50"
                              >
                                Dispatch Field Inspector
                              </Button>
                            )}
                            {report.status === "INVESTIGATING" && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={actioningId === report.report_id}
                                onClick={() => handleUpdateStatus(report.report_id, "ACTIONED")}
                                className="h-7 text-xs border-purple-300 text-purple-700 hover:bg-purple-50"
                              >
                                Issue Work Order
                              </Button>
                            )}
                            {report.status !== "RESOLVED" && report.status !== "DISMISSED" && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={actioningId === report.report_id}
                                onClick={() => handleUpdateStatus(report.report_id, "RESOLVED")}
                                className="h-7 text-xs border-slate-300 text-slate-700 hover:bg-slate-100"
                              >
                                Mark Resolved
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}
      </div>
    </CitizenShell>
  );
}

