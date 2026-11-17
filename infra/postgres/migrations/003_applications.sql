-- M2 additive, non-destructive application/review/appeal data model.
-- Mock KYB references only: never store personal documents or secrets here.
BEGIN;

CREATE TABLE IF NOT EXISTS protected_sender_names (
 canonical_sender_id TEXT PRIMARY KEY
  CHECK (canonical_sender_id = lower(canonical_sender_id)
   AND length(canonical_sender_id) BETWEEN 3 AND 11
   AND canonical_sender_id ~ '^[a-z0-9][a-z0-9 -]*[a-z0-9]$'
   AND canonical_sender_id ~ '[a-z]'),
 protection_reason TEXT NOT NULL CHECK (length(btrim(protection_reason)) BETWEEN 1 AND 500),
 created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sender_applications (
 application_id UUID PRIMARY KEY,
 organisation_id TEXT NOT NULL CHECK (
  organisation_id ~ '^0x[0-9a-f]{64}$'
  AND organisation_id <> ('0x' || repeat('0',64))),
 applicant_principal_id TEXT NOT NULL CHECK (length(applicant_principal_id) BETWEEN 1 AND 80),
 requested_sender_id TEXT NOT NULL CHECK (length(requested_sender_id) BETWEEN 3 AND 11),
 canonical_sender_id TEXT NOT NULL CHECK (
  canonical_sender_id = lower(canonical_sender_id)
  AND length(canonical_sender_id) BETWEEN 3 AND 11
  AND canonical_sender_id ~ '^[a-z0-9][a-z0-9 -]*[a-z0-9]$'
  AND canonical_sender_id ~ '[a-z]'),
 name_assessment TEXT NOT NULL CHECK (name_assessment IN ('AVAILABLE','REVIEW_REQUIRED','RESERVED')),
 risk_codes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]
   CHECK (risk_codes <@ ARRAY['PROTECTED_NAME','LOOKALIKE','BRAND_VARIANT','ALREADY_REGISTERED']::TEXT[]),
 mock_kyb_status TEXT NOT NULL DEFAULT 'PENDING'
   CHECK (mock_kyb_status IN ('PENDING','VERIFIED','FAILED')),
 mock_kyb_evidence_ref TEXT CHECK (
  mock_kyb_evidence_ref IS NULL OR length(mock_kyb_evidence_ref) BETWEEN 1 AND 500),
 status TEXT NOT NULL DEFAULT 'SUBMITTED'
   CHECK (status IN ('SUBMITTED','UNDER_REVIEW','REJECTED','APPEALED','APPROVED_PENDING_CHAIN','ACTIVE')),
 last_reviewer_id TEXT,
 decision_reason TEXT,
 chain_tx_hash TEXT CHECK (chain_tx_hash IS NULL OR chain_tx_hash ~ '^0x[0-9a-f]{64}$'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT approved_requires_mock_kyb CHECK (
  status NOT IN ('APPROVED_PENDING_CHAIN','ACTIVE') OR
  (mock_kyb_status = 'VERIFIED' AND last_reviewer_id IS NOT NULL)),
 CONSTRAINT active_requires_chain_hash CHECK (status <> 'ACTIVE' OR chain_tx_hash IS NOT NULL),
 CONSTRAINT unconfirmed_has_no_hash CHECK (status = 'ACTIVE' OR chain_tx_hash IS NULL)
);

-- PostgreSQL prevents competing pending approvals; on-chain uniqueness is final.
CREATE UNIQUE INDEX IF NOT EXISTS sender_application_approved_name_idx
 ON sender_applications(canonical_sender_id)
 WHERE status IN ('APPROVED_PENDING_CHAIN','ACTIVE');
CREATE INDEX IF NOT EXISTS sender_application_review_queue_idx
 ON sender_applications(status,created_at)
 WHERE status IN ('SUBMITTED','UNDER_REVIEW','APPEALED');

CREATE TABLE IF NOT EXISTS sender_application_reviews (
 review_id UUID PRIMARY KEY,
 application_id UUID NOT NULL REFERENCES sender_applications(application_id),
 reviewer_principal_id TEXT NOT NULL CHECK (length(reviewer_principal_id) BETWEEN 1 AND 80),
 decision TEXT NOT NULL CHECK (decision IN ('APPROVE','REJECT')),
 decision_reason TEXT NOT NULL CHECK (length(btrim(decision_reason)) BETWEEN 1 AND 500),
 rights_evidence_reviewed BOOLEAN NOT NULL DEFAULT false,
 created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sender_application_appeals (
 appeal_id UUID PRIMARY KEY,
 application_id UUID NOT NULL UNIQUE REFERENCES sender_applications(application_id),
 explanation TEXT NOT NULL CHECK (length(btrim(explanation)) BETWEEN 1 AND 500),
 original_reviewer_id TEXT NOT NULL,
 decided_by TEXT,
 outcome TEXT NOT NULL DEFAULT 'OPEN' CHECK (outcome IN ('OPEN','UPHELD','OVERTURNED')),
 decided_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT independent_appeal_reviewer CHECK (decided_by IS NULL OR decided_by <> original_reviewer_id),
 CONSTRAINT appeal_decision_consistent CHECK (
  (outcome = 'OPEN' AND decided_by IS NULL AND decided_at IS NULL)
  OR (outcome <> 'OPEN' AND decided_by IS NOT NULL AND decided_at IS NOT NULL))
);
COMMIT;
