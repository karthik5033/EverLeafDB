-- HNSW photo look-alike search, ready for pgAdmin's Query Tool (F5 runs the whole script).
-- Change the disease name to start from a different photo. Put EXPLAIN before WITH to see the HNSW index scan.
BEGIN;
SET LOCAL hnsw.ef_search = 100;
SET LOCAL hnsw.iterative_scan = relaxed_order;
SET LOCAL enable_seqscan = off;
SET LOCAL enable_sort = off;

WITH query_photo AS MATERIALIZED (
  SELECT ii.image_embedding AS v, ii.blob_id
  FROM inspection_images ii
  JOIN diagnoses d ON d.inspection_id = ii.inspection_id
  JOIN diseases dz ON dz.disease_id = d.disease_id
  WHERE dz.name = 'Powdery Mildew' AND ii.image_embedding IS NOT NULL
  LIMIT 1
),
knn AS MATERIALIZED (
  SELECT ii.blob_id, ii.inspection_id, ii.body_part,
         ii.image_embedding <=> (SELECT v FROM query_photo) AS dist
  FROM inspection_images ii
  WHERE ii.embedding_model = 'gemini-embedding-2'
    AND ii.blob_id <> (SELECT blob_id FROM query_photo)
  ORDER BY ii.image_embedding <=> (SELECT v FROM query_photo)
  LIMIT 10
)
SELECT t.tag_number, s.common_name AS species, w.name AS ward, k.body_part,
       round((1 - k.dist)::numeric, 3) AS similarity,
       dz.name AS diagnosis,
       round(ST_Y(t.location_geom)::numeric, 5) AS lat,
       round(ST_X(t.location_geom)::numeric, 5) AS lng
FROM knn k
JOIN inspections i ON i.inspection_id = k.inspection_id
JOIN trees t ON t.tree_id = i.tree_id
JOIN species s ON s.species_id = t.species_id
JOIN wards w ON w.ward_id = t.ward_id
LEFT JOIN diagnoses d ON d.inspection_id = i.inspection_id
LEFT JOIN diseases dz ON dz.disease_id = d.disease_id
ORDER BY k.dist;

COMMIT;
