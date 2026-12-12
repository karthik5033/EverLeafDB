-- ============================================================================
-- EVERLEAFDB: Migration 35 - screen photos that show no tree
-- shows_tree is set by scripts/db/screen-photos.mjs (Gemini Vision). FALSE photos
-- (e.g. a pest on a fence) are kept but left out of the Similarity gallery and
-- precedent search; NULL means not screened yet and is treated as a tree photo.
-- ============================================================================
ALTER TABLE image_blobs ADD COLUMN IF NOT EXISTS shows_tree BOOLEAN;
ALTER TABLE image_blobs ADD COLUMN IF NOT EXISTS screen_note TEXT;
-- Tree part the photo mainly shows, so stock photos can become inspection photos with a real organ label.
ALTER TABLE image_blobs ADD COLUMN IF NOT EXISTS depicted_part organ_body_part;
