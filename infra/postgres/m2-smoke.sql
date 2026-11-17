-- Transactional, non-persistent M2 schema smoke with synthetic identities.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO sender_applications(application_id,organisation_id,applicant_principal_id,
 requested_sender_id,canonical_sender_id,name_assessment)
VALUES ('123e4567-e89b-42d3-a456-426614174000',
 '0x1111111111111111111111111111111111111111111111111111111111111111',
 'fixture-applicant','Example','example','AVAILABLE');

DO $$
DECLARE blocked BOOLEAN := false;
BEGIN
 BEGIN
  INSERT INTO sender_applications(application_id,organisation_id,applicant_principal_id,
   requested_sender_id,canonical_sender_id,name_assessment,status,mock_kyb_status,last_reviewer_id)
  VALUES ('123e4567-e89b-42d3-a456-426614174001',
   '0x1111111111111111111111111111111111111111111111111111111111111111',
   'fixture-applicant','Another','another','AVAILABLE','ACTIVE','VERIFIED','reviewer-a');
 EXCEPTION WHEN check_violation THEN blocked := true;
 END;
 IF NOT blocked THEN RAISE EXCEPTION 'ACTIVE without chain hash must fail'; END IF;
END $$;

INSERT INTO sender_applications(application_id,organisation_id,applicant_principal_id,
 requested_sender_id,canonical_sender_id,name_assessment,status,mock_kyb_status,last_reviewer_id)
VALUES ('123e4567-e89b-42d3-a456-426614174002',
 '0x1111111111111111111111111111111111111111111111111111111111111111',
 'fixture-applicant','Reserved','reserved','AVAILABLE','APPROVED_PENDING_CHAIN','VERIFIED','reviewer-a');

DO $$
DECLARE blocked BOOLEAN := false;
BEGIN
 BEGIN
  INSERT INTO sender_applications(application_id,organisation_id,applicant_principal_id,
   requested_sender_id,canonical_sender_id,name_assessment,status,mock_kyb_status,last_reviewer_id)
  VALUES ('123e4567-e89b-42d3-a456-426614174003',
   '0x2222222222222222222222222222222222222222222222222222222222222222',
   'fixture-applicant-b','RESERVED','reserved','AVAILABLE','APPROVED_PENDING_CHAIN','VERIFIED','reviewer-b');
 EXCEPTION WHEN unique_violation THEN blocked := true;
 END;
 IF NOT blocked THEN RAISE EXCEPTION 'Duplicate approval must fail'; END IF;
END $$;

INSERT INTO sender_application_appeals(appeal_id,application_id,explanation,original_reviewer_id)
VALUES ('123e4567-e89b-42d3-a456-426614174004',
 '123e4567-e89b-42d3-a456-426614174000','Synthetic appeal','reviewer-a');
DO $$
DECLARE blocked BOOLEAN := false;
BEGIN
 BEGIN
  UPDATE sender_application_appeals SET outcome='OVERTURNED',
   decided_by='reviewer-a',decided_at=NOW()
  WHERE appeal_id='123e4567-e89b-42d3-a456-426614174004';
 EXCEPTION WHEN check_violation THEN blocked := true;
 END;
 IF NOT blocked THEN RAISE EXCEPTION 'Self-reviewed appeal must fail'; END IF;
END $$;
ROLLBACK;
\echo 'PASS: M2 schema, active chain guard, duplicate pending guard, appeal reviewer separation'
