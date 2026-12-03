-- ============================================================================
-- EverLeafDB: Allow inspection photos to be stored before their embedding exists
-- ============================================================================
-- A field photo is saved the moment it is uploaded, but its 512-d CLIP vector is
-- produced later by the embedding worker. Until then image_embedding is NULL
-- ("embedding pending"). Everything downstream already handles this:
--   * trg_inspection_images_risk_detection returns early when NEW.image_embedding IS NULL
--   * the hybrid query functions (sql/08-11, 14) filter on image_embedding IS NOT NULL
--   * chk_vector_dim passes for NULL (a CHECK on NULL is not a violation)
-- When the worker writes the vector, re-run risk detection for that image.

ALTER TABLE inspection_images ALTER COLUMN image_embedding DROP NOT NULL;

COMMENT ON COLUMN inspection_images.image_embedding IS
    '512-d L2-normalized CLIP ViT-B/32 embedding. NULL = photo stored, embedding pending.';

-- Lets the embedding worker find its backlog without scanning the table.
CREATE INDEX IF NOT EXISTS idx_inspection_images_embedding_pending
    ON inspection_images (captured_at)
    WHERE image_embedding IS NULL;
