-- ============================================================================
-- EVERLEAFDB: 3-LEVEL WARD HIERARCHY, AUTOMATIC ROUTING & ESCALATION
-- Migration 30:
--   1. Zone supervisors (6 zones) and ward field inspectors (16 wards)
--   2. Deactivate legacy usr_* accounts and reassign open work orders
--   3. Rebuild supervisor_wards for strict zone ownership
--   4. fn_ward_chain(ward_id) helper & vw_ward_chain
--   5. citizen_reports routing, SLA, escalation & resolution columns + lifecycle
--   6. BEFORE INSERT routing trigger & AFTER UPDATE audit trigger on citizen_reports
--   7. AFTER INSERT/UPDATE sync trigger from work_orders -> citizen_reports
--   8. fn_escalate_overdue() + work_orders.overdue_flagged_at
--   9. vw_resolution_rollup (per-ward and per-zone metrics)
-- ============================================================================

-- 1. Staff metadata columns on users
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS full_name VARCHAR(120),
    ADD COLUMN IF NOT EXISTS zone VARCHAR(60);

-- 2. Staff roster: 1 admin, 6 zone supervisors, 16 ward inspectors (1 per ward)
DO $$
DECLARE
    v_pwd_hash VARCHAR(255);
    v_sup RECORD;
    v_insp RECORD;
    v_ward_exists BOOLEAN;
