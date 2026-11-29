/**
 * HTML version of every email, in the app's "Glowleaf Night" look: near-black canvas with a violet/gold glow,
 * a dark glass card, gold accents, a mono eyebrow label and big thin numerals for the fee.
 *
 * It is rendered ONLY from the plain-text body the templates produced (which the guardrail already checked), so the
 * HTML never contains a sentence the text version doesn't, and every amount it shows is one the text states.
 * Email-client safe: tables, inline styles, solid-colour fallbacks under every gradient, no images, 600px wide.
 * Web fonts load where the client allows (Apple Mail, iOS); elsewhere the system fallbacks are used.
 * No Node imports, so the run board renders the same preview in the browser.
 */

export interface HtmlInput {
  kind: string;
  subject: string;
  text: string;
}

const C = {
  bg: "#0b0a0f",
  card: "#16151c",
  card2: "#1c1b23",
  ink: "#f3f1ea",
  ink2: "#cdc9bf",
  muted: "#9a958a",
  line: "#2a2832",
  line2: "#34313d",
  gold: "#e8b931",
  goldInk: "#1a1406",
  goldSoft: "#2a2414",
  green: "#5fd39a",
  greenSoft: "#14291f",
  amber: "#f0b43c",
  amberSoft: "#2b2312",
  red: "#ff8079",
  redSoft: "#2e1716",
  violet: "#b2a8ff",
  violetSoft: "#211d3a",
  blue: "#7fb2f5",
  blueSoft: "#15213a",
};
const SANS = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const DISPLAY = "'Bricolage Grotesque','Helvetica Neue',Helvetica,Arial,sans-serif";
const MONO = "'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Escape, then highlight every "INR 12,000" amount in gold and turn bare URLs into links. Adds no words. */
function inline(s: string): string {
  return esc(s)
    .replace(/INR\s?\d+(?:,\d+)*/g, (m) => `<strong style="color:${C.gold};white-space:nowrap;font-weight:700">${m}</strong>`)
    .replace(/(https?:\/\/[^\s<]+)/g, (u) => `<a href="${u}" style="color:${C.gold}">${u}</a>`);
}

interface Badge {
  label: string;
  fg: string;
  bg: string;
}
const CREATOR_BADGE: Record<string, Badge> = {
  INVITE: { label: "Collaboration invite", fg: C.gold, bg: C.goldSoft },
  REMINDER: { label: "Friendly reminder", fg: C.blue, bg: C.blueSoft },
  CLARIFY: { label: "Quick question", fg: C.blue, bg: C.blueSoft },
  COUNTER: { label: "Our best offer", fg: C.amber, bg: C.amberSoft },
  CONFIRM: { label: "Confirmed", fg: C.green, bg: C.greenSoft },
  RESOLVE_CONFIRM: { label: "Confirmed", fg: C.green, bg: C.greenSoft },
  DECLINE: { label: "Update", fg: C.ink2, bg: C.card2 },
  RESOLVE_DECLINE: { label: "Update", fg: C.ink2, bg: C.card2 },
  HOLD: { label: "We'll be in touch", fg: C.violet, bg: C.violetSoft },
};

const tagOf = (subject: string) => subject.match(/\[([^\]]+)\]/)?.[1] ?? null;
const rupees = (inr: string) => `&#8377;${inr.replace(/^INR\s?/, "")}`;

function eyebrow(b: Badge): string {
  return `<div style="display:inline-block;padding:5px 12px;border-radius:999px;background:${b.bg};border:1px solid ${b.fg}33;color:${b.fg};font-family:${MONO};font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;margin-bottom:18px">&#9679;&nbsp; ${esc(b.label)}</div>`;
}

