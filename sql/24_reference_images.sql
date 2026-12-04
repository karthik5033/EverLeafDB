-- ============================================================================
-- 24. Species reference photo gallery
-- ============================================================================
-- Curated botanical reference photos. The bytes live in image_blobs (sql/23);
-- this table links each photo to its species and keeps the attribution that
-- Creative Commons licences require (source page, author, licence).
-- Populated by frontend/scripts/seed-reference-images.mjs (Wikimedia Commons).

CREATE TABLE IF NOT EXISTS reference_images (
    blob_id      UUID PRIMARY KEY REFERENCES image_blobs(blob_id) ON DELETE CASCADE,
    species_id   INT NOT NULL REFERENCES species(species_id) ON DELETE CASCADE,
    title        VARCHAR(255) NOT NULL,
    source_url   VARCHAR(512) NOT NULL UNIQUE,
    author       VARCHAR(255),
    license      VARCHAR(80) NOT NULL,
    license_url  VARCHAR(512),
    is_primary   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_reference_images_species ON reference_images (species_id);

-- At most one primary (cover) photo per species.
CREATE UNIQUE INDEX IF NOT EXISTS idx_reference_images_primary
    ON reference_images (species_id) WHERE is_primary;

COMMENT ON TABLE reference_images IS
    'Species reference photos (bytes in image_blobs) with Creative Commons attribution.';