BEGIN
    SELECT COALESCE(
        (SELECT password_hash FROM users WHERE user_id = '00000000-0000-0000-0000-000000000002'),
        (SELECT password_hash FROM users WHERE role IN ('admin', 'supervisor', 'field_inspector') AND is_active = TRUE LIMIT 1),
        '!disabled'
    ) INTO v_pwd_hash;

    -- City Admin
    INSERT INTO users (user_id, username, email, password_hash, role, assigned_ward_id, is_active, full_name, zone)
    VALUES (
        '00000000-0000-0000-0000-000000000001'::UUID,
        'admin_ramanathan',
        'admin@everleaf.gov.in',
        v_pwd_hash,
        'admin',
        NULL,
        TRUE,
        'Dr. S. Ramanathan',
        'City'
    )
    ON CONFLICT (user_id) DO UPDATE SET
        role = 'admin',
        assigned_ward_id = NULL,
        is_active = TRUE,
        full_name = EXCLUDED.full_name,
        zone = EXCLUDED.zone;

    -- Zone Supervisors (existing supervisor_rajesh = East + 5 more zone supervisors)
    FOR v_sup IN
        SELECT * FROM (
            VALUES
                ('00000000-0000-0000-0000-000000000002'::UUID, 'supervisor_rajesh',  'rajesh.supervisor@everleaf.gov.in',  'Dr. Rajesh Kumar',   'East'),
                ('00000000-0000-0000-0001-000000000001'::UUID, 'supervisor_meera',   'meera.supervisor@everleaf.gov.in',   'Meera Krishnan',     'South'),
                ('00000000-0000-0000-0001-000000000002'::UUID, 'supervisor_arvind',  'arvind.supervisor@everleaf.gov.in',  'Arvind Deshmukh',    'West'),
                ('00000000-0000-0000-0001-000000000003'::UUID, 'supervisor_deepa',   'deepa.supervisor@everleaf.gov.in',   'Deepa Nair',         'Mahadevapura'),
                ('00000000-0000-0000-0001-000000000004'::UUID, 'supervisor_suresh',  'suresh.supervisor@everleaf.gov.in',  'Suresh Gowda',       'RR Nagar'),
                ('00000000-0000-0000-0001-000000000005'::UUID, 'supervisor_lakshmi', 'lakshmi.supervisor@everleaf.gov.in', 'Lakshmi Venkatesh',  'Yelahanka')
        ) AS s(user_id, username, email, full_name, zone_name)
    LOOP
        INSERT INTO users (user_id, username, email, password_hash, role, assigned_ward_id, is_active, full_name, zone)
        VALUES (
            v_sup.user_id,
            v_sup.username,
            v_sup.email,
            v_pwd_hash,
            'supervisor',
            NULL,
            TRUE,
            v_sup.full_name,
            v_sup.zone_name
        )
        ON CONFLICT (user_id) DO UPDATE SET
            username = EXCLUDED.username,
            email = EXCLUDED.email,
            role = 'supervisor',
            assigned_ward_id = NULL,
            is_active = TRUE,
            full_name = EXCLUDED.full_name,
            zone = EXCLUDED.zone;
    END LOOP;

    -- Field Inspectors (1 per ward; vikram -> ward 1, priya -> ward 2, plus 14 deterministic inspectors)
    FOR v_insp IN
        SELECT * FROM (
            VALUES
                ('00000000-0000-0000-0000-000000000003'::UUID, 'inspector_vikram',    'vikram.mehta@everleaf.gov.in',    'Vikram Mehta',    1,    'East'),
                ('00000000-0000-0000-0000-000000000004'::UUID, 'inspector_priya',     'priya.sharma@everleaf.gov.in',    'Priya Sharma',    2,    'South'),
                ('00000000-0000-0000-0002-000000000003'::UUID, 'inspector_karthik',   'karthik.rao@everleaf.gov.in',     'Karthik Rao',     3,    'East'),
                ('00000000-0000-0000-0002-000000000004'::UUID, 'inspector_anjali',    'anjali.menon@everleaf.gov.in',    'Anjali Menon',    4,    'East'),
                ('00000000-0000-0000-0002-000000000005'::UUID, 'inspector_rohan',     'rohan.kulkarni@everleaf.gov.in',  'Rohan Kulkarni',  5,    'South'),
                ('00000000-0000-0000-0002-000000000006'::UUID, 'inspector_sneha',     'sneha.iyer@everleaf.gov.in',      'Sneha Iyer',      6,    'West'),
                ('00000000-0000-0000-0002-000000000007'::UUID, 'inspector_manoj',     'manoj.hegde@everleaf.gov.in',     'Manoj Hegde',     7,    'South'),
                ('00000000-0000-0000-0002-000000000008'::UUID, 'inspector_divya',     'divya.reddy@everleaf.gov.in',     'Divya Reddy',     8,    'Mahadevapura'),
                ('00000000-0000-0000-0002-000000000009'::UUID, 'inspector_harish',    'harish.babu@everleaf.gov.in',     'Harish Babu',     9,    'East'),
                ('00000000-0000-0000-0002-000000000014'::UUID, 'inspector_nandini',   'nandini.joshi@everleaf.gov.in',   'Nandini Joshi',   14,   'East'),
                ('00000000-0000-0000-0002-000000001001'::UUID, 'inspector_pranav',    'pranav.shetty@everleaf.gov.in',   'Pranav Shetty',   1001, 'Yelahanka'),
                ('00000000-0000-0000-0002-000000001008'::UUID, 'inspector_pooja',     'pooja.bhat@everleaf.gov.in',      'Pooja Bhat',      1008, 'Yelahanka'),
                ('00000000-0000-0000-0002-000000001034'::UUID, 'inspector_siddharth', 'siddharth.patil@everleaf.gov.in', 'Siddharth Patil', 1034, 'RR Nagar'),
                ('00000000-0000-0000-0002-000000001048'::UUID, 'inspector_kaveri',    'kaveri.murthy@everleaf.gov.in',   'Kaveri Murthy',   1048, 'RR Nagar'),
                ('00000000-0000-0000-0002-000000001108'::UUID, 'inspector_nitin',     'nitin.verma@everleaf.gov.in',     'Nitin Verma',     1108, 'Mahadevapura'),
                ('00000000-0000-0000-0002-000000001115'::UUID, 'inspector_swati',     'swati.desai@everleaf.gov.in',     'Swati Desai',     1115, 'Mahadevapura')
        ) AS i(user_id, username, email, full_name, ward_id, zone_name)
    LOOP
        SELECT EXISTS (SELECT 1 FROM wards w WHERE w.ward_id = v_insp.ward_id) INTO v_ward_exists;

        INSERT INTO users (user_id, username, email, password_hash, role, assigned_ward_id, is_active, full_name, zone)
        VALUES (
            v_insp.user_id,
            v_insp.username,
            v_insp.email,
            v_pwd_hash,
            'field_inspector',
            CASE WHEN v_ward_exists THEN v_insp.ward_id ELSE NULL END,
            TRUE,
            v_insp.full_name,
            v_insp.zone_name
        )
        ON CONFLICT (user_id) DO UPDATE SET
            username = EXCLUDED.username,
            email = EXCLUDED.email,
            role = 'field_inspector',
            assigned_ward_id = CASE WHEN v_ward_exists THEN EXCLUDED.assigned_ward_id ELSE users.assigned_ward_id END,
            is_active = TRUE,
            full_name = EXCLUDED.full_name,
            zone = EXCLUDED.zone;
    END LOOP;
