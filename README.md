# Trusted Sender Names

University of Latvia, Blockchain for Business, Group 8. This academic prototype lets an organisation request an alphanumeric SMS Sender ID. A verifier reviews the request, a permissioned blockchain reserves the approved name, and simulated operators use local copies of the registry to check SMS routes.

The sandbox includes the registration and appeals workflow, the web interface and three operators that check SMS routes against their own registry copies. M4 automated checks cover WebSocket recovery and a full sandbox restart. [Roadmap](docs/roadmap.md)

## Quick start: the whole lab with one command

You need Git and Docker with Compose v2 (Docker Desktop on Windows or macOS). No Bash, Node.js or other tools are required. Give Docker at least 4–6 GB of memory: the lab runs four Besu validators.

```bash
git clone https://github.com/ricardsgrigonis/group8-verified-sender-id.git
cd group8-verified-sender-id
docker compose -f compose.sandbox.yaml up -d --wait --build
```

The first start builds images and waits for four validators to agree on the chain. Allow several minutes. Then open <http://localhost/>. In GitHub Codespaces, open the forwarded port 80 from the **Ports** view. If port 80 is already taken (common on Windows), create a file named `.env` in the repository folder containing `SANDBOX_HTTP_PORT=8080`, start again, and open <http://localhost:8080/>.

The interface asks for synthetic demo keys on its **Darbojas kā / Acting as** page. Print them with:

```bash
docker compose -f compose.sandbox.yaml --profile tools run --rm tokens
```

For a first registration, keep the sandbox open in the same browser tab. [Prepare the browser](docs/m3-acceptance-and-business-guide.md#prepare-the-browser) with the `applicant-a` and `reviewer-a` tokens, then [register a sender name](docs/m3-acceptance-and-business-guide.md#a-register-a-sender-name). The walkthrough ends when you see **Aktīvs / Active** and the blockchain transaction hash. The `sms` keys and the seeded `senderId` are for the later SMS scenarios.

| Task | Command |
| --- | --- |
| Stop, keeping all data | `docker compose -f compose.sandbox.yaml stop` |
| Start again | the same `up -d --wait --build` command |
| Reset: delete the sandbox's chain, database and generated keys | `docker compose -f compose.sandbox.yaml --profile tools down --volumes` |

Keep `--build`: without it Docker reuses images built from an older checkout. If startup stops at `sms-seed`, inspect `docker compose -f compose.sandbox.yaml logs sms-seed` first. The seed can reuse a complete fixture and stops on a partial one. Use the reset command only for a disposable sandbox whose data you intend to erase. The sandbox is the only Compose file in the repository. It generates every key, password and token on first start and keeps them, with the chain and the database, in its own Docker volumes.

## What the prototype checks

| Step | Decision and evidence |
| --- | --- |
| Application and mock KYB | NestJS authenticates the applicant, derives the organisation from the credential and checks a synthetic business record and representative. PostgreSQL stores the application, evidence reference and audit history. |
| Name and human review | ASCII case variants share one canonical name. An existing registration blocks approval. Protected names, one-edit look-alikes and qualifying brand prefixes require explicit rights review. A verifier records an approval or rejection with a reason. |
| Appeal | The applicant may appeal one rejection. A different reviewer records the outcome. An overturned rejection still requires verified KYB, the applicable rights review and a free name. |
| Chain registration | Approval leaves the application in `APPROVED_PENDING_CHAIN`. A reviewer then requests registration. The application becomes `ACTIVE` only after confirmation of the matching `SenderRegistered` event. The contract enforces its verifier role and permanently reserves canonical names, including after revocation. |
| SMS admission | Each operator listens for new Besu blocks over WebSocket and reconciles its PostgreSQL snapshot over HTTP. Each SMS admission checks snapshot freshness, active/unexpired registration, aggregator authorisation and a separate client grant. The message text is outside the policy. |

The lab uses synthetic identities and simulated telecom participants. The M3 React interface covers the applicant, verifier and operator/SMS screens. [Architecture and source map](docs/architecture.md) · [M2 rules and business implications](docs/m2-acceptance-and-business-guide.md)

## Guides

| Topic | Guide |
| --- | --- |
| Browser demonstration, actions A to F, with their business meaning | [M3 acceptance and demonstration](docs/m3-acceptance-and-business-guide.md) |
| Screens, the proxy and developing the interface | [Web interface](docs/web-interface.md) |
| Application review API, statuses, registration and recovery | [M2 application review and appeals](docs/m2-acceptance-and-business-guide.md) · [Review rules module](docs/m2-application-review.md) |
| SMS decisions, the two HTTP adapters and revocation | [SMS gateway](docs/sms-gateway.md) · [SMS policy](docs/sms-policy.md) · [M1 acceptance record](docs/m1-acceptance-and-business-guide.md) |
| Code map and how operators copy the registry | [Architecture](docs/architecture.md) |
| Milestones and what is planned | [Roadmap](docs/roadmap.md) |
| Pinned versions | [Runtime and dependencies](docs/runtime-and-dependencies.md) |

## Run the developer tests

Use the Node.js and pnpm versions pinned in the repository (26.13.0 and 12.18.0). From the repository root:

```bash
npm install --global pnpm@12.18.0
pnpm install:all
pnpm test:all
```

`pnpm install:all` installs the root workspace and the four packages that keep their own frozen lockfile: the SMS gateway, the registry sync worker, the web interface and the NestJS API. `pnpm test:all` runs the Node suites, the SMS gateway, web interface and NestJS tests, and the Hardhat contract tests. Use `pnpm test:unit` to run just the root Node suites, or `pnpm test` for those and the contract tests.

The Playwright tests also need Docker. They start a separate test sandbox and run API and browser tests against it:

```bash
pnpm e2e:install
pnpm e2e
```

Use `pnpm e2e:fresh` only to replace the test sandbox and its volumes. CI runs the full suites on pull requests targeting `main` or `milestone/**`. Merging into `main` does not start a duplicate run. [Playwright tests](tests/e2e/README.md) · [Workflows](.github/workflows)

The interface uses the NestJS application routes. [API and responses](docs/m2-acceptance-and-business-guide.md#work-with-the-api) · [Request sequence as a test](tests/e2e/api/lifecycle.spec.ts) · [Source map](docs/architecture.md)

Solidity 0.8.38 targets Shanghai. The contract accepts 3–11 ASCII letters, digits, internal spaces or hyphens, with alphanumeric endpoints and at least one letter. Organisation and aggregator IDs are opaque `bytes32`. The contract stores neither personal evidence nor SMS content. [SenderRegistry](packages/contracts/contracts/SenderRegistry.sol) · [Contract tests](packages/contracts/test/SenderRegistry.ts) · [Runtime and dependencies](docs/runtime-and-dependencies.md)

## Local configuration

The sandbox runs with its defaults. To change the port or a timing, copy `.env.example` to `.env` in the repository folder and edit it: Compose reads that file by itself. `.env` is ignored by Git. [Configuration defaults](.env.example)
