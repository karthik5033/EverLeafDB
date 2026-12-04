-- ============================================================================
-- 25. Record which model produced each image embedding
-- ============================================================================
-- Vectors from different models live in different spaces and must not be compared.
-- image_embedding is now produced by gemini-embedding-2 (512 dims, multimodal, so
-- symptom text can be matched against photos). Older heuristic vectors have a NULL
-- model and are re-embedded by frontend/scripts/embed-inspection-images.mjs.

ALTER TABLE inspection_images
    ADD COLUMN IF NOT EXISTS embedding_model VARCHAR(60);

COMMENT ON COLUMN inspection_images.embedding_model IS
    'Model that produced image_embedding (e.g. gemini-embedding-2); NULL = legacy/unknown.';
