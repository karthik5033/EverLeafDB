import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/pg/pool";
import { requireStaffAuth } from "@/lib/request-auth";

const STRATEGIES = ["exact", "naive_post", "tuned_post", "iterative", "auto"] as const;

// Live demo of one hybrid query: what the planner estimates and picks, and how every plan
// performs on it (latency + recall against the exact answer).
export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;
  try {
    const body = await request.json().catch(() => ({}));
    const lat = Number(body.lat), lng = Number(body.lng);
    const radius = Number(body.radius_m), days = Number(body.days);
    const k = Math.min(Math.max(Number(body.k) || 10, 1), 50);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return NextResponse.json({ success: false, error: "Valid lat and lng are required." }, { status: 400 });
    }
    if (!(radius > 0 && radius <= 50000) || !(days > 0 && days <= 3650)) {
      return NextResponse.json({ success: false, error: "radius_m must be 1-50000 and days 1-3650." }, { status: 400 });
    }
    // Query photo: a given corpus photo, else a random real field photo.
    const photoId = Number.isInteger(Number(body.photo_id)) && Number(body.photo_id) > 0 ? Number(body.photo_id) : null;
    const qp = await query<{ photo_id: string }>(
      photoId
        ? "SELECT photo_id FROM hybrid_bench_photos WHERE photo_id = $1"
        : "SELECT photo_id FROM hybrid_bench_photos WHERE NOT is_synthetic ORDER BY random() LIMIT 1",
      photoId ? [photoId] : []
    );
    if (!qp.rows[0]) return NextResponse.json({ success: false, error: "Query photo not found." }, { status: 404 });
    const queryPhoto = Number(qp.rows[0].photo_id);
    const since = new Date(Date.now() - days * 86400000).toISOString();

    const plan = await query<{ plan: Record<string, unknown> }>(
      "SELECT fn_hybrid_choose_plan($1, $2, $3, $4::timestamptz, $5) AS plan", [lat, lng, radius, since, k]
    );
    const truthRows = await query<{ n: number }>(
      `SELECT count(*)::int AS n FROM hybrid_bench_photos
       WHERE ST_DWithin(geom::geography, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3) AND captured_at >= $4::timestamptz`,
      [lat, lng, radius, since]
    );

    const runs: Record<string, { ms: number; ids: number[]; distances: number[]; strategy_used: string }> = {};
    for (const s of STRATEGIES) {
      const r = await query<{ photo_id: string; distance: number; strategy: string }>(
        `SELECT h.photo_id, h.distance, h.strategy
         FROM hybrid_bench_photos q, fn_hybrid_search(q.embedding, $2, $3, $4, $5::timestamptz, $6, $7) h
         WHERE q.photo_id = $1`,
        [queryPhoto, lat, lng, radius, since, k, s]
      );
      runs[s] = {
        ms: r.latencyMs,
        ids: r.rows.map((x) => Number(x.photo_id)),
        distances: r.rows.map((x) => Number(x.distance)),
        strategy_used: r.rows[0]?.strategy ?? (s === "auto" ? String(plan.rows[0].plan.strategy) : s),
      };
    }
    const truth = new Set(runs.exact.ids);
    const kth = runs.exact.distances.length ? Math.max(...runs.exact.distances) : 0;
    const results = STRATEGIES.map((s) => ({
      strategy: s,
      strategy_used: runs[s].strategy_used,
      elapsed_ms: runs[s].ms,
      returned: runs[s].ids.length,
      recall: truth.size ? runs[s].ids.filter((id) => truth.has(id)).length / truth.size : runs[s].ids.length ? 0 : 1,
      recall_eps: truth.size ? Math.min(1, runs[s].distances.filter((d) => d <= kth * 1.01).length / truth.size) : runs[s].ids.length ? 0 : 1,
    }));

    return NextResponse.json({
      success: true,
      query_photo_id: queryPhoto,
      params: { lat, lng, radius_m: radius, days, k },
      true_filtered_rows: truthRows.rows[0].n,
      plan: plan.rows[0].plan,
      results,
    });
  } catch (error) {
    console.error("[planner/search POST]", error);
    return NextResponse.json({ success: false, error: "Hybrid search failed." }, { status: 500 });
  }
}
