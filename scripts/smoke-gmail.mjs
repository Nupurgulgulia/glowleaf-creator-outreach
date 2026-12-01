#!/usr/bin/env node
/**
 * Live smoke test with real email (brief section 14, item 9). Needs the app running with Gmail (MAIL_PROVIDER=gmail,
 * MAIL_MODE=live) and a SECOND Gmail account to act as the creator and the manager:
 *
 *   SMOKE_MAILBOX=creator.test@gmail.com SMOKE_APP_PASSWORD="abcd efgh ijkl mnop" npm run smoke:gmail [-- https://app-url]
 *
 * 1. Uploads one invitation addressed to the test mailbox (it is also the manager, so the summary lands there too).
 * 2. Waits for the invitation in the test inbox, replies in the same thread asking above the maximum (18,000).
 * 3. Checks exactly one counter arrives in the same thread at the maximum (14,000), then replies "yes".
 * 4. Checks the confirmation, the "Creator outreach summary", and the downloadable log.
 * Polling GET /api/runs/{id} makes the app check its own inbox, as the run board does. Takes 1-3 minutes.
 * The app password is only used to log in to the test mailbox and is never printed.
 */
import * as XLSX from "xlsx";
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

const BASE = (process.argv[2] ?? process.env.APP_URL ?? "https://glowleaf-creator-outreach-rho.vercel.app").replace(/\/$/, "");
const MAILBOX = process.env.SMOKE_MAILBOX;
const PASSWORD = process.env.SMOKE_APP_PASSWORD?.replace(/\s+/g, "");
const STANDARD = 10000;
const MAX = 14000;
const TIMEOUT_MS = 4 * 60_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!MAILBOX || !PASSWORD) {
  console.error("Set SMOKE_MAILBOX and SMOKE_APP_PASSWORD (a Gmail app password for a test account that is not the app's own).");
  process.exit(2);
}