END $$;

-- 3. Deactivate legacy usr_* accounts and reassign their open work orders to the ward's inspector
UPDATE users
SET is_active = FALSE
WHERE username LIKE 'usr_%'
  AND is_active = TRUE;

UPDATE work_orders wo
SET assigned_to_user_id = insp.user_id
FROM trees t
JOIN users old_u ON TRUE
JOIN LATERAL (
    SELECT u.user_id
    FROM users u
    WHERE u.role = 'field_inspector'
      AND u.is_active = TRUE
      AND u.assigned_ward_id = t.ward_id
    ORDER BY u.user_id
    LIMIT 1
) insp ON TRUE
WHERE wo.tree_id = t.tree_id
  AND wo.assigned_to_user_id = old_u.user_id
  AND old_u.username LIKE 'usr_%'
  AND wo.status NOT IN ('COMPLETED', 'CANCELLED');

-- 4. Ensure ward zones match the hierarchy and rebuild supervisor_wards
WITH ward_zones(ward_id, zone_name) AS (
    VALUES
        (1, 'East'), (3, 'East'), (4, 'East'), (9, 'East'), (14, 'East'),
        (2, 'South'), (5, 'South'), (7, 'South'),
        (6, 'West'),
        (8, 'Mahadevapura'), (1108, 'Mahadevapura'), (1115, 'Mahadevapura'),
        (1034, 'RR Nagar'), (1048, 'RR Nagar'),
        (1001, 'Yelahanka'), (1008, 'Yelahanka')
)
UPDATE wards w
SET zone = wz.zone_name
FROM ward_zones wz
WHERE w.ward_id = wz.ward_id
  AND (w.zone IS DISTINCT FROM wz.zone_name);

DELETE FROM supervisor_wards;

INSERT INTO supervisor_wards (user_id, ward_id)
SELECT sup.user_id, w.ward_id
FROM wards w
JOIN (
    VALUES
        ('00000000-0000-0000-0000-000000000002'::UUID, 'East'),
        ('00000000-0000-0000-0001-000000000001'::UUID, 'South'),
        ('00000000-0000-0000-0001-000000000002'::UUID, 'West'),
        ('00000000-0000-0000-0001-000000000003'::UUID, 'Mahadevapura'),
        ('00000000-0000-0000-0001-000000000004'::UUID, 'RR Nagar'),
        ('00000000-0000-0000-0001-000000000005'::UUID, 'Yelahanka')
) AS sup(user_id, zone_name) ON sup.zone_name = w.zone
WHERE EXISTS (SELECT 1 FROM users u WHERE u.user_id = sup.user_id)
ON CONFLICT (user_id, ward_id) DO NOTHING;

