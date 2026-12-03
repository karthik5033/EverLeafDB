-- ============================================================================
-- EverLeafDB: Store inspection photographs inside PostgreSQL
-- ============================================================================
-- The photo bytes live in image_blobs (BYTEA). inspection_images keeps its metadata,
-- embedding and a blob_id pointing at the bytes; its file_path becomes the URL the
-- app serves the blob from: /api/images/<blob_id>.
--
-- Identical photos are stored once (UNIQUE sha256), so the same specimen image
-- attached to many inspections costs one copy.

CREATE TABLE IF NOT EXISTS image_blobs (
    blob_id      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    content      BYTEA NOT NULL,
    mime_type    VARCHAR(30) NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
    byte_size    INT NOT NULL CHECK (byte_size BETWEEN 1 AND 10485760),
    sha256       CHAR(64) NOT NULL UNIQUE,
    uploaded_by  UUID REFERENCES users(user_id) ON DELETE SET NULL,
    created_at   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_blob_size_matches CHECK (octet_length(content) = byte_size)
);

-- JPEG/PNG/WebP are already compressed: keep the bytes out of line (TOAST) but skip
-- the pointless compression attempt.
ALTER TABLE image_blobs ALTER COLUMN content SET STORAGE EXTERNAL;

COMMENT ON TABLE image_blobs IS
    'Binary photo storage. Served by GET /api/images/<blob_id>; referenced by inspection_images.blob_id.';

ALTER TABLE inspection_images
    ADD COLUMN IF NOT EXISTS blob_id UUID REFERENCES image_blobs(blob_id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_inspection_images_blob ON inspection_images (blob_id);
