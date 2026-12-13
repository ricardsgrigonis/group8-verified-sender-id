# Playwright tests

API and browser tests against a running sandbox (`compose.sandbox.yaml`). `run.mjs` starts a separate test sandbox, saves its synthetic tokens and runs the tests, so a developer's own sandbox is never touched.

## Run

From the repository root, with Node 26 and pnpm 12:

```bash
pnpm e2e:install   # once: Playwright and its Chromium
pnpm e2e           # start or reuse the test sandbox and run all tests
# Optional reset: pnpm e2e:fresh deletes the test sandbox volumes before rebuilding
```

Arguments after `--` go to Playwright, for example:

```bash
pnpm e2e -- --project=api          # API tests only
pnpm e2e -- --grep @smoke          # the smoke set
pnpm e2e -- --headed               # watch the browser
pnpm e2e -- --ui                   # Playwright's UI mode
pnpm --dir tests/e2e report        # open the last HTML report
```

`node tests/e2e/run.mjs --down` removes the test sandbox and its volumes after the run. A first start builds the images and takes several minutes; later runs take seconds before the tests start.

| | Developer sandbox | Test sandbox |
| --- | --- | --- |
| Compose project | `trusted-sender-sandbox` | `tsr-e2e` |
| Address | `http://localhost` (`SANDBOX_HTTP_PORT`) | `http://127.0.0.1:18080` |
| Chain subnet | `172.29.189.0/24` | `172.29.190.0/24` |

Override the test sandbox with `E2E_PROJECT`, `E2E_PORT` and `E2E_CHAIN_PREFIX`. `--fresh` and `--down` refuse to run on the developer sandbox.

If a run fails, Playwright keeps traces, screenshots and videos in `test-results/`, and `run.mjs` saves the containers' logs to `test-results/sandbox.log`.

## In CI

The `e2e` job in [.github/workflows/m4-sandbox-e2e.yml](../../.github/workflows/m4-sandbox-e2e.yml) runs `node tests/e2e/run.mjs --fresh` on pull requests targeting `main` or `milestone/**`, or when started manually. It builds the sandbox from the checkout and runs all tests. A failed test is retried once. The job then runs two sandbox tools that cannot be Playwright tests: `revocation`, which needs an operator's worker stopped, and `sync-checks`, which reads the database and the chain directly. Finally it exercises the [full sandbox restart](#full-sandbox-restart). The run's `playwright-report` artifact holds the HTML report and, after a failure, the traces and the container logs; download it from the run's summary page and open `playwright-report/index.html`.

The `all-tests` job in the same workflow runs `pnpm test:all`, every suite that needs no running service.

## Layout

| Folder | Contents |
| --- | --- |
| `api/` | Requests without a browser: health, identities, access control, name rules and flags, the application lifecycle, appeals, paging, operator copies, the SMS decision table, SMS company authorisation, propagation time |
| `browser/` | Chromium: actors and SMS keys on /loma, the demonstration actions A–E, the SMS company panel, long lists and history, language, accessibility (axe), browser storage and security policy |
| `support/` | Tokens, unique names, API and browser helpers |

## Rules for tests

- **Make up new names.** A registered name stays on the chain forever, so every test that registers one uses `uniqueSenderId()`. Fixed demo names (`CSDD`, `Swedbnk`) may be submitted or rejected, never registered.
- **Find your own data by ID.** Lists grow from run to run.
- **Wait for results, not for time.** Use `waitForOperators()` for anything the operators' copies must show; never a fixed sleep.
- **In the browser, move with `goInApp()`.** Tokens live only in the tab's memory, so `page.goto()` after `connect()` logs everyone out.
- **Use the interface's own text.** Labels come from `apps/web/src/i18n/lv.ts` through `lv` in `support/browser.ts`.
- **One worker.** Several tests sign chain transactions with the single verifier key.

## Full sandbox restart

After a default `pnpm e2e` run, use `node tests/e2e/restart-check.ts` from the repository root. This check targets the running `tsr-e2e` project on port 18080 with its default subnet and saved demo tokens. It registers a new synthetic sender, stops the project and starts it using the same volumes. It compares the application, audit history and Besu transaction receipt before and after restart, then checks the same allowed and blocked SMS routes at LMT, Tele2 and Bite. CI runs this after the revocation and database checks.

## Presentation captures

The optional [presentation capture workflow](presentation/README.md) records the English interface and produces slide-specific video and evidence. It is not part of the ordinary E2E suite.
