import { NextRequest, NextResponse } from "next/server";
import {
  submitCitizenReport,
  lookupCitizenReport,
  listCitizenReports,
  toPublicCitizenReport,
  CreateCitizenReportInput
} from "@/lib/citizen-reporting";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { blobIdFromUrl, imageUrl, validateAccuracyMetres, validateLatLng } from "@/lib/pg/images";
import { isUuid } from "@/lib/pg/ids";
import { insertReportPg, listReportsPg, lookupReportPg } from "@/lib/pg/reports";
import {
  hydrateCitizenReports,
  persistCitizenReports
} from "@/lib/citizen-reports-persistence";

const HAZARD_CATEGORIES = new Set([
  "FALLING_BRANCH", "TRUNK_DECAY_FUNGUS", "ROOT_EXCAVATION_DAMAGE", "PEST_INFESTATION",
  "OVERHANGING_POWERLINE", "DEAD_TREE_HAZARD", "OTHER",
]);

const REPORT_LOCATION_SOURCES = new Set(["exif", "device", "manual"]);

export async function GET(request: NextRequest) {
  try {
    hydrateCitizenReports();
    const { searchParams } = new URL(request.url);
    const trackingCode = searchParams.get("code");

    // Case 1: Public tracking lookup by code (non-sensitive fields only)
    if (trackingCode) {
      const report = isPostgresEnabled() ? await lookupReportPg(trackingCode) : lookupCitizenReport(trackingCode);
      if (!report) {
        return NextResponse.json(
          {
            success: false,
            error: `No report found matching tracking code '${trackingCode}'. Please verify your code.`
          },
          { status: 404 }
        );
      }
      return NextResponse.json({
        success: true,
        report: toPublicCitizenReport(report)
      });
    }

    // Case 2: Supervisor triage queue filter list (authorized staff only)
    const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
    if (!auth.ok) {
      return auth.response;
    }

    const wardId = searchParams.get("ward_id") || undefined;
    const status = searchParams.get("status") || undefined;
    const urgency = searchParams.get("urgency") || undefined;
    const search = searchParams.get("search") || undefined;

    const filters = { ward_id: wardId, status, urgency, search };
    const reports = isPostgresEnabled()
      ? await listReportsPg(filters, { userId: auth.userId, role: auth.role, wardId: auth.wardId })
      : listCitizenReports(filters);

    return NextResponse.json({
      success: true,
      count: reports.length,
      reports
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to process citizen reports request.";
    return NextResponse.json(
      {
        success: false,
        error: message
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    hydrateCitizenReports();
    const body: CreateCitizenReportInput = await request.json();

    if (!body.description || !body.address_landmark || body.latitude === undefined || body.longitude === undefined || !body.hazard_category) {
      return NextResponse.json(
        {
          success: false,
          error: "Missing required fields: description, address_landmark, hazard_category, latitude, and longitude are required."
        },
        { status: 400 }
      );
    }

    // Same list as citizen_reports_hazard_category_check, so a bad value is a 400, not a silently unsaved row.
    if (!HAZARD_CATEGORIES.has(body.hazard_category)) {
      return NextResponse.json(
        { success: false, error: `hazard_category must be one of: ${[...HAZARD_CATEGORIES].join(", ")}.` },
        { status: 400 }
      );
    }

    const coords = validateLatLng(body.latitude, body.longitude);
    if (!coords) {
      return NextResponse.json(
        { success: false, error: "latitude (-90..90) and longitude (-180..180) must be valid finite numbers." },
        { status: 400 }
      );
    }

    const locationSource = body.location_source ?? "manual";
    if (!REPORT_LOCATION_SOURCES.has(locationSource)) {
      return NextResponse.json(
        { success: false, error: "location_source must be one of: exif, device, manual." },
        { status: 400 }
      );
    }

    let locationAccuracyM: number | null = null;
    if (body.location_accuracy_m !== undefined && body.location_accuracy_m !== null) {
      locationAccuracyM = validateAccuracyMetres(body.location_accuracy_m);
      if (locationAccuracyM === null) {
        return NextResponse.json(
          { success: false, error: "location_accuracy_m must be a finite number between 0 and 100000." },
          { status: 400 }
        );
      }
    }

    // Public endpoint: only accept photos that were stored via /api/reports/upload
    const urlBlobId = body.photo_url ? blobIdFromUrl(body.photo_url) : null;
    if (body.photo_url && !urlBlobId) {
      return NextResponse.json(
        { success: false, error: "photo_url must be an image uploaded through /api/reports/upload." },
        { status: 400 }
      );
    }
    if (body.photo_blob_id != null && (typeof body.photo_blob_id !== "string" || !isUuid(body.photo_blob_id))) {
      return NextResponse.json(
        { success: false, error: "photo_blob_id must be a valid UUID." },
        { status: 400 }
      );
    }
    const normalizedBlobId = body.photo_blob_id ? body.photo_blob_id.toLowerCase() : urlBlobId;
    if (urlBlobId && normalizedBlobId && urlBlobId !== normalizedBlobId) {
      return NextResponse.json(
        { success: false, error: "photo_blob_id does not match photo_url." },
        { status: 400 }
      );
    }

    // Builds the record (tracking code, urgency) from the input.
    const report = submitCitizenReport({
      ...body,
      latitude: coords.lat,
      longitude: coords.lng,
      photo_blob_id: normalizedBlobId,
      photo_url: body.photo_url ?? (normalizedBlobId ? imageUrl(normalizedBlobId) : undefined),
      location_source: locationSource,
      location_accuracy_m: locationAccuracyM,
    });

    if (!isPostgresEnabled()) {
      persistCitizenReports();
      return NextResponse.json(
        { success: true, message: "Community tree hazard report submitted successfully.", report: toPublicCitizenReport(report), db_persisted: false },
        { status: 201 }
      );
    }

    // PostgreSQL is the source of truth; the BEFORE INSERT trigger assigns ward_id via ST_Contains.
    try {
      await insertReportPg({
        tracking_code: report.tracking_code,
        reporter_name: report.reporter_name,
        reporter_phone: report.reporter_phone ?? null,
        reporter_email: report.reporter_email ?? null,
        longitude: report.longitude,
        latitude: report.latitude,
        address_landmark: report.address_landmark,
        hazard_category: report.hazard_category,
        urgency_level: report.urgency_level,
        description: report.description,
        photo_url: report.photo_url ?? null,
        photo_blob_id: normalizedBlobId,
        location_source: locationSource,
        location_accuracy_m: locationAccuracyM,
      });
    } catch (dbError) {
      const pgCode = (dbError as { code?: string })?.code;
      if (pgCode === "23503") {
        return NextResponse.json(
          { success: false, error: "Referenced photo was not found. Please upload the photo again." },
          { status: 400 }
        );
      }
      console.error("[reports POST] citizen_reports insert failed", dbError);
      return NextResponse.json({ success: false, error: "Could not save the report. Please try again." }, { status: 500 });
    }
    const saved = await lookupReportPg(report.tracking_code);
    return NextResponse.json(
      {
        success: true,
        message: "Community tree hazard report submitted successfully.",
        report: toPublicCitizenReport(saved ?? report),
        db_persisted: true
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to submit citizen report.";
    return NextResponse.json(
      {
        success: false,
        error: message
      },
      { status: 400 }
    );
  }
}
