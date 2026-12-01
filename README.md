# Glowleaf Creator Outreach

Upload one Excel workbook. The app emails every invited creator, negotiates inside hard fee limits, escalates
off-brief requests to the manager, and sends each brand manager one summary. Every invitation closes as
CONFIRMED, DECLINED, NO_RESPONSE or ESCALATED within two hours of upload.

**Live app:** https://glowleaf-creator-outreach-rho.vercel.app (no login; health check at `/api/health`)

**Principle:** plain code decides every fee and every send. The language model only reads replies, and its answer is
cross-checked before the code uses it.

## Quick demo
```bash
npm install
npm run demo                         # against the live app (about 1-2 minutes)
npm run demo -- http://localhost:3000   # against `npm run dev`
```
The demo uploads a broken file (expects 422 and no creator email), then 12 invitations with 20-second waits and
replies that make every rule fire once. It prints each outcome, the exact summary email and the safety-check result,
plus a link to the run board so you can watch it live.

## Pages
- `/` upload a workbook; recent runs underneath.
- `/runs` (or `/dashboard`) the dashboard: KPI tiles with sparklines, outcome mix, outcomes per run, why invitations closed (by rule), negotiation funnel, agreed fee vs the approved range, agreed fees over time, time to close, emails by type and escalation reasons. Date-range and campaign filters scope every chart; every chart has a hover tooltip and a table view; light and dark themes.
- `/runs/{id}` one run: invitations with the rule and reason that closed each, a "Why each outcome" tab, every email, the audit log and the safety-check result.

## How it behaves
| Creator does | App does | Rule |
|---|---|---|
| Opts out ("stop emailing me") | Closes at once as DECLINED, marks do-not-contact, sends nothing back | D1 |
| Asks for exclusivity or ad / content reuse | ESCALATED: `ESCALATION [INV-x]` email to the manager, optional hold note to the creator | D2 |
| Says yes | CONFIRMED at the outstanding offer (standard fee, or max after a counter) | D3 |
| Asks at or below the standard fee | CONFIRMED at the ask (`CONFIRM_BELOW_STANDARD_AT_ASK`) | D4 |
| Asks above standard, at or below max | CONFIRMED at the ask | D5 |
| Asks above max | One counter at exactly max | D6 |
| Still above max after the counter | Polite no, DECLINED | D7 |
| Says no | DECLINED (polite note only if a counter was made) | D8 |
| Unclear | One clarification question | D9 |
| Still unclear | DECLINED | D10 |
| Auto-reply / out of office | Ignored | D11 |
| Silent | One reminder, then NO_RESPONSE | D12, D13 |
| Replies after closing | Logged only, nothing sent (HTTP 409) | D14 |

Priority when a reply says several things: opt-out > off-brief > fee > yes/no > unclear. Anything still open at the hard
stop closes (NO_RESPONSE if never answered, otherwise DECLINED), and the summary goes out once every invitation is closed.

Each manager gets exactly one email titled `Creator outreach summary` whose body is only lines like
`INV-001 | CONFIRMED | 12000` (fee `-` unless confirmed), sorted by invitation id.

## Negotiation writer (AI drafts, code decides)
Code decides **what** to do and which numbers are allowed; a language model decides **how** to say it.
For every creator email the app builds a *decision contract*: the action (INVITE, REMINDER, CLARIFY, COUNTER, CONFIRM,
POLITE_DECLINE, HOLD, INFO_ANSWER), the only amounts allowed (the standard fee, the max fee for a counter, or the agreed
fee), the brief's facts, the creator's last message with its key points, and a summary of the thread. Claude
(`ANTHROPIC_COMPOSER_MODEL`, default `claude-sonnet-5-5`) drafts inside that contract. Code then checks the draft:
only allowed amounts (no follower counts, no other offers, nothing in words), required facts present, no hint of a
maximum before a counter, none of the promise words, 60 to 170 words, signed `SENDER_NAME`, no sentence repeated from
the thread. A failing draft is redrafted once with the reasons; if it fails again the plain template is sent. Every
contract, draft, validation result and fallback is in the conversation log (`DECISION`, `EMAIL_COMPOSED`).
Without `ANTHROPIC_API_KEY` the plain templates are used and the rule-based classifier reads replies.

