# M3 web interface

The M3 React interface gives applicants, verifiers and the simulated operators browser screens on top of the accepted M2 API. The interface is in Latvian by default, with English available from the **LV | EN** switch in the top bar. The code, API and documentation stay in English.

**Status:** the overview, applicant, verifier and operator/SMS screens are running. For the demonstration sequence and its business meaning, see the [M3 acceptance and demonstration guide](m3-acceptance-and-business-guide.md). [Roadmap](roadmap.md)

## Screens

| Path | Screen | Needs |
| --- | --- | --- |
| `/` | Overview: API status, response time, sections and simulated network participants | Nothing |
| `/loma` | Choose a synthetic actor and enter its token | Nothing |
| `/pieteicejs/jauns` | New application with live checks of the 3–11 character profile and the case-insensitive canonical name | Applicant |
| `/pieteicejs/pieteikumi` | The applicant's own applications, filterable by status | Applicant |
| `/pieteicejs/pieteikumi/:id` | Status timeline, key facts, name warnings, decision reason, appeal and audit history | Applicant |
| `/verificetajs/rinda` | Review queue: awaiting decision, open appeals, all | Reviewer |
| `/verificetajs/registracija` | Approved names awaiting chain registration, and active names with transaction hashes | Reviewer |
| `/verificetajs/pieteikumi/:id` | The same detail view plus the verifier actions | Reviewer |

### Verifier actions

The action panel shows only the steps that apply to the current status:

1. **Company check** (`SUBMITTED`, `UNDER_REVIEW`, `APPEALED`): choose one of the synthetic register records. The latest result shows whether the company is active and whether the applicant represents it.
2. **Decision**: approve or reject with a reason that the applicant will see. Approval is disabled with an explanation until the company check has passed, and it is unavailable for an already registered name. A flagged name requires the rights-review confirmation. During an appeal, the reviewer who made the original decision sees a notice to switch to another reviewer, because the API requires an independent decision.
3. **Chain registration** (`APPROVED_PENDING_CHAIN`): the API signs and broadcasts the transaction and waits up to about 15 seconds for the receipt. If the outcome is still unknown, the interface retries the same application automatically up to three times, then offers a manual retry. Retrying is safe because the API reuses the signed transaction it stored before broadcasting.

The API still enforces every rule. The interface explains a blocked step before the request is sent, and shows the API's reason if a request is refused.

### Operators and SMS

| Path | Screen | Needs |
| --- | --- | --- |
| `/operatori/sms` | Sends one simulated SMS to LMT, Tele2 and Bite at once and shows each decision, its reason and the snapshot block it used, plus a log of recent checks | SMS participant keys |
| `/operatori/kopijas` | Each operator's local registry copy: block height, sync age against the freshness limit, number of names, and a comparison that highlights names the copies disagree on (status, expiry or authorised aggregators; when the aggregators differ, each operator's own list is shown). Refreshes every 3 seconds | Nothing |

`m3-lab.sh` starts the three M1 sync workers (`sync-lmt`, `sync-tele2`, `sync-bite`) with the interface. Without them every copy goes stale and every SMS is blocked with `SNAPSHOT_STALE`. The workers resume from their saved cursors.

An SMS check needs two separate credentials, as in M1: the SMS company (aggregator) in `Authorization` and its client account in `X-Client-Authorization`. Add them on `/loma` under **SMS dalībnieki** from `infra/besu/generated/api/secrets.json`: `aggregatorA`, `aggregatorB`, `clientGood` and `clientOther`. The keys all look alike, so each one is verified when saved. A key that already fills another row, or matches an actor token, is refused. Each key is checked with `GET /v1/sms-identity`, which names the aggregator or client account the key belongs to; it must be that row's own, so aggregator A's and B's keys, or the two client keys, cannot be swapped. The check does not depend on which names a participant may send with, so allowing an aggregator for more names does not affect it. The demo aggregator and client account IDs are fixed by the seed script and copied in `apps/web/src/smsSecrets.ts`; a lab seeded before the client account IDs became fixed must be started fresh. A wrong or swapped key is reported in its row. The keys can be added in any order and stay in tab memory like the actor tokens.

The lab's seeded sender (`senderId` in `infra/besu/generated/api/fixture.json`) is the only name with an authorised aggregator, so it is the name that can be allowed. Names registered through the verifier screens start with no authorised aggregator. Their SMS is blocked with `AGGREGATOR_NOT_AUTHORISED`, which shows that registration alone does not let anyone send.

