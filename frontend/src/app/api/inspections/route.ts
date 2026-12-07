import { NextRequest, NextResponse } from "next/server";
import { Inspection } from "@/lib/db";
import { recordAuditTrail, triggerUpdateLastInspected } from "@/lib/audit";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { listInspections, createInspection, InspectionInputError } from "@/lib/pg/inspections";

const PENDING_REASON =
  "Photo stored with image_embedding = NULL (embedding pending), so trg_inspection_images_risk_detection skipped it.";

// Runtime inspections storage
const INSPECTIONS: Inspection[] = [
  {
    inspection_id: "INSP-9821",
    tree_id: "tree_1084",
    inspector_id: "inspector_04",
    condition_score: 1,
    organ: "leaf",
    photo_url: "/specimen_leaf.jpg",
    symptom_notes: "Severe lower foliage necrosis and canopy chlorosis. Possible mycelium at base.",
    inspected_at: "2026-11-04T18:24:00Z",
    matched_disease: "Ganoderma Root & Butt Rot",
    cosine_similarity: 0.892,
    escalation_triggered: true
  },
  {
    inspection_id: "INSP-9815",
    tree_id: "tree_3042",
    inspector_id: "inspector_05",
    condition_score: 2,
    organ: "trunk",
    photo_url: "/specimen_trunk.jpg",
    symptom_notes: "Dark exuding sap from trunk bark cracks with foul odor.",
    inspected_at: "2026-11-02T16:20:00Z",
    matched_disease: "Bacterial Wetwood Canker",
    cosine_similarity: 0.841,
    escalation_triggered: false
  }
];

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const treeId = searchParams.get("tree_id");

  if (isPostgresEnabled()) {
    try {
      const { inspections, latencyMs } = await listInspections(
        { treeRef: treeId },
        { userId: auth.userId, role: auth.role, wardId: auth.wardId }
      );
      return NextResponse.json({
        success: true,
        data_source: "postgres",
        count: inspections.length,
        latency_ms: latencyMs,
        inspections
      });
    } catch (error) {
      console.error("[inspections GET]", error);
      return NextResponse.json({ success: false, error: "Failed to load inspections" }, { status: 500 });
    }
  }

  let results = [...INSPECTIONS];
  if (treeId) {
    results = results.filter((i) => i.tree_id === treeId);
  }

  return NextResponse.json({
    success: true,
    count: results.length,
    sql_executed: `SELECT i.*, img.photo_url FROM inspections i LEFT JOIN inspection_images img ON i.inspection_id = img.inspection_id ${
      treeId ? `WHERE i.tree_id = '${treeId}'` : ""
    } ORDER BY i.inspected_at DESC;`,
    inspections: results
  });
}

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const { tree_id, condition_score, organ, symptom_notes, photo_url } = body;

    if (isPostgresEnabled()) {
      if (!tree_id) {
        return NextResponse.json({ success: false, error: "tree_id is required." }, { status: 400 });
      }
      try {
        const { inspection, tree, alert, embeddingError } = await createInspection(
          { treeRef: String(tree_id), conditionScore: condition_score, organ, notes: symptom_notes, photoUrl: photo_url },
          { userId: auth.userId, role: auth.role, wardId: auth.wardId }
        );
        return NextResponse.json(
          {
            success: true,
            data_source: "postgres",
            message: !inspection.photo_url
              ? "Inspection saved."
              : alert
                ? `Inspection saved. CRITICAL alert raised: ${alert.reason} (similarity ${alert.similarity_score}).`
                : embeddingError
                  ? "Inspection and photo saved. The photo could not be embedded yet, so similarity alerting is pending."
                  : "Inspection and photo saved. No close match to a critical disease case.",
            trigger_state: {
              function: "trg_fn_detect_severe_disease_alert()",
              status: !inspection.photo_url ? "NO_PHOTO" : alert ? "ALERT_RAISED" : embeddingError ? "PENDING_EMBEDDING" : "NO_MATCH",
              similarity_alerts_available: Boolean(inspection.photo_url && !embeddingError),
              threshold: 0.93,
              reason: !inspection.photo_url ? "No photo attached." : embeddingError ? `${PENDING_REASON} ${embeddingError}` : null
            },
            triggers_executed: [
              {
                name: "trg_fn_update_last_inspected()",
                target_tree: inspection.tree_id,
                new_last_inspected_at: tree.last_inspected_at,
                condition_score: tree.condition_score,
                status_updated: tree.health_status
              },
              // The tree UPDATE made by the trigger above is what lands in audit_log.
              { name: "trg_fn_audit_trail()", table_name: "trees", action: "UPDATE" }
            ],
            inspection,
            alert
          },
          { status: 201 }
        );
      } catch (error) {
        if (error instanceof InspectionInputError) {
          return NextResponse.json({ success: false, error: error.message }, { status: error.status });
        }
        console.error("[inspections POST]", error);
        return NextResponse.json({ success: false, error: "Failed to save inspection" }, { status: 500 });
      }
    }

    const inspectionId = `INSP-${Math.floor(1000 + Math.random() * 9000)}`;
    const score = Number(condition_score) || 3;

    // Similarity-based clinical alerts are disabled without a real aligned CLIP model.
    // Do NOT synthesize vectors from condition_score or trigger fake CRITICAL alerts.
    const newInspection: Inspection = {
      inspection_id: inspectionId,
      tree_id: tree_id || "tree_1084",
      inspector_id: auth.userId,
      condition_score: score,
      organ: organ || "leaf",
      photo_url: photo_url || "/specimen_leaf.jpg",
      symptom_notes: symptom_notes || "Field capture ingested via mobile terminal.",
      inspected_at: new Date().toISOString(),
      matched_disease: undefined,
      cosine_similarity: undefined,
      escalation_triggered: false
    };

    INSPECTIONS.unshift(newInspection);

    // Phase 13 Trigger 1: Synchronize trees.last_inspected_at via trg_fn_update_last_inspected()
    const triggerSyncResult = triggerUpdateLastInspected(
      newInspection.tree_id,
      newInspection.inspected_at,
      score,
      newInspection.inspector_id
    );

    // Phase 13 Trigger 2: Capture inspection insertion into audit_log via trg_fn_audit_trail()
    const inspectionAudit = recordAuditTrail({
      user_id: newInspection.inspector_id,
      action: "INSERT",
      table_name: "inspections",
      record_id: newInspection.inspection_id,
      new_values: {
        inspection_id: newInspection.inspection_id,
        tree_id: newInspection.tree_id,
        condition_score: score,
        organ: newInspection.organ,
        symptom_notes: newInspection.symptom_notes
      }
    });

    return NextResponse.json(
      {
        success: true,
        message: "Inspection recorded successfully. Similarity-based clinical alerts are currently unavailable.",
        trigger_state: {
          function: "trg_fn_detect_severe_disease_alert()",
          status: "UNAVAILABLE",
          similarity_alerts_available: false,
          cosine_similarity: null,
          threshold: 0.82,
          action: "NO_ACTION",
          reason: "No real aligned CLIP model is configured; condition-score vector synthesis is disabled."
        },
        triggers_executed: [
          {
            name: "trg_fn_update_last_inspected()",
            target_tree: newInspection.tree_id,
            new_last_inspected_at: newInspection.inspected_at,
            status_updated: triggerSyncResult.tree?.health_status
          },
          {
            name: "trg_fn_audit_trail()",
            table_name: "inspections",
            log_id: inspectionAudit.log_id,
            action: "INSERT"
          }
        ],
        sql_executed: `INSERT INTO inspections (inspection_id, tree_id, condition_score, organ, notes) VALUES ('${inspectionId}', '${newInspection.tree_id}', ${score}, '${newInspection.organ}', '${newInspection.symptom_notes}');`,
        inspection: newInspection,
        alert: null
      },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      { success: false, error: "Failed to process inspection ingestion" },
      { status: 500 }
    );
  }
}