-- 5. Chain-of-command lookup function & helper view
CREATE OR REPLACE FUNCTION fn_ward_chain(p_ward_id INT)
RETURNS TABLE (
    ward_id INT,
    ward_name VARCHAR(100),
    zone VARCHAR(60),
    inspector_user_id UUID,
    supervisor_user_id UUID,
    admin_user_id UUID
) AS $$
    SELECT
        w.ward_id,
        w.name AS ward_name,
        w.zone,
        (
            SELECT u.user_id
            FROM users u
            WHERE u.role = 'field_inspector'
              AND u.is_active = TRUE
              AND u.assigned_ward_id = w.ward_id
            ORDER BY u.created_at ASC, u.user_id ASC
            LIMIT 1
        ) AS inspector_user_id,
        (
            SELECT sw.user_id
            FROM supervisor_wards sw
            JOIN users u ON u.user_id = sw.user_id
            WHERE sw.ward_id = w.ward_id
              AND u.role = 'supervisor'
              AND u.is_active = TRUE
            ORDER BY sw.assigned_at ASC, sw.user_id ASC
            LIMIT 1
        ) AS supervisor_user_id,
        (
            SELECT u.user_id
            FROM users u
            WHERE u.role = 'admin'
              AND u.is_active = TRUE
            ORDER BY u.created_at ASC, u.user_id ASC
            LIMIT 1
        ) AS admin_user_id
    FROM wards w
    WHERE w.ward_id = p_ward_id;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE VIEW vw_ward_chain AS
SELECT
    w.ward_id,
    w.ward_number,
    w.name AS ward_name,
    w.zone,
    fc.inspector_user_id,
    insp.full_name AS inspector_name,
    insp.username AS inspector_username,
    fc.supervisor_user_id,
    sup.full_name AS supervisor_name,
    sup.username AS supervisor_username,
    fc.admin_user_id
FROM wards w
LEFT JOIN LATERAL fn_ward_chain(w.ward_id) fc ON TRUE
LEFT JOIN users insp ON insp.user_id = fc.inspector_user_id
LEFT JOIN users sup ON sup.user_id = fc.supervisor_user_id
ORDER BY w.zone, w.ward_id;

-- 6. Citizen reports routing, SLA, escalation & resolution columns + lifecycle
ALTER TABLE citizen_reports
    ADD COLUMN IF NOT EXISTS routed_supervisor_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS routed_inspector_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS routed_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS sla_due_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS escalation_level INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS resolved_by_user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS resolution_summary TEXT;

ALTER TABLE work_orders
    ADD COLUMN IF NOT EXISTS overdue_flagged_at TIMESTAMP WITH TIME ZONE;

DO $$
DECLARE
    v_con RECORD;
BEGIN
    FOR v_con IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'citizen_reports'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%status%'
    LOOP
        EXECUTE format('ALTER TABLE citizen_reports DROP CONSTRAINT %I', v_con.conname);
    END LOOP;
END $$;

UPDATE citizen_reports
SET status = CASE status
    WHEN 'PENDING_TRIAGE' THEN 'ROUTED'
    WHEN 'INVESTIGATING' THEN 'ASSIGNED'
    WHEN 'ACTIONED' THEN 'IN_PROGRESS'
    WHEN 'DISMISSED' THEN 'REJECTED'
    ELSE status
END
WHERE status IN ('PENDING_TRIAGE', 'INVESTIGATING', 'ACTIONED', 'DISMISSED');

UPDATE citizen_reports cr
SET
    routed_at = COALESCE(cr.routed_at, cr.created_at),
    routed_supervisor_id = COALESCE(cr.routed_supervisor_id, (SELECT fc.supervisor_user_id FROM fn_ward_chain(cr.ward_id) fc)),
    routed_inspector_id = COALESCE(cr.routed_inspector_id, (SELECT fc.inspector_user_id FROM fn_ward_chain(cr.ward_id) fc)),
    sla_due_at = COALESCE(
        cr.sla_due_at,
        cr.created_at + CASE UPPER(COALESCE(cr.urgency_level, 'MODERATE'))
            WHEN 'CRITICAL' THEN INTERVAL '4 hours'
            WHEN 'EMERGENCY' THEN INTERVAL '4 hours'
            WHEN 'HIGH' THEN INTERVAL '24 hours'
            WHEN 'MODERATE' THEN INTERVAL '72 hours'
            ELSE INTERVAL '7 days'
        END
    )
WHERE cr.ward_id IS NOT NULL
  AND (
      cr.routed_at IS NULL
      OR cr.sla_due_at IS NULL
      OR cr.routed_supervisor_id IS NULL
      OR cr.routed_inspector_id IS NULL
  );

