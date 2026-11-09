-- M1 live Besu registry projection. Safe to apply to an existing PostgreSQL 18
-- development volume. The RPC worker calls apply_operator_registry_scan once
-- per complete verified block range; function serialises each operator and
-- commits event logs, denormalised registry snapshot and cursor atomically.
BEGIN;

CREATE TABLE IF NOT EXISTS operator_sync_states (
  operator_id TEXT PRIMARY KEY REFERENCES operator_directory(operator_id),
  registrations_by_key JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(registrations_by_key) = 'object')
);

-- Reconstitute the exact pure-reducer state from one committed DB snapshot.
CREATE OR REPLACE FUNCTION get_operator_registry_sync_state(p_operator TEXT)
RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_build_object(
    'operatorId', c.operator_id,
    'chainId', c.chain_id,
    'registryAddress', lower(c.registry_address),
    'lastScannedBlock', c.last_scanned_block,
    'lastScannedBlockHash', c.last_scanned_block_hash,
    'syncedAtEpochSeconds',
      COALESCE(floor(extract(epoch FROM c.last_synced_at))::BIGINT, 0),
    'registrationsByKey', s.registrations_by_key
  )
  FROM operator_scan_cursors c
  JOIN operator_sync_states s USING (operator_id)
  WHERE c.operator_id = p_operator;
$$;

-- Only trusted internal synchronizers may call this function.
-- Its JSON payload is hex encoded by the invoking Node subprocess so that
-- neither event values nor identifiers are interpolated into SQL syntax.
CREATE OR REPLACE FUNCTION apply_operator_registry_scan(p_batch JSONB)
RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE
  v_operator TEXT := p_batch->>'operatorId';
  v_chain BIGINT := (p_batch->>'chainId')::BIGINT;
  v_contract TEXT := lower(p_batch->>'registryAddress');
  v_from BIGINT := (p_batch->>'fromBlock')::BIGINT;
  v_to BIGINT := (p_batch->>'toBlock')::BIGINT;
  v_prior TEXT := p_batch->>'previousBlockHash';
  v_tip TEXT := lower(p_batch->>'toBlockHash');
  v_epoch BIGINT := (p_batch->>'syncedAtEpochSeconds')::BIGINT;
  v_state JSONB := p_batch->'state';
  v_records JSONB := v_state->'registrationsByKey';
  v_events JSONB := p_batch->'events';
  v_cursor operator_scan_cursors%ROWTYPE;
