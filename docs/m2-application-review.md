# M2 application review and appeals — foundation

The independently tested M2 business module is a pure state machine. The
NestJS adapter handles credentials, database writes and chain registration. It covers contract-compatible Sender ID normalization, duplicates,
protected/nearby brand names, mock KYB, reviewer decisions and appeals.

## Trust boundaries

- The HTTP adapter authenticates applicants and reviewers with separately
  issued synthetic credentials. Organisation identity comes from the authenticated principal.
- Protected-brand and similarity matching only flag candidates for human
  review. They do not prove legal brand ownership or rights.
- Approval creates `APPROVED_PENDING_CHAIN`, **not** ACTIVE. A trusted
  chain adapter must validate chain ID, contract address, transaction receipt,
  `SenderRegistered` event, organisation and canonical key before activation.
- The on-chain contract remains the final guarantee against a duplicate
  registration. Concurrency and stale operator snapshots must be handled.
- This is academic **mock KYB**. No real identity documents, credentials
  or SMS contents are accepted or stored by this slice.
- M1 Besu synchronization and SMS admission are untouched.

## Tests

From the application root after installing the existing frozen dependencies:

```bash
node --experimental-strip-types --test packages/application-review/test/*.test.mts
pnpm --dir packages/contracts exec tsc --project ../../packages/application-review/tsconfig.json
```

To test the **foundation schema in isolation** on a healthy PostgreSQL 18 lab, apply migration 003 and run its SQL smoke. The running NestJS API requires both migrations 003 and 004, applied together by `db-migrate-review` during M2 setup.

```bash
docker compose --env-file .env.db -f compose.yaml -f compose.postgres.yaml --profile db run --rm db-migrate-m2
docker compose --env-file .env.db -f compose.yaml -f compose.postgres.yaml --profile db run --rm db-m2-smoke
```

On a fresh volume, PostgreSQL runs the SQL files in the mounted migrations directory in order. The schema smoke only uses synthetic IDs
and rolls its transaction back. Never run `docker compose down -v` as a
migration step. CI separately tests a clean M1 baseline, migration reapply
and negative schema constraints.

## API and end-to-end acceptance

The authenticated NestJS workflow uses this schema for applications, decisions
and appeals. Migration 004 adds durable registration preparation, audit history
and the synthetic protected-name catalogue. See the
[M2 acceptance and business guide](m2-acceptance-and-business-guide.md) for API
usage and the full PostgreSQL and Besu smoke test.