UPDATE citizen_reports
SET
    routed_at = COALESCE(routed_at, created_at),
    sla_due_at = COALESCE(
        sla_due_at,
        created_at + CASE UPPER(COALESCE(urgency_level, 'MODERATE'))
            WHEN 'CRITICAL' THEN INTERVAL '4 hours'
            WHEN 'EMERGENCY' THEN INTERVAL '4 hours'
            WHEN 'HIGH' THEN INTERVAL '24 hours'
            WHEN 'MODERATE' THEN INTERVAL '72 hours'
            ELSE INTERVAL '7 days'
        END
    )
WHERE routed_at IS NULL OR sla_due_at IS NULL;

ALTER TABLE citizen_reports
    ALTER COLUMN status SET DEFAULT 'SUBMITTED',
    ADD CONSTRAINT citizen_reports_status_check CHECK (
        status IN (
            'SUBMITTED',
            'ROUTED',
            'ASSIGNED',
            'IN_PROGRESS',
            'RESOLVED_PENDING_REVIEW',
            'RESOLVED',
            'REJECTED',
            'ESCALATED'
        )
    );

-- Refresh vw_citizen_reports_triage to align SLA logic with sla_due_at
CREATE OR REPLACE VIEW vw_citizen_reports_triage AS
SELECT
    cr.report_id,
    cr.tracking_code,
    cr.reporter_name,
    cr.reporter_phone,
    cr.reporter_email,
    ST_Y(cr.location::geometry) AS latitude,
    ST_X(cr.location::geometry) AS longitude,
    cr.ward_id,
    w.name AS ward_name,
    w.zone AS ward_zone,
    cr.address_landmark,
    cr.hazard_category,
    cr.urgency_level,
    cr.description,
    cr.photo_url,
    cr.status,
    cr.supervisor_notes,
    cr.created_at,
    cr.resolved_at,
    ROUND(
        EXTRACT(EPOCH FROM (COALESCE(cr.resolved_at, CURRENT_TIMESTAMP) - cr.created_at)) / 3600,
        1
    ) AS elapsed_hours,
    CASE
        WHEN cr.status NOT IN ('RESOLVED', 'REJECTED')
             AND cr.sla_due_at IS NOT NULL
             AND CURRENT_TIMESTAMP > cr.sla_due_at THEN TRUE
        ELSE FALSE
    END AS is_sla_breached
FROM citizen_reports cr
LEFT JOIN wards w ON cr.ward_id = w.ward_id
ORDER BY
    CASE cr.urgency_level
        WHEN 'EMERGENCY' THEN 1
        WHEN 'HIGH' THEN 2
        WHEN 'MODERATE' THEN 3
        WHEN 'LOW' THEN 4
        ELSE 5
    END ASC,
    cr.created_at DESC;

-- 7. BEFORE INSERT trigger on citizen_reports: spatial ward detect + chain routing + SLA + audit_log
DROP TRIGGER IF EXISTS trg_assign_citizen_report_ward ON citizen_reports;

CREATE OR REPLACE FUNCTION trg_fn_route_citizen_report()
RETURNS TRIGGER AS $$
DECLARE
    v_inspector_id UUID;
    v_supervisor_id UUID;