BEGIN
  IF v_operator NOT IN ('LMT', 'Tele2', 'Bite')
    OR v_chain <= 0 OR v_from < 0 OR v_to < v_from
    OR v_epoch < 0 OR v_contract !~ '^0x[0-9a-f]{40}$'
    OR v_tip !~ '^0x[0-9a-f]{64}$'
    OR jsonb_typeof(v_records) IS DISTINCT FROM 'object'
    OR jsonb_typeof(v_events) IS DISTINCT FROM 'array'
    OR v_state.event->>'operatorId' IS DISTINCT FROM v_operator
    OR (v_state.event->>'chainId')::BIGINT IS DISTINCT FROM v_chain
    OR lower(v_state.event->>'registryAddress') IS DISTINCT FROM v_contract
    OR (v_state.event->>'lastScannedBlock')::BIGINT IS DISTINCT FROM v_to
    OR lower(v_state.event->>'lastScannedBlockHash') IS DISTINCT FROM v_tip
    OR (v_state.event->>'syncedAtEpochSeconds')::BIGINT IS DISTINCT FROM v_epoch
  THEN
    RAISE EXCEPTION 'Invalid trusted registry scan payload';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM operator_directory WHERE operator_id = v_operator) THEN
    RAISE EXCEPTION 'Unknown operator %', v_operator;
  END IF;

  -- This also permits first-time initialization in the same transaction.
  INSERT INTO operator_scan_cursors (
    operator_id, chain_id, registry_address
  ) VALUES (v_operator, v_chain, v_contract)
  ON CONFLICT (operator_id) DO NOTHING;

  INSERT INTO operator_sync_states (operator_id)
  VALUES (v_operator)
  ON CONFLICT (operator_id) DO NOTHING;

  -- Concurrent workers for the same operator are serialised here. A stale
  -- worker fails the cursor check instead of skipping/double-applying logs.
  SELECT * INTO STRICT v_cursor
  FROM operator_scan_cursors
  WHERE operator_id = v_operator FOR UPDATE;

  IF v_cursor.chain_id <> v_chain
     OR lower(v_cursor.registry_address) <> v_contract
     OR v_cursor.last_scanned_block + 1 <> v_from
     OR v_prior IS DISTINCT FROM v_cursor.last_scanned_block_hash
     OR (v_cursor.last_synced_at IS NOT NULL
         AND to_timestamp(v_epoch) < v_cursor.last_synced_at)
  THEN
    RAISE EXCEPTION 'Registry scan cursor/chain mismatch for %', v_operator;
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_events) AS e(event)
    WHERE (e.event->>'blockNumber')::BIGINT NOT BETWEEN v_from AND v_to
       OR (e.event->>'logIndex')::INTEGER < 0
       OR lower(e.event->>'blockHash') !~ '^0x[0-9a-f]{64}$'
       OR lower(e.event->>'senderIdKey') !~ '^0x[0-9a-f]{64}$'
       OR e.event->>'kind' NOT IN
          ('SenderRegistered', 'AggregatorAuthorizationUpdated', 'SenderRevoked')
  ) THEN
    RAISE EXCEPTION 'Invalid event payload or scanned block range';
  END IF;

  -- Historical audit logs, per operator; unique block/log positions.
  INSERT INTO operator_ingested_logs (
    operator_id, chain_id, registry_address, block_number, log_index,
    block_hash, event_kind, event_payload
  )
  SELECT v_operator, v_chain, v_contract,
    (e.event->>'blockNumber')::BIGINT, (e.event->>'logIndex')::INTEGER,
    lower(e.event->>'blockHash'), e.event->>'kind', e.event
  FROM jsonb_array_elements(v_events) AS e(event);

  -- Persist every registration in the pure reducer's resulting snapshot.
  -- Revoked sender names are never dropped or silently reassigned.
  INSERT INTO operator_registry (
    operator_id, sender_id_key, canonical_sender_id,
    organisation_id, status, valid_until
  )
  SELECT v_operator, lower(r.key),
    r.value.event->>'canonicalSenderId',
    r.value.event->>'organisationId',
    r.value.event->>'status',
    to_timestamp((r.value.event->>'validUntilEpochSeconds')::DOUBLE PRECISION)
  FROM jsonb_each(v_records) r
  ON CONFLICT (operator_id, sender_id_key)
  DO UPDATE SET
    canonical_sender_id = EXCLUDED.canonical_sender_id,
    organisation_id = EXCLUDED.organisation_id,
    status = EXCLUDED.status,
    valid_until = EXCLUDED.valid_until;

  -- Route-grant rows are a materialised view of this operator's chain state.
  -- The update is inside the same transaction; readers see either full old
  -- data or full new data, never a momentary loss of permissions.
  DELETE FROM operator_authorised_aggregators WHERE operator_id = v_operator;
  INSERT INTO operator_authorised_aggregators (
    operator_id, sender_id_key, aggregator_id
  )
  SELECT v_operator, lower(r.key), lower(a.aggregator_id)
  FROM jsonb_each(v_records) r
  CROSS JOIN LATERAL jsonb_array_elements_text(
    COALESCE(r.value->'authorisedAggregatorIds', '[]'::jsonb)
  ) a(aggregator_id);

  UPDATE operator_sync_states SET registrations_by_key = v_records
  WHERE operator_id = v_operator;

  -- Cursor LAST: each scan becomes visible atomically with its events + state.
  UPDATE operator_scan_cursors SET
    last_scanned_block = v_to,
    last_scanned_block_hash = v_tip,
    last_synced_at = to_timestamp(v_epoch)
  WHERE operator_id = v_operator;

  RETURN v_to;
END;
$$;

COMMIT;