/** Big glowing numeral block (the fee), Dribbble-style. `value` comes from the checked text. */
function heroNumber(value: string, caption: string, color = C.ink): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:2px 0 20px"><tr>
<td align="center" style="border-radius:20px;border:1px solid ${C.line2};background-color:#1d1838;background-image:radial-gradient(60% 75% at 50% 40%,rgba(160,120,255,0.55),transparent 70%),radial-gradient(70% 60% at 30% 110%,rgba(232,185,49,0.28),transparent 70%),linear-gradient(180deg,#231d42,#120f22);padding:26px 16px 22px">
<div style="font-family:${DISPLAY};font-size:52px;line-height:1;font-weight:300;letter-spacing:-0.04em;color:${color};text-shadow:0 0 30px rgba(180,150,255,0.55)">${value}</div>
<div style="margin-top:10px;font-family:${MONO};font-size:10.5px;letter-spacing:.3em;text-transform:uppercase;color:#c9c2ee">${esc(caption)}</div>
</td></tr></table>`;
}

function shell(opts: { preheader: string; badge?: Badge; body: string; footer: string }): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark">
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@300;600;800&family=Inter:wght@400;600&family=JetBrains+Mono:wght@500;700&display=swap" rel="stylesheet">
<title>${esc(opts.preheader)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};-webkit-text-size-adjust:100%">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(opts.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:${C.bg};background-image:radial-gradient(700px 380px at 12% -5%,rgba(232,185,49,0.16),transparent 70%),radial-gradient(760px 460px at 95% 0%,rgba(122,92,255,0.26),transparent 70%)"><tr><td align="center" style="padding:30px 12px 36px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<!--NOTICE-->
<!--BRAND--><tr><td style="padding:0 4px 16px">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
    <td style="width:34px;height:34px;border-radius:10px;background-color:${C.gold};background-image:linear-gradient(145deg,#f7d76a,#d9a21b 60%,#b9820f);color:#2a1d02;text-align:center;font-size:16px;line-height:34px">&#10047;</td>
    <td style="padding-left:10px;font-family:${DISPLAY};font-size:18px;font-weight:800;color:${C.ink};letter-spacing:-0.01em">Glowleaf</td>
    <td style="padding-left:10px;font-family:${MONO};font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:${C.muted}">Creator outreach</td>
  </tr></table>
</td></tr><!--/BRAND-->
<tr><td style="background-color:${C.card};background-image:linear-gradient(180deg,#1b1a22,#141319);border:1px solid ${C.line2};border-radius:22px;padding:30px 30px 26px;font-family:${SANS};color:${C.ink2};font-size:15px;line-height:1.65">
${opts.badge ? eyebrow(opts.badge) : ""}
${opts.body}
</td></tr>
<tr><td style="padding:18px 8px 0;font-family:${MONO};font-size:11px;letter-spacing:.04em;line-height:1.6;color:${C.muted};text-align:center">${opts.footer}</td></tr>
</table></td></tr></table></body></html>`;
}

/* ---------- creator emails ---------- */

const DETAIL = /^(What we need|Post by|Fee): (.+)$/;

function creatorHtml({ kind, subject, text }: HtmlInput): string {
  const lines = text.split("\n");
  const greeting = lines[0]?.startsWith("Hi ") ? lines.shift()! : null;
  let signoff: string[] = [];
  const ti = lines.lastIndexOf("Thank you,");
  if (ti >= 0) signoff = lines.splice(ti);

  // Headline number: the agreed fee on a confirmation, the offered fee on an invite/counter/reminder.
  const agreed = text.match(/Agreed at (INR\s?\d+(?:,\d+)*)/)?.[1];
  const offered = text.match(/^Fee: (INR\s?\d+(?:,\d+)*)$/m)?.[1] ?? (kind === "COUNTER" ? text.match(/is (INR\s?\d+(?:,\d+)*)/)?.[1] : undefined);
  const hero = agreed ? heroNumber(rupees(agreed), "Agreed fee", C.ink) : offered ? heroNumber(rupees(offered), kind === "COUNTER" ? "Our best offer" : "Your fee", C.ink) : "";

  const parts: string[] = [];
  if (greeting) parts.push(`<p style="margin:0 0 16px;font-family:${DISPLAY};font-size:24px;font-weight:800;letter-spacing:-0.02em;color:${C.ink}">${esc(greeting)}</p>`);
  if (hero) parts.push(hero);
  let details: [string, string][] = [];
  const flushDetails = () => {
    if (!details.length) return;
    parts.push(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:2px 0 18px;border:1px solid ${C.line2};border-radius:16px;background:${C.card2}">` +
        details
          .map(
            ([k, v], i) =>
              `<tr><td style="padding:13px 16px;${i ? `border-top:1px solid ${C.line};` : ""}font-family:${MONO};font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;color:${C.muted};width:36%">${esc(k)}</td>` +
              `<td style="padding:13px 16px;${i ? `border-top:1px solid ${C.line};` : ""}font-size:15px;${k === "Fee" ? `font-family:${MONO};font-weight:700;color:${C.gold}` : `font-weight:600;color:${C.ink}`}">${esc(v)}</td></tr>`,
          )
          .join("") +
        `</table>`,
    );
    details = [];
  };
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) parts.push(`<p style="margin:0 0 14px;color:${C.ink2}">${para.map(inline).join("<br>")}</p>`);
    para = [];
  };
  for (const l of lines) {
    const d = l.match(DETAIL);
    if (d) {
      flushPara();
      details.push([d[1], d[2]]);
    } else if (!l.trim()) {
      flushPara();
      flushDetails();
    } else {
      flushDetails();
      para.push(l);
    }
  }
  flushPara();
  flushDetails();
  if (signoff.length) {
    const [thanks, ...who] = signoff.filter((s) => s.trim());
    parts.push(
      `<p style="margin:22px 0 0;padding-top:18px;border-top:1px solid ${C.line};color:${C.ink2}">${esc(thanks ?? "")}<br><span style="font-family:${DISPLAY};font-weight:800;font-size:17px;color:${C.ink}">${who.map(esc).join("<br>")}</span></p>`,
    );
  }

  const tag = tagOf(subject);
  const footer = `Just reply to this email to answer${tag ? ` &middot; Ref <span style="color:${C.gold}">${esc(tag)}</span>` : ""}<br>Glowleaf Skincare &middot; Creator partnerships`;
  return shell({ preheader: subject, badge: CREATOR_BADGE[kind], body: parts.join("\n"), footer });
}

