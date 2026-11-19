BEGIN;

ALTER TABLE sender_applications ADD COLUMN IF NOT EXISTS signed_registration text
    CHECK (signed_registration IS NULL OR status = 'APPROVED_PENDING_CHAIN');
CREATE UNIQUE INDEX IF NOT EXISTS sender_applications_registration_queue_idx
    ON sender_applications ((true)) WHERE signed_registration IS NOT NULL;

CREATE TABLE IF NOT EXISTS sender_application_audit (
    sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    application_id uuid NOT NULL REFERENCES sender_applications(application_id),
    actor_id text NOT NULL,
    action text NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    record jsonb NOT NULL,
    details jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS sender_application_audit_app_idx
    ON sender_application_audit (application_id, sequence);

INSERT INTO protected_sender_names (canonical_sender_id, protection_reason)
VALUES ('csdd', 'Academic protected-name fixture'), ('swedbank', 'Academic protected-name fixture')
ON CONFLICT (canonical_sender_id) DO NOTHING;

COMMIT;