Factual questions about the deliverables, deadline, fee, product or campaign are answered from the brief only, then the
offer is restated (rule D15, at most two per invitation). Requests for a payment advance, free products, extra or
different deliverables, a deadline change or a contract are escalated like exclusivity and ad reuse, with a category.

## Manager decisions on escalations
The app never agrees or refuses an off-brief request on its own. Each `ESCALATION [INV-x]` email links to the run board
(`/runs/{id}?invite=INV-x`), where the manager can **approve at a fee up to the max** or **decline politely**. The app then
sends the creator exactly one email (`[INV-x] Confirmed: ...` at that fee, or a polite close with no fee) and logs
`MANAGER_APPROVED` / `MANAGER_DECLINED`. The invitation's outcome stays `ESCALATED` (that is what the summary reported);
the decision, fee and time are stored beside it and shown on the board and the dashboard. The same gates apply as for
every other email: row lock, guardrail, a database constraint (approved fee <= max, escalated only, decided once), and the
invariant checker.

## Safety
- **Three gates on every creator email:** the policy engine only proposes fees from {standard, max, agreed ask at or below
  max}; a guardrail re-checks the recipient, the `[INV-x]` subject tag, budgets and every fee in the text before sending;
  database check constraints refuse a fee above max or a second reminder, clarification or counter.
- **Exactly once:** row locks per invitation, timers claimed with `FOR UPDATE SKIP LOCKED`, a conditional update for the
  summary, unique provider message ids for replies, and Resend idempotency keys for every send.
- **Safety checks:** `GET /api/runs/{id}/check` runs the invariant checker over a run and its outbox and lists any broken
  promise. The run board shows the result at the top. The same checker runs in the test suite, the live golden run and
  the demo.

## API
| Method | Path | What it does |
|---|---|---|
| POST | `/api/runs` | Upload the workbook: multipart (any file field), JSON `{"file_base64", "filename", "timing"}` or a raw .xlsx body. 201 with the run, or 422 with every error |
| GET | `/api/runs?limit=N` | Runs newest first with outcome counts and agreed-fee totals (default 50, max 500) |
| GET | `/api/runs/{id}` | Run status, counts, every invitation and the audit log (also advances due timers) |
| GET | `/api/runs/{id}/outbox` | Every email sent and received, oldest first |
| GET | `/api/runs/{id}/check` | Invariant checker: `{"ok": true, "violations": [], "checked": [...]}` |
| POST | `/api/runs/{id}/invitations/{inviteId}/resolve` | Manager decision on an escalation: `{"decision": "APPROVE", "fee": 15000}` or `{"decision": "DECLINE"}` (fee never above max). 409 if not escalated or already decided |
| POST | `/api/replies` | A creator reply: `{"invite_id", "from", "body", "subject"?, "message_id"?, "run_id"?}` |
| POST | `/api/inbound/email` | Resend `email.received` webhook (signed) |
| POST/GET | `/api/tick` | Advance every run with work due (for a cron service) |
| GET | `/api/dashboard` | Everything the dashboard charts use: runs, one row per invitation with its closing rule, and email counts |
| GET | `/api/health` | Health and configuration |

