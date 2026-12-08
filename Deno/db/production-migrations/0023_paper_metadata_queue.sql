CREATE INDEX upload_review_metadata_queue ON upload_review_jobs (created_at, id)
WHERE state = 'ready' AND document_id IS NULL
  AND result->'metadataExtraction'->>'status' IN ('queued', 'processing');
