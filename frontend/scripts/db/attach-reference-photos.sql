-- Turns reference photos into back-dated field inspections of real trees, so every
-- photo in the Similarity Lab is a case at a known Karnataka tree with its coordinates.
-- Idempotent: photos already used by an inspection are skipped. Photos screen-photos.mjs marked as no tree are left out.
--   * species photo -> tree of that species; disease photo -> tree susceptible to it
--   * inspector / supervisor from the ward chain (fn_ward_chain)
--   * dated before the tree's latest inspection, so trg_inspections_update_last_inspected
--     leaves current tree state alone; diagnoses go in before the photo, so the risk
--     trigger (sql/27) treats them as already triaged
--   * treatment = the one most used for that disease in treatment_records
DO $$
DECLARE
    r RECORD;
    v_insp UUID;
    v_diag UUID;
    v_at TIMESTAMPTZ;
    v_h INT;
    v_tx RECORD;
    v_outcome treatment_outcome;
    n INT := 0;
BEGIN
    FOR r IN
        SELECT ri.blob_id, ri.disease_id, ri.image_embedding, ri.embedding_model,
               -- Unscreened photos get their part guessed from the disease symptoms or photo title.
               COALESCE(b.depicted_part, CASE
                   WHEN concat_ws(' ', dz.symptoms_description, ri.title) ~* 'root|collar' THEN 'root'
                   WHEN concat_ws(' ', dz.symptoms_description, ri.title) ~* 'bark|canker' THEN 'bark'
                   WHEN concat_ws(' ', dz.symptoms_description, ri.title) ~* 'trunk|borer|stem|heart ?rot' THEN 'trunk'
                   WHEN concat_ws(' ', dz.symptoms_description, ri.title) ~* 'lea[fv]|foliage|mildew|blight|spot|rust' THEN 'leaf'
                   ELSE 'canopy' END::organ_body_part) AS depicted_part,
               b.screen_note, dz.name AS disease_name, dz.severity_level::text AS severity,
               t.tree_id, t.last_inspected_at, fc.inspector_user_id, fc.supervisor_user_id
        FROM reference_images ri
        JOIN image_blobs b ON b.blob_id = ri.blob_id
        LEFT JOIN diseases dz ON dz.disease_id = ri.disease_id
        CROSS JOIN LATERAL (
            SELECT t.tree_id, t.ward_id, t.last_inspected_at
            FROM trees t
            WHERE (ri.disease_id IS NULL AND t.species_id = ri.species_id)
               OR (ri.disease_id IS NOT NULL
                   AND EXISTS (SELECT 1 FROM species_disease_susceptibility s
                               WHERE s.species_id = t.species_id AND s.disease_id = ri.disease_id)
                   AND (ri.species_id IS NULL OR t.species_id = ri.species_id
                        OR NOT EXISTS (SELECT 1 FROM trees t2 WHERE t2.species_id = ri.species_id)))
            ORDER BY md5(ri.blob_id::text || t.tree_id::text)
            LIMIT 1
        ) t
        CROSS JOIN LATERAL fn_ward_chain(t.ward_id) fc
        WHERE b.shows_tree IS NOT FALSE   -- unscreened photos count as tree photos; screened-out ones stay off trees
          AND fc.inspector_user_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM inspection_images ii WHERE ii.blob_id = ri.blob_id)
    LOOP
        v_h := get_byte(decode(md5(r.blob_id::text), 'hex'), 0) * 256 + get_byte(decode(md5(r.blob_id::text), 'hex'), 1);
        v_at := LEAST(COALESCE(r.last_inspected_at, CURRENT_TIMESTAMP), CURRENT_TIMESTAMP)
                - make_interval(days => 20 + v_h % 700, hours => v_h % 9);

        INSERT INTO inspections (tree_id, inspector_id, inspected_at, condition_score, field_notes)
        VALUES (
            r.tree_id, r.inspector_user_id, v_at,
            CASE WHEN r.disease_id IS NULL THEN 4 + v_h % 2
                 WHEN r.severity IN ('CRITICAL', 'HIGH') THEN 2
                 WHEN r.severity = 'MODERATE' THEN 3 ELSE 4 END,
            COALESCE(NULLIF(r.screen_note, ''), 'Field photo of the ' || r.depicted_part::text || '.')
        )
        RETURNING inspection_id INTO v_insp;

        IF r.disease_id IS NOT NULL THEN
            INSERT INTO diagnoses (inspection_id, disease_id, confirmed_by_id, confidence_source, notes, diagnosed_at)
            VALUES (v_insp, r.disease_id, COALESCE(r.supervisor_user_id, r.inspector_user_id), 'manual',
                    'Confirmed ' || r.disease_name || ' from field photo (' || r.depicted_part::text || ').',
                    v_at + INTERVAL '2 hours')
            RETURNING diagnosis_id INTO v_diag;

            SELECT tm.treatment_id, tm.standard_cost, tm.typical_duration_days INTO v_tx
            FROM treatment_records tr
            JOIN diagnoses d ON d.diagnosis_id = tr.diagnosis_id
            JOIN treatments tm ON tm.treatment_id = tr.treatment_id
            WHERE d.disease_id = r.disease_id
            GROUP BY tm.treatment_id, tm.standard_cost, tm.typical_duration_days
            ORDER BY COUNT(*) DESC, tm.treatment_id
            LIMIT 1;

            IF v_tx.treatment_id IS NOT NULL THEN
                v_outcome := CASE WHEN v_h % 100 < 60 THEN 'SUCCESSFUL' WHEN v_h % 100 < 85 THEN 'PARTIAL' ELSE 'FAILED' END;
                INSERT INTO treatment_records (diagnosis_id, treatment_id, start_date, end_date, outcome_status, actual_cost, inspector_remarks)
                VALUES (v_diag, v_tx.treatment_id, (v_at + INTERVAL '1 day')::date,
                        (v_at + INTERVAL '1 day')::date + v_tx.typical_duration_days,
                        v_outcome,
                        ROUND(v_tx.standard_cost * (0.85 + (v_h % 40) / 100.0), 2),
                        'Follow-up after ' || v_tx.typical_duration_days || ' days: ' || lower(v_outcome::text) || '.');
            END IF;
        END IF;

        INSERT INTO inspection_images (inspection_id, file_path, blob_id, body_part, image_embedding, embedding_model, captured_at)
        VALUES (v_insp, '/api/images/' || r.blob_id::text, r.blob_id, r.depicted_part,
                r.image_embedding, CASE WHEN r.image_embedding IS NOT NULL THEN r.embedding_model END, v_at);
        n := n + 1;
    END LOOP;
    RAISE NOTICE 'attached % reference photos as inspections', n;
END $$;
