ALTER TABLE documents ADD COLUMN use_custom_search_summary boolean NOT NULL DEFAULT false;

UPDATE documents SET use_custom_search_summary = true
WHERE NULLIF(BTRIM(description, E' \t\r\n'), '') IS NOT NULL
  AND NULLIF(BTRIM(abstract, E' \t\r\n'), '') IS NOT NULL
  AND BTRIM(description, E' \t\r\n') <> BTRIM(abstract, E' \t\r\n');

CREATE TABLE document_abstract_revisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id integer NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  previous_abstract text,
  revised_abstract text NOT NULL,
  previous_method text,
  previous_summary text,
  revised_summary text,
  reviewer_id varchar NOT NULL,
  reason text NOT NULL,
  revised_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX document_abstract_revisions_document_idx ON document_abstract_revisions (document_id, id DESC);

GRANT SELECT, INSERT ON document_abstract_revisions TO peas_app;
GRANT USAGE ON SEQUENCE document_abstract_revisions_id_seq TO peas_app;