BEGIN
    IF NEW.report_id IS NULL THEN
        NEW.report_id := uuid_generate_v4();
    END IF;

    IF NEW.ward_id IS NULL AND NEW.location IS NOT NULL THEN
        SELECT d.ward_id INTO NEW.ward_id
        FROM fn_detect_ward_for_coordinate(ST_X(NEW.location), ST_Y(NEW.location)) d
        LIMIT 1;
    END IF;

    IF NEW.ward_id IS NOT NULL THEN
        SELECT fc.inspector_user_id, fc.supervisor_user_id
        INTO v_inspector_id, v_supervisor_id
        FROM fn_ward_chain(NEW.ward_id) fc;

        NEW.routed_inspector_id := COALESCE(NEW.routed_inspector_id, v_inspector_id);
        NEW.routed_supervisor_id := COALESCE(NEW.routed_supervisor_id, v_supervisor_id);
    END IF;

    NEW.routed_at := COALESCE(NEW.routed_at, CURRENT_TIMESTAMP);
    NEW.escalation_level := COALESCE(NEW.escalation_level, 0);

    IF NEW.status IS NULL OR NEW.status IN ('SUBMITTED', 'PENDING_TRIAGE') THEN
        NEW.status := 'ROUTED';
    END IF;

    IF NEW.sla_due_at IS NULL THEN
        NEW.sla_due_at := COALESCE(NEW.created_at, CURRENT_TIMESTAMP) + CASE UPPER(COALESCE(NEW.urgency_level, 'MODERATE'))
            WHEN 'CRITICAL' THEN INTERVAL '4 hours'
            WHEN 'EMERGENCY' THEN INTERVAL '4 hours'
            WHEN 'HIGH' THEN INTERVAL '24 hours'
            WHEN 'MODERATE' THEN INTERVAL '72 hours'
            ELSE INTERVAL '7 days'
        END;
    END IF;

    INSERT INTO audit_log (
        user_id,
        action,
        table_name,
        record_id,
        old_values,
        new_values,
        performed_at
    ) VALUES (
        fn_current_app_user_id(),
        'INSERT',
        'citizen_reports',
        NEW.report_id,
        NULL,
        jsonb_build_object(
            'tracking_code', NEW.tracking_code,
            'ward_id', NEW.ward_id,
            'status', NEW.status,
            'routed_supervisor_id', NEW.routed_supervisor_id,
            'routed_inspector_id', NEW.routed_inspector_id,
            'sla_due_at', NEW.sla_due_at
        ),
        CURRENT_TIMESTAMP
    );

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_route_citizen_report ON citizen_reports;
CREATE TRIGGER trg_route_citizen_report
BEFORE INSERT ON citizen_reports
FOR EACH ROW
EXECUTE FUNCTION trg_fn_route_citizen_report();

-- Audit state changes on citizen_reports updates
CREATE OR REPLACE FUNCTION trg_fn_citizen_reports_audit_update()
RETURNS TRIGGER AS $$
BEGIN
    IF (OLD.status IS DISTINCT FROM NEW.status)
       OR (OLD.escalation_level IS DISTINCT FROM NEW.escalation_level)
       OR (OLD.routed_inspector_id IS DISTINCT FROM NEW.routed_inspector_id)
       OR (OLD.routed_supervisor_id IS DISTINCT FROM NEW.routed_supervisor_id)
       OR (OLD.resolved_by_user_id IS DISTINCT FROM NEW.resolved_by_user_id) THEN
        INSERT INTO audit_log (
            user_id,
            action,
            table_name,
            record_id,
            old_values,
            new_values,
            performed_at
        ) VALUES (
            fn_current_app_user_id(),
            'UPDATE',
            'citizen_reports',
            NEW.report_id,
            jsonb_build_object(
                'status', OLD.status,
                'escalation_level', OLD.escalation_level,
                'routed_inspector_id', OLD.routed_inspector_id,
                'routed_supervisor_id', OLD.routed_supervisor_id
            ),
            jsonb_build_object(
                'status', NEW.status,
                'escalation_level', NEW.escalation_level,
                'routed_inspector_id', NEW.routed_inspector_id,
                'routed_supervisor_id', NEW.routed_supervisor_id,
                'resolved_by_user_id', NEW.resolved_by_user_id,
                'resolution_summary', NEW.resolution_summary
            ),
            CURRENT_TIMESTAMP
        );
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_citizen_reports_audit_update ON citizen_reports;
CREATE TRIGGER trg_citizen_reports_audit_update
AFTER UPDATE ON citizen_reports
FOR EACH ROW
EXECUTE FUNCTION trg_fn_citizen_reports_audit_update();

-- 8. Sync work order status changes back up to linked citizen_reports
CREATE OR REPLACE FUNCTION trg_fn_sync_work_order_to_report()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.citizen_report_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.status = 'COMPLETED' AND NEW.review_status = 'APPROVED' THEN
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

DROP TRIGGER IF EXISTS trg_sync_work_order_to_report ON work_orders;
CREATE TRIGGER trg_sync_work_order_to_report
AFTER INSERT OR UPDATE OF status, review_status, assigned_to_user_id, completion_notes, review_comment
ON work_orders
FOR EACH ROW
EXECUTE FUNCTION trg_fn_sync_work_order_to_report();