A verifier can change that on an active name's page, in **SMS uzņēmumi ar atļauju**: allow or withdraw an aggregator, with a reason. The API signs `setAggregatorAuthorization` with the verifier key and waits for the block, like registration, and records each change in the application's history. The operators' sync workers copy the change, so **Reģistra kopijas** shows the aggregator within a few seconds, and an SMS check with that aggregator moves on to the client step (`CLIENT_NOT_AUTHORISED` until the SMS company gives a client account permission, which has no screen yet). Endpoints: `GET /aggregators`, `GET /applications/{id}/aggregators` and `POST /applications/{id}/aggregators/{aggregatorId}` with `{authorised, reason}`, all verifier-only. Only one unconfirmed verifier transaction (registration or aggregator change) can exist at a time; repeating the same request completes it.

The operator view reads `GET /v1/operators/{LMT|Tele2|Bite}/snapshot`. It returns only chain-derived data: block number, sync time and age, the freshness verdict (same `MAX_SNAPSHOT_AGE_SECONDS` limit as the SMS decision), and up to 500 registered names with status, expiry and authorised aggregators. Client accounts and their grants are off-chain business data and are never included. The web smoke test fails if the response mentions clients.

### Demonstrate a revocation

Revocation stays a script. Run section D of the [M1 guide](m1-acceptance-and-business-guide.md#d-real-revocation-and-temporarily-disconnected-operator) with the M3 Compose files while **Reģistra kopijas** is open:

1. After `prepare`, the new test sender appears as active at all three operators.
2. After `stop sync-tele2` and `revoke`, LMT and Bite show it as revoked while Tele2 still shows it as active. The row is highlighted because the copies disagree. Tele2's age keeps growing until its card turns stale after 60 seconds.
3. Checking that sender on **SMS pārbaude** in the meantime shows LMT and Bite blocking with `SENDER_REVOKED`, while Tele2 first allows it from its old copy and then blocks with `SNAPSHOT_STALE`.
4. After `start sync-tele2`, Tele2 catches up, turns fresh and blocks with `SENDER_REVOKED`.

The timeline keeps **approved, waiting for the chain** (`APPROVED_PENDING_CHAIN`) visually separate from **active** (`ACTIVE`). An active name shows its transaction hash, and the screen notes that each operator refreshes its own registry copy with a delay. Lists and the detail view refresh every 10 seconds while the tab is visible, so a decision made in another tab appears without a reload.

## Choose an actor

Open **Darbojas kā** (bottom of the sidebar) or `/loma`. Each of the four synthetic actors (`applicant-a`, `applicant-b`, `reviewer-a`, `reviewer-b`) has its own token in `infra/besu/generated/m2/tokens.json`. Paste the token into that actor's row. Several actors can be connected at once, and **Izmantot** switches between them, which is useful for a demonstration.

The interface checks that the token belongs to the chosen actor before accepting it. It asks `GET /session`, which returns the actor, role and organisation of the presented token. A token of another role, or of another actor with the same role (applicant B's token in applicant A's row), is refused. Nothing is written.

Tokens stay in the tab's memory only: not in local storage, cookies or the URL. Reloading the page clears them. Do not paste tokens into chat, screenshots or issue reports.

## Start the interface

The interface runs on top of the M2 lab. Use the same prerequisites as the [M2 guide](m2-acceptance-and-business-guide.md).

| Situation | Command |
| --- | --- |
| Fresh Docker lab | `bash scripts/m3-lab.sh fresh` |
| Existing, deployed and seeded lab in its original checkout | `bash scripts/m3-lab.sh existing` |
| M2 lab already running, interface added or changed | `bash scripts/m3-lab.sh web` |
| Acceptance check | `bash scripts/m3-lab.sh check` |

`fresh` and `existing` run the unchanged `scripts/m2-lab.sh` step first, then build the `trusted-sender-web:dev` image and start the `web` service. Open <http://127.0.0.1:13080>. Set `WEB_HOST_PORT` to use another loopback port.

`check` runs the M2 HTTP acceptance test and then the web smoke test. A pass ends with:

```text
PASS: M3 Latvian web interface, security headers and same-origin API proxy.
```

The M2 step prints a Compose warning about an orphan `web` container, because `m2-lab.sh` does not load `compose.web.yaml`. The warning is harmless. Do not add `--remove-orphans`: it would remove the running interface.

## How the browser reaches the API

```text
browser ──► web (port 13080) ──/api/*──► sms-api-nest:3000 ──► PostgreSQL, Besu
              └── static React files
```

The browser only ever talks to the `web` service. That service serves the built React files and forwards `/api/*` to NestJS with the `/api` prefix removed. Because the page and the API share one origin, NestJS needs no cross-origin (CORS) configuration.

| Rule | Reason |
| --- | --- |
| Only `Accept`, `Authorization`, `X-Client-Authorization` (the separate client credential of an SMS check) and `Content-Type` are forwarded. Cookies and other browser headers are dropped. | The API sees the credentials it already validates and nothing else from the browser. |
| The upstream host is fixed at start-up. Request paths cannot select another host. | Prevents the proxy from being used to reach other services. |
| Request bodies over 64 KiB are refused with 413. Responses over 2 MiB are dropped. | API requests are small JSON documents. |
| No answer within `WEB_API_TIMEOUT_MS` (default 120 s) returns 504 `UPSTREAM_TIMEOUT`. An unreachable API returns 502 `UPSTREAM_UNAVAILABLE`. | Registration can wait for a receipt. After a timeout the outcome is uncertain, so retry registration for the same application, as described in the M2 guide. |
| Every response sets a strict Content-Security-Policy (`'self'` only, no inline scripts, no framing), `nosniff` and `no-referrer`. API responses are `no-store`. | Limits the damage of injected content and keeps credentials and records out of caches. |

The server is dependency-free Node in [server.mjs](../apps/web/server.mjs) and runs on the pinned Node image.

## Credentials

The demo bearer tokens identify individual synthetic actors. They are never part of the source code or the browser bundle. The web smoke test reads the lab token files and fails if any token appears in a served file. Tokens are entered at runtime on `/loma`. The verifier signing key stays in the NestJS container.

## Language

Latvian is the default. The **LV | EN** switch in the top bar changes every screen at once, without a reload, and keeps the connected actors and keys. The choice is a display preference and is remembered in the browser's local storage; credentials are not.

All interface text lives in two dictionaries: [lv.ts](../apps/web/src/i18n/lv.ts) and [en.ts](../apps/web/src/i18n/en.ts). Components read the active one through `useT()` from [i18n/index.tsx](../apps/web/src/i18n/index.tsx) instead of embedding strings. `en.ts` is typed as the Latvian dictionary's shape, so a missing or extra key fails the build, and [dictionaries.test.ts](../apps/web/src/i18n/dictionaries.test.ts) also checks the keys and that no text is empty. Dates and times follow the language (`lv-LV` or `en-GB`). To change a text, edit both dictionaries. The product name "Trusted Sender Names" is not translated.

## Develop the interface

The interface has its own pnpm workspace and lockfile under `apps/web`. The root workspace excludes it, so interface dependencies never change the root lockfile used by the contract images. With Node 26.13.0 and pnpm 12.18.0:

```bash
cd apps/web
pnpm install --frozen-lockfile
pnpm dev      # Vite on http://127.0.0.1:5173, /api forwarded to 127.0.0.1:13001
pnpm build    # typecheck and production bundle in dist/
pnpm test     # static server and proxy tests
```

`pnpm dev` expects the M2 NestJS API on its default port. Set `API_UPSTREAM_URL` to use another address. The Docker image runs the same build and tests, so contributors without a native Node installation can use `bash scripts/m3-lab.sh web`.

To change dependencies, edit `apps/web/package.json` and regenerate the lockfile with the pinned toolchain:

```bash
docker run --rm -v "$PWD/apps/web:/w" -w /w node:26.13.0-bookworm-slim \
  sh -ec 'npm install --global pnpm@12.18.0 && pnpm install --lockfile-only --ignore-scripts'
```

Review the lockfile difference and run `pnpm audit` before committing.

## Tests

| Test | Covers |
| --- | --- |
| [server.test.mjs](../apps/web/server.test.mjs) | Static files and client-side route fallback, path traversal, security headers, header allowlist, fixed upstream, size limit, 502/504 handling. Runs in the image build and in CI without Docker. |
| [senderId.test.ts](../apps/web/src/senderId.test.ts) | The form's sender-name hints match the contract profile. |
| [smsSecrets.test.ts](../apps/web/src/smsSecrets.test.ts) | SMS key verification: an aggregator or client key is accepted only in the row of the participant it belongs to; swapped and unknown keys. |
| [application-list.test.mjs](../integrations/nest-api/test/application-list.test.mjs) | List query rules: status filters, page size, unknown parameters and tampered cursors. |
| [application-smoke.mjs](../integrations/nest-api/test/application-smoke.mjs) | Against the running lab, also checks that applicants list only their own submissions, reviewers list all, filters and pages work, and bad parameters return 400. |
| [smoke.mjs](../apps/web/smoke.mjs) | Against the running lab: Latvian page and bundle, CSP, `/api/readyz` through the proxy, 401 for anonymous reads, a fresh operator copy without client data, SMS checks through the proxy (the seeded sender allowed at all three operators, an ungranted client blocked), and no lab token in any served file. |

CI runs both in the [M3 workflow](../.github/workflows/m3-web.yml), including a fresh lab.
