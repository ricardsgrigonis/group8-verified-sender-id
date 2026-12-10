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

The sandbox applies every migration when it starts, through its `db-migrate`
step. CI tests the **foundation schema in isolation**: the `application-schema`
job of the [M2 workflow](../.github/workflows/m2-review.yml) applies the
migrations to a clean PostgreSQL 18, reapplies migration 003 and runs the
negative constraint checks in [m2-smoke.sql](../infra/postgres/m2-smoke.sql).
That schema smoke only uses synthetic IDs and rolls its transaction back.

## API and end-to-end acceptance

The authenticated NestJS workflow uses this schema for applications, decisions
and appeals. Migration 004 adds durable registration preparation, audit history
and the synthetic protected-name catalogue. See the
[M2 acceptance and business guide](m2-acceptance-and-business-guide.md) for API
usage and the tests that run against PostgreSQL and Besu.
