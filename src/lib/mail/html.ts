/**
 * HTML version of every email, in the app's clean look: soft lavender-peach canvas, a white card with large radius,
 * a black logo tile and black pill button, soft coloured labels and a pastel block with the fee in big light numerals.
 *
 * It is rendered ONLY from the plain-text body the templates produced (which the guardrail already checked), so the
 * HTML never contains a sentence the text version doesn't, and every amount it shows is one the text states.
 * Email-client safe: tables, inline styles, solid-colour fallbacks under every gradient, no images, 600px wide.
 * No Node imports, so the run board renders the same preview in the browser.
 */

export interface HtmlInput {
  kind: string;
  subject: string;
  text: string;
}

const C = {
  bg: "#f5f4f8",
  card: "#ffffff",
  card2: "#f6f5f9",
  ink: "#121216",
  ink2: "#3d3d47",
  muted: "#7b7a86",
  line: "#efeef3",
  line2: "#e4e3ea",
  gold: "#121216",
  goldInk: "#ffffff",
  goldSoft: "#f1f0f5",
  green: "#136b3e",
  greenSoft: "#dcf6e8",
  amber: "#8a5a00",
  amberSoft: "#fff1d6",
  red: "#b3322c",
  redSoft: "#fde4e2",
  violet: "#4b3bb8",
  violetSoft: "#ece8ff",
  blue: "#2a5fb0",
  blueSoft: "#e1edff",
};
const SANS = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const DISPLAY = SANS;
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
  return `<div style="display:inline-block;padding:5px 12px;border-radius:999px;background:${b.bg};color:${b.fg};font-family:${SANS};font-size:12px;font-weight:600;margin-bottom:18px">&#9679;&nbsp; ${esc(b.label)}</div>`;
}

