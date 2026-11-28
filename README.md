# Glowleaf Creator Outreach

Upload one Excel workbook; the app emails every invited creator, negotiates inside hard fee limits,
escalates off-brief requests, and sends the brand manager one summary. Every invitation closes as
CONFIRMED, DECLINED, NO_RESPONSE or ESCALATED within two hours of upload.

Live app: https://glowleaf-creator-outreach-rho.vercel.app (health: `/api/health`)

Principle: plain code decides every fee and every send. The language model only reads replies.

## Stack
Next.js 16 (App Router, TypeScript) on Vercel · Supabase Postgres · Resend · Anthropic API · SheetJS · Vitest

## Local setup
```bash
npm install
cp .env.example .env.local   # fill in values; DRY_RUN=true sends nothing
npm run dev                   # http://localhost:3000
npm test
```

## Status
- [x] Step 1: skeleton, public landing page and `GET /api/health`, deployed to Vercel from `main`
- [ ] Step 2: intake (parser, validator, 422 report, file-problem email)
- [ ] Steps 3 to 8: see build plan
