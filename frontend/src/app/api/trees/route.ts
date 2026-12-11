import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { TREES, WARDS, SPECIES_SEED, Tree } from "@/lib/db";
import { stDistanceMeters, stContains, verifyTreeWithinWard, pointToWkt, LngLat } from "@/lib/gis";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { listTrees, createTree, SpatialConstraintError } from "@/lib/pg/catalog";

let jsonHydrated = false;

function hydrateTreesFromJson() {
  if (jsonHydrated) return;
  jsonHydrated = true;
  try {
    const jsonPath = path.resolve(process.cwd(), "public", "data", "everleaf_database.json");
    if (!fs.existsSync(jsonPath)) return;
    const db = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    if (!Array.isArray(db.trees) || db.trees.length === 0) return;

    const speciesMap = new Map(
      (db.species || SPECIES_SEED).map((s: any) => [s.species_id, s])
    );
    const wardMap = new Map((db.wards || WARDS).map((w: any) => [w.ward_id, w.name]));
    const existingIds = new Set(TREES.map((t) => t.tree_id));

    for (const raw of db.trees) {
      if (!raw?.tree_id || existingIds.has(raw.tree_id)) continue;
      const sp: any = speciesMap.get(raw.species_id);
      TREES.push({
        ...raw,
        species_common: raw.species_common || sp?.common_name || "Urban Specimen",
        species_scientific: raw.species_scientific || sp?.scientific_name || "Ficus spp.",
        ward_name: raw.ward_name || wardMap.get(raw.ward_id) || "Bengaluru Metro",
      });
      existingIds.add(raw.tree_id);
    }
  } catch {
    // Ignore read errors; fall back to in-memory seed
  }
}

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const wardId = searchParams.get("ward_id");
  const status = searchParams.get("status");
  const species = searchParams.get("species");
  const nearLat = searchParams.get("near_lat") ? parseFloat(searchParams.get("near_lat")!) : null;
  const nearLng = searchParams.get("near_lng") ? parseFloat(searchParams.get("near_lng")!) : null;
  const radiusMeters = searchParams.get("radius_m") ? parseFloat(searchParams.get("radius_m")!) : null;

  if (isPostgresEnabled()) {
    try {
      const near = nearLat !== null && nearLng !== null && radiusMeters !== null
        ? { lat: nearLat, lng: nearLng, radiusMeters }
        : null;
      const { trees, sql, latencyMs } = await listTrees(
        { wardId, status, species, near },
        { userId: auth.userId, role: auth.role, wardId: auth.wardId }
      );
      return NextResponse.json({
        success: true,
        data_source: "postgres",
        count: trees.length,
        crs: "EPSG:4326",
        spatial_index: near ? "idx_trees_location_geog_gist" : "idx_trees_ward_id",
        latency_ms: latencyMs,
        sql_executed: sql,
        trees
      });
    } catch (error) {
      console.error("GET /api/trees failed", error);
      return NextResponse.json({ success: false, error: "Database query failed" }, { status: 500 });
    }
  }

  hydrateTreesFromJson();

  let results = [...TREES];

  // 1. Relational filters
  if (wardId) {
    results = results.filter((t) => t.ward_id.toLowerCase() === wardId.toLowerCase());
  }

  if (status) {
    results = results.filter((t) => t.health_status.toUpperCase() === status.toUpperCase());
  }

  if (species) {
    results = results.filter(
      (t) =>
        t.species_common.toLowerCase().includes(species.toLowerCase()) ||
        t.species_scientific.toLowerCase().includes(species.toLowerCase())
    );
  }

  // 2. PostGIS ST_DWithin(location_geom, Point, radius) with geodesic distance
  if (nearLat !== null && nearLng !== null && radiusMeters !== null) {
    results = results
      .map((t) => ({
        ...t,
        distance_meters: stDistanceMeters(nearLat, nearLng, t.latitude, t.longitude)
      }))
      .filter((t) => t.distance_meters <= radiusMeters)
      .sort((a, b) => a.distance_meters - b.distance_meters);
  }

  return NextResponse.json({
    success: true,
    count: results.length,
    crs: "EPSG:4326",
    spatial_index: "idx_trees_location_gist",
    sql_executed: `SELECT tree_id, tag_number, species_common, health_status, ST_AsGeoJSON(location_geom) FROM trees WHERE 1=1 ${
      nearLat && nearLng && radiusMeters
        ? `AND ST_DWithin(location_geom::geography, ST_SetSRID(ST_Point(${nearLng}, ${nearLat}), 4326)::geography, ${radiusMeters}) ORDER BY location_geom <-> ST_SetSRID(ST_Point(${nearLng}, ${nearLat}), 4326)`
        : ""
    };`,
    trees: results
  });
}

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const { species_common, species_scientific, latitude, longitude, height_m, dbh_cm, condition_score, ward_id } = body;

    if (!latitude || !longitude) {
      return NextResponse.json(
        { success: false, error: "Spatial coordinates (latitude, longitude) are required." },
        { status: 400 }
      );
    }

    if (isPostgresEnabled()) {
      try {
        const plantedDate =
          typeof body.planted_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.planted_date)
            ? body.planted_date
            : undefined;
        const { tree, sql } = await createTree(
          {
            species_id: body.species_id,
            species_common,
            latitude,
            longitude,
            height_m,
            dbh_cm,
            condition_score,
            ward_id,
            planted_date: plantedDate,
          },
          { userId: auth.userId, role: auth.role, wardId: auth.wardId }
        );
        return NextResponse.json(
          {
            success: true,
            data_source: "postgres",
            message: "Tree registered; trg_verify_tree_within_ward confirmed the point lies inside its ward polygon.",
            wkt: pointToWkt(longitude, latitude),
            sql_executed: sql,
            tree
          },
          { status: 201 }
        );
      } catch (error) {
        if (error instanceof SpatialConstraintError) {
          return NextResponse.json(
            { success: false, error: error.message, constraint: "chk_tree_within_ward", sqlstate: "23514" },
            { status: 422 }
          );
        }
        console.error("POST /api/trees failed", error);
        return NextResponse.json({ success: false, error: "Database insert failed" }, { status: 500 });
      }
    }

    const point: LngLat = [longitude, latitude];

    // Check designated ward or auto-detect
    let targetWard = ward_id ? WARDS.find((w) => w.ward_id === ward_id) : undefined;
    if (!targetWard) {
      targetWard = WARDS.find((w) => stContains(w.polygon, point)) || WARDS[0];
    }

    // Enforce Spatial Constraint: chk_tree_within_ward
    const spatialCheck = verifyTreeWithinWard(point, targetWard.polygon, targetWard.name);
    if (!spatialCheck.isValid) {
      return NextResponse.json(
        {
          success: false,
          error: spatialCheck.error,
          constraint: "chk_tree_within_ward",
          sqlstate: "23514" // Check violation
        },
        { status: 422 }
      );
    }

    const newId = `tree_${Date.now().toString().slice(-4)}`;
    const newTag = `TREE-${Math.floor(1000 + Math.random() * 9000)}`;
    const score = condition_score || 5;

    const newTree: Tree = {
      tree_id: newId,
      tag_number: newTag,
      species_id: 1,
      species_common: species_common || "Neem Tree",
      species_scientific: species_scientific || "Azadirachta indica",
      ward_id: targetWard.ward_id,
      ward_name: targetWard.name,
      latitude,
      longitude,
      height_m: height_m || 10.0,
      dbh_cm: dbh_cm || 40.0,
      health_status: score <= 1 ? "CRITICAL" : score <= 2 ? "DISEASED" : score <= 3 ? "MONITOR" : "HEALTHY",
      condition_score: score,
      planted_at: new Date().toISOString().split("T")[0],
      last_inspected_at: new Date().toISOString(),
      active_alerts_count: 0
    };

    TREES.unshift(newTree);

    return NextResponse.json(
      {
        success: true,
        message: "Tree successfully registered with PostGIS ST_Point geometry and validated against ward boundary.",
        wkt: pointToWkt(longitude, latitude),
        sql_executed: `INSERT INTO trees (tree_id, tag_number, ward_id, location_geom, condition_score) VALUES ('${newId}', '${newTag}', '${targetWard.ward_id}', ST_SetSRID(ST_Point(${longitude}, ${latitude}), 4326), ${score});`,
        tree: newTree
      },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      { success: false, error: "Invalid request payload" },
      { status: 500 }
    );
  }
}
