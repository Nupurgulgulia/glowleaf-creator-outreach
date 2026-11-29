/**
 * HTML version of every email. It is rendered ONLY from the plain-text body the templates produced (which the
 * guardrail already checked), so the HTML can never contain a fee or a sentence the text version doesn't.
 * Email-client safe: tables, inline styles, no external images or fonts, 600px wide.
 * No Node imports, so the run board can render the same preview in the browser.
 */

export interface HtmlInput {
  kind: string;
  subject: string;
  text: string;
}

const C = {
  bg: "#f4f3ef",
  card: "#ffffff",
  ink: "#17201b",
  ink2: "#3f4943",
  muted: "#69736d",
  line: "#e5e3dc",
  brand: "#237451",
  brandSoft: "#e5f1ea",
  amber: "#9a6500",
  amberSoft: "#fdf3dc",
  red: "#b8352f",
  redSoft: "#fbe9e7",
  violet: "#5443c2",
  blue: "#2c62b0",
};
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Escape, then bold every "INR 12,000" amount and turn bare URLs into links. Adds no words. */
function inline(s: string): string {
  return esc(s)
    .replace(/INR\s?\d+(?:,\d+)*/g, (m) => `<strong style="color:${C.ink};white-space:nowrap">${m}</strong>`)
    .replace(/(https?:\/\/[^\s<]+)/g, (u) => `<a href="${u}" style="color:${C.brand}">${u}</a>`);
}

const CREATOR_BADGE: Record<string, { label: string; fg: string; bg: string }> = {
  INVITE: { label: "Collaboration invite", fg: C.brand, bg: C.brandSoft },
  REMINDER: { label: "Friendly reminder", fg: C.blue, bg: "#e7eefa" },
  CLARIFY: { label: "Quick question", fg: C.blue, bg: "#e7eefa" },
  COUNTER: { label: "Our best offer", fg: C.amber, bg: C.amberSoft },
  CONFIRM: { label: "Confirmed", fg: C.brand, bg: C.brandSoft },
  RESOLVE_CONFIRM: { label: "Confirmed", fg: C.brand, bg: C.brandSoft },
  DECLINE: { label: "Update", fg: C.ink2, bg: "#efeee9" },
  RESOLVE_DECLINE: { label: "Update", fg: C.ink2, bg: "#efeee9" },
  HOLD: { label: "We'll be in touch", fg: C.amber, bg: C.amberSoft },
};

const tagOf = (subject: string) => subject.match(/\[([^\]]+)\]/)?.[1] ?? null;

function shell(opts: { preheader: string; badge?: { label: string; fg: string; bg: string }; body: string; footer: string }): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>${esc(opts.preheader)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};-webkit-text-size-adjust:100%">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(opts.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<!--NOTICE-->
<tr><td style="padding:0 4px 14px;font-family:${FONT}">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
    <td style="width:30px;height:30px;border-radius:9px;background:${C.brand};color:#fff;text-align:center;font-size:15px;line-height:30px">&#10047;</td>
    <td style="padding-left:9px;font-size:16px;font-weight:700;color:${C.ink};letter-spacing:-0.01em">Glowleaf</td>
  </tr></table>
