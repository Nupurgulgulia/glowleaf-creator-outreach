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
- [ ] Steps 5 to 8: see build plan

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
