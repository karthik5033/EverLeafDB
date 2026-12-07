-- ============================================================================
-- 26. Image provenance
-- ============================================================================
-- Every seeded photo records what it depicts and where it came from, so a picture
-- can never silently stand in for the wrong species or disease. Uploaded photos
-- leave these NULL (uploaded_by identifies them instead).

ALTER TABLE image_blobs
    ADD COLUMN IF NOT EXISTS depicts     VARCHAR(160),
    ADD COLUMN IF NOT EXISTS title       VARCHAR(255),
    ADD COLUMN IF NOT EXISTS source_url  VARCHAR(512),
    ADD COLUMN IF NOT EXISTS author      VARCHAR(255),
    ADD COLUMN IF NOT EXISTS license     VARCHAR(80),
    ADD COLUMN IF NOT EXISTS license_url VARCHAR(512);

COMMENT ON COLUMN image_blobs.depicts IS
    'Scientific species name or disease name the photo shows (seeded photos only).';

-- The reference gallery now covers diseases as well as species: exactly one of the two.
ALTER TABLE reference_images ALTER COLUMN species_id DROP NOT NULL;
ALTER TABLE reference_images
    ADD COLUMN IF NOT EXISTS disease_id INT REFERENCES diseases(disease_id) ON DELETE CASCADE;
ALTER TABLE reference_images DROP CONSTRAINT IF EXISTS chk_reference_subject;
ALTER TABLE reference_images
    ADD CONSTRAINT chk_reference_subject CHECK ((species_id IS NULL) <> (disease_id IS NULL));
CREATE INDEX IF NOT EXISTS idx_reference_images_disease ON reference_images (disease_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reference_images_disease_primary
    ON reference_images (disease_id) WHERE is_primary;
