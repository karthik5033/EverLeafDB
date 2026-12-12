-- ============================================================================
-- EVERLEAFDB: Migration 34 - work orders follow the ward chain of command
--   1. Cancelling a citizen-report work order returns the report to its zone
--      supervisor's queue (ROUTED) when no other order is still open.
--   2. Orders assigned to a supervisor, the admin or a deactivated account are
--      handed to the ward's field inspector, assigned by the zone supervisor.
--   3. Completed orders that never went through review are marked APPROVED by
--      the zone supervisor (they were closed before review existed).
--   4. Reports stuck in ASSIGNED / IN_PROGRESS without any open order go back
--      to ROUTED.
-- ============================================================================

CREATE OR REPLACE FUNCTION trg_fn_sync_work_order_to_report()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.citizen_report_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.status = 'CANCELLED' THEN
        UPDATE citizen_reports
        SET status = 'ROUTED'
        WHERE report_id = NEW.citizen_report_id
          AND status NOT IN ('RESOLVED', 'REJECTED', 'ESCALATED')
          AND NOT EXISTS (
              SELECT 1 FROM work_orders o
              WHERE o.citizen_report_id = NEW.citizen_report_id
                AND o.order_id <> NEW.order_id
                AND o.status NOT IN ('COMPLETED', 'CANCELLED')
          );
    ELSIF NEW.status = 'COMPLETED' AND NEW.review_status = 'APPROVED' THEN
        UPDATE citizen_reports
        SET
            status = 'RESOLVED',
            resolved_at = COALESCE(NEW.reviewed_at, CURRENT_TIMESTAMP),
            resolved_by_user_id = COALESCE(NEW.reviewed_by_user_id, NEW.assigned_to_user_id),
            resolution_summary = COALESCE(
                NULLIF(TRIM(NEW.completion_notes), ''),
                NULLIF(TRIM(NEW.review_comment), ''),
                resolution_summary,
                'Work order completed and approved.'
            ),
            routed_inspector_id = COALESCE(NEW.assigned_to_user_id, routed_inspector_id)
        WHERE report_id = NEW.citizen_report_id;
    ELSIF NEW.status = 'COMPLETED' AND NEW.review_status = 'PENDING_REVIEW' THEN
        UPDATE citizen_reports
        SET
            status = 'RESOLVED_PENDING_REVIEW',
            routed_inspector_id = COALESCE(NEW.assigned_to_user_id, routed_inspector_id)
        WHERE report_id = NEW.citizen_report_id;
    ELSIF NEW.review_status = 'CHANGES_REQUESTED' OR NEW.status = 'IN_PROGRESS' THEN
        UPDATE citizen_reports
        SET
            status = 'IN_PROGRESS',
            routed_inspector_id = COALESCE(NEW.assigned_to_user_id, routed_inspector_id)
        WHERE report_id = NEW.citizen_report_id
          AND status NOT IN ('RESOLVED', 'REJECTED');
    ELSIF NEW.status = 'DISPATCHED' THEN
        UPDATE citizen_reports
        SET
            status = 'ASSIGNED',
            routed_inspector_id = COALESCE(NEW.assigned_to_user_id, routed_inspector_id),
            routed_supervisor_id = COALESCE(NEW.assigned_by_user_id, routed_supervisor_id)
        WHERE report_id = NEW.citizen_report_id
          AND status NOT IN ('RESOLVED', 'REJECTED');
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 2. Hand misassigned orders to the ward inspector, assigned by the zone supervisor
UPDATE work_orders wo
SET assigned_to_user_id = fc.inspector_user_id,
    assigned_by_user_id = COALESCE(fc.supervisor_user_id, wo.assigned_by_user_id),
    assigned_crew = NULL
FROM trees t
CROSS JOIN LATERAL fn_ward_chain(t.ward_id) fc,
     users u
WHERE t.tree_id = wo.tree_id
  AND u.user_id = wo.assigned_to_user_id
  AND fc.inspector_user_id IS NOT NULL
  AND (u.role <> 'field_inspector' OR u.is_active = FALSE);

UPDATE work_orders wo
SET assigned_by_user_id = fc.supervisor_user_id
FROM trees t
CROSS JOIN LATERAL fn_ward_chain(t.ward_id) fc
WHERE t.tree_id = wo.tree_id
  AND wo.assigned_by_user_id IS NULL
  AND fc.supervisor_user_id IS NOT NULL;

-- 3. Close out the review step on orders completed before review existed
UPDATE work_orders wo
SET review_status = 'APPROVED',
    reviewed_by_user_id = COALESCE(wo.reviewed_by_user_id, wo.assigned_by_user_id),
    reviewed_at = COALESCE(wo.reviewed_at, wo.closed_at, CURRENT_TIMESTAMP)
WHERE wo.status = 'COMPLETED'
  AND wo.review_status = 'NONE';

-- 4. Reports left assigned with no open order go back to the supervisor's queue
UPDATE citizen_reports cr
SET status = 'ROUTED'
WHERE cr.status IN ('ASSIGNED', 'IN_PROGRESS')
  AND NOT EXISTS (
      SELECT 1 FROM work_orders o
      WHERE o.citizen_report_id = cr.report_id
        AND o.status NOT IN ('COMPLETED', 'CANCELLED')
  );