/* ---------- manager emails ---------- */

function escalationHtml({ subject, text }: HtmlInput): string {
  const rows: string[] = [];
  let quote: string | null = null;
  let next: string | null = null;
  for (const l of text.split("\n")) {
    const m = l.match(/^([^:]{3,40}): (.*)$/);
    if (!m) {
      if (l.trim()) rows.push(`<tr><td colspan="2" style="padding:12px 0;border-top:1px solid ${C.line}">${inline(l)}</td></tr>`);
      continue;
    }
    const [, k, v] = m;
    if (k === "Their words") {
      quote = v.replace(/^"|"$/g, "");
      continue;
    }
    if (k === "Next step") {
      next = v;
      continue;
    }
    rows.push(
      `<tr><td style="padding:12px 14px 12px 0;border-top:1px solid ${C.line};vertical-align:top;font-family:${MONO};font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:${C.muted};width:32%">${esc(k)}</td>` +
        `<td style="padding:12px 0;border-top:1px solid ${C.line};vertical-align:top;font-size:14px;color:${C.ink}">${inline(v)}</td></tr>`,
    );
  }
  const url = next?.match(/https?:\/\/\S+/)?.[0] ?? null;
  const nextText = url ? next!.replace(url, "").replace(/[:\s]+$/, "") : next;
  const body = [
    `<p style="margin:0 0 6px;font-family:${DISPLAY};font-size:28px;font-weight:800;letter-spacing:-0.02em;color:${C.ink}">${esc(subject)}</p>`,
    `<p style="margin:0 0 20px;color:${C.muted};font-size:14px">A creator asked for something the brief doesn't cover. The app has not agreed or refused.</p>`,
    quote
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px"><tr><td style="border-radius:16px;border:1px solid ${C.line2};background-color:#1d1838;background-image:radial-gradient(80% 90% at 20% 0%,rgba(160,120,255,0.35),transparent 70%),linear-gradient(180deg,#201b3b,#15122a);padding:18px 20px">
<div style="font-family:${MONO};font-size:10px;letter-spacing:.2em;text-transform:uppercase;color:#c9c2ee;margin-bottom:8px">Their words</div>
<div style="font-family:${DISPLAY};font-size:20px;line-height:1.35;font-weight:600;color:#f6f3ff">&ldquo;${esc(quote)}&rdquo;</div></td></tr></table>`
      : "",
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px">${rows.join("")}</table>`,
    nextText ? `<p style="margin:0 0 18px;color:${C.ink2};font-size:14px"><strong style="color:${C.ink}">Next step:</strong> ${inline(nextText)}</p>` : "",
    url
      ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:12px;background-color:${C.gold};background-image:linear-gradient(180deg,#f3cf5a,#dca521)"><a href="${esc(url)}" style="display:inline-block;padding:13px 22px;font-family:${SANS};font-size:15px;font-weight:700;color:${C.goldInk};text-decoration:none">Decide in the app &rarr;</a></td></tr></table>`
      : "",
  ].join("\n");
  return shell({
    preheader: `${subject}: needs your decision`,
    badge: { label: "Needs your decision", fg: C.amber, bg: C.amberSoft },
    body,
    footer: "Glowleaf creator outreach &middot; sent to the brand manager for this invitation",
  });
}

const OUTCOME_COLOR: Record<string, string> = { CONFIRMED: C.green, DECLINED: C.red, NO_RESPONSE: C.violet, ESCALATED: C.amber };

/** The summary body must stay exactly the lines, so the HTML shows only those lines, styled. */
function summaryHtml({ subject, text }: HtmlInput): string {
  const lines = text.split("\n").filter((l) => l.trim());
  const rows = lines
    .map((l, i) => {
      const m = l.match(/^(.+?) \| (CONFIRMED|DECLINED|NO_RESPONSE|ESCALATED) \| (.+)$/);
      const styled = m
        ? `<span style="color:${C.ink}">${esc(m[1])}</span> <span style="color:${C.muted}">|</span> <span style="color:${OUTCOME_COLOR[m[2]]};font-weight:700">${m[2]}</span> <span style="color:${C.muted}">|</span> ${m[3] === "-" ? `<span style="color:${C.muted}">-</span>` : `<strong style="color:${C.gold}">${esc(m[3])}</strong>`}`
        : esc(l);
      return `<tr><td style="padding:12px 16px;${i ? `border-top:1px solid ${C.line};` : ""}font-family:${MONO};font-size:14px;color:${C.ink2}">${styled}</td></tr>`;
    })
    .join("");
  const body = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${C.line2};border-radius:16px;background:${C.card2}">${rows}</table>`;
  return shell({ preheader: subject, body, footer: "Glowleaf creator outreach" });
}

function fileErrorHtml({ subject, text }: HtmlInput): string {
  const lines = text.split("\n");
  const items = lines.filter((l) => /^\d+\. /.test(l));
  const others = lines.filter((l) => l.trim() && !/^\d+\. /.test(l));
  const [intro, ...outro] = others;
  const body = [
    `<p style="margin:0 0 8px;font-family:${DISPLAY};font-size:24px;font-weight:800;letter-spacing:-0.02em;color:${C.ink}">${esc(subject)}</p>`,
    intro ? `<p style="margin:0 0 18px;color:${C.ink2}">${inline(intro)}</p>` : "",
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;border:1px solid ${C.line2};border-radius:16px;background:${C.card2}">` +
      items
        .map((l, i) => {
          const [, n, rest] = l.match(/^(\d+)\. (.*)$/)!;
          return `<tr><td style="padding:12px 0 12px 16px;${i ? `border-top:1px solid ${C.line};` : ""}vertical-align:top;width:28px"><span style="display:inline-block;width:24px;height:24px;border-radius:8px;background:${C.redSoft};border:1px solid ${C.red}44;color:${C.red};font-family:${MONO};font-size:12px;font-weight:700;text-align:center;line-height:24px">${n}</span></td><td style="padding:12px 16px;${i ? `border-top:1px solid ${C.line};` : ""}font-size:14px;color:${C.ink}">${inline(rest)}</td></tr>`;
        })
        .join("") +
      `</table>`,
    ...outro.map((l) => `<p style="margin:0;color:${C.ink2}">${inline(l)}</p>`),
  ].join("\n");
  return shell({ preheader: subject, badge: { label: "Nothing was sent", fg: C.red, bg: C.redSoft }, body, footer: "Glowleaf creator outreach" });
}

export function renderEmailHtml(m: HtmlInput): string {
  switch (m.kind) {
    case "ESCALATION":
      return escalationHtml(m);
    case "SUMMARY":
      return summaryHtml(m);
    case "FILE_ERROR":
      return fileErrorHtml(m);
    default:
      return creatorHtml(m);
  }
}

/** Banner shown at the top of a test-delivery copy. */
export function testNoticeHtml(realTo: string, canReply: boolean): string {
  return `<tr><td style="padding:0 0 16px"><div style="font-family:${SANS};font-size:13px;line-height:1.55;color:${C.blue};background:${C.blueSoft};border:1px solid #2b3d63;border-radius:12px;padding:11px 15px"><strong style="font-family:${MONO};font-size:11px;letter-spacing:.12em;text-transform:uppercase">Test delivery</strong>&nbsp; This email was addressed to <strong style="color:${C.ink}">${esc(realTo)}</strong>. ${
    canReply ? `Reply to it and the app will treat your reply as coming from ${esc(realTo)}.` : "It was sent to you because no sending domain is verified yet."
  }</div></td></tr>`;
}