A bad file returns HTTP 422 and emails the error list to every valid manager address in the file. No creator is
contacted and nothing is half-imported:
```json
{"status":"REJECTED","errors":[{"code":"UNKNOWN_CREATOR","sheet":"Invitations","row":3,"field":"creator_id","message":"INV-002 refers to C009, which is not on the Creators sheet"}],"creator_emails_sent":0,"manager_notified":["manager@example.com"]}
```
Error codes: `FILE_UNREADABLE`, `MISSING_SHEET`, `MISSING_COLUMN`, `EMPTY_INVITATIONS`, `UNKNOWN_CREATOR`,
`CREATOR_NO_EMAIL`, `BAD_EMAIL`, `NO_MANAGER_EMAIL`, `DUPLICATE_ID`, `BAD_FEE`, `MAX_BELOW_STANDARD`, `MISSING_VALUE`,
`BAD_DATE`. Request problems return 400/413 JSON (`NO_FILE`, `BAD_JSON`, `BAD_TIMING`, `FILE_TOO_LARGE`).

`POST /api/replies` returns 202 with the rule applied, 200 for a duplicate `message_id`, 404 for an unknown invitation and
409 when the invitation is already closed (the reply is logged, nothing is sent). It also accepts the aliases `text`,
`message`, `sender` and `inviteId`, and finds the invitation from a `[INV-001]` subject tag or the sender's address when
`invite_id` is missing.

**Timing.** Defaults: reminder after 40 minutes of silence, close 40 minutes after the reminder (or after a counter or
clarification), hard stop 105 minutes after upload, all inside the 2-hour deadline. For demos and tests, pass
`timing: {"reminder_after_s": 20, "final_after_s": 20, "hard_stop_s": 180}` with the upload.

## Email
- `DRY_RUN=true` (the default) records every email in the outbox and sends nothing.
- `DRY_RUN=false` + `RESEND_API_KEY` sends through Resend. Each send is tried up to 3 times (backoff on 429, 5xx and
  network errors) with a stable `Idempotency-Key`, so a retry never produces a second copy. A send that still fails
  escalates the invitation instead of leaving the creator waiting.
- Emails in a conversation carry `Message-ID`, `In-Reply-To` and `References`, so they thread in the inbox.
- **Test-delivery mode** (`MAIL_TEST_RECIPIENT`): without a verified domain Resend only delivers to the account owner,
  so every email goes to that inbox, with "(for creator@...)" in the subject and a note at the top. The outbox, checks
  and summary still use the real recipients. Unset it once a domain is verified. The live app runs in this mode.

### Replies by email
Invitations set `Reply-To: reply+INV-001.<run8>@REPLY_DOMAIN`. Use your Resend receiving domain (`<id>.resend.app`,
under Emails > Receiving > ... > Receiving address; no domain needed) or a verified domain. Add a Resend webhook for
`email.received` pointing at `/api/inbound/email` and put its signing secret in `RESEND_WEBHOOK_SECRET`. The webhook
checks the signature, fetches the reply from Resend, matches it by the reply+ address (then the subject tag, then the
sender) and handles it exactly like `POST /api/replies`. Resend retries are deduplicated by email id. In test-delivery
mode, a reply from the test inbox counts as the creator named in "(for ...)".

## Scheduling
Timers advance whenever the app is used: every `GET /api/runs/{id}`, every run-board poll (every 3 s), every reply and
every upload runs the due work for that run. On top of that, something should call `POST /api/tick` every minute:
- **Recommended:** a free every-minute job at cron-job.org (or any cron service) calling `POST https://<app>/api/tick`.
- **Backup:** `.github/workflows/tick.yml` calls it every 5 minutes from GitHub Actions (best effort).

If `TICK_SECRET` is set, send it as `x-tick-secret` or `Authorization: Bearer <secret>` (and add it as a GitHub Actions
secret). Vercel Hobby cron only runs once a day, so it is not used. A tick only does work that is already due, so extra
calls are harmless.

## Setup
```bash
npm install
cp .env.example .env.local   # everything is optional locally
npm run dev                  # http://localhost:3000, in-memory database, DRY_RUN
```

