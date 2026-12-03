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

    const updated = updateCitizenReportStatus(
      id,
      status as CitizenReportStatus,
      supervisor_notes,
      auth.userId
    );
    persistCitizenReports();

    return NextResponse.json({
      success: true,
      message: `Citizen report ${updated.tracking_code} updated to status '${status}'.`,
      report: updated
    });
  } catch (error: unknown) {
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

