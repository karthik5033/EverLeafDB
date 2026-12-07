-- ============================================================================
-- EVERLEAFDB: ADAPTIVE HYBRID (VECTOR + SPATIAL + TEMPORAL) QUERY PLANNER
-- Migration 31
--
-- Problem: "photos that look like this one, within R metres, in the last D days".
-- PostgreSQL has two physical plans and its optimizer cannot cost the vector
-- predicate, so it picks badly:
--   * exact      : filter with GiST/B-tree, then compute every distance (exact, slow when
--                  the filter keeps many rows)
--   * naive_post : HNSW index first, filter afterwards (fast, but silently loses results
--                  when the filter is selective: the top candidates fall outside the area)
--   * iterative  : pgvector 0.8 iterative HNSW scan that keeps walking the graph until k
--                  rows pass the filter (good middle ground, capped by max_scan_tuples)
-- Contribution: a planner that estimates the joint spatial x temporal selectivity from
-- custom statistics (a 2-D grid histogram + a monthly histogram, which PostgreSQL does not
-- keep for this combination), predicts each plan's cost and recall feasibility with a
-- calibrated cost model, and runs the cheapest plan that keeps results exact.
-- Benchmark corpus: real field photos + flagged synthetic variants (is_synthetic = TRUE),
-- kept in its own table so the application's data is never touched.
-- ============================================================================

CREATE TABLE IF NOT EXISTS hybrid_bench_photos (
    photo_id     BIGSERIAL PRIMARY KEY,
    embedding    vector(512) NOT NULL,
    geom         geometry(Point, 4326) NOT NULL,
    captured_at  TIMESTAMPTZ NOT NULL,
    is_synthetic BOOLEAN NOT NULL,
    source_image_id UUID
);

CREATE TABLE IF NOT EXISTS hybrid_grid_stats (
    cx INT NOT NULL,
    cy INT NOT NULL,
    n  INT NOT NULL,
    PRIMARY KEY (cx, cy)
);

CREATE TABLE IF NOT EXISTS hybrid_time_stats (
    month DATE PRIMARY KEY,
    n     INT NOT NULL
);

-- Cost model: milliseconds = fixed_ms + per_unit_ms * units
--   exact: units = estimated filtered rows; post/iterative: units = HNSW candidates visited
CREATE TABLE IF NOT EXISTS hybrid_cost_model (
    strategy     TEXT PRIMARY KEY,
    fixed_ms     DOUBLE PRECISION NOT NULL,
    per_unit_ms  DOUBLE PRECISION NOT NULL,
    calibrated_at TIMESTAMPTZ
);
INSERT INTO hybrid_cost_model (strategy, fixed_ms, per_unit_ms) VALUES
    ('exact', 0.5, 0.004), ('tuned_post', 0.5, 0.01), ('iterative', 0.8, 0.012)
ON CONFLICT (strategy) DO NOTHING;
-- HNSW search depth used by the index plans; calibration raises it until recall >= 0.95.
ALTER TABLE hybrid_cost_model ADD COLUMN IF NOT EXISTS ef_search INT NOT NULL DEFAULT 100;
ALTER TABLE hybrid_cost_model ADD COLUMN IF NOT EXISTS measured_recall DOUBLE PRECISION;

CREATE TABLE IF NOT EXISTS hybrid_bench_results (
    result_id    BIGSERIAL PRIMARY KEY,
    run_id       UUID NOT NULL,
    run_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    query_no     INT NOT NULL,
    radius_m     DOUBLE PRECISION NOT NULL,
    window_days  INT NOT NULL,
    true_rows    BIGINT NOT NULL,
    est_rows     DOUBLE PRECISION NOT NULL,
    strategy     TEXT NOT NULL,
    auto_choice  TEXT,
    elapsed_ms   DOUBLE PRECISION NOT NULL,
    recall       DOUBLE PRECISION NOT NULL,
    recall_eps   DOUBLE PRECISION
);
ALTER TABLE hybrid_bench_results ADD COLUMN IF NOT EXISTS recall_eps DOUBLE PRECISION;
CREATE INDEX IF NOT EXISTS idx_hybrid_bench_results_run ON hybrid_bench_results (run_id);

