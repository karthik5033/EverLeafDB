import { NextRequest, NextResponse } from "next/server";
import {
  updateCitizenReportStatus,
  CitizenReportStatus
} from "@/lib/citizen-reporting";
import { requireStaffAuth } from "@/lib/request-auth";
import {
  hydrateCitizenReports,
  persistCitizenReports
} from "@/lib/citizen-reports-persistence";
import { isPostgresEnabled, query } from "@/lib/pg/pool";
import { ReportScopeError, updateReportStatusPg } from "@/lib/pg/reports";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(request, ["admin", "supervisor"]);
  if (!auth.ok) {
    return auth.response;
  }

  try {
    hydrateCitizenReports();
    const { id } = await params;
    const body = await request.json();

    const { status, supervisor_notes } = body;

    if (!status) {
      return NextResponse.json(
        {
          success: false,
          error: "Missing required 'status' field."
        },
        { status: 400 }
      );
    }

    if (isPostgresEnabled()) {
      const report = await updateReportStatusPg(id, status, supervisor_notes, { userId: auth.userId, role: auth.role, wardId: auth.wardId });
      return NextResponse.json({
        success: true,
        message: `Citizen report ${report.tracking_code} updated to status '${status}'.`,
        report,
        db_persisted: true
      });
    }

    const updated = updateCitizenReportStatus(
      id,
      status as CitizenReportStatus,
      supervisor_notes,
      auth.userId
    );
    persistCitizenReports();

    // Mirror the triage decision into PostgreSQL (rows are matched by tracking_code).
    let dbPersisted = false;
    if (isPostgresEnabled()) {
      try {
        const res = await query(
          `UPDATE citizen_reports SET status = $2, supervisor_notes = $3, resolved_at = $4 WHERE tracking_code = $1`,
          [updated.tracking_code, updated.status, updated.supervisor_notes ?? null, updated.resolved_at ?? null]
        );
        dbPersisted = (res.rowCount ?? 0) > 0;
        if (!dbPersisted) console.warn(`[reports PATCH] ${updated.tracking_code} has no row in citizen_reports`);
      } catch (dbError) {
        console.error("[reports PATCH] citizen_reports update failed", dbError);
      }
    }

    return NextResponse.json({
      success: true,
      message: `Citizen report ${updated.tracking_code} updated to status '${status}'.`,
      report: updated,
      db_persisted: dbPersisted
    });
  } catch (error: unknown) {
    if (error instanceof ReportScopeError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Failed to update citizen report.";
    return NextResponse.json(
      {
        success: false,
        error: message
      },
      { status: 400 }
    );
  }
}

