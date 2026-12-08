# M2 application review and appeals

NestJS records applications, synthetic KYB checks, decisions, appeals and their audit history in PostgreSQL. Besu reserves approved Sender IDs. M2 review routes share the Nest process with the M1 SMS adapter, which continues to evaluate each operator's local snapshot.

## Start the review lab

Use Bash on Linux or WSL, Git, OpenSSL and Docker with Compose v2 and Buildx. The initial build needs internet access and space for the images. Four Besu JVMs, PostgreSQL and NestJS run concurrently. Use the application's `main` branch for the accepted M2 setup.

### Fresh Docker lab

Choose this path for an unused Docker context and a new checkout. Two clones can share the same Docker volumes because the default Compose project name is `trusted-sender-registry`.

```bash
git clone --branch main https://github.com/ricardsgrigonis/group8-verified-sender-id.git
cd group8-verified-sender-id
bash scripts/m2-lab.sh fresh
```

The command checks for existing lab files and project volumes. It generates validator identities and database settings, builds the tools, starts PostgreSQL and confirms that the four validators share a growing chain. It then deploys SenderRegistry, applies the operator schema and seeds the synthetic M1 SMS fixture used by NestJS. Finally it prepares the M2 credentials, applies migrations 003 and 004 and starts NestJS on localhost. The fresh M2 path runs the services needed for review and registration. To demonstrate SMS admission as well, start the operator workers using the [M1 acceptance guide](m1-acceptance-and-business-guide.md).

### Existing M1 or M2 lab

Use the **original checkout, Docker context and project name** with its matching genesis, validator and role keys, `.env.besu`, `.env.db`, `deployment.json`, seeded M1 SMS credential files and five named volumes. If your original lab used a custom project name, export that same `COMPOSE_PROJECT_NAME` in the shell. Once `git status --short --branch` shows a clean working tree, update the accepted branch and start the lab.

```bash
git status --short --branch
git fetch origin
git switch main
git pull --ff-only
bash scripts/m2-lab.sh existing
```

If you have local edits, keep them before switching branches. The command starts the existing services, reuses the deployed registry and SMS fixture, prepares or validates the M2 credentials, rebuilds NestJS and reapplies both transactional review migrations. On a partially initialized lab, check which stage completed and recover its matching files from the same lab. The [registry](besu-contract-deploy.md), [database](postgres-setup.md) and [SMS fixture](sms-gateway.md) guides describe the individual setup steps.

### Verify either path

```bash
curl -fsS http://127.0.0.1:13001/readyz
bash scripts/m2-lab.sh check
```

Readiness returns `{"status":"ready"}` when NestJS can query PostgreSQL. If you exported `SMS_NEST_API_HOST_PORT`, use that port in the URL. The acceptance command drives the HTTP endpoints against PostgreSQL and Besu. Its final line is:

```text
PASS: M2 NestJS/PostgreSQL/SenderRegistry approval, appeal, audit and duplicate acceptance.
```

Each run adds synthetic applications and permanently registers randomized names. The naming examples expect `CSDD`, `CSDD-LV` and `Swedbnk` to be unreserved on that lab. A previous registration of one of these names correctly takes precedence over its similarity flag. For a repeatable demonstration with those examples, use a fresh Docker context. CI runs the same commands on a new lab and after the M1 integration checks. [Startup script](../scripts/m2-lab.sh) · [Fresh-lab workflow](../.github/workflows/m2-review.yml) · [Existing-lab workflow](../.github/workflows/m1-sync.yml)

## Work with the API

The default URL is `http://127.0.0.1:13001`. Send JSON for POST requests and an `Authorization: Bearer <token>` header. Synthetic tokens are kept in the private, untracked `infra/besu/generated/m2/tokens.json`. Nest receives the credential digests. The two applicants are `applicant-a` (organisation `demo-a`) and `applicant-b` (`demo-b`). The two independent decision identities are `reviewer-a` and `reviewer-b`.

| Route | Actor | Body or result |
| --- | --- | --- |
| `POST /applications` | Applicant | `senderId`. Returns the application ID, canonical name and assessment. |
| `GET /applications` | Applicant (own submissions) or reviewer (all) | Added in M3. Newest first. Optional `status` (comma-separated), `limit` (1–100, default 25) and `before` (the previous page's `nextCursor`). Returns `applications` and `nextCursor`. |
| `GET /applications/:id` | Owning applicant or reviewer | Application and up to 50 audit entries in chronological order. Pass a non-null `nextHistoryCursor` as `?after=<cursor>` to read the next page. |
| `POST /applications/:id/verification` | Reviewer | `evidenceRef` chosen from `fixture:demo-a`, `fixture:demo-b` and `fixture:inactive`. Records the business and representation checks. |
| `POST /applications/:id/decision` | Reviewer | `decision` (`APPROVE` or `REJECT`) and `reason`. Approval of a flagged name also requires `rightsEvidenceReviewed: true`. The same endpoint decides an open appeal. |
| `POST /applications/:id/appeal` | Owning applicant | `explanation`. One appeal per rejected application. |
| `POST /applications/:id/registration` | Reviewer | Send `{}`. Registers a previously approved application or returns its prior confirmed result. |

A successful POST returns HTTP 201 and the application record. Save its `id` from the submission response. GET returns HTTP 200 with `application`, `history` and `nextHistoryCursor`. Treat the cursor as a string. M3 adds the list route: an applicant sees only applications that the same principal submitted, and a reviewer sees all of them. The list carries summaries; read the audit history through `GET /applications/:id`. [Controller](../integrations/nest-api/src/application.controller.ts) · [Executable request sequences](../integrations/nest-api/test/application-smoke.mjs)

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

The M2 overlay mounts the existing lab verifier key and connects NestJS to Besu. Keep this signer dedicated to the isolated lab. Registration uses a fixed one-year validity window. `ACTIVE` records that registration was confirmed. The contract and operator projections govern subsequent expiry, revocation and route authorisation.

The API persists the signed transaction before broadcast. After an uncertain response, retry registration for the **same application**. A successful receipt must contain the expected registry event for the organisation and canonical name. A second writer that reserves the name first still wins under contract uniqueness. A reservation detected before signing returns HTTP 409.

A reverted or proven replaced transaction is audited. For a mined replacement, the audit stores both hashes. Retrying then checks the reservation before preparing another transaction. If the RPC cannot establish the outcome, the signed transaction stays pending for reconciliation. Other reviews may continue while further registrations wait.

The M2 fixture initializer can derive a missing `credentials.json` from the existing `tokens.json`. If only the digests survive, or the pair differs, restore the matching files from that lab's backup. Use synthetic text and evidence throughout.
