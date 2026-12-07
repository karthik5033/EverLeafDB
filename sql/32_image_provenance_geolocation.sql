-- ============================================================================
-- EVERLEAFDB: IMAGE PROVENANCE & TRUE CAPTURE GEOLOCATION
-- Migration 32
--
-- A photo's location is where it was TAKEN, never inferred from the record it is attached to.
--   exif    : GPS read from the uploaded file's EXIF before metadata stripping
--   device  : browser geolocation at capture time (accuracy in metres)
--   commons : camera location published in Wikimedia Commons metadata (stock/reference photos)
--   none    : no trustworthy location; such photos are never used as spatial evidence
-- ============================================================================

ALTER TABLE image_blobs
    ADD COLUMN IF NOT EXISTS capture_geom geometry(Point, 4326),
    ADD COLUMN IF NOT EXISTS location_source VARCHAR(10) NOT NULL DEFAULT 'none'
        CHECK (location_source IN ('exif', 'device', 'commons', 'none')),
    ADD COLUMN IF NOT EXISTS location_accuracy_m REAL,
    ADD COLUMN IF NOT EXISTS capture_time TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_image_blobs_capture_geog ON image_blobs USING gist ((capture_geom::geography))
    WHERE capture_geom IS NOT NULL;

-- Distance from where a photo was taken to the tree it is attached to, and whether it can
-- count as on-site evidence (taken within 100 m of the tree with a real GPS source).
CREATE OR REPLACE VIEW vw_inspection_photo_provenance AS
SELECT ii.image_id,
       ii.inspection_id,
       i.tree_id,
       b.blob_id,
       b.location_source,
       b.location_accuracy_m,
       ST_Y(b.capture_geom) AS capture_lat,
       ST_X(b.capture_geom) AS capture_lng,
       CASE WHEN b.capture_geom IS NOT NULL
            THEN ST_Distance(b.capture_geom::geography, t.location_geom::geography) END AS metres_from_tree,
       (b.location_source IN ('exif', 'device')
        AND b.capture_geom IS NOT NULL
        AND ST_DWithin(b.capture_geom::geography, t.location_geom::geography, 100)) AS on_site_verified
FROM inspection_images ii
JOIN inspections i ON i.inspection_id = ii.inspection_id
JOIN trees t ON t.tree_id = i.tree_id
LEFT JOIN image_blobs b ON b.blob_id = ii.blob_id;

-- Citizen reports: where the photo says it was taken vs. where the report was filed.
ALTER TABLE citizen_reports
    ADD COLUMN IF NOT EXISTS photo_blob_id UUID REFERENCES image_blobs(blob_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS location_source VARCHAR(10)
        CHECK (location_source IN ('exif', 'device', 'manual')),
    ADD COLUMN IF NOT EXISTS location_accuracy_m REAL,
    ADD COLUMN IF NOT EXISTS photo_distance_m REAL,
    ADD COLUMN IF NOT EXISTS location_flag VARCHAR(30);
