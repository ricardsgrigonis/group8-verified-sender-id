-- Non-destructive PostgreSQL M1 schema smoke test. All sample data is rolled back.
\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
  IF (SELECT count(*) FROM operator_directory) < 3 THEN
    RAISE EXCEPTION 'Expected three simulated mobile operators';
  END IF;
END
$$;

INSERT INTO operator_scan_cursors (
  operator_id, chain_id, registry_address,
  last_scanned_block, last_scanned_block_hash, last_synced_at
) VALUES (
  'LMT', 13378, '0xcccccccccccccccccccccccccccccccccccccccc',
  2, '0x2222222222222222222222222222222222222222222222222222222222222222', CURRENT_TIMESTAMP
);

INSERT INTO operator_registry (
  operator_id, sender_id_key, canonical_sender_id,
  organisation_id, status, valid_until
) VALUES (
  'LMT', '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  'csdd', '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  'ACTIVE', CURRENT_TIMESTAMP + INTERVAL '1 day'
);

INSERT INTO operator_authorised_aggregators (operator_id, sender_id_key, aggregator_id)
VALUES (
  'LMT',
  '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  '0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'
);

INSERT INTO operator_ingested_logs (
  operator_id, chain_id, registry_address, block_number, log_index,
  block_hash, event_kind, event_payload
) VALUES (
  'LMT', 13378, '0xcccccccccccccccccccccccccccccccccccccccc',
  2, 0, '0x2222222222222222222222222222222222222222222222222222222222222222',
  'AggregatorAuthorizationUpdated',
  '{"senderIdKey":"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","authorised":true}'::jsonb
);

INSERT INTO aggregator_directory (aggregator_id, display_name)
VALUES ('0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd', 'Aggregator A (simulated)');

INSERT INTO client_accounts (client_account_id, aggregator_id, organisation_id, active)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  '0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
  '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  true
);

INSERT INTO client_sender_grants (
  client_account_id, aggregator_id, organisation_id, sender_id_key, active
) VALUES (
  '00000000-0000-0000-0000-000000000001',
  '0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
  '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  true
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM operator_registry r
    JOIN operator_authorised_aggregators a
      ON r.operator_id = a.operator_id AND r.sender_id_key = a.sender_id_key
    JOIN client_sender_grants g
      ON g.sender_id_key = r.sender_id_key
     AND g.aggregator_id = a.aggregator_id
     AND g.organisation_id = r.organisation_id
    JOIN client_accounts c
      ON c.client_account_id = g.client_account_id
     AND c.aggregator_id = g.aggregator_id
     AND c.organisation_id = g.organisation_id
    WHERE r.operator_id = 'LMT' AND r.canonical_sender_id = 'csdd'
      AND r.status = 'ACTIVE' AND r.valid_until > CURRENT_TIMESTAMP
      AND g.active AND c.active
  ) THEN
    RAISE EXCEPTION 'Expected authorised operator/route/client data model join';
  END IF;

  IF (SELECT count(*) FROM operator_ingested_logs WHERE operator_id = 'LMT') <> 1 THEN
    RAISE EXCEPTION 'Expected one local chain event entry';
  END IF;
END
$$;

ROLLBACK;
SELECT 'PASS: PostgreSQL M1 schema and off-chain client grant relationships' AS smoke_result;
