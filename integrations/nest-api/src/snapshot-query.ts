/**
 * The SAME operator-scoped read model as apps/sms-gateway/postgres.mjs,
 * but queried through pg.Pool with a bound PostgreSQL parameter.
 * No on-chain RPC is used by this query or any SMS request.
 */
export const SNAPSHOT_QUERY = `
SELECT jsonb_build_object(
  'operatorId', c.operator_id,
  'blockNumber', c.last_scanned_block,
  'syncedAtEpochSeconds', floor(extract(epoch FROM c.last_synced_at))::bigint,
  'registrations', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'canonicalSenderId', r.canonical_sender_id,
      'organisationId', r.organisation_id,
      'status', r.status,
      'validUntilEpochSeconds', floor(extract(epoch FROM r.valid_until))::bigint,
      'authorisedAggregatorIds', COALESCE((
        SELECT jsonb_agg(a.aggregator_id ORDER BY a.aggregator_id)
        FROM operator_authorised_aggregators a
        WHERE a.operator_id = r.operator_id
          AND a.sender_id_key = r.sender_id_key
      ), '[]'::jsonb)
    ) ORDER BY r.canonical_sender_id)
    FROM operator_registry r WHERE r.operator_id = c.operator_id
  ), '[]'::jsonb),
  'clientGrants', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'canonicalSenderId', r.canonical_sender_id,
      'organisationId', g.organisation_id,
      'aggregatorId', g.aggregator_id,
      'clientAccountId', g.client_account_id::text,
      'active', true
    ) ORDER BY g.client_account_id, r.canonical_sender_id)
    FROM client_sender_grants g
    JOIN client_accounts account
      ON account.client_account_id = g.client_account_id
     AND account.aggregator_id = g.aggregator_id
     AND account.organisation_id = g.organisation_id
    JOIN operator_registry r
      ON r.sender_id_key = g.sender_id_key
     AND r.operator_id = c.operator_id
    WHERE g.active = true AND account.active = true
  ), '[]'::jsonb)
) AS snapshot
FROM operator_scan_cursors c
WHERE c.operator_id = $1
  AND c.last_scanned_block >= 0
  AND c.last_synced_at IS NOT NULL
`;

/**
 * Read-only operator view for the M3 interface. Only chain-derived registry
 * data and sync freshness: client accounts and their grants are off-chain
 * business data and are deliberately never selected here.
 */
export const PUBLIC_SNAPSHOT_QUERY = `
SELECT
  c.last_scanned_block AS block_number,
  floor(extract(epoch FROM c.last_synced_at))::bigint AS synced_at_epoch_seconds,
  (SELECT count(*) FROM operator_registry r WHERE r.operator_id = c.operator_id) AS registration_count,
  COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'canonicalSenderId', r.canonical_sender_id,
      'status', r.status,
      'validUntilEpochSeconds', floor(extract(epoch FROM r.valid_until))::bigint,
      'authorisedAggregators', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', a.aggregator_id, 'displayName', d.display_name)
          ORDER BY a.aggregator_id)
        FROM operator_authorised_aggregators a
        LEFT JOIN aggregator_directory d ON lower(d.aggregator_id) = lower(a.aggregator_id)
        WHERE a.operator_id = r.operator_id AND a.sender_id_key = r.sender_id_key
      ), '[]'::jsonb)
    ) ORDER BY r.canonical_sender_id)
    FROM (
      SELECT * FROM operator_registry WHERE operator_id = c.operator_id
      ORDER BY canonical_sender_id LIMIT $2
    ) r
  ), '[]'::jsonb) AS registrations
FROM operator_scan_cursors c
WHERE c.operator_id = $1
  AND c.last_scanned_block >= 0
  AND c.last_synced_at IS NOT NULL
`;
