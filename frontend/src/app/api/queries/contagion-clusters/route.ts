import { NextRequest, NextResponse } from "next/server";
import { executeContagionClustersQuery } from "@/lib/hybrid-queries";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { contagionClusters } from "@/lib/pg/hybrid";

function databaseError(error: unknown, label: string) {
  console.error(label, error);
  return NextResponse.json({ success: false, error: "Database query failed" }, { status: 500 });
}

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const radius = searchParams.get("radius") ? parseFloat(searchParams.get("radius")!) : 500;
  const threshold = searchParams.get("threshold") ? parseFloat(searchParams.get("threshold")!) : 0.82;
  const days = searchParams.get("days") ? parseInt(searchParams.get("days")!, 10) : 365;

  if (isPostgresEnabled()) {
    try {
      return NextResponse.json(
        await contagionClusters(
          { dangerRadiusMeters: radius, similarityThreshold: threshold, untreatedDays: days },
          { userId: auth.userId, role: auth.role, wardId: auth.wardId }
        )
      );
    } catch (error) {
      return databaseError(error, "GET /api/queries/contagion-clusters failed");
    }
  }

  const data = executeContagionClustersQuery({
    dangerRadiusMeters: radius,
    similarityThreshold: threshold,
    untreatedDays: days
  });

  return NextResponse.json(data);
}

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const { danger_radius_meters = 500, similarity_threshold = 0.82, untreated_days = 365 } = body;

    if (isPostgresEnabled()) {
      return NextResponse.json(
        await contagionClusters(
          {
            dangerRadiusMeters: Number(danger_radius_meters),
            similarityThreshold: Number(similarity_threshold),
            untreatedDays: Number(untreated_days)
          },
          { userId: auth.userId, role: auth.role, wardId: auth.wardId }
        )
      );
    }

    const data = executeContagionClustersQuery({
      dangerRadiusMeters: Number(danger_radius_meters),
      similarityThreshold: Number(similarity_threshold),
      untreatedDays: Number(untreated_days)
    });

    return NextResponse.json(data);
  } catch (error) {
    return NextResponse.json(
      { success: false, error: "Failed to execute Hybrid Query 3 (Contagion Clusters)" },
      { status: 500 }
    );
  }
}

