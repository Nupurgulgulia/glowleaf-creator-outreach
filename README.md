# Glowleaf Creator Outreach

Upload one Excel workbook; the app emails every invited creator, negotiates inside hard fee limits,
escalates off-brief requests, and sends the brand manager one summary. Every invitation closes as
CONFIRMED, DECLINED, NO_RESPONSE or ESCALATED within two hours of upload.

Live app: https://glowleaf-creator-outreach-rho.vercel.app (health: `/api/health`)

Principle: plain code decides every fee and every send. The language model only reads replies.

## Stack
Next.js 16 (App Router, TypeScript) on Vercel (Singapore) · Neon Postgres (PGlite in-memory for tests and local dev) · Resend · Anthropic API · SheetJS · Vitest

## Local setup
```bash
npm install
cp .env.example .env.local   # fill in values; DRY_RUN=true sends nothing
npm run dev                   # http://localhost:3000
npm test
```

## Status
- [x] Step 1: skeleton, public landing page and `GET /api/health`, deployed to Vercel from `main`
- [x] Step 2: intake (parser, validator, 422 report, file-problem email)
- [x] Step 3: run factory, invitations at the standard fee (DRY_RUN), outbox, upload page and run board
- [x] Step 4: policy engine, state machine, executor (row locks, guardrail, escalation email), golden run with structured replies
- [x] Step 5: reply cleaner, amount parser, rules + Claude classifier with cross-checks, POST /api/replies, reply simulator, 41-reply golden set
- [x] Step 6: timers (exactly-once), tick worker, hard stop, completion detector, summary email, invariant checker, live golden run
- [x] Step 7: real mail via Resend (retries with backoff, idempotency keys, threading headers), test-delivery mode, inbound email webhook
- [ ] Step 8: polish, CI, demo script

## API (so far)
`POST /api/runs` accepts the workbook as multipart `file` (any single file field works), JSON
`{"file_base64": "...", "filename": "...", "timing": {...}}`, or a raw .xlsx body.

A bad file returns HTTP 422 and emails the error list to every valid manager address in the file:
```json
{"status":"REJECTED","errors":[{"code":"UNKNOWN_CREATOR","sheet":"Invitations","row":3,"field":"creator_id","message":"INV-002 refers to C009, which is not on the Creators sheet"}],"creator_emails_sent":0,"manager_notified":["manager@example.com"]}
```
Error codes: `FILE_UNREADABLE`, `MISSING_SHEET`, `MISSING_COLUMN`, `EMPTY_INVITATIONS`, `UNKNOWN_CREATOR`,
`CREATOR_NO_EMAIL`, `BAD_EMAIL`, `NO_MANAGER_EMAIL`, `DUPLICATE_ID`, `BAD_FEE`, `MAX_BELOW_STANDARD`,
`MISSING_VALUE`, `BAD_DATE`. Request problems return 400/413 JSON (`NO_FILE`, `BAD_JSON`, `BAD_TIMING`, `FILE_TOO_LARGE`).

`POST /api/replies` takes `{"invite_id": "INV-001", "from": "creator@example.com", "body": "Can you do 12k?", "subject"?: "...", "message_id"?: "...", "run_id"?: "..."}`
and returns 202 with the rule applied, 200 for a duplicate `message_id`, 404 for an unknown invitation, and 409 when the
invitation is already closed (the reply is logged, nothing is sent). Without `ANTHROPIC_API_KEY` the rule-based classifier is used.

## Email
- `DRY_RUN=true` (default) records every email in the outbox and sends nothing.
- `DRY_RUN=false` + `RESEND_API_KEY` sends through Resend. Each send is retried up to 3 times (backoff on 429/5xx/network
  errors) with a stable `Idempotency-Key`, so a retry never produces a second copy. A send that still fails escalates the
  invitation to the manager instead of leaving the creator waiting.
- Every email in a conversation carries `Message-ID`, `In-Reply-To` and `References` so it threads in the inbox.
- **Test-delivery mode** (`MAIL_TEST_RECIPIENT`): without a verified domain Resend only delivers to the account owner, so
  every email goes to that inbox, with "(for creator@...)" in the subject and a note at the top. The outbox and the summary
  still show the real recipients. Unset it once a domain is verified.

### Replies by email
Invitations set `Reply-To: reply+INV-001.<run8>@REPLY_DOMAIN`. Use your Resend receiving address domain
(`<id>.resend.app`, Emails > Receiving > ... > Receiving address; no domain needed) or a verified domain.
Add a Resend webhook for `email.received` pointing at `POST /api/inbound/email` and put its signing secret in
`RESEND_WEBHOOK_SECRET`. The webhook verifies the signature, fetches the reply from Resend, matches it by the reply+ address
(then subject tag, then sender) and runs it through the same path as `POST /api/replies`. Resend retries are deduplicated
by email id. In test-delivery mode, replying from the tester inbox counts as the creator named in "(for ...)".

## Scheduling
Timers advance whenever the app is used: every `GET /api/runs/{id}`, every run-board poll (every 3 s), every reply and every
upload runs the due work for that run. On top of that, something should call `POST /api/tick` every minute:
- **Recommended:** a free every-minute job at cron-job.org (or any cron service) calling `POST https://<app>/api/tick`.
- **Backup:** `.github/workflows/tick.yml` calls it every 5 minutes from GitHub Actions (best effort).
If `TICK_SECRET` is set on the server, send it as `x-tick-secret` or `Authorization: Bearer <secret>` (and add it as a
GitHub Actions secret). Vercel Hobby cron only runs once a day, so it is not used. A tick only does work that is already
due, so extra calls are harmless.

## Tests
`npm test` runs everything in-process on an in-memory Postgres (PGlite). `E2E_BASE_URL=https://<app> npm run test:live`
runs the 12-invitation golden run against a deployment with real 20-second waits and checks every invariant.
