ALTER TABLE public.authors ADD COLUMN degree_program character varying(255);

-- Verify the author and work still match before copying a program into the profile.
-- The thesis readiness inventory and the public title page for the Postrano thesis
-- supply the programs for these cataloged works.
WITH verified_programs (document_id, author_id, degree_program) AS (
    VALUES
    ('8397cdc1-1838-4d04-b4ed-faac1970a9d4'::uuid, '0d1c3dab-5f98-4f32-bb9d-be4e475871b1'::uuid, 'Master of Arts in Nursing (MAN)'),
    ('bcdeb3c1-2101-45eb-97a4-7edcdf82f147'::uuid, '2a8bed4b-322f-4e5d-827a-888330f1e5c8'::uuid, 'Master in Business Administration (MBA)'),
    ('cd819227-625a-4e11-b0d5-0fbd38bdcd33'::uuid, '2fab30ce-63f9-4715-b7e0-0424fa377cc9'::uuid, 'Master of Arts in Education (MAED)'),
    ('bcd0073f-c1dd-4771-945f-d541ca39d72d'::uuid, '6bbf2ce6-c458-41c8-b89f-5cb91bf068b6'::uuid, 'Master of Arts in Education (MAED)'),
    ('13434240-6f7c-4f68-82c1-68098b8dd110'::uuid, '8852961b-1956-4ddf-8521-9350281ef45b'::uuid, 'Master of Arts in Religious Education (MARE)'),
    ('d6da1852-7872-4c18-9353-20ff788647d7'::uuid, '7c0ad611-7ba9-45fb-94e4-49825b54528a'::uuid, 'Master of Arts in Education (MAED)'),
    ('e0800318-9bf9-4141-b6f8-95148e7dc152'::uuid, 'd9313db6-6e12-463a-9382-bc364de7e840'::uuid, 'Master in Business Administration (MBA)'),
    ('e3e0cbac-582c-4443-b6b7-f806a3775622'::uuid, '0bd1a2b5-3eaa-404c-9ce7-b8bb8f549c79'::uuid, 'Master of Arts in Education (MAED)'),
    ('415450e2-43bd-439d-af66-158f959786ed'::uuid, 'c7927e9f-a0f2-4b85-9c53-16c5dac6f11b'::uuid, 'Master of Arts in Education (MAED)'),
    ('d3845bcd-68fc-401f-85c0-0b2de1f6ccda'::uuid, '33a58567-c2bc-488c-ab02-59ed20f985c5'::uuid, 'Master of Arts in Education (MAED)'),
    ('7da348cb-c37f-4181-8b2e-6c6c4487d999'::uuid, 'ce674127-59e3-42c4-9f5a-103fc7ae7050'::uuid, 'Master of Business Administration (MBA)'),
    ('437523bd-9821-4fde-a8f8-c7ff4094119b'::uuid, '03a9f2df-a8e3-4763-a575-9d8c7092ff38'::uuid, 'Master of Arts in Education (MAED)'),
    ('cb3326f3-9e0b-42b6-9ea2-7410915e7ce7'::uuid, '399f4b2d-9a32-4b61-b686-970b776c6d5e'::uuid, 'Master of Arts in Nursing (MAN)'),
    ('2d5e056e-c536-4419-a408-949ed88ca881'::uuid, '29847ace-74d0-46e1-b4f0-bef0c063b239'::uuid, 'Master of Arts in Education (MAED)'),
    ('0f0b2d92-b54e-47af-bd5c-d24e42a37c76'::uuid, '91ac0fcc-1537-40c7-a7b7-942bf50fb3a1'::uuid, 'Doctor of Education (Ed.D.)'),
    ('a99462f8-e91d-44b5-96b8-70c341562be5'::uuid, 'f99be3b0-c29a-4049-b0a6-b57eca8736bb'::uuid, 'Doctor of Education (Ed.D.)'),
    ('d6dd90cd-61e0-4a23-87f2-0d90ec99832b'::uuid, '4d73f5d5-9502-4d15-bcb8-c52514ab6ed1'::uuid, 'Doctor of Education (Ed.D.)'),
    ('4c6faf59-b8ea-4064-9772-9e2442a39920'::uuid, '5a8abe57-fcbe-4ee7-805d-481a7beafbf2'::uuid, 'Master of Arts in Education (MAED)'),
    ('f7939a3b-f1c2-4e25-be3d-34fb366b8142'::uuid, 'dd6d0045-1ac9-4575-a5b3-7ccd531c41cd'::uuid, 'Master of Arts in Education (MAED)'),
    ('229593f8-be06-45e3-9906-492a064cf14b'::uuid, 'c69d57d8-a784-4960-969d-caff406bc333'::uuid, 'Master of Arts in Education (MAED)'),
    ('f682afa8-6cf1-4747-b6e5-acb1c6e49c8a'::uuid, 'b1b6c328-cd12-499c-9ef4-60ea6165feff'::uuid, 'Master of Arts in Education (MAED)'),
    ('4eb6386e-5955-4fca-a877-768824b62480'::uuid, 'd0bff7d7-b577-45b7-a6e0-b19ce1cd9df2'::uuid, 'Master of Arts in Education (MAED)'),
    ('c85adc56-c7fc-4d30-9fa3-80fc70b37eb7'::uuid, 'ee9d45a6-b63d-47ba-bee8-a48fcc5ef03a'::uuid, 'Doctor of Education (Ed.D.)'),
    ('dfbdd3b3-0556-4ceb-85e8-5f587d6dff8a'::uuid, '6ed2fd42-fafb-42d3-b99a-919c76d76ed5'::uuid, 'Doctor of Education (Ed.D.)'),
    ('4b30970f-a717-4ed3-99ef-0f54d643e970'::uuid, 'ffefd3bb-0eda-4191-a875-2322c2c3ec5d'::uuid, 'Master of Arts in Education (MAED)'),
    ('ae1f38d5-5eae-48e9-bdf2-9d1fa3547d72'::uuid, 'd8542f6f-7f4e-47ce-b274-8602971ee18c'::uuid, 'Doctor of Education (Ed.D.)'),
    ('c6cb4988-d11c-4b5b-904c-12844c789e36'::uuid, 'ce1919f2-36f1-435a-9768-bb8553cd296e'::uuid, 'Master of Arts in Education (MAED)'),
    ('81d17e86-e69e-41d2-af97-4e0c37ed1a59'::uuid, '9f032c39-51b4-42cf-8657-077f10b910c0'::uuid, 'Master in Business Administration (MBA)'),
    ('39b8d74b-f85d-4f44-8c7f-95fc7f066d18'::uuid, 'f8b3bdee-3bc1-4830-bc7e-60ad31f58437'::uuid, 'Master of Arts in Nursing (MAN)'),
    ('2513285f-c4c7-420f-ac25-d9769725b435'::uuid, '2b21515a-d7dc-4fe4-9043-0e2f91387a48'::uuid, 'Master in Business Administration (MBA)')
)
UPDATE public.authors a
SET degree_program = verified.degree_program
FROM verified_programs verified
JOIN public.documents d ON d.public_id = verified.document_id
JOIN public.document_authors da ON da.document_id = d.id AND da.author_id = verified.author_id
WHERE a.id = verified.author_id
  AND NULLIF(BTRIM(a.degree_program), '') IS NULL
  AND d.document_type IN ('THESIS', 'DISSERTATION')
  AND d.compiled_parent_id IS NULL
  AND d.deleted_at IS NULL AND d.is_public AND d.review_status = 'approved';
