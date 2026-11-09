-- M1 development schema. Applied only when a fresh PostgreSQL data volume is initialized.
-- Keep the event projection and its scan cursor in a single DB transaction.
BEGIN;

CREATE TABLE operator_directory (
  operator_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  CONSTRAINT operator_id_nonempty CHECK (length(operator_id) BETWEEN 1 AND 64)
);

INSERT INTO operator_directory (operator_id, display_name) VALUES
  ('LMT', 'LMT (simulated)'),
  ('Tele2', 'Tele2 (simulated)'),
  ('Bite', 'Bite (simulated)');

CREATE TABLE operator_scan_cursors (
  operator_id TEXT PRIMARY KEY REFERENCES operator_directory(operator_id),
  chain_id BIGINT NOT NULL CHECK (chain_id > 0),
  registry_address TEXT NOT NULL
    CHECK (registry_address ~ '^0x[0-9a-fA-F]{40}$'),
  last_scanned_block BIGINT NOT NULL DEFAULT -1
    CHECK (last_scanned_block >= -1),
  last_scanned_block_hash TEXT
    CHECK (last_scanned_block_hash IS NULL OR last_scanned_block_hash ~ '^0x[0-9a-fA-F]{64}$'),
  last_synced_at TIMESTAMPTZ,
  CONSTRAINT scan_checkpoint_consistent CHECK (
    (last_scanned_block = -1 AND last_scanned_block_hash IS NULL AND last_synced_at IS NULL)
    OR
    (last_scanned_block >= 0 AND last_scanned_block_hash IS NOT NULL AND last_synced_at IS NOT NULL)
  )
);

-- Each operator has an independent projection, not one implicitly global cache.
CREATE TABLE operator_registry (
  operator_id TEXT NOT NULL REFERENCES operator_directory(operator_id),
  sender_id_key TEXT NOT NULL
    CHECK (sender_id_key ~ '^0x[0-9a-fA-F]{64}$'),
  canonical_sender_id TEXT NOT NULL
    CHECK (
      length(canonical_sender_id) BETWEEN 3 AND 11
      AND canonical_sender_id ~ '^[a-z0-9][a-z0-9 -]*[a-z0-9]$'
      AND canonical_sender_id ~ '[a-z]'
    ),
  organisation_id TEXT NOT NULL
    CHECK (organisation_id ~ '^0x[0-9a-fA-F]{64}$'),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'REVOKED')),
  valid_until TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (operator_id, sender_id_key),
  UNIQUE (operator_id, canonical_sender_id)
);

CREATE TABLE operator_authorised_aggregators (
  operator_id TEXT NOT NULL,
  sender_id_key TEXT NOT NULL,
  aggregator_id TEXT NOT NULL
    CHECK (aggregator_id ~ '^0x[0-9a-fA-F]{64}$'),
  PRIMARY KEY (operator_id, sender_id_key, aggregator_id),
  FOREIGN KEY (operator_id, sender_id_key)
    REFERENCES operator_registry(operator_id, sender_id_key)
    ON DELETE CASCADE
);

-- Event logs are stored per operator; they are not SMS payloads.
CREATE TABLE operator_ingested_logs (
  operator_id TEXT NOT NULL REFERENCES operator_directory(operator_id),
  chain_id BIGINT NOT NULL CHECK (chain_id > 0),
  registry_address TEXT NOT NULL
    CHECK (registry_address ~ '^0x[0-9a-fA-F]{40}$'),
  block_number BIGINT NOT NULL CHECK (block_number >= 0),
  log_index INTEGER NOT NULL CHECK (log_index >= 0),
  block_hash TEXT NOT NULL
    CHECK (block_hash ~ '^0x[0-9a-fA-F]{64}$'),
  event_kind TEXT NOT NULL
    CHECK (event_kind IN ('SenderRegistered','AggregatorAuthorizationUpdated','SenderRevoked')),
  event_payload JSONB NOT NULL CHECK (jsonb_typeof(event_payload) = 'object'),
  PRIMARY KEY (operator_id, block_number, log_index)
);

-- Off-chain account authorization. No passwords, tokens or personal KYB evidence
-- are stored in these tables. API-side authentication will be implemented later.
CREATE TABLE aggregator_directory (
  aggregator_id TEXT PRIMARY KEY
    CHECK (aggregator_id ~ '^0x[0-9a-fA-F]{64}$'),
  display_name TEXT NOT NULL
);

CREATE TABLE client_accounts (
  client_account_id UUID PRIMARY KEY,
  aggregator_id TEXT NOT NULL REFERENCES aggregator_directory(aggregator_id),
  organisation_id TEXT NOT NULL
    CHECK (organisation_id ~ '^0x[0-9a-fA-F]{64}$'),
  active BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (client_account_id, aggregator_id, organisation_id)
);

CREATE TABLE client_sender_grants (
  client_account_id UUID NOT NULL,
  aggregator_id TEXT NOT NULL,
  organisation_id TEXT NOT NULL,
  sender_id_key TEXT NOT NULL
    CHECK (sender_id_key ~ '^0x[0-9a-fA-F]{64}$'),
  active BOOLEAN NOT NULL DEFAULT false,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (client_account_id, sender_id_key),
  FOREIGN KEY (client_account_id, aggregator_id, organisation_id)
    REFERENCES client_accounts(client_account_id, aggregator_id, organisation_id)
    ON DELETE CASCADE
);

CREATE INDEX client_sender_grants_active_idx
  ON client_sender_grants (sender_id_key, aggregator_id) WHERE active;

COMMIT;