/** Big glowing numeral block (the fee), Dribbble-style. `value` comes from the checked text. */
function heroNumber(value: string, caption: string, color = C.ink): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:2px 0 20px"><tr>
<td align="center" style="border-radius:20px;background-color:#ece8ff;background-image:linear-gradient(135deg,#e6e0ff 0%,#ffe1ee 55%,#ffe9d2 100%);padding:28px 16px 24px">
<div style="font-family:${DISPLAY};font-size:56px;line-height:1;font-weight:300;letter-spacing:-0.05em;color:${color}">${value}</div>
<div style="margin-top:10px;font-family:${SANS};font-size:13px;color:#5b5a66">${esc(caption)}</div>
</td></tr></table>`;
}

/**
 * Keeps the email light in clients that would otherwise switch it to dark:
 * - Apple Mail / iOS Mail honour `color-scheme: light only` (meta tag + CSS) and do not recolour.
 * - Outlook.com / Outlook apps tag elements with [data-ogsc] / [data-ogsb] when they recolour; these rules put the
 *   original light colours back.
 * - Gmail's apps leave background images alone, so every background also carries a same-colour linear-gradient image.
 * Gmail's mobile apps can still adjust text colours on their own in full dark mode; that cannot be switched off.
 */
const LIGHT_ONLY_CSS = `:root{color-scheme:light only;supported-color-schemes:light only}
@media (prefers-color-scheme:dark){.gl-bg{background-color:#f5f4f8!important}.gl-card{background-color:#ffffff!important}}
[data-ogsc] .gl-card,[data-ogsb] .gl-card{background-color:#ffffff!important}
[data-ogsc] .gl-bg,[data-ogsb] .gl-bg{background-color:#f5f4f8!important}`;

function shell(opts: { preheader: string; badge?: Badge; body: string; footer: string }): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;600;700&display=swap" rel="stylesheet">
<style>${LIGHT_ONLY_CSS}</style>
<title>${esc(opts.preheader)}</title></head>
<body class="gl-bg" style="margin:0;padding:0;background:${C.bg};background-image:linear-gradient(${C.bg},${C.bg});color:${C.ink2};color-scheme:light only;-webkit-text-size-adjust:100%">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(opts.preheader)}</span>
<table class="gl-bg" role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:${C.bg};background-image:radial-gradient(700px 380px at 90% -10%,rgba(196,181,253,0.40),transparent 70%),radial-gradient(640px 380px at 10% -10%,rgba(253,206,189,0.40),transparent 70%),linear-gradient(${C.bg},${C.bg})"><tr><td align="center" style="padding:30px 12px 36px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<!--NOTICE-->
<!--BRAND--><tr><td style="padding:0 4px 16px">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
    <td style="width:34px;height:34px;border-radius:11px;background-color:#121216;color:#ffffff;text-align:center;font-size:16px;line-height:34px">&#10047;</td>
    <td style="padding-left:10px;font-family:${DISPLAY};font-size:17px;font-weight:700;color:${C.ink};letter-spacing:-0.02em">Glowleaf</td>
    <td style="padding-left:8px;font-family:${SANS};font-size:13px;color:${C.muted}">Creator outreach</td>
  </tr></table>
</td></tr><!--/BRAND-->
<tr><td class="gl-card" style="background-color:${C.card};background-image:linear-gradient(${C.card},${C.card});border:1px solid ${C.line2};border-radius:28px;padding:32px 32px 28px;font-family:${SANS};color:${C.ink2};font-size:15px;line-height:1.65">
${opts.badge ? eyebrow(opts.badge) : ""}
${opts.body}
</td></tr>
<tr><td style="padding:18px 8px 0;font-family:${SANS};font-size:12px;line-height:1.6;color:${C.muted};text-align:center">${opts.footer}</td></tr>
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
  if (greeting) parts.push(`<p style="margin:0 0 16px;font-family:${DISPLAY};font-size:26px;font-weight:600;letter-spacing:-0.03em;color:${C.ink}">${esc(greeting)}</p>`);
  if (hero) parts.push(hero);
  let details: [string, string][] = [];
  const flushDetails = () => {
    if (!details.length) return;
    parts.push(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:2px 0 18px;border-radius:18px;background:${C.card2}">` +
        details
          .map(
            ([k, v], i) =>
              `<tr><td style="padding:13px 16px;${i ? `border-top:1px solid ${C.line};` : ""}font-size:13px;color:${C.muted};width:36%">${esc(k)}</td>` +
              `<td style="padding:13px 16px;${i ? `border-top:1px solid ${C.line};` : ""}font-size:15px;${k === "Fee" ? `font-weight:700;color:${C.ink}` : `font-weight:600;color:${C.ink}`}">${esc(v)}</td></tr>`,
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
      `<p style="margin:22px 0 0;padding-top:18px;border-top:1px solid ${C.line};color:${C.ink2}">${esc(thanks ?? "")}<br><span style="font-family:${DISPLAY};font-weight:600;font-size:16px;color:${C.ink}">${who.map(esc).join("<br>")}</span></p>`,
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
      `<tr><td style="padding:12px 14px 12px 0;border-top:1px solid ${C.line};vertical-align:top;font-size:13px;color:${C.muted};width:32%">${esc(k)}</td>` +
        `<td style="padding:12px 0;border-top:1px solid ${C.line};vertical-align:top;font-size:14px;color:${C.ink}">${inline(v)}</td></tr>`,
    );
  }
  const url = next?.match(/https?:\/\/\S+/)?.[0] ?? null;
  const nextText = url ? next!.replace(url, "").replace(/[:\s]+$/, "") : next;
  const body = [
    `<p style="margin:0 0 6px;font-family:${DISPLAY};font-size:28px;font-weight:600;letter-spacing:-0.03em;color:${C.ink}">${esc(subject)}</p>`,
    `<p style="margin:0 0 20px;color:${C.muted};font-size:14px">A creator asked for something the brief doesn't cover. The app has not agreed or refused.</p>`,
    quote
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px"><tr><td style="border-radius:20px;background-color:#ece8ff;background-image:linear-gradient(135deg,#ece8ff,#ffe6f1);padding:18px 20px">
<div style="font-family:${SANS};font-size:12px;color:#5b5a66;margin-bottom:6px">Their words</div>
<div style="font-family:${DISPLAY};font-size:20px;line-height:1.4;font-weight:500;color:#121216">&ldquo;${esc(quote)}&rdquo;</div></td></tr></table>`
      : "",
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px">${rows.join("")}</table>`,
    nextText ? `<p style="margin:0 0 18px;color:${C.ink2};font-size:14px"><strong style="color:${C.ink}">Next step:</strong> ${inline(nextText)}</p>` : "",
    url
      ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:999px;background-color:#121216"><a href="${esc(url)}" style="display:inline-block;padding:13px 24px;font-family:${SANS};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none">Decide in the app &rarr;</a></td></tr></table>`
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
  const body = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:18px;background:${C.card2}">${rows}</table>`;
  return shell({ preheader: subject, body, footer: "Glowleaf creator outreach" });
}

function fileErrorHtml({ subject, text }: HtmlInput): string {
  const lines = text.split("\n");
  const items = lines.filter((l) => /^\d+\. /.test(l));
  const others = lines.filter((l) => l.trim() && !/^\d+\. /.test(l));
  const [intro, ...outro] = others;
  const body = [
    `<p style="margin:0 0 8px;font-family:${DISPLAY};font-size:24px;font-weight:600;letter-spacing:-0.03em;color:${C.ink}">${esc(subject)}</p>`,
    intro ? `<p style="margin:0 0 18px;color:${C.ink2}">${inline(intro)}</p>` : "",
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;border-radius:18px;background:${C.card2}">` +
      items
        .map((l, i) => {
          const [, n, rest] = l.match(/^(\d+)\. (.*)$/)!;
          return `<tr><td style="padding:12px 0 12px 16px;${i ? `border-top:1px solid ${C.line};` : ""}vertical-align:top;width:28px"><span style="display:inline-block;width:24px;height:24px;border-radius:8px;background:${C.redSoft};color:${C.red};font-family:${SANS};font-size:12px;font-weight:700;text-align:center;line-height:24px">${n}</span></td><td style="padding:12px 16px;${i ? `border-top:1px solid ${C.line};` : ""}font-size:14px;color:${C.ink}">${inline(rest)}</td></tr>`;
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
  return `<tr><td style="padding:0 0 16px"><div style="font-family:${SANS};font-size:13px;line-height:1.55;color:${C.blue};background:${C.blueSoft};border-radius:14px;padding:11px 15px"><strong>Test delivery</strong>&nbsp; This email was addressed to <strong style="color:${C.ink}">${esc(realTo)}</strong>. ${
    canReply ? `Reply to it and the app will treat your reply as coming from ${esc(realTo)}.` : "It was sent to you because no sending domain is verified yet."
  }</div></td></tr>`;
}
