-- ============================================================================
-- EVERLEAFDB: WARD-SCOPED DATA ACCESS (ROW-LEVEL SECURITY THAT IS ACTUALLY ENFORCED)
-- Migration 33
--
-- Before: the application connected as a superuser (BYPASSRLS), so the policies of
-- sql/19 were never applied, and inspectors could read every tree in the city.
--
-- Now:
--   * everleaf_app  : a restricted NOLOGIN role. Each staff request runs
--                     SET LOCAL ROLE everleaf_app inside its transaction (withAppSession),
--                     so PostgreSQL itself filters every row the request touches.
--   * Scope         : admin = whole city, supervisor = the wards of their zone
--                     (supervisor_wards), field_inspector = their own ward.
--   * Containment   : trees and citizen reports are scoped by ward; everything hanging off a
--                     tree (inspections -> photos, diagnoses -> treatments, alerts, work orders)
--                     is visible exactly when its tree is visible.
--   * Fail closed   : under everleaf_app with no signed-in user, nothing is visible.
-- System jobs (cron, seeding, migrations) keep the owner role and are unaffected.
-- ============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'everleaf_app') THEN
        CREATE ROLE everleaf_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
    END IF;
END $$;

GRANT USAGE ON SCHEMA public TO everleaf_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO everleaf_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO everleaf_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO everleaf_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO everleaf_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO everleaf_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO everleaf_app;
-- Materialized views are not covered by RLS; scoped queries filter them with fn_ward_in_scope().

