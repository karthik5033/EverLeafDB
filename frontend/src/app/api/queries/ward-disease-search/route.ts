import { NextRequest, NextResponse } from "next/server";
import { executeWardDiseaseSearchQuery } from "@/lib/hybrid-queries";
import { HISTORICAL_PRECEDENTS } from "@/lib/precedent-engine";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { wardDiseaseSearch } from "@/lib/pg/hybrid";

function databaseError(error: unknown, label: string) {
  console.error(label, error);
  return NextResponse.json({ success: false, error: "Database query failed" }, { status: 500 });
}

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const wardId = searchParams.get("ward_id") || "ward_03";
  const speciesId = searchParams.get("species_id") ? parseInt(searchParams.get("species_id")!, 10) : 1;
  const limit = searchParams.get("limit") ? parseInt(searchParams.get("limit")!, 10) : 5;

  if (isPostgresEnabled()) {
    try {
      return NextResponse.json(
        await wardDiseaseSearch(
          { wardId, speciesId, limit },
          { userId: auth.userId, role: auth.role, wardId: auth.wardId }
        )
      );
    } catch (error) {
      return databaseError(error, "GET /api/queries/ward-disease-search failed");
    }
  }

  const defaultVector = HISTORICAL_PRECEDENTS[0].embedding;
  const data = executeWardDiseaseSearchQuery({
    wardId,
    speciesId,
    queryVector: defaultVector,
    limit
  });

  return NextResponse.json(data);
}

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const { ward_id = "ward_03", species_id = 1, embedding, limit = 5 } = body;

    if (isPostgresEnabled()) {
      return NextResponse.json(
        await wardDiseaseSearch(
          { wardId: ward_id, speciesId: Number(species_id), limit: Number(limit), embedding },
          { userId: auth.userId, role: auth.role, wardId: auth.wardId }
        )
      );
    }

    let queryVector: number[];
    if (embedding && Array.isArray(embedding) && embedding.length === 512) {
      queryVector = embedding;
    } else {
      queryVector = HISTORICAL_PRECEDENTS[0].embedding;
    }

    const data = executeWardDiseaseSearchQuery({
      wardId: ward_id,
      speciesId: Number(species_id),
      queryVector,
      limit: Number(limit)
    });

    return NextResponse.json(data);
  } catch (error) {
    return NextResponse.json(
      { success: false, error: "Failed to execute Hybrid Query 2 (Ward-Level Disease Search)" },
      { status: 500 }
    );
  }
}

