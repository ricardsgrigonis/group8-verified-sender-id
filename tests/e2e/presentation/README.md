# Presentation capture

Run **Presentation demo artifacts** from the repository's Actions tab. It builds a disposable test sandbox, captures the actual English browser UI and runs the existing revocation and restart checks. It also runs on PRs changing the capture workflow or its source, to validate those changes. Ordinary API/browser E2E projects are unchanged.

Download the **trusted-sender-presentation** artifact from a successful run. Files are grouped by the slide number of the seven-minute presentation:

| File | Use |
| --- | --- |
| slide-04-demo.mp4 | Main silent 1080p H.264 video (target at most 100 seconds) |
| slide-04-01-application.mp4, slide-04-02-verification.mp4, slide-04-03-sms.mp4 | Individual clips for editing |
| slide-04-*.png | Checkpoints: submission, KYB, pending approval, transaction, copies and SMS decisions |
| slide-05-01-tele2-lagging-allow.png | Revoked at LMT/Bite; temporarily allowed by Tele2 |
| slide-05-02-tele2-stale-block.png | Tele2 blocks stale data |
| slide-05-03-registry-divergence.png | Registry copies during the outage |
| slide-05-04-tele2-recovered-block.png | All operators block the revoked name |
| slide-05-revocation-evidence.txt | Actual revocation tool decision output |
| slide-06-restart-evidence.png / .txt | Labelled extract of the successful restart test, including transaction and run/revision |

The registration clip uses a new synthetic name; the SMS clip uses a separate seeded name with the appropriate client grant. The revocation tool prepares another dedicated name. No real SMS or company data is used. The screenshots are actual browser views, except the clearly labelled restart log extract. The video is captured from live Chromium frames, with intentional holds for readability and no audio. Review the video before inserting it into a slide.

Local run (Node/pnpm and Docker as for normal E2E; ffmpeg and ffprobe must be on PATH):

```bash
pnpm e2e:install
node tests/e2e/run.mjs --config=playwright.presentation.config.ts
node tests/e2e/restart-check.ts > /tmp/presentation-restart.log
cd tests/e2e
node presentation/restart-evidence.mjs /tmp/presentation-restart.log
```

The capture uses only the default disposable E2E project, not the developer sandbox. A fresh CI runner starts a clean sandbox. For a local rerun after an interrupted revocation, use the existing revocation recovery instructions before repeating; do not reset a developer sandbox. The ordinary E2E command does not run this suite. Generated media is in `tests/e2e/presentation-artifacts/`; intermediate frames are in `tests/e2e/presentation-work/`. No traces, tokens, private keys, raw logs or intermediate frames are uploaded. Credential entry and role switching occur before or between capture segments.
