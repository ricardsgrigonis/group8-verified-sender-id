# M3 web interface: acceptance and demonstration

**Already opened the sandbox from the README?** Keep that tab open. Go straight to [Prepare the browser](#prepare-the-browser), then follow [actions A–E](#demonstration-sequence) in the running sandbox. Only [action F](#f-revocation-and-resynchronisation) needs the older script-based lab on port 13080.

M3 adds a browser interface to the accepted M2 lab, in Latvian with an English option. An organisation applies for a sender name, a verifier reviews and registers it on the blockchain, and the simulated operators LMT, Tele2 and Bite decide on SMS from their own local registry copies. This guide gives the setup, the automated check, and a browser walkthrough of the six demonstration actions, with what each one shows in business terms. Screens and technical details are in the [web interface guide](web-interface.md).

All identities, companies, evidence and SMS traffic are synthetic. Nothing connects to real operators or registers.

## Start the older script-based lab (port 13080)

Use the same prerequisites as the [M2 guide](m2-acceptance-and-business-guide.md).

| Situation | Command |
| --- | --- |
| Fresh Docker lab | `bash scripts/m3-lab.sh fresh` |
| Existing, deployed and seeded lab in its original checkout | `bash scripts/m3-lab.sh existing` |
| M2 lab already running | `bash scripts/m3-lab.sh web` |

Each command builds the interface, starts the three operator sync workers and serves the interface on <http://127.0.0.1:13080>. In GitHub Codespaces, open the **Ports** view and open port 13080 in the browser.

### Automated check

```bash
bash scripts/m3-lab.sh check
```

A pass ends with:

```text
PASS: M2 NestJS/PostgreSQL/SenderRegistry approval, appeal, audit and duplicate acceptance.
PASS: M3 Latvian web interface, security headers and same-origin API proxy.
```

The check registers new synthetic names permanently on the lab chain. On a lab where a demonstration has already registered `CSDD`, `CSDD-LV` or `Swedbnk`, the M2 part prints a note such as `note: csdd is already registered on this lab chain` and checks the "already registered" result instead of the review flag.

## Prepare the browser

The interface opens in Latvian. Use **LV | EN** in the top bar to switch the whole interface to English at any time; this guide uses the Latvian labels.

Open **Darbojas kā** (English: **Acting as**) at the bottom of the sidebar (or `/loma`).

The key files below belong to the older lab scripts. In the single-command sandbox, print all keys with `docker compose -f compose.sandbox.yaml --profile tools run --rm tokens` instead ([quick start](../README.md#quick-start-the-whole-lab-with-one-command)); the seeded sender is the `senderId` in that output.

- **Actors:** paste each token from `infra/besu/generated/m2/tokens.json` into its row: `applicant-a`, `applicant-b`, `reviewer-a`, `reviewer-b`. The interface checks that the token belongs to that actor. **Izmantot** switches between connected actors.
- **SMS participants:** paste `aggregatorA`, `aggregatorB`, `clientGood` and `clientOther` from `infra/besu/generated/api/secrets.json`. Each key is checked against the aggregator or client account it belongs to, and a key in the wrong row is refused.
- Copy each value completely. The keys can contain `-`, and double-clicking in many editors stops at a hyphen and selects only part of the key.
- Keys stay in the tab's memory only. Reloading the page clears them. Do not paste keys into chat, screenshots or issue reports.

## Demonstration sequence

| # | Action | Screens | Expected result |
| --- | --- | --- | --- |
| A | Register a sender name | Jauns pieteikums → Pieteikumu rinda → Reģistrācija ķēdē | `ACTIVE` with a transaction hash |
| B | A duplicate is rejected | Jauns pieteikums, verifier detail | "Jau aizņemts", approval blocked |
| C | A look-alike goes to human review and appeal | Jauns pieteikums → verifier → applicant appeal → second verifier | Flagged, rejected, appeal upheld by another verifier |
| D | Route authorisation | Verifier detail, Reģistra kopijas, SMS pārbaude | The verifier allows an SMS company for the name; all operators copy it |
| E | Simulated SMS | SMS pārbaude | ALLOW or BLOCK per operator, with reason and snapshot block |
| F | Revocation and resynchronisation | Reģistra kopijas, SMS pārbaude, terminal | Tele2 lags, goes stale, then catches up |

Registered names stay reserved on the chain permanently, also after revocation. Choose a new name for action A in each demonstration, for example your own test name.

### A. Register a sender name

1. As `applicant-a`, open **Jauns pieteikums** and enter an unused name. The four rules tick off while typing, and the canonical lower-case form is shown. Submit.
2. The detail view shows **Iesniegts** and the name assessment **Pieejams**.
3. Switch to `reviewer-a`. Open **Pieteikumu rinda** → **Gaida lēmumu** and the new application. **Apstiprināt** explains that it is blocked until the company check has passed.
4. Run the company check with **Demo A — aktīvs uzņēmums**. Both checks show ✓. Approve with a reason.
5. The status is **Apstiprināts, gaida ķēdi**: approved, but not yet on the chain. Open **Reģistrācija ķēdē** → **Gaida ķēdi** and press **Reģistrēt blokķēdē**. After a few seconds the status is **Aktīvs** with the transaction hash.
6. As `applicant-a`, the timeline ends in **Aktīvs**.

**Business meaning:** the verifier's approval and the chain registration are separate steps. The name becomes active only after the blockchain confirms the matching registration event, and every step is in the audit history. The company check is simulated: the blockchain records the decision, not proof of the company's identity.

### B. A duplicate is rejected

1. As `applicant-b`, submit the name from A in different letter case.
2. The assessment is **Jau aizņemts** with the warning **Jau reģistrēts ķēdē**.
3. As a verifier, run the company check with **Demo B**. **Apstiprināt** then explains that the name is already registered and cannot be approved.

**Business meaning:** upper and lower case count as the same name, so `CSDD` and `csdd` cannot belong to two organisations. The smart contract enforces this uniqueness for every participant, independently of the interface.

### C. A look-alike goes to human review and appeal

1. As `applicant-a`, submit `Swedbnk`. It is flagged **Līdzīgs aizsargātam vārdam** (one character away from the protected `Swedbank`).
2. As `reviewer-a`, run the company check and reject with a reason, for example "Tiesības uz vārdu nav pierādītas".
3. As `applicant-a`, open the application and submit an appeal.
4. As `reviewer-a`, open the appeal from **Pieteikumu rinda** → **Apelācijas**. The decision is locked: the appeal must be decided by another verifier.
5. As `reviewer-b`, reject again. The applicant's timeline ends in **Apelācija: noraidījums atstāts spēkā**.

Do not approve and register `Swedbnk` in a demonstration. It would stay reserved on the lab chain.

**Business meaning:** the similarity check is a heuristic that flags names for a human decision. It can flag legitimate variants such as `SwedbankLV` (a brand variant) and miss others. An appeal gets an independent second decision, and an appeal alone never activates a name.

### D. Route authorisation

The lab's seeded sender (`senderId` in `infra/besu/generated/api/fixture.json`) was registered with **Academic demo aggregator A** authorised. In **Reģistra kopijas** it is the only name with an aggregator in the last column. Names registered in action A have none.

1. As `reviewer-a`, open the name from action A (**Reģistrācija ķēdē** → **Aktīvie**). In **SMS uzņēmumi ar atļauju**, enter a reason and press **Atļaut** for **Academic demo aggregator A**. After a few seconds the row shows **Atļauts**.
2. In **Reģistra kopijas** the name now lists aggregator A at all three operators.
3. On **SMS pārbaude**, that name with **Agregators A** and **Klients ar atļauju** is now blocked with **Klientam nav atļaujas šim vārdam** instead of the aggregator reason: the SMS company may send it, but none of its client accounts has permission yet.
4. **Atsaukt atļauju** withdraws it again; the copies and the SMS result follow.

**Business meaning:** registering a name does not let anyone send with it. The verifier separately authorises which SMS companies may use it, and the operators check that permission.

### E. Simulated SMS

Open **SMS pārbaude**. Each check is sent to all three operators at once.

| Sender name | SMS company | Client account | Expected at each operator |
| --- | --- | --- | --- |
| seeded sender | Agregators A | Klients ar atļauju | **ATĻAUT** |
| seeded sender | Agregators A | Klients bez atļaujas | **BLOĶĒT**, Klientam nav atļaujas šim vārdam |
| seeded sender | Agregators B | Klients ar atļauju | **BLOĶĒT**, Agregatoram nav atļaujas šim vārdam |
| `SWEDBANK` | Agregators A | Klients ar atļauju | **BLOĶĒT**, Vārds nav reģistrēts |
| name from A | Agregators A | Klients ar atļauju | **BLOĶĒT**, Agregatoram nav atļaujas šim vārdam |

Each card shows the snapshot block the operator used.

**Business meaning:** an SMS with a sender name that is not registered is blocked, which stops impersonation through the shared registry. An authorised SMS company does not authorise every one of its customers: each client account needs its own permission. Operators decide from their own local copy, never by querying the blockchain per message, and they do not inspect message content.

### F. Revocation and resynchronisation

Revocation stays a script. Open **Reģistra kopijas** next to a terminal and run the M1 revocation test with the M3 Compose files:

```bash
DC=(docker compose -p trusted-sender-registry --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml -f compose.postgres.yaml -f compose.sync.yaml \
  -f compose.api.yaml -f compose.nest.yaml -f compose.m2.yaml -f compose.web.yaml \
  --profile besu --profile db --profile sync --profile api --profile nest --profile web)

"${DC[@]}" run --rm api-revocation-smoke prepare

# Do not pause between stop and revoke: the test requires a fresh Tele2 copy.
"${DC[@]}" stop sync-tele2
"${DC[@]}" run --rm api-revocation-smoke revoke

# Always restart the stopped worker, even if revoke reported an error.
"${DC[@]}" start sync-tele2
"${DC[@]}" run --rm api-revocation-smoke recover
```

The test sender's name is in `infra/besu/generated/api/revocation-test.json` (it starts with `R8`). Type it into the comparison filter. Observed on the development lab:

| Stage | LMT | Tele2 | Bite |
| --- | --- | --- | --- |
| After `prepare` | Aktīvs, fresh | Aktīvs, fresh | Aktīvs, fresh |
| After `stop sync-tele2` and `revoke` | **Atsaukts** | still **Aktīvs**, 61 s old, **Novecojusi** | **Atsaukts** |
| After `start sync-tele2` and `recover` | Atsaukts | **Atsaukts**, fresh | Atsaukts |

While Tele2 is stopped, the comparison row is highlighted because the copies disagree. The script's own output shows the SMS decisions: Tele2 first allows the revoked sender from its old copy, then blocks with `SNAPSHOT_STALE` after 60 seconds. After the restart it blocks with `SENDER_REVOKED`. Checking the name on **SMS pārbaude** during the test shows the same decisions. Do not repeat `revoke` after it has reported a transaction: see section D of the [M1 guide](m1-acceptance-and-business-guide.md#d-real-revocation-and-temporarily-disconnected-operator).

**Business meaning:** a confirmed revocation does not reach every operator at the same moment. An operator may briefly accept a revoked name from its last copy. The freshness limit bounds that window: an operator whose copy is too old blocks all SMS until it has caught up.

## What the interface does not claim

- An allowed SMS does not prove the message is harmless. A stolen account of an authorised SMS company and client can still misuse a valid name.
- Operators do not update instantly. The registry copies show the delay instead of hiding it.
- The company check, representatives and protected names are synthetic fixtures, and naming rights rest on the verifier's judgment.
- The four blockchain validators agree on blocks. That is not a company check: the verifier makes that decision.
- The lab runs on one machine. Logically separate operator copies in one database are not independent telecom infrastructure.

## Verified

On 2026-11-21 in a 4-core GitHub Codespace:

- `bash scripts/m3-lab.sh check` passed with both PASS lines, including the note for a registered demo name.
- The revocation sequence in section F passed all three stages, with the operator copies observed as in the table.
- Each M3 pull request passed the contract tests, the M1 integration, the M2 review workflow on a fresh lab and the M3 web workflow on a fresh lab before merging. [#6](https://github.com/ricardsgrigonis/group8-verified-sender-id/pull/6) · [#7](https://github.com/ricardsgrigonis/group8-verified-sender-id/pull/7) · [#8](https://github.com/ricardsgrigonis/group8-verified-sender-id/pull/8) · [#9](https://github.com/ricardsgrigonis/group8-verified-sender-id/pull/9) · [#10](https://github.com/ricardsgrigonis/group8-verified-sender-id/pull/10)
- The applicant, verifier and operator screens were tested manually in the browser.
