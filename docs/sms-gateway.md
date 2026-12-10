# SMS gateway: operator-local decisions

A simulated SMS ingress asks one operator whether a message with a given
sender name may pass. The answer comes from that operator's own PostgreSQL
copy of the registry, kept current from **live local Besu** by its sync
worker. Two HTTP adapters apply the same policy: the original dependency-free
Node gateway in `apps/sms-gateway`, and the **NestJS 12 + pooled PostgreSQL
adapter** in `integrations/nest-api`, which also serves the review routes.
Both reuse the same independently authenticated aggregator/client policy and
have dedicated tests.

The gateway does not submit one transaction per SMS, query Besu for each SMS,
perform real eParaksts/KYB checks, or connect to a telecom operator.

## Architecture

1. When the sandbox first starts, its `sms-seed` job signs two real Besu
   transactions: it registers a new **ACTIVE** synthetic Sender ID and gives
   Aggregator A permission to send with it.
2. The three sync workers independently ingest these Besu events into their
   own logically partitioned PostgreSQL snapshots. The seed job also inserts
   **two active off-chain test customer accounts** associated with
   Aggregator A, but grants this Sender ID to **only one**.
3. The gateway accepts a sender name and two **distinct authentication
   headers**; it verifies each locally configured SHA-256 bearer-token digest
   and maps them to separate, trusted aggregator/client principal IDs. The
   caller cannot supply IDs in the request JSON.
4. The gateway reads the requested operator's PostgreSQL snapshot and active
   client grants and calls the **same** tested `evaluateSms` policy. It
   returns an `ALLOW` or `BLOCK` decision, reason and snapshot block height.

**Trust boundaries:** the seed job has the verifier signing key, the
deployed-contract record, the fixture volume and SQL access. The Node gateway
container **does not** receive a signing key, validator keys or the deployment
file. Both adapters mount only *credential SHA-256 hashes*, not raw test
bearer tokens. Raw tokens and fixture metadata stay in the sandbox's
`sms-fixture` volume; the `tokens` tool prints them for a demonstration.
All services are academic simulations.

## Send a check

On a running sandbox the same route is served by both adapters:

| Adapter | Address |
| --- | --- |
| Node gateway | `http://localhost/gateway/v1/operators/{LMT\|Tele2\|Bite}/sms-check` |
| NestJS | `http://localhost/api/v1/operators/{LMT\|Tele2\|Bite}/sms-check` |

`POST` accepts only JSON `{"senderId":"EXAMPLE"}` plus
`Authorization: Bearer <aggregator_token>` and
`X-Client-Authorization: Bearer <client_token>` headers. Print the keys and
the seeded sender name with
`docker compose -f compose.sandbox.yaml --profile tools run --rm tokens`.

```bash
curl -sS http://localhost/gateway/v1/operators/LMT/sms-check \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <aggregatorA>' \
  -H 'X-Client-Authorization: Bearer <clientGood>' \
  -d '{"senderId":"<senderId>"}'
```

**Do not paste test bearer credentials into chat or shell screenshots.**
Extra `aggregatorId` or `clientAccountId` claims in the request JSON are
rejected with HTTP 400, not treated as an identity.

| Case | Decision |
| --- | --- |
| Authorised aggregator and separately granted client, at LMT, Tele2 and Bite | `ALLOW` / `ALLOWED` |
| Authenticated aggregator without permission for the name | `BLOCK` / `AGGREGATOR_NOT_AUTHORISED` |
| Authenticated client without a grant, at the authorised aggregator | `BLOCK` / `CLIENT_NOT_AUTHORISED` |
| Unknown aggregator token | `BLOCK` / `AGGREGATOR_UNAUTHENTICATED` |
| Missing client token | `BLOCK` / `CLIENT_UNAUTHENTICATED` |
| Name not in the operator's copy | `BLOCK` / `SENDER_NOT_REGISTERED` |
| Revoked name | `BLOCK` / `SENDER_REVOKED` |
| Operator's copy older than `MAX_SNAPSHOT_AGE_SECONDS` (60 by default) | `BLOCK` / `SNAPSHOT_STALE` |
| Database read fails | HTTP 503 with `BLOCK` / `SNAPSHOT_UNAVAILABLE` |

## Tests

For offline policy/credential tests (no Docker, network or database needed):

```bash
node --experimental-strip-types --test packages/sms-gateway-core/test/*.test.mjs apps/sms-gateway/*.test.mjs
```

The offline suite covers both the framework-independent policy bridge and
the real Node HTTP request handler, including forged account claims, malformed
JSON, oversized payloads and a forced database read failure that must return
HTTP 503 with an explicit `BLOCK/SNAPSHOT_UNAVAILABLE` decision. It is part of
`pnpm test:unit`.

Against a running test sandbox, the Playwright test
[sms-matrix.spec.ts](../tests/e2e/api/sms-matrix.spec.ts) sends the allowed
case, both authorisation blocks and an unregistered name to all three
operators through **both** adapters, and fails if the two adapters decide
differently. It also sends malformed requests to each adapter. The two
unauthenticated cases in the table run only in the offline suite.
[Playwright tests](../tests/e2e/README.md)

## Live revocation, propagation delay, stale-cache and recovery

The sandbox's `revocation` tool registers a **separate** synthetic Sender ID,
so it does not revoke the seeded sender. With the Tele2 worker stopped it
revokes that name on Besu, shows LMT and Bite blocking with `SENDER_REVOKED`
while Tele2 first allows from its old copy and then blocks with
`SNAPSHOT_STALE`, and finally shows Tele2 catching up after a restart.
The commands and expected results are in
[section D of the M1 guide](m1-acceptance-and-business-guide.md#d-real-revocation-and-temporarily-disconnected-operator);
the browser view of the same run is
[section F of the M3 guide](m3-acceptance-and-business-guide.md#f-revocation-and-resynchronisation).

The stale-cache phase takes at least the remaining freshness period (normally
**up to 60 seconds**). Successful output is:

```text
PASS: separate active revocation-test sender ... authorised on all three operator caches.
PASS: actual chain revocation propagated to two operators; stopped Tele2 eventually failed closed.
PASS: stopped operator recovered its persisted cursor and rejects revoked Sender ID.
```

This checks actual **temporal divergence and fail-closed caching**, not
synchronous cross-operator revocation or real telecom SMS delivery.

## Operational boundaries

The Node HTTP adapter uses a `psql` subprocess per request. The NestJS adapter uses a bounded `pg.Pool` and applies the same SMS policy.

Both adapters authenticate the local aggregator and client tokens independently. Synthetic client grants are trusted off-chain PostgreSQL rows. A stale snapshot blocks admission and an unavailable database produces HTTP 503. CI runs the decision table through both adapters, then revocation propagation and the recovery of a lagging operator with the `revocation` tool. [Acceptance checks and business meaning](m1-acceptance-and-business-guide.md)

An admitted sender and route do not establish that an SMS is safe to read. Production telecom identity, delivery and tenant onboarding are outside this lab.
