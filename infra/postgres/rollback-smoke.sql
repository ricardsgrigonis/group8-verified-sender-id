-- M1 fault-injection acceptance: assert event/registry/cursor atomic rollback.
-- Part of the sandbox's "sync-checks" tool (compose.sandbox.yaml).
-- Safe on an existing live dev database: DO statement holds only an LMT cursor
-- lock, deliberately causes a constraint violation AFTER audit-log insert,
-- catches it, and proves neither cursor nor log nor registry was modified.
\set ON_ERROR_STOP on

DO $test$
DECLARE
  before_state JSONB;
  after_state JSONB;
  invalid_state JSONB;
  payload JSONB;
  initial_block BIGINT;
  next_block BIGINT;
  test_hash TEXT := '0x' || repeat('a', 64);
  test_key TEXT := '0x' || repeat('f', 64);
  test_org TEXT := '0x' || repeat('e', 64);
  captured_constraint_failure BOOLEAN := false;
  failed_table TEXT;
  failed_constraint TEXT;
BEGIN
  -- A separate worker may be running. Lock THIS operator first to construct
  -- the simulated next scan against its current stable cursor.
  PERFORM 1 FROM operator_scan_cursors
    WHERE operator_id = 'LMT' FOR UPDATE;
  before_state := get_operator_registry_sync_state('LMT');
  IF before_state IS NULL THEN
    RAISE EXCEPTION 'No LMT projection exists yet; let the sync workers catch up first';
  END IF;
  initial_block := (before_state->>'lastScannedBlock')::BIGINT;
  IF initial_block < 0 THEN
    RAISE EXCEPTION 'LMT snapshot must have a committed block before rollback smoke';
  END IF;
  next_block := initial_block + 1;

  IF (before_state->'registrationsByKey') ? test_key OR EXISTS (
    SELECT 1 FROM operator_ingested_logs
    WHERE operator_id = 'LMT' AND event_payload->>'senderIdKey' = test_key
  ) THEN
    RAISE EXCEPTION 'Reserved rollback-smoke identity already exists; aborting';
  END IF;

  invalid_state := jsonb_set(
    before_state,
    '{registrationsByKey}',
    (before_state->'registrationsByKey') || jsonb_build_object(
      test_key, jsonb_build_object(
        'canonicalSenderId', 'failtest',
        'organisationId', test_org,
        'status', 'INVALID', -- intentional SQL CHECK constraint failure
        'validUntilEpochSeconds', 1900000000,
        'authorisedAggregatorIds', jsonb_build_array()
      )
    )
  );
  invalid_state := jsonb_set(invalid_state, '{lastScannedBlock}', to_jsonb(next_block));
  invalid_state := jsonb_set(invalid_state, '{lastScannedBlockHash}', to_jsonb(test_hash));
  invalid_state := jsonb_set(invalid_state, '{syncedAtEpochSeconds}', to_jsonb(
    greatest((before_state->>'syncedAtEpochSeconds')::BIGINT,
      floor(extract(epoch FROM CURRENT_TIMESTAMP))::BIGINT)
  ));

  payload := jsonb_build_object(
    'operatorId', 'LMT',
    'chainId', before_state->'chainId',
    'registryAddress', before_state->>'registryAddress',
    'fromBlock', next_block,
    'toBlock', next_block,
    'previousBlockHash', before_state->>'lastScannedBlockHash',
    'toBlockHash', test_hash,
    'syncedAtEpochSeconds', invalid_state->'syncedAtEpochSeconds',
    'events', jsonb_build_array(jsonb_build_object(
      'kind', 'SenderRegistered',
      'blockNumber', next_block, 'logIndex', 0,
      'blockHash', test_hash, 'senderIdKey', test_key,
      'canonicalSenderId', 'failtest',
      'organisationId', test_org,
      'validUntilEpochSeconds', 1900000000
    )),
    'state', invalid_state
  );

  BEGIN
    -- This inserts a fake audit log, then fails on the invalid registration
    -- status. The exception block rolls back the entire nested transaction.
    PERFORM apply_operator_registry_scan(payload);
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS failed_table = TABLE_NAME,
      failed_constraint = CONSTRAINT_NAME;
    -- A failure in an earlier log INSERT would not prove atomic rollback
    -- after writing an audit event; require the LATER registry status check.
    IF failed_table IS DISTINCT FROM 'operator_registry'
       OR failed_constraint NOT LIKE '%status%' THEN
      RAISE EXCEPTION 'Wrong fault injection: %.%', failed_table, failed_constraint;
    END IF;
    captured_constraint_failure := true;
  END;

  IF NOT captured_constraint_failure THEN
    RAISE EXCEPTION 'Expected registry status CHECK violation did not occur';
  END IF;
  after_state := get_operator_registry_sync_state('LMT');
  IF after_state IS DISTINCT FROM before_state THEN
    RAISE EXCEPTION 'Atomicity failure: cursor or snapshot changed on rejected batch';
  END IF;
  IF EXISTS (
    SELECT 1 FROM operator_ingested_logs
    WHERE operator_id = 'LMT' AND event_payload->>'senderIdKey' = test_key
  ) OR EXISTS (
    SELECT 1 FROM operator_registry
    WHERE operator_id = 'LMT' AND sender_id_key = test_key
  ) THEN
    RAISE EXCEPTION 'Atomicity failure: rejected batch left audit or registry rows';
  END IF;
  RAISE NOTICE 'PASS: PostgreSQL rejected invalid registry update; audit rows, projection and cursor rolled back atomically (LMT block % unchanged)', initial_block;
END;
$test$;
