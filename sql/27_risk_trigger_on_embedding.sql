-- ============================================================================
-- 27. Risk detection fires when the embedding arrives
-- ============================================================================
-- Photos are stored first and embedded later by the embedding worker (sql/22), so the
-- original AFTER INSERT trigger (sql/07) never saw a vector. This version runs when
-- image_embedding is first written, and only for inspections nobody has diagnosed yet.
--
-- Matching: nearest confirmed diagnosis photo of the same species on a different tree
-- (pgvector cosine, HNSW). Threshold 0.88, measured on the seeded gemini-embedding-2
-- photos: same-disease precedents score a median 0.93, healthy photos top out ~0.85 and
-- photos of a different disease reach ~0.88. The alert carries the matched disease's
-- severity and the real similarity score; CRITICAL matches move the tree to under_treatment.

CREATE OR REPLACE FUNCTION trg_fn_detect_severe_disease_alert()
RETURNS TRIGGER AS $$
DECLARE
    c_SIMILARITY_THRESHOLD CONSTANT FLOAT8 := 0.88;
    v_tree_id UUID;
    v_species_id INT;
    v_disease_name VARCHAR(120);
    v_severity disease_severity;
    v_precedent_tag VARCHAR(30);
    v_distance FLOAT8;
    v_similarity FLOAT8;
BEGIN
    IF NEW.image_embedding IS NULL THEN
        RETURN NEW;
    END IF;
    -- Already diagnosed or already alerted: nothing to triage.
    IF EXISTS (SELECT 1 FROM diagnoses WHERE inspection_id = NEW.inspection_id)
       OR EXISTS (SELECT 1 FROM alerts WHERE inspection_id = NEW.inspection_id) THEN
        RETURN NEW;
    END IF;

    SELECT i.tree_id, t.species_id INTO v_tree_id, v_species_id
    FROM inspections i JOIN trees t ON t.tree_id = i.tree_id
    WHERE i.inspection_id = NEW.inspection_id;
    IF v_tree_id IS NULL THEN
        RETURN NEW;
    END IF;

    SET LOCAL hnsw.ef_search = 64;
    SELECT dis.name, dis.severity_level, ref_t.tag_number, ref_img.image_embedding <=> NEW.image_embedding
      INTO v_disease_name, v_severity, v_precedent_tag, v_distance
    FROM inspection_images ref_img
    JOIN inspections ref_i ON ref_i.inspection_id = ref_img.inspection_id
    JOIN diagnoses d ON d.inspection_id = ref_i.inspection_id
    JOIN diseases dis ON dis.disease_id = d.disease_id
    JOIN trees ref_t ON ref_t.tree_id = ref_i.tree_id
    WHERE ref_t.species_id = v_species_id
      AND ref_t.tree_id <> v_tree_id
      AND ref_img.image_embedding IS NOT NULL
    ORDER BY ref_img.image_embedding <=> NEW.image_embedding
    LIMIT 1;

    v_similarity := 1.0 - COALESCE(v_distance, 1.0);
    IF v_similarity >= c_SIMILARITY_THRESHOLD THEN
        INSERT INTO alerts (tree_id, inspection_id, reason, similarity_score, severity, status, created_at)
        VALUES (v_tree_id, NEW.inspection_id,
                'Vector match: ' || v_disease_name || ' (precedent ' || v_precedent_tag || ')',
                ROUND(v_similarity::numeric, 4), v_severity, 'PENDING', COALESCE(NEW.captured_at, CURRENT_TIMESTAMP));
        IF v_severity = 'CRITICAL' THEN
            UPDATE trees SET health_status = 'under_treatment'
            WHERE tree_id = v_tree_id AND health_status NOT IN ('dead', 'removed');
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_inspection_images_risk_detection ON inspection_images;
CREATE TRIGGER trg_inspection_images_risk_detection
AFTER INSERT OR UPDATE OF image_embedding ON inspection_images
FOR EACH ROW
WHEN (NEW.image_embedding IS NOT NULL)
EXECUTE FUNCTION trg_fn_detect_severe_disease_alert();