| Variable | Needed | Purpose |
|---|---|---|
| `DATABASE_URL` | Production | Postgres connection string (Neon via the Vercel integration). Unset: in-memory PGlite |
| `MAIL_PROVIDER` | | `gmail` (default when Gmail credentials are set), `resend`, or `log` |
| `MAIL_MODE` | Production | `live` to really send; `log_only` records only (refused in production unless `ALLOW_LOG_ONLY=true`). Legacy `DRY_RUN` is still honoured |
| `GMAIL_USER` | For Gmail | The dedicated Gmail account that sends and receives |
| `GMAIL_APP_PASSWORD` | For Gmail | 16-character app password: Google Account > Security > 2-Step Verification (on) > App passwords |
| `SENDER_NAME` | | Display name and sign-off, default `Team Glowleaf` |
| `RESEND_API_KEY` | For Resend | Resend API key |
| `MAIL_FROM` | | Resend sender; defaults to `Team Glowleaf <onboarding@resend.dev>` |
| `MAIL_TEST_RECIPIENT` | Resend, no domain | Deliver every email to this inbox. Never used with Gmail; refused in production unless `ALLOW_TEST_RECIPIENT=true` |
| `REPLY_DOMAIN` | For email replies | Receiving domain for `reply+...@` addresses |
| `RESEND_WEBHOOK_SECRET` | For email replies | Signing secret of the `email.received` webhook |
| `ANTHROPIC_API_KEY` | Recommended | Claude reads replies and drafts every negotiation email; without it rules and templates are used |
| `ANTHROPIC_MODEL` | | Reply classifier, default `claude-haiku-5-5` |
| `ANTHROPIC_COMPOSER_MODEL` | | Negotiation writer, default `claude-sonnet-5-5` |
| `GEMINI_API_KEY` (or `gemini_api_key`) | Alternative | Google Gemini reads replies and drafts emails when no Anthropic key is set |
| `GEMINI_MODEL` | | Gemini model id; default `gemini-flash-latest`, falling back to `gemini-2.5-flash` |
| `LLM_PROVIDER` | | Force `anthropic`, `gemini` or `none` |
| `TICK_SECRET` | Optional | Protects `/api/tick` |
| `APP_URL` | Recommended | Public URL used for the "decide in the app" link in escalation emails |
| `CONFIRM_BELOW_STANDARD_AT_ASK` | | `true` (default): an ask below standard confirms at the ask |
| `HOLD_NOTE_ENABLED` | | `true` (default): send the creator a short hold note when escalating |

The schema is created automatically on first use (idempotent, under an advisory lock).

## Tests
```bash
npm test             # everything, in-process on an in-memory Postgres
npm run typecheck
RUN_LLM_EVALS=1 npm run test:evals   # 25 negotiation scenarios drafted by Claude and scored 1-5 by an LLM judge (needs ANTHROPIC_API_KEY)
E2E_BASE_URL=https://glowleaf-creator-outreach-rho.vercel.app npm run test:live   # golden run against a deployment
```
The suite covers the intake validator, the decision table plus 20,000 random property cases for the policy engine, the
state machine and executor, a 41-reply classifier golden set with model cross-checks, the HTTP routes, exactly-once timers
on a fake clock, chaos checks (concurrent ticks and duplicate replies), Resend sending, retries and threading, the signed
inbound webhook, and the invariant checker over full golden runs.

**CI** (`.github/workflows/ci.yml`) runs typecheck, the full suite and a production build on every push and pull
request. Running the workflow by hand with "live" ticked also runs the live golden run and the demo against the
deployment.

## Layout
```
src/lib/intake     workbook parser and all-or-nothing validator
src/lib/core       policy engine (pure), state machine (pure), executor (one transaction per event), guardrail
src/lib/language   reply cleaner, amount parser, rule classifier, Claude classifier with cross-checks
src/lib/runs       run factory, outreach, timers, tick worker, completion and summary
src/lib/mail       templates, sender (Resend, retries, test delivery), outbox (threading), manager notifier
src/lib/inbound    Resend webhook signature check and received-email fetch
src/lib/testing    invariant checker
src/app            pages (upload, run board) and API routes
scripts/demo.mjs   end-to-end demo against any deployment
```
