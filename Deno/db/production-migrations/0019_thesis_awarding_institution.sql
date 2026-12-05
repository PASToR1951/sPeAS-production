ALTER TABLE public.documents ADD COLUMN awarding_institution text;

-- Verified on page 2 of Jane A. Chan's cataloged thesis (readiness inventory R050).
UPDATE public.documents
SET awarding_institution = 'St. Paul University Dumaguete',
    original_program = COALESCE(NULLIF(BTRIM(original_program), ''), 'Master of Arts in Nursing')
WHERE public_id = '8397cdc1-1838-4d04-b4ed-faac1970a9d4'
  AND document_type = 'THESIS';
