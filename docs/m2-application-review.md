# M2 application review and appeals — foundation

**Status: first M2 slice, not milestone acceptance.** The independently tested
business module has no network, credentials, database writes or chain side
effects. It covers contract-compatible Sender ID normalization, duplicates,
protected/nearby brand names, mock KYB, reviewer decisions and appeals.

## Trust boundaries

- The future HTTP adapter must authenticate applicant and reviewer identities;
  a request-supplied principal or ownership claim is never authoritative.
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

On an **existing** healthy PostgreSQL 18 development volume, apply only the
new additive migration without resetting or deleting local chain/DB state:

```bash
docker compose --env-file .env.db -f compose.yaml -f compose.postgres.yaml --profile db run --rm db-migrate-m2
docker compose --env-file .env.db -f compose.yaml -f compose.postgres.yaml --profile db run --rm db-m2-smoke
```

On a fresh volume, the directory mounted by `compose.postgres.yaml` includes
migration `003_applications.sql`. The schema smoke only uses synthetic IDs
and rolls its transaction back. Never run `docker compose down -v` as a
migration step. CI separately tests a clean M1 baseline, migration reapply
and negative schema constraints.

## Remaining M2 scope

1. Authenticated NestJS API and parameterized PostgreSQL transactions for
   applicant submission, mock KYB, protected-name review and rejection.
2. Audited appeal API with a different reviewer; no silent registration.
3. Signed verifier-only contract integration, receipt verification,
   conflict/race recovery and negative end-to-end tests.
4. Complete Docker/CI acceptance and business documentation before any
   reviewed milestone merge into `main`.
