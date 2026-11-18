# M2 application review and appeals

The NestJS API records synthetic applications, verification, manual decisions and appeals in PostgreSQL. The existing SenderRegistry contract controls on-chain registration and permanently reserves each canonical name, including after revocation. Operator synchronization and SMS route admission continue through the M1 workflow.

## Run the review lab

Start the four Besu nodes and PostgreSQL, deploy SenderRegistry, and seed the M1 SMS fixture using the [M1 acceptance guide](m1-acceptance-and-business-guide.md). Run from the repository root and keep the generated lab files and named volumes.

```bash
bash scripts/m2-fixture-init.sh
docker build -f infra/docker/nest-api.Dockerfile -t trusted-sender-nest:dev .

m2() {
  docker compose --env-file .env.besu --env-file .env.db \
    -f compose.yaml -f compose.besu.yaml -f compose.postgres.yaml \
    -f compose.nest.yaml -f compose.m2.yaml --profile besu --profile db --profile nest "$@"
}

m2 config --quiet
m2 run --rm db-migrate-review
m2 up -d --wait sms-api-nest
m2 run --rm m2-api-smoke
```

Migrations 003 and 004 are transactional and repeatable on both new and existing PostgreSQL volumes. They add application and audit tables alongside M1 state. The HTTP smoke uses randomized Sender IDs for live registrations and leaves synthetic records and permanent on-chain reservations in the lab. It exercises both appeal outcomes, a competing approval and registration while an appeal is open, reviewer and applicant isolation, and registration replay. CI runs the existing M1 acceptance before the M2 smoke.

The fixture initializer validates the token and digest files on each run. If only `tokens.json` is present, rerun the initializer to derive `credentials.json`. If only the digests survive, or the pair differs, recover the corresponding files from the same lab backup before restarting the API.

## Work with the API

The default host URL is `http://127.0.0.1:13001`. Use `Authorization: Bearer <token>` from the untracked `infra/besu/generated/m2/tokens.json` file. The API receives only the token digests. Send JSON for POST requests. Use synthetic text and references throughout.

| Route | Actor | Body or result |
| --- | --- | --- |
| `POST /applications` | Applicant | `senderId`. Returns the application ID, canonical name and assessment. |
| `GET /applications/:id` | Owning applicant or reviewer | Application and up to 50 audit entries in chronological order. When `nextHistoryCursor` is present and non-null, pass it as `?after=<cursor>` to read the next page. |
| `POST /applications/:id/verification` | Reviewer | `evidenceRef`, one of `fixture:demo-a`, `fixture:demo-b` or `fixture:inactive`. |
| `POST /applications/:id/decision` | Reviewer | `decision` (`APPROVE` or `REJECT`), `reason`, and `rightsEvidenceReviewed: true` when approving a flagged name. |
| `POST /applications/:id/appeal` | Owning applicant | `explanation`. Only one appeal per rejected application. |
| `POST /applications/:id/registration` | Reviewer | Empty JSON object. Registers a previously approved application, or returns its prior confirmed result. |

The two applicant credentials represent different synthetic organisations. The mock KYB check evaluates business status and applicant representation against a fixed fixture. The reviewer key comes from the existing lab deployment. The M2 overlay grants the opt-in Nest container access to that test verifier key and Besu RPC. Run this overlay on an isolated lab. Keep untracked token and key files private and avoid other writers using the same signer while registering.

A registration request saves its signed transaction before sending it. On an uncertain broadcast or receipt, retry registration for the same application. The API reuses that transaction and requires a successful receipt with the matching registry event before marking the application `ACTIVE`. If another authorised writer has reserved the name, the contract still enforces uniqueness. A competing reservation detected before signing returns HTTP 409. A reverted transaction is recorded. If a different mined transaction consumed the verifier’s nonce, the API records both hashes and returns HTTP 409. A retry prepares a new transaction after checking the reservation again. If RPC cannot prove what happened, the application keeps its signed transaction for reconciliation. While it is pending, reviewers can continue processing applications, and further registrations wait.

## Business implications

An exact reservation is an eligibility constraint. A protected exact name, one-edit look-alike or brand-prefix variant calls for a documented rights review. Reviewers may reject or approve a flagged application using synthetic evidence. This small heuristic will miss some deceptive names and flag some legitimate variants.

An independent reviewer can uphold or overturn one rejection with a reason. PostgreSQL retains both decisions and the mock evidence references. Overturning a rejection leaves the application waiting for chain registration. It still requires verified KYB, applicable naming-rights review and a free name. Registration uses a fixed one-year validity window for the demonstration. Application status records the confirmed registration milestone. Current registry validity, revocation and SMS route authorisation remain governed by the contract and M1 operator projections.

The prototype uses four shared-lab credentials and a fixed evidence catalogue. The chain confirms that an authorised signer registered the name under the contract's rules. Identity proofing and naming-rights decisions depend on off-chain governance.
