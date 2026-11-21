# M3 web interface

The M3 React interface gives applicants, verifiers and the simulated operators browser screens on top of the accepted M2 API. The interface text is Latvian. The code, API and documentation stay in English.

**Status:** the interface skeleton is running. It shows the start page, the three planned sections and a live API status check. The applicant, verifier and operator/SMS screens follow in later M3 steps. [Roadmap](roadmap.md)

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
| Only `Accept`, `Authorization` and `Content-Type` are forwarded. Cookies and other browser headers are dropped. | The API sees the bearer credential it already validates and nothing else from the browser. |
| The upstream host is fixed at start-up. Request paths cannot select another host. | Prevents the proxy from being used to reach other services. |
| Request bodies over 64 KiB are refused with 413. Responses over 2 MiB are dropped. | API requests are small JSON documents. |
| No answer within `WEB_API_TIMEOUT_MS` (default 120 s) returns 504 `UPSTREAM_TIMEOUT`. An unreachable API returns 502 `UPSTREAM_UNAVAILABLE`. | Registration can wait for a receipt. After a timeout the outcome is uncertain, so retry registration for the same application, as described in the M2 guide. |
| Every response sets a strict Content-Security-Policy (`'self'` only, no inline scripts, no framing), `nosniff` and `no-referrer`. API responses are `no-store`. | Limits the damage of injected content and keeps credentials and records out of caches. |

The server is dependency-free Node in [server.mjs](../apps/web/server.mjs) and runs on the pinned Node image.

## Credentials

The demo bearer tokens identify individual synthetic actors. They are never part of the source code or the browser bundle. The web smoke test reads the lab token files and fails if any token appears in a served file. Entering a token at runtime arrives with the applicant and verifier screens. The verifier signing key stays in the NestJS container.

## Language

All interface text lives in [src/i18n/lv.ts](../apps/web/src/i18n/lv.ts). Components import text from there instead of embedding strings, so an English dictionary with the same shape can be added later without touching the screens. Dates and times use the `lv-LV` locale.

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
| [smoke.mjs](../apps/web/smoke.mjs) | Against the running lab: Latvian page and bundle, CSP, `/api/readyz` through the proxy, 401 for anonymous reads, and no lab token in any served file. |

CI runs both in the [M3 workflow](../.github/workflows/m3-web.yml), including a fresh lab.
