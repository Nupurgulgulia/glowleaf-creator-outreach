/** Reads a received email's content from Resend (the email.received webhook only carries metadata). */
import { mailRuntime } from "@/lib/mail/sender";

export interface ReceivedEmail {
  id: string;
  from: string;
  to: string[];
  subject: string | null;
  text: string | null;
  html: string | null;
  headers: Record<string, string> | null;
  message_id: string | null;
}

export async function fetchReceivedEmail(emailId: string): Promise<ReceivedEmail> {
  const res = await mailRuntime.fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, {
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "User-Agent": "glowleaf-outreach/1.0" },
  });
  if (!res.ok) throw new Error(`Resend returned HTTP ${res.status} for received email ${emailId}`);
  const b = (await res.json()) as Partial<ReceivedEmail> & { to?: string[] | string };
  return {
    id: b.id ?? emailId,
    from: b.from ?? "",
    to: [b.to ?? []].flat(),
    subject: b.subject ?? null,
    text: b.text ?? null,
    html: b.html ?? null,
    headers: b.headers ?? null,
    message_id: b.message_id ?? null,
  };
}