-- ----------------------------------------------------------------------------
-- Scope functions. SECURITY DEFINER so they can read users/supervisor_wards
-- without exposing those tables' rows to the caller.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_app_ward_scope()
RETURNS INT[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_uid UUID := NULLIF(current_setting('app.current_user_id', true), '')::UUID;
    v_role TEXT := NULLIF(current_setting('app.current_user_role', true), '');
BEGIN
    IF v_uid IS NULL OR v_role IS NULL THEN
        RETURN ARRAY[]::INT[];                                   -- fail closed
    ELSIF v_role = 'admin' THEN
        RETURN NULL;                                             -- NULL = whole city
    ELSIF v_role = 'supervisor' THEN
        RETURN COALESCE((SELECT array_agg(ward_id ORDER BY ward_id) FROM supervisor_wards WHERE user_id = v_uid), ARRAY[]::INT[]);
    ELSIF v_role = 'field_inspector' THEN
        RETURN COALESCE((SELECT ARRAY[assigned_ward_id] FROM users
                         WHERE user_id = v_uid AND is_active AND assigned_ward_id IS NOT NULL), ARRAY[]::INT[]);
    END IF;
    RETURN ARRAY[]::INT[];
END;
$$;

CREATE OR REPLACE FUNCTION fn_ward_in_scope(p_ward_id INT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT CASE WHEN s IS NULL THEN TRUE ELSE p_ward_id = ANY (s) END
    FROM (SELECT fn_app_ward_scope() AS s) x
$$;

GRANT EXECUTE ON FUNCTION fn_app_ward_scope(), fn_ward_in_scope(INT) TO everleaf_app;

-- ----------------------------------------------------------------------------
-- Replace the old (never enforced, city-wide-read) policies with scope policies.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS policy_trees_admin_supervisor ON trees;
DROP POLICY IF EXISTS policy_trees_field_inspector_select ON trees;
DROP POLICY IF EXISTS policy_trees_field_inspector_insert ON trees;
DROP POLICY IF EXISTS policy_trees_field_inspector_update ON trees;
DROP POLICY IF EXISTS policy_trees_citizen_select ON trees;
DROP POLICY IF EXISTS policy_inspections_admin_supervisor ON inspections;
DROP POLICY IF EXISTS policy_inspections_inspector_select ON inspections;
DROP POLICY IF EXISTS policy_inspections_inspector_insert ON inspections;
DROP POLICY IF EXISTS policy_work_orders_admin_supervisor ON work_orders;
DROP POLICY IF EXISTS policy_work_orders_inspector ON work_orders;

ALTER TABLE trees             ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspections       ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspection_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE diagnoses         ENABLE ROW LEVEL SECURITY;
ALTER TABLE treatment_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE alerts            ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_orders       ENABLE ROW LEVEL SECURITY;
ALTER TABLE citizen_reports   ENABLE ROW LEVEL SECURITY;

-- Owner/system sessions bypass RLS (owner without FORCE); these policies bind everleaf_app.
DROP POLICY IF EXISTS scope_trees ON trees;
CREATE POLICY scope_trees ON trees TO everleaf_app
    USING (fn_ward_in_scope(ward_id))
    WITH CHECK (fn_ward_in_scope(ward_id));

DROP POLICY IF EXISTS scope_inspections ON inspections;
CREATE POLICY scope_inspections ON inspections TO everleaf_app
    USING (EXISTS (SELECT 1 FROM trees t WHERE t.tree_id = inspections.tree_id))
    WITH CHECK (EXISTS (SELECT 1 FROM trees t WHERE t.tree_id = inspections.tree_id));

DROP POLICY IF EXISTS scope_inspection_images ON inspection_images;
CREATE POLICY scope_inspection_images ON inspection_images TO everleaf_app
    USING (EXISTS (SELECT 1 FROM inspections i WHERE i.inspection_id = inspection_images.inspection_id))
    WITH CHECK (EXISTS (SELECT 1 FROM inspections i WHERE i.inspection_id = inspection_images.inspection_id));

DROP POLICY IF EXISTS scope_diagnoses ON diagnoses;
CREATE POLICY scope_diagnoses ON diagnoses TO everleaf_app
    USING (EXISTS (SELECT 1 FROM inspections i WHERE i.inspection_id = diagnoses.inspection_id))
    WITH CHECK (EXISTS (SELECT 1 FROM inspections i WHERE i.inspection_id = diagnoses.inspection_id));

DROP POLICY IF EXISTS scope_treatment_records ON treatment_records;
CREATE POLICY scope_treatment_records ON treatment_records TO everleaf_app
    USING (EXISTS (SELECT 1 FROM diagnoses d WHERE d.diagnosis_id = treatment_records.diagnosis_id))
    WITH CHECK (EXISTS (SELECT 1 FROM diagnoses d WHERE d.diagnosis_id = treatment_records.diagnosis_id));

DROP POLICY IF EXISTS scope_alerts ON alerts;
CREATE POLICY scope_alerts ON alerts TO everleaf_app
    USING (EXISTS (SELECT 1 FROM trees t WHERE t.tree_id = alerts.tree_id))
    WITH CHECK (EXISTS (SELECT 1 FROM trees t WHERE t.tree_id = alerts.tree_id));

DROP POLICY IF EXISTS scope_work_orders ON work_orders;
CREATE POLICY scope_work_orders ON work_orders TO everleaf_app
    USING (EXISTS (SELECT 1 FROM trees t WHERE t.tree_id = work_orders.tree_id))
    WITH CHECK (EXISTS (SELECT 1 FROM trees t WHERE t.tree_id = work_orders.tree_id));

DROP POLICY IF EXISTS scope_citizen_reports ON citizen_reports;
CREATE POLICY scope_citizen_reports ON citizen_reports TO everleaf_app
    USING (CASE WHEN ward_id IS NULL THEN fn_app_ward_scope() IS NULL ELSE fn_ward_in_scope(ward_id) END)
    WITH CHECK (CASE WHEN ward_id IS NULL THEN fn_app_ward_scope() IS NULL ELSE fn_ward_in_scope(ward_id) END);

-- Supporting indexes for the containment subqueries.
CREATE INDEX IF NOT EXISTS idx_trees_ward_id ON trees (ward_id);
CREATE INDEX IF NOT EXISTS idx_inspections_tree_id ON inspections (tree_id);
CREATE INDEX IF NOT EXISTS idx_inspection_images_inspection_id ON inspection_images (inspection_id);
CREATE INDEX IF NOT EXISTS idx_diagnoses_inspection_id ON diagnoses (inspection_id);
CREATE INDEX IF NOT EXISTS idx_treatment_records_diagnosis_id ON treatment_records (diagnosis_id);
CREATE INDEX IF NOT EXISTS idx_alerts_tree_id ON alerts (tree_id);
CREATE INDEX IF NOT EXISTS idx_work_orders_tree_id ON work_orders (tree_id);

-- What each role can see, for the security report and tests.
CREATE OR REPLACE FUNCTION fn_scope_visibility_report(p_user_id UUID)
RETURNS TABLE (table_name TEXT, visible_rows BIGINT, total_rows BIGINT)
LANGUAGE plpgsql AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT role::TEXT INTO v_role FROM users WHERE user_id = p_user_id;
    PERFORM set_config('app.current_user_id', p_user_id::TEXT, true);
    PERFORM set_config('app.current_user_role', COALESCE(v_role, ''), true);
    RETURN QUERY
    SELECT x.t, x.v, x.n FROM (
        SELECT 'trees'::TEXT AS t, (SELECT count(*) FROM trees WHERE fn_ward_in_scope(ward_id)) AS v, (SELECT count(*) FROM trees) AS n
        UNION ALL SELECT 'citizen_reports', (SELECT count(*) FROM citizen_reports WHERE CASE WHEN ward_id IS NULL THEN fn_app_ward_scope() IS NULL ELSE fn_ward_in_scope(ward_id) END), (SELECT count(*) FROM citizen_reports)
        UNION ALL SELECT 'work_orders', (SELECT count(*) FROM work_orders w JOIN trees t USING (tree_id) WHERE fn_ward_in_scope(t.ward_id)), (SELECT count(*) FROM work_orders)
        UNION ALL SELECT 'alerts', (SELECT count(*) FROM alerts a JOIN trees t USING (tree_id) WHERE fn_ward_in_scope(t.ward_id)), (SELECT count(*) FROM alerts)
    ) x;
END;
$$;
