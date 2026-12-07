-- ============================================================================
-- 28. Reference gallery joins the similarity search
-- ============================================================================
-- Wikimedia Commons reference photos (sql/24, sql/26) are labelled by what they show: a species
-- (healthy) or a disease. Embedding them with the same model as inspection photos lets the
-- Similarity Lab compare a query with ~10x more real examples than the field inspections alone.

ALTER TABLE reference_images ADD COLUMN IF NOT EXISTS image_embedding vector(512);
ALTER TABLE reference_images ADD COLUMN IF NOT EXISTS embedding_model VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_reference_images_embedding_hnsw
    ON reference_images USING hnsw (image_embedding vector_cosine_ops);

COMMENT ON COLUMN reference_images.image_embedding IS
    'gemini-embedding-2 photo embedding (512 dims, L2-normalised), same space as inspection_images.image_embedding.';
