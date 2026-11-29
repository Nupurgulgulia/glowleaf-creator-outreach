/**
 * D1 reply cleaner. HTML to text, then strip quoted history, signatures and disclaimers so the
 * quoted offer ("Fee: INR 10,000") is never read as the creator's ask. Also flags auto-replies.
 */

export interface CleanedReply {
  text: string;
  isAuto: boolean;
  autoReason: string | null;
}

const AUTO_HEADERS: [string, RegExp][] = [
  ["auto-submitted", /^(auto-replied|auto-generated|auto-notified)/i],
  ["x-autoreply", /./],
  ["x-autorespond", /./],
  ["precedence", /^(auto_reply|bulk|junk)$/i],
  ["x-auto-response-suppress", /(all|oof|autoreply)/i],
];

const AUTO_PHRASES =
  /(out of (the )?office|\booo\b|automatic reply|auto[- ]?reply|autoreply|i am (currently )?(away|on leave|travell?ing|out)|i'?m (currently )?(away|on leave|out of)|on (annual |maternity |paternity )?leave until|will be back on|limited access to (my )?email|this is an automated (message|response))/i;

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "\n") // quoted history in HTML mail
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#8377;|&#x20b9;/gi, "₹");
}

/** Lines that start a quoted earlier message; everything from here down is dropped. */
const QUOTE_START = [
  /^On .{3,200}wrote:\s*$/i, // Gmail / Apple Mail
  /^On .{3,200}$/i, // Gmail sometimes wraps "wrote:" onto the next line; checked with the next line below
  /^-{2,}\s*Original Message\s*-{2,}/i,
  /^-{2,}\s*Forwarded message\s*-{2,}/i,
  /^From:\s.+/i, // Outlook header block
  /^_{5,}\s*$/, // Outlook separator
  /^Sent from my (iPhone|iPad|Android|phone|mobile|Galaxy|Samsung)/i,
  /^Get Outlook for /i,
];

const SIGNATURE_START = [/^--\s*$/, /^(regards|best regards|warm regards|kind regards|thanks and regards|cheers),?\s*$/i];

export function stripQuotedAndSignature(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith(">")) break; // quoted block
    if (QUOTE_START[0].test(line)) break;
    if (QUOTE_START[1].test(line) && /wrote:\s*$/i.test(lines[i + 1] ?? "")) break;
    if (QUOTE_START.slice(2).some((r) => r.test(line))) break;
    if (SIGNATURE_START.some((r) => r.test(line))) break;
    // A pasted copy of our own email (subject tag or the invite boilerplate) also ends the reply.
    if (/^\[[A-Za-z0-9_-]+\]\s/.test(line) || /^(What we need|Post by|Fee):\s/i.test(line)) break;
    kept.push(lines[i]);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function cleanReply(input: { body: string; headers?: Record<string, string> | null; subject?: string | null }): CleanedReply {
  const raw = input.body ?? "";
  const looksHtml = /<\/?(html|body|div|p|br|blockquote|span)\b/i.test(raw);
  const text = stripQuotedAndSignature(looksHtml ? htmlToText(raw) : raw);

  const headers = Object.fromEntries(Object.entries(input.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  for (const [name, re] of AUTO_HEADERS) {
    if (headers[name] !== undefined && re.test(headers[name]) && !(name === "auto-submitted" && /^no$/i.test(headers[name]))) {
      return { text, isAuto: true, autoReason: `header ${name}: ${headers[name]}` };
    }
  }
  const subject = input.subject ?? "";
  if (/^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office)\b/i.test(subject.trim())) {
    return { text, isAuto: true, autoReason: `subject: ${subject}` };
  }
  if (AUTO_PHRASES.test(text) && text.length < 1200) {
    return { text, isAuto: true, autoReason: "auto-reply wording" };
  }
  return { text, isAuto: false, autoReason: null };
}