</td></tr>
<tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:16px;padding:28px 28px 24px;font-family:${FONT};color:${C.ink2};font-size:15px;line-height:1.6">
${opts.badge ? `<div style="display:inline-block;padding:4px 11px;border-radius:999px;background:${opts.badge.bg};color:${opts.badge.fg};font-size:12px;font-weight:700;letter-spacing:.02em;margin-bottom:16px">${esc(opts.badge.label)}</div>` : ""}
${opts.body}
</td></tr>
<tr><td style="padding:16px 8px 0;font-family:${FONT};font-size:12px;line-height:1.5;color:${C.muted};text-align:center">${opts.footer}</td></tr>
</table></td></tr></table></body></html>`;
}

/* ---------- creator emails ---------- */

const DETAIL = /^(What we need|Post by|Fee): (.+)$/;

function creatorHtml({ kind, subject, text }: HtmlInput): string {
  const lines = text.split("\n");
  const greeting = lines[0]?.startsWith("Hi ") ? lines.shift()! : null;
  // Sign-off: trailing "Thank you," + "Glowleaf".
  let signoff: string[] = [];
  const ti = lines.lastIndexOf("Thank you,");
  if (ti >= 0) signoff = lines.splice(ti);

  const parts: string[] = [];
  if (greeting) parts.push(`<p style="margin:0 0 14px;font-size:17px;font-weight:600;color:${C.ink}">${esc(greeting)}</p>`);
  let details: [string, string][] = [];
  const flushDetails = () => {
    if (!details.length) return;
    parts.push(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 16px;border:1px solid ${C.line};border-radius:12px;background:#fbfaf7">` +
        details
          .map(
            ([k, v], i) =>
              `<tr><td style="padding:11px 14px;${i ? `border-top:1px solid ${C.line};` : ""}font-size:13px;color:${C.muted};width:38%">${esc(k)}</td>` +
              `<td style="padding:11px 14px;${i ? `border-top:1px solid ${C.line};` : ""}font-size:15px;color:${C.ink};${k === "Fee" ? `font-weight:700;color:${C.brand}` : "font-weight:600"}">${esc(v)}</td></tr>`,
          )
          .join("") +
        `</table>`,
    );
    details = [];
  };
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) parts.push(`<p style="margin:0 0 14px">${para.map(inline).join("<br>")}</p>`);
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
  if (signoff.length) parts.push(`<p style="margin:18px 0 0;color:${C.ink2}">${signoff.filter((s) => s.trim()).map(esc).join("<br>")}</p>`);

  const tag = tagOf(subject);
  const footer = `Just reply to this email to answer${tag ? ` &middot; Ref ${esc(tag)}` : ""}<br>Glowleaf &middot; Creator partnerships`;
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
      if (l.trim()) rows.push(`<tr><td colspan="2" style="padding:10px 0;border-top:1px solid ${C.line}">${inline(l)}</td></tr>`);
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
      `<tr><td style="padding:10px 12px 10px 0;border-top:1px solid ${C.line};vertical-align:top;font-size:13px;color:${C.muted};width:34%">${esc(k)}</td>` +
        `<td style="padding:10px 0;border-top:1px solid ${C.line};vertical-align:top;font-size:14px;color:${C.ink}">${inline(v)}</td></tr>`,
    );
  }
  const url = next?.match(/https?:\/\/\S+/)?.[0] ?? null;
  const nextText = url ? next!.replace(url, "").replace(/[:\s]+$/, "") : next;
  const body = [
    `<p style="margin:0 0 6px;font-size:20px;font-weight:700;color:${C.ink};letter-spacing:-0.01em">${esc(subject)}</p>`,
    `<p style="margin:0 0 18px;color:${C.muted};font-size:14px">A creator asked for something the brief doesn't cover. The app has not agreed or refused.</p>`,
    quote
      ? `<div style="margin:0 0 18px;padding:14px 16px;border-left:4px solid #eda100;background:${C.amberSoft};border-radius:0 10px 10px 0;font-size:15px;color:${C.ink};font-style:italic">&ldquo;${esc(quote)}&rdquo;</div>`
      : "",
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px">${rows.join("")}</table>`,
    nextText ? `<p style="margin:0 0 16px;color:${C.ink2};font-size:14px"><strong style="color:${C.ink}">Next step:</strong> ${inline(nextText)}</p>` : "",
    url
      ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:10px;background:${C.brand}"><a href="${esc(url)}" style="display:inline-block;padding:12px 20px;font-family:${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">Decide in the app &rarr;</a></td></tr></table>`
      : "",
  ].join("\n");
  return shell({ preheader: `${subject}: needs your decision`, badge: { label: "Needs your decision", fg: C.amber, bg: C.amberSoft }, body, footer: "Glowleaf creator outreach &middot; sent to the brand manager for this invitation" });
}

const OUTCOME_COLOR: Record<string, string> = { CONFIRMED: C.brand, DECLINED: C.red, NO_RESPONSE: C.violet, ESCALATED: C.amber };

/** The summary body must stay exactly the lines, so the HTML shows only those lines, styled. */
function summaryHtml({ subject, text }: HtmlInput): string {
  const lines = text.split("\n").filter((l) => l.trim());
  const rows = lines
    .map((l, i) => {
      const m = l.match(/^(.+?) \| (CONFIRMED|DECLINED|NO_RESPONSE|ESCALATED) \| (.+)$/);
      const styled = m
        ? `${esc(m[1])} | <span style="color:${OUTCOME_COLOR[m[2]]};font-weight:700">${m[2]}</span> | ${m[3] === "-" ? `<span style="color:${C.muted}">-</span>` : `<strong style="color:${C.ink}">${esc(m[3])}</strong>`}`
        : esc(l);
      return `<tr><td style="padding:9px 14px;${i ? `border-top:1px solid ${C.line};` : ""}font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px;color:${C.ink2}">${styled}</td></tr>`;
    })
    .join("");
  const body = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${C.line};border-radius:12px;background:#fbfaf7">${rows}</table>`;
  return shell({ preheader: subject, body, footer: "Glowleaf creator outreach" });
}

function fileErrorHtml({ subject, text }: HtmlInput): string {
  const lines = text.split("\n");
  const items = lines.filter((l) => /^\d+\. /.test(l));
  const others = lines.filter((l) => l.trim() && !/^\d+\. /.test(l));
  const [intro, ...outro] = others;
  const body = [
    `<p style="margin:0 0 6px;font-size:20px;font-weight:700;color:${C.ink}">${esc(subject)}</p>`,
    intro ? `<p style="margin:0 0 16px;color:${C.ink2}">${inline(intro)}</p>` : "",
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border:1px solid ${C.line};border-radius:12px">` +
      items
        .map((l, i) => {
          const [, n, rest] = l.match(/^(\d+)\. (.*)$/)!;
          return `<tr><td style="padding:10px 0 10px 14px;${i ? `border-top:1px solid ${C.line};` : ""}vertical-align:top;width:26px"><span style="display:inline-block;width:22px;height:22px;border-radius:50%;background:${C.redSoft};color:${C.red};font-size:12px;font-weight:700;text-align:center;line-height:22px">${n}</span></td><td style="padding:10px 14px;${i ? `border-top:1px solid ${C.line};` : ""}font-size:14px;color:${C.ink}">${inline(rest)}</td></tr>`;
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
  return `<tr><td style="padding:0 0 14px"><div style="font-family:${FONT};font-size:13px;line-height:1.5;color:${C.blue};background:#e7eefa;border:1px solid #c9d8f2;border-radius:10px;padding:10px 14px"><strong>Test delivery.</strong> This email was addressed to <strong>${esc(realTo)}</strong>. ${
    canReply ? `Reply to it and the app will treat your reply as coming from ${esc(realTo)}.` : "It was sent to you because no sending domain is verified yet."
  }</div></td></tr>`;
}
