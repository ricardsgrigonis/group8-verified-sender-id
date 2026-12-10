# M2 application review and appeals

NestJS records applications, synthetic KYB checks, decisions, appeals and their audit history in PostgreSQL. Besu reserves approved Sender IDs. M2 review routes share the Nest process with the M1 SMS adapter, which continues to evaluate each operator's local snapshot.

## Start the review lab

The review API is part of the single-command sandbox. You need Git and Docker with Compose v2. The initial build needs internet access and space for the images. Four Besu JVMs, PostgreSQL, NestJS and the web interface run concurrently.

```bash
git clone https://github.com/ricardsgrigonis/group8-verified-sender-id.git
cd group8-verified-sender-id
docker compose -f compose.sandbox.yaml up -d --wait --build
```

The command generates validator identities, signing keys, database passwords and synthetic credentials into Docker volumes. It starts PostgreSQL and applies the migrations, confirms that the four validators share a growing chain, deploys SenderRegistry and seeds the synthetic SMS fixture. Finally it starts the operator workers, the Node SMS gateway, NestJS and the web interface behind one address. Port 80 is used unless `SANDBOX_HTTP_PORT` says otherwise. [Quick start, stop and reset](../README.md#quick-start-the-whole-lab-with-one-command)

### Verify

```bash
curl -fsS http://localhost/api/readyz
```

Readiness returns `{"status":"ready"}` when NestJS can query PostgreSQL. The Playwright API tests drive the HTTP endpoints against PostgreSQL and Besu, on a separate test sandbox that they start themselves. They need Node.js 26 and pnpm 12 on the host:

```bash
pnpm e2e:install
pnpm e2e -- --project=api
```

Each run adds synthetic applications and permanently registers randomized names on the test sandbox's chain. The tests only submit or reject the naming examples `CSDD`, `CSDD-LV` and `Swedbnk`, never register them. On a sandbox where a demonstration has registered one of these names, that registration correctly takes precedence over its similarity flag; reset the sandbox for a repeatable demonstration with those examples. CI runs the same tests on a new sandbox. [Playwright tests](../tests/e2e/README.md) · [CI workflow](../.github/workflows/m4-sandbox-e2e.yml)

## Work with the API

The default URL is `http://localhost/api`: the web server forwards `/api/*` to NestJS. Send JSON for POST requests and an `Authorization: Bearer <token>` header. Synthetic tokens are generated into a Docker volume; print them with `docker compose -f compose.sandbox.yaml --profile tools run --rm tokens` and use the `review` part of the output. Nest receives the credential digests. The two applicants are `applicant-a` (organisation `demo-a`) and `applicant-b` (`demo-b`). The two independent decision identities are `reviewer-a` and `reviewer-b`.

| Route | Actor | Body or result |
| --- | --- | --- |
| `POST /applications` | Applicant | `senderId`. Returns the application ID, canonical name and assessment. |
| `GET /applications` | Applicant (own submissions) or reviewer (all) | Added in M3. Newest first. Optional `status` (comma-separated), `limit` (1–100, default 25) and `before` (the previous page's `nextCursor`). Returns `applications` and `nextCursor`. |
| `GET /applications/:id` | Owning applicant or reviewer | Application and up to 50 audit entries in chronological order. Pass a non-null `nextHistoryCursor` as `?after=<cursor>` to read the next page. |
| `POST /applications/:id/verification` | Reviewer | `evidenceRef` chosen from `fixture:demo-a`, `fixture:demo-b` and `fixture:inactive`. Records the business and representation checks. |
| `POST /applications/:id/decision` | Reviewer | `decision` (`APPROVE` or `REJECT`) and `reason`. Approval of a flagged name also requires `rightsEvidenceReviewed: true`. The same endpoint decides an open appeal. |
| `POST /applications/:id/appeal` | Owning applicant | `explanation`. One appeal per rejected application. |
| `POST /applications/:id/registration` | Reviewer | Send `{}`. Registers a previously approved application or returns its prior confirmed result. |

A successful POST returns HTTP 201 and the application record. Save its `id` from the submission response. GET returns HTTP 200 with `application`, `history` and `nextHistoryCursor`. Treat the cursor as a string. M3 adds the list route: an applicant sees only applications that the same principal submitted, and a reviewer sees all of them. The list carries summaries; read the audit history through `GET /applications/:id`. [Controller](../integrations/nest-api/src/application.controller.ts) · [Executable request sequence](../tests/e2e/api/lifecycle.spec.ts) · [Appeals](../tests/e2e/api/appeal.spec.ts)

| HTTP response | Handling in an applicant or reviewer screen |
| --- | --- |
| 400 | Correct an invalid ID, cursor, request body or synthetic evidence reference. |
| 401 / 403 | Supply a valid synthetic credential (401) or use the required applicant or reviewer role (403). |
| 404 | The application ID is unknown or belongs to another applicant. |
| 409 | Read the current record and the returned reason. A conflict can indicate a reserved name, an invalid transition, a non-independent reviewer or another registration in progress. |
| 503 during registration | Confirmation is uncertain or the registry is unavailable. Retry registration for the same application ID and read its audit history. |

The demo bearer tokens identify individual actors. Keep fixture token files and the verifier signing key out of frontend source and browser bundles. The NestJS service signs the chain transaction.

## Read the outcome

| Action | Application status | Business implication |
| --- | --- | --- |
| Submit | `SUBMITTED` | The applicant has an auditable request. Multiple applicants can request the same name. |
| Run a mock KYB check | `UNDER_REVIEW`, or `APPEALED` on an open appeal | Approval requires a verified active organisation and a matching representative. |
| Reject | `REJECTED` | The reviewer and reason are recorded. The owning applicant may submit one appeal. |
| Appeal | `APPEALED` | A reviewer with a different identity from the original reviewer must decide. Upholding the rejection returns the case to `REJECTED`. |
| Approve directly or overturn a rejection | `APPROVED_PENDING_CHAIN` | KYB, current availability and applicable naming-rights checks must pass. The database permits only one approved claim for that canonical name. |
| Confirm registration | `ACTIVE` | A receipt with the matching registry event proves registration. SMS still requires an authorised aggregator, a client grant and a sufficiently fresh M1 operator snapshot. |

A protected exact name, a one-edit look-alike or a qualifying brand prefix calls for a human rights review. The heuristic can flag legitimate variants and miss deceptive ones. The audit history retains both decisions in an appealed case. An appeal itself sends no chain transaction.

## Registration and recovery

The sandbox mounts the lab verifier key into the NestJS container and connects it to Besu. Keep this signer dedicated to the isolated lab. Registration uses a fixed one-year validity window. `ACTIVE` records that registration was confirmed. The contract and operator projections govern subsequent expiry, revocation and route authorisation.

The API persists the signed transaction before broadcast. After an uncertain response, retry registration for the **same application**. A successful receipt must contain the expected registry event for the organisation and canonical name. A second writer that reserves the name first still wins under contract uniqueness. A reservation detected before signing returns HTTP 409.

A reverted or proven replaced transaction is audited. For a mined replacement, the audit stores both hashes. Retrying then checks the reservation before preparing another transaction. If the RPC cannot establish the outcome, the signed transaction stays pending for reconciliation. Other reviews may continue while further registrations wait.

The sandbox's setup step ([m2-fixture.mjs](../scripts/m2-fixture.mjs)) can derive a missing `credentials.json` from the existing `tokens.json`. If only the digests survive, or the pair differs, it stops with an error instead of replacing either file. Use synthetic text and evidence throughout.
