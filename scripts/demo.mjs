#!/usr/bin/env node
/**
 * End-to-end demo against a running app. It uses only the public API, the same way a grading script would.
 *   npm run demo                                   # against the live deployment
 *   npm run demo -- http://localhost:3000          # against `npm run dev`
 *
 * 1. Uploads a broken file: expects 422, no creator mail, one file-problem email to the manager.
 * 2. Uploads 12 invitations with 20-second waits and replies so that every rule in the brief fires once.
 * 3. Polls the run (polling is what advances the timers) until the summary goes out.
 * 4. Prints the summary and the result of GET /api/runs/{id}/check (the invariant checker).
 * Open the printed board link to watch it live. Takes about 1-2 minutes. In test-delivery mode about 30 emails reach
 * the test inbox.
 */
import * as XLSX from "xlsx";

const BASE = (process.argv[2] ?? process.env.APP_URL ?? "https://glowleaf-creator-outreach-rho.vercel.app").replace(/\/$/, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CREATOR_HEADER = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
const INVITE_HEADER = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];
const MANAGER = "manager@example.com";

const CASES = [
  { name: "Riya Kapoor", replies: ["Yes, happy to do it!"], expect: "CONFIRMED at the standard fee" },
  { name: "Aman Shah", replies: ["Can you do 12k?"], expect: "asks within max: CONFIRMED at the ask" },
  { name: "Neha Iyer", replies: ["My rate is 18,000 (I have 200k followers)", "I still need 16,000"], expect: "above max: one counter at max, then a polite no" },
  { name: "Kabir Mehta", replies: ["18,000 please", "ok, 14,000 works"], expect: "above max, accepts the counter: CONFIRMED at max" },
  { name: "Ira Das", replies: ["Can I keep exclusivity for 3 months?"], expect: "exclusivity: ESCALATED to the manager" },
  { name: "Dev Rao", replies: ["Can you reuse my content in paid ads?"], expect: "ad reuse: ESCALATED to the manager" },
  { name: "Sara Khan", replies: ["Not interested, thanks"], expect: "plain no: DECLINED" },
  { name: "Arjun Nair", replies: ["hmm, maybe", "let me think"], expect: "unclear twice: one clarification, then DECLINED" },
  { name: "Meera Joshi", replies: ["hmm, maybe", "Yes, 10,000 is fine"], expect: "unclear, then yes: CONFIRMED" },
  { name: "Rohan Gupta", replies: [], expect: "silence: one reminder, then NO_RESPONSE" },
  { name: "Tara Singh", replies: ["@reminder", "Yes"], expect: "answers the reminder: CONFIRMED" },
  { name: "Vikram Bose", replies: ["Please stop emailing me"], expect: "opt-out: DECLINED at once, no reply sent" },
];
const id = (i) => `INV-${String(i + 1).padStart(3, "0")}`;
const email = (i) => CASES[i].name.toLowerCase().replace(" ", ".") + "@example.com";

function workbook(invitations, creators) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([CREATOR_HEADER, ...creators]), "Creators");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([INVITE_HEADER, ...invitations]), "Invitations");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

async function upload(bytes, filename, timing) {
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], filename));
  if (timing) fd.append("timing", JSON.stringify(timing));
  const res = await fetch(`${BASE}/api/runs`, { method: "POST", body: fd });
  return { status: res.status, body: await res.json() };
}

async function reply(runId, i, body) {
  const res = await fetch(`${BASE}/api/replies`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ run_id: runId, invite_id: id(i), from: email(i), body }),
  });
  const b = await res.json();
  const inv = b.invitation ?? {};
  console.log(`  ${id(i)} <- "${body}"  =>  ${res.status} ${inv.outcome ?? inv.stage ?? b.code ?? ""}${b.rule ? ` (${b.rule})` : ""}${b.emails_sent?.length ? ` sent ${b.emails_sent.join("+")}` : ""}`);
  if (res.status !== 202) throw new Error(`reply to ${id(i)} failed: ${JSON.stringify(b)}`);
}

const getRun = async (runId) => (await fetch(`${BASE}/api/runs/${runId}`)).json();

