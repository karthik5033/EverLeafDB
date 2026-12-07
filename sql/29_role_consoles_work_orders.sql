-- ============================================================================
-- EVERLEAFDB: ROLE CONSOLES, WARD ASSIGNMENTS & WORK ORDER REVIEW WORKFLOW
-- Migration 29:
--   1. supervisor_wards: multi-ward assignment for supervisors
--   2. work_orders: assignment, inspector lifecycle, and supervisor review columns
-- ============================================================================

-- 1. Supervisor-to-Ward multi-assignment table
CREATE TABLE IF NOT EXISTS supervisor_wards (
    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    ward_id INT NOT NULL REFERENCES wards(ward_id) ON DELETE CASCADE,
    assigned_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, ward_id)
);

CREATE INDEX IF NOT EXISTS idx_supervisor_wards_ward ON supervisor_wards(ward_id);

-- Seed initial ward assignments for supervisors if none exist yet
INSERT INTO supervisor_wards (user_id, ward_id)
SELECT u.user_id, u.assigned_ward_id
FROM users u
WHERE u.role = 'supervisor' AND u.assigned_ward_id IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO supervisor_wards (user_id, ward_id)
SELECT '00000000-0000-0000-0000-000000000002'::UUID, w.ward_id
FROM wards w
WHERE w.ward_id IN (1, 2, 3)
  AND EXISTS (SELECT 1 FROM users WHERE user_id = '00000000-0000-0000-0000-000000000002'::UUID)
  AND NOT EXISTS (
    SELECT 1 FROM supervisor_wards WHERE user_id = '00000000-0000-0000-0000-000000000002'::UUID
  )
ON CONFLICT DO NOTHING;

-- 2. Work order assignment, field execution & supervisor review columns
ALTER TABLE work_orders
    ADD COLUMN IF NOT EXISTS assigned_by_user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS assignment_notes TEXT,
    ADD COLUMN IF NOT EXISTS citizen_report_id UUID REFERENCES citizen_reports(report_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS started_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS completion_notes TEXT,
    ADD COLUMN IF NOT EXISTS completion_inspection_id UUID REFERENCES inspections(inspection_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS review_status VARCHAR(30) NOT NULL DEFAULT 'NONE'
        CHECK (review_status IN ('NONE', 'PENDING_REVIEW', 'APPROVED', 'CHANGES_REQUESTED')),
    ADD COLUMN IF NOT EXISTS reviewed_by_user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS review_comment TEXT,
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_work_orders_assigned_to ON work_orders(assigned_to_user_id);
CREATE INDEX IF NOT EXISTS idx_work_orders_review_status ON work_orders(review_status);

-- Historical completed orders are treated as already approved
UPDATE work_orders
SET review_status = 'APPROVED'
WHERE status = 'COMPLETED' AND review_status = 'NONE';