-- 9. Escalation & overdue flagging function
CREATE OR REPLACE FUNCTION fn_escalate_overdue()
RETURNS TABLE (
    escalated_reports_count INT,
    flagged_work_orders_count INT
) AS $$
DECLARE
    v_rep_count INT := 0;
    v_wo_count INT := 0;
BEGIN
    UPDATE citizen_reports
    SET
        escalation_level = 1,
        status = 'ESCALATED',
        escalated_at = COALESCE(escalated_at, CURRENT_TIMESTAMP)
    WHERE sla_due_at IS NOT NULL
      AND CURRENT_TIMESTAMP > sla_due_at
      AND status NOT IN ('RESOLVED', 'REJECTED', 'ESCALATED');
    GET DIAGNOSTICS v_rep_count = ROW_COUNT;

    UPDATE work_orders
    SET overdue_flagged_at = CURRENT_TIMESTAMP
    WHERE status NOT IN ('COMPLETED', 'CANCELLED')
      AND CURRENT_DATE > due_date
      AND overdue_flagged_at IS NULL;
    GET DIAGNOSTICS v_wo_count = ROW_COUNT;

    RETURN QUERY SELECT v_rep_count, v_wo_count;
END;
$$ LANGUAGE plpgsql;

-- 10. Resolution rollup view (per ward and per zone)
CREATE OR REPLACE VIEW vw_resolution_rollup AS
SELECT
    CASE WHEN GROUPING(w.ward_id) = 0 THEN 'ward' ELSE 'zone' END AS rollup_level,
    w.ward_id,
    w.ward_number,
    w.name AS ward_name,
    COALESCE(w.zone, 'Unassigned') AS zone,
    COUNT(cr.report_id)::INT AS total_reports,
    COUNT(cr.report_id) FILTER (WHERE cr.status NOT IN ('RESOLVED', 'REJECTED'))::INT AS open_count,
    COUNT(cr.report_id) FILTER (WHERE cr.status = 'RESOLVED')::INT AS resolved_count,
    COUNT(cr.report_id) FILTER (WHERE cr.escalation_level > 0 OR cr.status = 'ESCALATED')::INT AS escalated_count,
    ROUND(
        AVG(EXTRACT(EPOCH FROM (cr.resolved_at - cr.created_at)) / 3600.0)
        FILTER (WHERE cr.status = 'RESOLVED' AND cr.resolved_at IS NOT NULL)::NUMERIC,
        1
    )::FLOAT AS avg_resolution_hours,
    COUNT(cr.report_id) FILTER (
        WHERE cr.status <> 'REJECTED'
          AND cr.sla_due_at IS NOT NULL
          AND COALESCE(cr.resolved_at, CURRENT_TIMESTAMP) > cr.sla_due_at
    )::INT AS sla_breach_count
FROM wards w
LEFT JOIN citizen_reports cr ON cr.ward_id = w.ward_id
GROUP BY GROUPING SETS ((w.ward_id, w.ward_number, w.name, w.zone), (w.zone));

-- 11. Indexes for routing, SLA escalation, and report linkage
CREATE INDEX IF NOT EXISTS idx_citizen_reports_sla_due
    ON citizen_reports(sla_due_at)
    WHERE status NOT IN ('RESOLVED', 'REJECTED');
CREATE INDEX IF NOT EXISTS idx_citizen_reports_escalation
    ON citizen_reports(escalation_level, status);
CREATE INDEX IF NOT EXISTS idx_citizen_reports_routed_sup
    ON citizen_reports(routed_supervisor_id);
CREATE INDEX IF NOT EXISTS idx_citizen_reports_routed_insp
    ON citizen_reports(routed_inspector_id);
CREATE INDEX IF NOT EXISTS idx_work_orders_citizen_report
    ON work_orders(citizen_report_id)
    WHERE citizen_report_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_work_orders_overdue_flag
    ON work_orders(due_date)
    WHERE overdue_flagged_at IS NULL AND status NOT IN ('COMPLETED', 'CANCELLED');