async function main() {
  console.log(`Glowleaf demo against ${BASE}\n`);
  const health = await (await fetch(`${BASE}/api/health`)).json();
  console.log(`mail mode: ${health.mail_mode} · classifier: ${health.configured?.classifier ? "Claude" : "rules only"}\n`);

  // 1. A broken file is rejected as a whole.
  console.log("1) Broken file (INV-002 points at a creator that doesn't exist, INV-003 has no manager)");
  const bad = await upload(
    workbook(
      [
        ["INV-001", "C1", "Glow Serum Launch", "1 Reel", "2026-12-15", MANAGER],
        ["INV-002", "C9", "Glow Serum Launch", "1 Reel", "2026-12-15", MANAGER],
        ["INV-003", "C1", "Glow Serum Launch", "1 Reel", "2026-12-15", ""],
      ],
      [["C1", "Riya Kapoor", "riya.kapoor@example.com", "Skincare", 10000, 14000]],
    ),
    "broken.xlsx",
  );
  console.log(`  HTTP ${bad.status} ${bad.body.status} · creator emails sent: ${bad.body.creator_emails_sent} · manager notified: ${bad.body.manager_notified?.join(", ")}`);
  for (const e of bad.body.errors ?? []) console.log(`  - ${e.code}: ${e.message}`);
  if (bad.status !== 422) throw new Error("expected 422");

  // 2. The full negotiation.
  console.log("\n2) Twelve invitations, 20-second reminder and final waits");
  const up = await upload(
    workbook(
      CASES.map((_, i) => [id(i), `C${i + 1}`, "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", MANAGER]),
      CASES.map((c, i) => [`C${i + 1}`, c.name, email(i), "Skincare", 10000, 14000]),
    ),
    "demo.xlsx",
    { reminder_after_s: 20, final_after_s: 20, hard_stop_s: 180 },
  );
  if (up.status !== 201) throw new Error(`upload failed: ${JSON.stringify(up.body)}`);
  const runId = up.body.run_id;
  console.log(`  run ${runId}: ${up.body.invitations.length} invitations sent at the standard fee`);
  console.log(`  watch it live: ${BASE}/runs/${runId}\n`);

  for (const [i, c] of CASES.entries()) {
    if (c.replies[0] === "@reminder") continue; // answers only after its reminder arrives
    for (const text of c.replies) await reply(runId, i, text);
  }

  const tara = CASES.findIndex((c) => c.replies[0] === "@reminder");
  console.log(`\n  waiting for the reminders (${id(tara)} will answer its reminder)...`);
  let view = await getRun(runId);
  for (let n = 0; n < 40 && view.invitations.find((x) => x.invite_id === id(tara)).reminder_count === 0; n++) {
    await sleep(3000);
    view = await getRun(runId);
  }
  await reply(runId, tara, "Yes");

  console.log("\n  waiting for the final cut-off and the summary...");
  for (let n = 0; n < 60 && view.status !== "COMPLETE"; n++) {
    await sleep(3000);
    view = await getRun(runId);
  }
  if (view.status !== "COMPLETE") throw new Error(`run did not complete: ${view.status}`);
  const secs = Math.round((new Date(view.summary_sent_at) - new Date(view.created_at)) / 1000);

  console.log(`\n3) Results (complete in ${secs}s)`);
  for (const [i, c] of CASES.entries()) {
    const inv = view.invitations.find((x) => x.invite_id === id(i));
    console.log(`  ${id(i)}  ${(inv.outcome + (inv.agreed_fee ? ` ${inv.agreed_fee}` : "")).padEnd(17)} ${c.expect}`);
  }

  const outbox = (await (await fetch(`${BASE}/api/runs/${runId}/outbox`)).json()).messages;
  const summary = outbox.find((m) => m.kind === "SUMMARY");
  console.log(`\n  Summary email to ${summary.to}, subject "${summary.subject}":`);
  console.log(summary.body.split("\n").map((l) => `    ${l}`).join("\n"));

  const check = await (await fetch(`${BASE}/api/runs/${runId}/check`)).json();
  console.log(`\n4) Safety checks: ${check.ok ? `all ${check.checked.length} hold` : "FAILED"}`);
  for (const v of check.violations) console.log(`  ✕ ${v}`);
  const log = await (await fetch(`${BASE}/api/runs/${runId}/log?format=json`)).json();
  const by = (d) => log.entries.filter((e) => e.direction === d).length;
  console.log(`\n5) Conversation log: ${log.entries.length} entries (${by("sent")} emails sent, ${by("received")} received, ${by("system")} decisions and events)`);
  const thread = log.entries.filter((e) => e.invite_id === "INV-003" && (e.email || e.type === "REPLY_CLASSIFIED" || e.type === "DECISION"));
  console.log("  INV-003, as the thread view shows it:");
  for (const e of thread) console.log(`    ${e.at_ist.slice(11, 19)}  ${e.summary.slice(0, 110)}${e.rule ? ` [${e.rule}]` : ""}`);
  console.log(`\nBoard:            ${BASE}/runs/${runId}`);
  console.log(`Conversation log: ${BASE}/runs/${runId}/log`);
  console.log(`Thread INV-003:   ${BASE}/runs/${runId}/invitations/INV-003`);
  console.log(`Transcript:       ${BASE}/api/runs/${runId}/log?format=txt`);
  if (!check.ok) process.exit(1);
}

main().catch((e) => {
  console.error(`\nDemo failed: ${e.message}`);
  process.exit(1);
});
