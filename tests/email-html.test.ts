/** Formatted (HTML) emails: rendered only from the checked plain text, never adding fees; summary stays exact. */
import { describe, it, expect } from "vitest";
import { renderEmailHtml } from "@/lib/mail/html";
import { deliveredCopy } from "@/lib/mail/sender";
import { feesInText } from "@/lib/core/guardrail";
import {
  composeConfirm,
  composeCounter,
  composeDecline,
  composeEscalation,
  composeFileError,
  composeInvite,
  composeResolveConfirm,
  composeSummary,
} from "@/lib/mail/templates";

const slots = { invite_id: "INV-001", creator_name: "Riya Kapoor", product: "Glow Serum <b>Launch</b>", deliverables: "1 Reel & 2 Stories", post_deadline: "2026-12-15" };
const strip = (html: string) =>
  html
    .replace(/<title>[\s\S]*?<\/title>/, "")
    .replace(/<span style="display:none[^>]*>[\s\S]*?<\/span>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&[a-z]+;|&#\d+;/g, " ")
    .replace(/\s+/g, " ");

describe("HTML emails", () => {
  const creatorMails = [
    composeInvite({ ...slots, fee: 10000 }),
    composeCounter({ ...slots, fee: 14000 }),
    composeConfirm({ ...slots, fee: 12000 }),
    composeDecline({ ...slots, maxFee: 14000 }),
    composeResolveConfirm({ ...slots, fee: 13000 }),
  ];

  it("contain exactly the fees of the plain text, nothing more", () => {
    for (const m of creatorMails) {
      const html = renderEmailHtml(m);
      expect(feesInText(strip(html)).sort()).toEqual(feesInText(m.text).sort());
    }
  });

  it("asks every email client to keep it in light mode", () => {
    for (const m of creatorMails) {
      const html = renderEmailHtml(m);
      expect(html).toContain('<meta name="color-scheme" content="light only">');
      expect(html).toContain("color-scheme:light only");
      expect(html).toContain("[data-ogsc] .gl-card");
      expect(html).toMatch(/class="gl-card" style="background-color:#ffffff;background-image:linear-gradient\(#ffffff,#ffffff\)/);
    }
  });

  it("escape creator- and file-supplied text", () => {
    const html = renderEmailHtml(composeInvite({ ...slots, fee: 10000 }));
    expect(html).not.toContain("<b>Launch</b>");
    expect(html).toContain("&lt;b&gt;Launch&lt;/b&gt;");
    expect(html).toContain("1 Reel &amp; 2 Stories");
  });

  it("invitation shows the brief as a details card and keeps every sentence of the text", () => {
    const m = composeInvite({ ...slots, fee: 10000 });
    const text = strip(renderEmailHtml(m));
    for (const line of m.text.split("\n").filter((l) => l.trim())) {
      for (const part of line.split(": ")) expect(text).toContain(part.trim());
    }
    expect(renderEmailHtml(m)).toContain("Collaboration invite");
  });

  it("escalation has the quote, the details and a Decide button when there is a link", () => {
    const m = composeEscalation({
      invite_id: "INV-004",
      creator_name: "Ira",
      creator_email: "ira@example.com",
      campaign: "Glow",
      reason: "creator asked for exclusivity, which the brief does not cover",
      quote: "Can I keep exclusivity for 3 months?",
      standard_fee: 10000,
      max_fee: 14000,
      counter_made: false,
      offered_fee: 10000,
      hold_note_sent: true,
      decide_url: "https://app.example/runs/r1?invite=INV-004",
    });
    const html = renderEmailHtml(m);
    expect(html).toContain("Decide in the app");
    expect(html).toContain('href="https://app.example/runs/r1?invite=INV-004"');
    expect(html).toContain("Can I keep exclusivity for 3 months?");
    expect(html).toContain("ESCALATION [INV-004]");
  });

  it("confirmation shows the agreed fee as the headline number, and only that fee", () => {
    const m = composeConfirm({ ...slots, fee: 12000 });
    const html = renderEmailHtml(m);
    expect(html).toContain("&#8377;12,000");
    expect(html).toContain("Agreed fee");
    expect(html).not.toMatch(/&#8377;(?!12,000)/);
  });

  it("summary HTML holds only the summary lines, word for word", () => {
    const m = composeSummary([
      { invite_id: "INV-002", outcome: "DECLINED", agreed_fee: null },
      { invite_id: "INV-001", outcome: "CONFIRMED", agreed_fee: 12000 },
    ]);
    const html = renderEmailHtml(m);
    const body = html.slice(html.indexOf("<body"));
    // Ignore the brand header and the footer; everything else visible must be exactly the summary lines.
    const visible = strip(body.replace(/<!--BRAND-->[\s\S]*?<!--\/BRAND-->/, "").replace(/<td style="padding:18px 8px 0[\s\S]*?<\/td>/, "")).trim();
    expect(visible.replace(/\s*\|\s*/g, " | ")).toBe("INV-001 | CONFIRMED | 12000 INV-002 | DECLINED | -");
  });

  it("file-problem email lists every error", () => {
    const m = composeFileError(
      [
        { code: "UNKNOWN_CREATOR", sheet: "Invitations", row: 3, field: "creator_id", message: "INV-002 refers to C009, which is not on the Creators sheet" },
        { code: "NO_MANAGER_EMAIL", sheet: "Invitations", row: 4, field: "manager_email", message: "INV-003 has no manager email" },
      ],
      "bad.xlsx",
    );
    const html = strip(renderEmailHtml(m));
    expect(html).toContain("INV-002 refers to C009");
    expect(html).toContain("INV-003 has no manager email");
    expect(html).toContain("Nothing was sent");
  });

  it("test-delivery copies get a visible banner naming the real recipient", () => {
    const prev = process.env.MAIL_TEST_RECIPIENT;
    process.env.MAIL_TEST_RECIPIENT = "tester@example.org";
    const m = composeInvite({ ...slots, fee: 10000 });
    const copy = deliveredCopy({ ...m, to: "riya@example.com", html: renderEmailHtml(m), replyTo: "reply+INV-001@x.resend.app" });
    expect(copy.to).toBe("tester@example.org");
    expect(copy.html).toContain("Test delivery");
    expect(copy.html).toContain("riya@example.com");
    if (prev === undefined) delete process.env.MAIL_TEST_RECIPIENT;
    else process.env.MAIL_TEST_RECIPIENT = prev;
  });
});