-- Grid cell size in degrees (~275 m at Bangalore's latitude).
CREATE OR REPLACE FUNCTION fn_hybrid_cell_deg() RETURNS DOUBLE PRECISION
LANGUAGE sql IMMUTABLE AS $$ SELECT 0.0025::DOUBLE PRECISION $$;

-- ----------------------------------------------------------------------------
-- Build the corpus: real field photos at their tree, plus n synthetic variants.
-- A variant = a real photo embedding (field or reference), L2-normalised, plus uniform noise
-- (default p_noise 0.09 gives cosine ~0.8 to its source: same-condition photos, not near-duplicates,
-- which would degrade any graph index and are not what real photo collections look like), placed within
-- ~50 m of a real tree, captured at a uniformly random time in the last two years.
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS fn_hybrid_build_corpus(INT);
CREATE OR REPLACE FUNCTION fn_hybrid_build_corpus(p_synthetic INT DEFAULT 50000, p_noise DOUBLE PRECISION DEFAULT 0.09)
RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE
    v_bases vector[];
    v_lng DOUBLE PRECISION[];
    v_lat DOUBLE PRECISION[];
    nb INT;
    nt INT;
BEGIN
    TRUNCATE hybrid_bench_photos RESTART IDENTITY;

    INSERT INTO hybrid_bench_photos (embedding, geom, captured_at, is_synthetic, source_image_id)
    SELECT ii.image_embedding, t.location_geom, COALESCE(ii.captured_at, i.inspected_at), FALSE, ii.image_id
    FROM inspection_images ii
    JOIN inspections i ON i.inspection_id = ii.inspection_id
    JOIN trees t ON t.tree_id = i.tree_id
    WHERE ii.image_embedding IS NOT NULL;

    SELECT array_agg(l2_normalize(e)) INTO v_bases FROM (
        SELECT image_embedding AS e FROM inspection_images WHERE image_embedding IS NOT NULL
        UNION ALL
        SELECT image_embedding FROM reference_images WHERE image_embedding IS NOT NULL
    ) s;
    SELECT array_agg(ST_X(location_geom)), array_agg(ST_Y(location_geom)) INTO v_lng, v_lat FROM trees;
    nb := COALESCE(array_length(v_bases, 1), 0);
    nt := COALESCE(array_length(v_lng, 1), 0);
    IF nb = 0 OR nt = 0 THEN
        RAISE EXCEPTION 'No embeddings or trees to build the benchmark corpus from';
    END IF;

    INSERT INTO hybrid_bench_photos (embedding, geom, captured_at, is_synthetic)
    SELECT
        (SELECT array_agg(x + (random() - 0.5) * p_noise ORDER BY o)
           FROM unnest((v_bases[1 + floor(random() * nb)::INT + 0 * g])::REAL[]) WITH ORDINALITY u(x, o)
        )::vector(512),
        ST_SetSRID(ST_MakePoint(v_lng[ti] + (random() - 0.5) * 0.0009, v_lat[ti] + (random() - 0.5) * 0.0009), 4326),
        now() - random() * INTERVAL '730 days',
        TRUE
    FROM (SELECT g, 1 + floor(random() * nt)::INT AS ti FROM generate_series(1, p_synthetic) g) s;

    RETURN (SELECT count(*) FROM hybrid_bench_photos);
END;
$$;

-- Indexes (created after the bulk load by fn_hybrid_index_and_analyze for speed).
CREATE OR REPLACE FUNCTION fn_hybrid_index_and_analyze() RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE
    cs DOUBLE PRECISION := fn_hybrid_cell_deg();
BEGIN
    CREATE INDEX IF NOT EXISTS idx_hybrid_bench_hnsw ON hybrid_bench_photos
        USING hnsw (embedding vector_cosine_ops) WITH (m = 32, ef_construction = 200); -- clustered data needs a well-connected graph
    CREATE INDEX IF NOT EXISTS idx_hybrid_bench_geog ON hybrid_bench_photos USING gist ((geom::geography));
    CREATE INDEX IF NOT EXISTS idx_hybrid_bench_time ON hybrid_bench_photos (captured_at);
    ANALYZE hybrid_bench_photos;

    TRUNCATE hybrid_grid_stats;
    INSERT INTO hybrid_grid_stats (cx, cy, n)
    SELECT floor(ST_X(geom) / cs)::INT, floor(ST_Y(geom) / cs)::INT, count(*)
    FROM hybrid_bench_photos GROUP BY 1, 2;

    TRUNCATE hybrid_time_stats;
    INSERT INTO hybrid_time_stats (month, n)
    SELECT date_trunc('month', captured_at)::DATE, count(*) FROM hybrid_bench_photos GROUP BY 1;

    RETURN jsonb_build_object(
        'rows', (SELECT count(*) FROM hybrid_bench_photos),
        'grid_cells', (SELECT count(*) FROM hybrid_grid_stats),
        'months', (SELECT count(*) FROM hybrid_time_stats));
END;
$$;

-- ----------------------------------------------------------------------------
-- Selectivity estimate from the custom statistics (independence of space and time).
-- A cell counts fully when it lies inside the circle, not at all when outside, and
-- linearly in between (by centre distance across the cell's half-diagonal).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_hybrid_estimate_rows(
    p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION, p_radius_m DOUBLE PRECISION, p_since TIMESTAMPTZ)
RETURNS DOUBLE PRECISION LANGUAGE plpgsql STABLE AS $$
DECLARE
    cs DOUBLE PRECISION := fn_hybrid_cell_deg();
    mx DOUBLE PRECISION := 111320 * cos(radians(p_lat));   -- metres per degree longitude
    my DOUBLE PRECISION := 110540;                          -- metres per degree latitude
    half_diag DOUBLE PRECISION := 0.5 * sqrt((cs * mx) ^ 2 + (cs * my) ^ 2);
    spatial DOUBLE PRECISION;
    total DOUBLE PRECISION;
    in_time DOUBLE PRECISION;
BEGIN
    SELECT COALESCE(sum(n * LEAST(1, GREATEST(0, (p_radius_m + half_diag - d) / (2 * half_diag)))), 0)
    INTO spatial
    FROM (
        SELECT n, sqrt((((cx + 0.5) * cs - p_lng) * mx) ^ 2 + (((cy + 0.5) * cs - p_lat) * my) ^ 2) AS d
        FROM hybrid_grid_stats
        WHERE cx BETWEEN floor((p_lng - (p_radius_m + half_diag) / mx) / cs) AND floor((p_lng + (p_radius_m + half_diag) / mx) / cs)
          AND cy BETWEEN floor((p_lat - (p_radius_m + half_diag) / my) / cs) AND floor((p_lat + (p_radius_m + half_diag) / my) / cs)
    ) c;

    SELECT COALESCE(sum(n), 0) INTO total FROM hybrid_time_stats;
    IF total = 0 THEN RETURN 0; END IF;
    -- whole months after p_since, plus the covered fraction of p_since's own month
    SELECT COALESCE(sum(CASE
             WHEN month >= date_trunc('month', p_since) + INTERVAL '1 month' THEN n
             WHEN month = date_trunc('month', p_since)::DATE THEN
                  n * (1 - EXTRACT(EPOCH FROM (p_since - month)) / EXTRACT(EPOCH FROM (month + INTERVAL '1 month' - month)))
             ELSE 0 END), 0)
    INTO in_time FROM hybrid_time_stats;

    RETURN spatial * (in_time / total);
END;
$$;

-- ----------------------------------------------------------------------------
-- Plan choice. Returns the strategy, the estimate and every plan's predicted cost.
-- naive_post is never chosen; it is the baseline most applications use.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_hybrid_choose_plan(
    p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION, p_radius_m DOUBLE PRECISION, p_since TIMESTAMPTZ, p_k INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE
    est DOUBLE PRECISION := fn_hybrid_estimate_rows(p_lat, p_lng, p_radius_m, p_since);
    total DOUBLE PRECISION := GREATEST((SELECT sum(n) FROM hybrid_time_stats), 1);
    sel DOUBLE PRECISION;
    pool DOUBLE PRECISION;
    c_exact DOUBLE PRECISION;
    c_post DOUBLE PRECISION := 'Infinity';
    c_iter DOUBLE PRECISION := 'Infinity';
    m RECORD;
    best TEXT := 'exact';
BEGIN
    sel := GREATEST(est / total, 1e-9);
    pool := ceil(p_k / sel * 1.5);          -- candidates HNSW must surface to keep ~k after filtering
    FOR m IN SELECT * FROM hybrid_cost_model LOOP
        IF m.strategy = 'exact' THEN c_exact := m.fixed_ms + m.per_unit_ms * est; END IF;
        IF m.strategy = 'tuned_post' AND pool <= 1000 THEN c_post := m.fixed_ms + m.per_unit_ms * pool; END IF;
        IF m.strategy = 'iterative' AND pool <= 20000 THEN c_iter := m.fixed_ms + m.per_unit_ms * pool; END IF;
    END LOOP;
    IF c_post < c_exact AND c_post <= c_iter THEN best := 'tuned_post';
    ELSIF c_iter < c_exact THEN best := 'iterative';
    END IF;
    RETURN jsonb_build_object('strategy', best, 'est_rows', est, 'selectivity', sel, 'pool', pool,
        'cost_exact_ms', c_exact,
        'cost_tuned_post_ms', CASE WHEN c_post = 'Infinity' THEN NULL ELSE c_post END,
        'cost_iterative_ms', CASE WHEN c_iter = 'Infinity' THEN NULL ELSE c_iter END);
END;
$$;

-- ----------------------------------------------------------------------------
-- Execute one strategy. 'auto' asks fn_hybrid_choose_plan.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_hybrid_search(
    p_query vector, p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION, p_radius_m DOUBLE PRECISION,
    p_since TIMESTAMPTZ, p_k INT DEFAULT 10, p_strategy TEXT DEFAULT 'auto')
RETURNS TABLE (photo_id BIGINT, distance DOUBLE PRECISION, strategy TEXT)
LANGUAGE plpgsql AS $$
DECLARE
    v_strategy TEXT := p_strategy;
    v_plan JSONB;
    v_pool INT;
    v_pt geography := ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography;
BEGIN
    IF v_strategy = 'auto' THEN
        v_plan := fn_hybrid_choose_plan(p_lat, p_lng, p_radius_m, p_since, p_k);
        v_strategy := v_plan->>'strategy';
        v_pool := LEAST((v_plan->>'pool')::DOUBLE PRECISION, 1000)::INT;
    ELSIF v_strategy = 'tuned_post' THEN
        v_pool := LEAST((fn_hybrid_choose_plan(p_lat, p_lng, p_radius_m, p_since, p_k)->>'pool')::DOUBLE PRECISION, 1000)::INT;
    END IF;

    IF v_strategy = 'exact' THEN
        -- "+ 0" hides the operator from the HNSW index: GiST/B-tree filter, then exact distances
        RETURN QUERY
        SELECT b.photo_id, (b.embedding <=> p_query) + 0, 'exact'::TEXT
        FROM hybrid_bench_photos b
        WHERE ST_DWithin(b.geom::geography, v_pt, p_radius_m) AND b.captured_at >= p_since
        ORDER BY (b.embedding <=> p_query) + 0
        LIMIT p_k;

    ELSIF v_strategy = 'naive_post' THEN
        -- what most apps do: default ef_search, fetch 4k candidates, filter afterwards
        PERFORM set_config('hnsw.iterative_scan', 'off', true);
        PERFORM set_config('hnsw.ef_search', '40', true);
        RETURN QUERY
        SELECT c.photo_id, c.d, 'naive_post'::TEXT FROM (
            SELECT b.photo_id, b.geom, b.captured_at, b.embedding <=> p_query AS d
            FROM hybrid_bench_photos b ORDER BY b.embedding <=> p_query LIMIT p_k * 4
        ) c
        WHERE ST_DWithin(c.geom::geography, v_pt, p_radius_m) AND c.captured_at >= p_since
        ORDER BY c.d LIMIT p_k;

    ELSIF v_strategy = 'tuned_post' THEN
        PERFORM set_config('hnsw.iterative_scan', 'off', true);
        PERFORM set_config('hnsw.ef_search', LEAST(1000, GREATEST(v_pool,
            (SELECT m.ef_search FROM hybrid_cost_model m WHERE m.strategy = 'iterative')))::TEXT, true);
        RETURN QUERY
        SELECT c.photo_id, c.d, 'tuned_post'::TEXT FROM (
            SELECT b.photo_id, b.geom, b.captured_at, b.embedding <=> p_query AS d
            FROM hybrid_bench_photos b ORDER BY b.embedding <=> p_query LIMIT GREATEST(v_pool, p_k)
        ) c
        WHERE ST_DWithin(c.geom::geography, v_pt, p_radius_m) AND c.captured_at >= p_since
        ORDER BY c.d LIMIT p_k;

    ELSIF v_strategy = 'iterative' THEN
        PERFORM set_config('hnsw.iterative_scan', 'relaxed_order', true);
        PERFORM set_config('hnsw.ef_search',
            (SELECT m.ef_search FROM hybrid_cost_model m WHERE m.strategy = 'iterative')::TEXT, true);
        PERFORM set_config('hnsw.max_scan_tuples', '20000', true);
        -- Filters are written so GiST/B-tree cannot serve them and seq scan is off: the only plan
        -- left is the HNSW iterative scan, which applies the filter while walking the graph.
        PERFORM set_config('enable_seqscan', 'off', true);
        RETURN QUERY
        SELECT c.photo_id, c.d, 'iterative'::TEXT FROM (
            SELECT b.photo_id, b.embedding <=> p_query AS d
            FROM hybrid_bench_photos b
            WHERE ST_Distance(b.geom::geography, v_pt) <= p_radius_m
              AND b.captured_at + INTERVAL '0 seconds' >= p_since
            ORDER BY b.embedding <=> p_query LIMIT p_k
        ) c ORDER BY c.d;
        PERFORM set_config('enable_seqscan', 'on', true);
        PERFORM set_config('hnsw.iterative_scan', 'off', true);
    ELSE
        RAISE EXCEPTION 'Unknown strategy %', v_strategy;
    END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- Calibration: time each plan on this machine and fit per-unit costs.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_hybrid_calibrate(p_samples INT DEFAULT 8) RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE
    q vector;
    t0 TIMESTAMPTZ;
    exact_ms DOUBLE PRECISION := 0;
    post_ms DOUBLE PRECISION := 0;
    iter_ms DOUBLE PRECISION := 0;
    total BIGINT := (SELECT count(*) FROM hybrid_bench_photos);
    i INT;
BEGIN
    FOR i IN 1..p_samples LOOP
        SELECT embedding INTO q FROM hybrid_bench_photos ORDER BY random() LIMIT 1;
        -- exact over everything: per-row distance cost
        t0 := clock_timestamp();
        PERFORM 1 FROM (SELECT photo_id FROM hybrid_bench_photos ORDER BY (embedding <=> q) + 0 LIMIT 10) s;
        exact_ms := exact_ms + EXTRACT(EPOCH FROM clock_timestamp() - t0) * 1000;
        -- HNSW surfacing 1000 candidates
        PERFORM set_config('hnsw.iterative_scan', 'off', true);
        PERFORM set_config('hnsw.ef_search', '1000', true);
        t0 := clock_timestamp();
        PERFORM 1 FROM (SELECT photo_id FROM hybrid_bench_photos ORDER BY embedding <=> q LIMIT 1000) s;
        post_ms := post_ms + EXTRACT(EPOCH FROM clock_timestamp() - t0) * 1000;
        -- iterative scan forced to walk ~5000 tuples (impossible filter on time)
        PERFORM set_config('hnsw.iterative_scan', 'relaxed_order', true);
        PERFORM set_config('hnsw.ef_search', '100', true);
        PERFORM set_config('hnsw.max_scan_tuples', '5000', true);
        PERFORM set_config('enable_seqscan', 'off', true);
        t0 := clock_timestamp();
        PERFORM 1 FROM (SELECT photo_id FROM hybrid_bench_photos
                        WHERE captured_at + INTERVAL '0 seconds' > now() + INTERVAL '1 day'
                        ORDER BY embedding <=> q LIMIT 10) s;
        iter_ms := iter_ms + EXTRACT(EPOCH FROM clock_timestamp() - t0) * 1000;
        PERFORM set_config('enable_seqscan', 'on', true);
        PERFORM set_config('hnsw.iterative_scan', 'off', true);
    END LOOP;

    -- Recall-aware search depth: smallest ef_search whose iterative recall@10 reaches 0.95
    -- against the exact answer on broad queries (where the index plan is the one chosen).
    DECLARE
        ef INT;
        rec DOUBLE PRECISION;
        lat DOUBLE PRECISION;
        lng DOUBLE PRECISION;
        truth BIGINT[];
        got BIGINT[];
        j INT;
        chosen_ef INT := 800;
        chosen_rec DOUBLE PRECISION;
    BEGIN
        FOREACH ef IN ARRAY ARRAY[100, 200, 400, 800] LOOP
            UPDATE hybrid_cost_model SET ef_search = ef WHERE strategy = 'iterative';
            rec := 0;
            FOR j IN 1..p_samples LOOP
                SELECT embedding INTO q FROM hybrid_bench_photos ORDER BY random() LIMIT 1;
                SELECT ST_Y(location_geom), ST_X(location_geom) INTO lat, lng FROM trees ORDER BY random() LIMIT 1;
                SELECT array_agg(h.photo_id) INTO truth FROM fn_hybrid_search(q, lat, lng, 8000, now() - INTERVAL '730 days', 10, 'exact') h;
                SELECT array_agg(h.photo_id) INTO got FROM fn_hybrid_search(q, lat, lng, 8000, now() - INTERVAL '730 days', 10, 'iterative') h;
                rec := rec + COALESCE((SELECT count(*) FROM unnest(truth) x WHERE x = ANY (COALESCE(got, '{}')))::DOUBLE PRECISION
                                      / NULLIF(array_length(truth, 1), 0), 1);
            END LOOP;
            rec := rec / p_samples;
            chosen_rec := rec;
            IF rec >= 0.95 THEN chosen_ef := ef; EXIT; END IF;
        END LOOP;
        UPDATE hybrid_cost_model SET ef_search = chosen_ef, measured_recall = chosen_rec WHERE strategy = 'iterative';
        -- re-time the iterative walk at the chosen depth
        iter_ms := 0;
        FOR j IN 1..p_samples LOOP
            SELECT embedding INTO q FROM hybrid_bench_photos ORDER BY random() LIMIT 1;
            PERFORM set_config('hnsw.iterative_scan', 'relaxed_order', true);
            PERFORM set_config('hnsw.ef_search', chosen_ef::TEXT, true);
            PERFORM set_config('hnsw.max_scan_tuples', '5000', true);
            PERFORM set_config('enable_seqscan', 'off', true);
            t0 := clock_timestamp();
            PERFORM 1 FROM (SELECT photo_id FROM hybrid_bench_photos
                            WHERE captured_at + INTERVAL '0 seconds' > now() + INTERVAL '1 day'
                            ORDER BY embedding <=> q LIMIT 10) s;
            iter_ms := iter_ms + EXTRACT(EPOCH FROM clock_timestamp() - t0) * 1000;
            PERFORM set_config('enable_seqscan', 'on', true);
            PERFORM set_config('hnsw.iterative_scan', 'off', true);
        END LOOP;
    END;

    UPDATE hybrid_cost_model SET per_unit_ms = exact_ms / p_samples / GREATEST(total, 1), calibrated_at = now() WHERE strategy = 'exact';
    UPDATE hybrid_cost_model SET per_unit_ms = post_ms / p_samples / 1000, calibrated_at = now() WHERE strategy = 'tuned_post';
    UPDATE hybrid_cost_model SET per_unit_ms = iter_ms / p_samples / 5000, calibrated_at = now() WHERE strategy = 'iterative';
    RETURN (SELECT jsonb_object_agg(strategy, jsonb_build_object('fixed_ms', fixed_ms, 'per_unit_ms', per_unit_ms,
            'ef_search', ef_search, 'measured_recall', measured_recall)) FROM hybrid_cost_model);
END;
$$;

-- ----------------------------------------------------------------------------
-- Benchmark: random real-photo-like queries at real tree locations over a grid of radii
-- and time windows. Ground truth = exact plan. Records latency and recall@k per plan.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_hybrid_benchmark(p_queries INT DEFAULT 60, p_k INT DEFAULT 10)
RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE
    v_run UUID := gen_random_uuid();
    radii DOUBLE PRECISION[] := ARRAY[150, 400, 1000, 3000, 8000, 30000];
    windows INT[] := ARRAY[30, 180, 730];
    q vector;
    lat DOUBLE PRECISION;
    lng DOUBLE PRECISION;
    r DOUBLE PRECISION;
    w INT;
    since TIMESTAMPTZ;
    truth BIGINT[];
    got BIGINT[];
    got_d DOUBLE PRECISION[];
    kth DOUBLE PRECISION;
    rec_eps DOUBLE PRECISION;
    true_rows BIGINT;
    est DOUBLE PRECISION;
    choice TEXT;
    s TEXT;
    t0 TIMESTAMPTZ;
    ms DOUBLE PRECISION;
    rec DOUBLE PRECISION;
    i INT;
BEGIN
    FOR i IN 1..p_queries LOOP
        SELECT b.embedding INTO q FROM hybrid_bench_photos b ORDER BY random() LIMIT 1;
        SELECT ST_Y(location_geom), ST_X(location_geom) INTO lat, lng FROM trees ORDER BY random() LIMIT 1;
        r := radii[1 + floor(random() * array_length(radii, 1))::INT];
        w := windows[1 + floor(random() * array_length(windows, 1))::INT];
        since := now() - make_interval(days => w);

        SELECT count(*) INTO true_rows FROM hybrid_bench_photos b
        WHERE ST_DWithin(b.geom::geography, ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography, r) AND b.captured_at >= since;
        est := fn_hybrid_estimate_rows(lat, lng, r, since);
        choice := fn_hybrid_choose_plan(lat, lng, r, since, p_k)->>'strategy';

        SELECT array_agg(h.photo_id), max(h.distance) INTO truth, kth FROM fn_hybrid_search(q, lat, lng, r, since, p_k, 'exact') h;

        FOREACH s IN ARRAY ARRAY['exact', 'naive_post', 'tuned_post', 'iterative', 'auto'] LOOP
            t0 := clock_timestamp();
            SELECT array_agg(h.photo_id), array_agg(h.distance) INTO got, got_d FROM fn_hybrid_search(q, lat, lng, r, since, p_k, s) h;
            ms := EXTRACT(EPOCH FROM clock_timestamp() - t0) * 1000;
            -- (1+eps)-approximate recall: a result counts if it is within 1% of the true k-th distance
            rec_eps := CASE WHEN truth IS NULL THEN CASE WHEN got IS NULL THEN 1 ELSE 0 END
                            ELSE LEAST(1, (SELECT count(*) FROM unnest(COALESCE(got_d, '{}')) d WHERE d <= kth * 1.01)::DOUBLE PRECISION
                                          / array_length(truth, 1)) END;
            IF truth IS NULL THEN
                rec := CASE WHEN got IS NULL THEN 1 ELSE 0 END;
            ELSE
                rec := (SELECT count(*) FROM unnest(truth) x WHERE x = ANY (COALESCE(got, '{}')))::DOUBLE PRECISION
                       / array_length(truth, 1);
            END IF;
            INSERT INTO hybrid_bench_results (run_id, query_no, radius_m, window_days, true_rows, est_rows, strategy, auto_choice, elapsed_ms, recall, recall_eps)
            VALUES (v_run, i, r, w, true_rows, est, s, choice, ms, rec, rec_eps);
        END LOOP;
    END LOOP;
    RETURN v_run;
END;
$$;

-- Summary per selectivity bucket for the benchmark page.
DROP VIEW IF EXISTS vw_hybrid_bench_summary;
CREATE VIEW vw_hybrid_bench_summary AS
WITH tot AS (SELECT GREATEST(count(*), 1)::DOUBLE PRECISION AS n FROM hybrid_bench_photos),
b AS (
    SELECT r.*,
           CASE WHEN r.true_rows / tot.n < 0.001 THEN '1: <0.1%'
                WHEN r.true_rows / tot.n < 0.01  THEN '2: 0.1-1%'
                WHEN r.true_rows / tot.n < 0.1   THEN '3: 1-10%'
                ELSE '4: >10%' END AS selectivity_bucket
    FROM hybrid_bench_results r, tot
)
SELECT run_id, selectivity_bucket, strategy,
       count(*) AS queries,
       round(avg(elapsed_ms)::NUMERIC, 3) AS avg_ms,
       round(percentile_cont(0.95) WITHIN GROUP (ORDER BY elapsed_ms)::NUMERIC, 3) AS p95_ms,
       round(avg(recall)::NUMERIC, 4) AS avg_recall,
       round(avg(recall_eps)::NUMERIC, 4) AS avg_recall_eps,
       round(avg(CASE WHEN true_rows > 0 THEN abs(est_rows - true_rows) / true_rows END)::NUMERIC, 3) AS est_rel_error
FROM b
GROUP BY run_id, selectivity_bucket, strategy;
