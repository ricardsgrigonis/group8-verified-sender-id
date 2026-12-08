BEGIN;

-- A verifier's on-chain change of which SMS companies (aggregators) may use an
-- active name. Like registration, the signed transaction is stored before it
-- is broadcast and cleared once its outcome is known, so a retry completes the
-- same change instead of signing a second one.
CREATE TABLE IF NOT EXISTS sender_aggregator_changes (
    change_id uuid PRIMARY KEY,
    application_id uuid NOT NULL REFERENCES sender_applications(application_id),
    aggregator_id text NOT NULL REFERENCES aggregator_directory(aggregator_id),
    authorised boolean NOT NULL,
    reason text NOT NULL CHECK (length(reason) >= 1),
    requested_by text NOT NULL CHECK (length(requested_by) BETWEEN 1 AND 80),
    signed_transaction text,
    transaction_hash text NOT NULL CHECK (transaction_hash ~ '^0x[0-9a-f]{64}$'),
    outcome text CHECK (outcome IN ('CONFIRMED', 'REVERTED', 'REPLACED')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    decided_at timestamptz,
    CONSTRAINT aggregator_change_pending_is_signed CHECK ((outcome IS NULL) = (signed_transaction IS NOT NULL)),
    CONSTRAINT aggregator_change_decided_has_time CHECK ((outcome IS NULL) = (decided_at IS NULL))
);

-- Registrations and these changes are signed with the same verifier key, so
-- only one unconfirmed change may exist at a time (registrations are checked
-- against it in the API, see sender_applications_registration_queue_idx).
CREATE UNIQUE INDEX IF NOT EXISTS sender_aggregator_changes_queue_idx
    ON sender_aggregator_changes ((true)) WHERE outcome IS NULL;

CREATE INDEX IF NOT EXISTS sender_aggregator_changes_app_idx
    ON sender_aggregator_changes (application_id, created_at);

COMMIT;
