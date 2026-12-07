import { NextRequest, NextResponse } from "next/server";
import {
  submitCitizenReport,
  lookupCitizenReport,
  listCitizenReports,
  toPublicCitizenReport,
  CreateCitizenReportInput
} from "@/lib/citizen-reporting";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled, query } from "@/lib/pg/pool";
import { blobIdFromUrl } from "@/lib/pg/images";
import { listReportsPg, lookupReportPg } from "@/lib/pg/reports";
import {
  hydrateCitizenReports,
  persistCitizenReports
} from "@/lib/citizen-reports-persistence";

const HAZARD_CATEGORIES = new Set([
  "FALLING_BRANCH", "TRUNK_DECAY_FUNGUS", "ROOT_EXCAVATION_DAMAGE", "PEST_INFESTATION",
  "OVERHANGING_POWERLINE", "DEAD_TREE_HAZARD", "OTHER",
]);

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
    const reports = isPostgresEnabled() ? await listReportsPg(filters) : listCitizenReports(filters);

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

    // Public endpoint: only accept photos that were stored via /api/reports/upload
    if (body.photo_url && !blobIdFromUrl(body.photo_url)) {
      return NextResponse.json(
        { success: false, error: "photo_url must be an image uploaded through /api/reports/upload." },
        { status: 400 }
      );
    }

    // Builds the record (tracking code, urgency) from the input.
    const report = submitCitizenReport(body);

    if (!isPostgresEnabled()) {
      persistCitizenReports();
      return NextResponse.json(
        { success: true, message: "Community tree hazard report submitted successfully.", report: toPublicCitizenReport(report), db_persisted: false },
        { status: 201 }
      );
    }

    // PostgreSQL is the source of truth; the BEFORE INSERT trigger assigns ward_id via ST_Contains.
    try {
      await query(
        `INSERT INTO citizen_reports
           (tracking_code, reporter_name, reporter_phone, reporter_email, location,
            address_landmark, hazard_category, urgency_level, description, photo_url, status)
         VALUES ($1, $2, $3, $4, ST_SetSRID(ST_MakePoint($5, $6), 4326), $7, $8, $9, $10, $11, $12)`,
        [
          report.tracking_code, report.reporter_name, report.reporter_phone ?? null, report.reporter_email ?? null,
          report.longitude, report.latitude, report.address_landmark, report.hazard_category,
          report.urgency_level, report.description, report.photo_url ?? null, report.status
        ]
      );
    } catch (dbError) {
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