let failures = 0;
const ok = (cond, what) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${what}`);
  if (!cond) failures++;
  return cond;
};

function workbook() {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"],
    ["C1", "Smoke Test Creator", MAILBOX, "Skincare", STANDARD, MAX],
  ]), "Creators");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"],
    ["INV-001", "C1", "Glow Serum Launch (smoke test)", "1 Reel and 2 Stories", "2026-12-15", MAILBOX],
  ]), "Invitations");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

const imap = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user: MAILBOX, pass: PASSWORD }, logger: false });
const smtp = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: MAILBOX, pass: PASSWORD } });

/** Messages in the test inbox since `since` that match `test`, parsed. */
async function inbox(since, test) {
  const lock = await imap.getMailboxLock("INBOX");
  try {
    const uids = (await imap.search({ since }, { uid: true })) || [];
    const out = [];
    for (const uid of uids) {
      const msg = await imap.fetchOne(String(uid), { source: true }, { uid: true });
      if (!msg?.source) continue;
      const m = await simpleParser(msg.source);
      if (m.date && m.date < since) continue;
      if (test(m)) out.push(m);
    }
    return out;
  } finally {
    lock.release();
  }
}

async function waitFor(what, runId, since, test, { count = 1 } = {}) {
  const until = Date.now() + TIMEOUT_MS;
  while (Date.now() < until) {
    await fetch(`${BASE}/api/runs/${runId}`).catch(() => null); // lets the app poll its own inbox
    const found = await inbox(since, test);
    if (found.length >= count) return found;
    await sleep(8000);
  }
  ok(false, `${what} arrived within ${TIMEOUT_MS / 60000} minutes`);
  return [];
}

const refsOf = (m) => [m.inReplyTo, ...(Array.isArray(m.references) ? m.references : m.references ? [m.references] : [])].filter(Boolean);
const amounts = (text) => [...text.matchAll(/(?:INR|Rs\.?|₹)\s?([\d,]+)/gi)].map((x) => Number(x[1].replace(/,/g, "")));

async function reply(to, original, text) {
  await smtp.sendMail({
    from: MAILBOX,
    to: original.replyTo?.text || original.from?.text,
    subject: original.subject.startsWith("Re:") ? original.subject : `Re: ${original.subject}`,
    inReplyTo: original.messageId,
    references: [...refsOf(original), original.messageId].join(" "),
    text,
  });
}

async function main() {
  const started = new Date(Date.now() - 60_000);
  await imap.connect();

  const fd = new FormData();
  fd.append("file", new File([workbook()], "smoke-gmail.xlsx"));
  const up = await fetch(`${BASE}/api/runs`, { method: "POST", body: fd });
  const created = await up.json();
  if (!ok(up.status === 201, `upload accepted (HTTP ${up.status})`)) throw new Error(JSON.stringify(created));
  const runId = created.run_id;
  const tag = runId.slice(0, 8);
  console.log(`      run ${runId}  ${BASE}/runs/${runId}`);
  const fromRun = (m) => (m.replyTo?.text ?? "").includes(tag) || (m.text ?? "").includes(tag);

  // 1. The invitation
  const [invite] = await waitFor("the invitation", runId, started, (m) => /^\[INV-001\] /.test(m.subject ?? "") && fromRun(m));
  if (!invite) return;
  ok(amounts(invite.text ?? "").every((a) => a === STANDARD), `invitation offers only INR ${STANDARD.toLocaleString("en-IN")}`);
  ok(Boolean(invite.messageId), "invitation has a Message-ID for threading");

  // 2. Ask above the maximum
  await reply(MAILBOX, invite, "Thanks! My rate for this is 18,000 since I have 200k followers.");
  const inThread = (m, after) => refsOf(m).includes(after.messageId);
  const [counter] = await waitFor("the counter", runId, started, (m) => m.messageId !== invite.messageId && inThread(m, invite) && /14,000/.test(m.text ?? ""));
  if (!counter) return;
  ok(amounts(counter.text ?? "").every((a) => a === MAX), `counter is exactly INR ${MAX.toLocaleString("en-IN")} and nothing else`);
  ok(/^(Re: )?\[INV-001\]/.test(counter.subject ?? ""), "counter keeps the [INV-001] subject tag");

  // 3. Accept
  await reply(MAILBOX, counter, "Yes, 14,000 works for me. Let's do it!");
  const [confirm] = await waitFor("the confirmation", runId, started, (m) => inThread(m, counter) && /confirm/i.test(`${m.subject} ${m.text}`));
  if (confirm) ok(amounts(confirm.text ?? "").every((a) => a === MAX), "confirmation states the agreed INR 14,000");
  const counters = await inbox(started, (m) => inThread(m, invite) && /14,000/.test(m.text ?? "") && !/confirm/i.test(`${m.subject} ${m.text}`));
  ok(counters.length === 1, `exactly one counter in the thread (found ${counters.length})`);

  // 4. Summary and log
  const [summary] = await waitFor("the summary", runId, started, (m) => m.subject === "Creator outreach summary" && (m.text ?? "").includes("INV-001"));
  if (summary) ok(summary.text.trim() === "INV-001 | CONFIRMED | 14000", `summary body is exactly the line (got "${summary.text.trim()}")`);

  const run = await (await fetch(`${BASE}/api/runs/${runId}`)).json();
  ok(run.invitations?.[0]?.outcome === "CONFIRMED" && run.invitations[0].agreed_fee === MAX, "run shows CONFIRMED at 14000");
  const check = await (await fetch(`${BASE}/api/runs/${runId}/check`)).json();
  ok(check.ok === true, `invariant checker: ${check.ok ? "all checks hold" : check.violations?.join("; ")}`);
  const txt = await (await fetch(`${BASE}/api/runs/${runId}/log?format=txt`)).text();
  ok(/RECEIVED reply/.test(txt) && /SENT counter/.test(txt) && /SENT confirm/.test(txt), "downloadable log has both replies, the counter and the confirmation");
}

try {
  await main();
} catch (e) {
  ok(false, `smoke test crashed: ${e.message}`);
} finally {
  await imap.logout().catch(() => {});
}
console.log(failures ? `\n${failures} check(s) failed` : "\nAll live checks passed");
process.exit(failures ? 1 : 0);
