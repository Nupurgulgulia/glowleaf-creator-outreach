/**
 * Resend webhook signature check (Resend signs webhooks with Svix).
 * Signed content: `${svix-id}.${svix-timestamp}.${raw body}`, HMAC-SHA256 keyed with the base64 part of the
 * `whsec_...` secret, base64 encoded. The `svix-signature` header holds one or more space-separated `v1,<sig>` entries.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const TOLERANCE_S = 5 * 60;

export function signSvix(secret: string, id: string, timestamp: string, body: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  return createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
}

export function verifySvix(
  secret: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  body: string,
  now: Date = new Date(),
): { ok: true } | { ok: false; reason: string } {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature) return { ok: false, reason: "missing svix-id, svix-timestamp or svix-signature header" };
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now.getTime() / 1000 - ts) > TOLERANCE_S) return { ok: false, reason: "timestamp outside the 5-minute window" };
  const expected = Buffer.from(signSvix(secret, id, timestamp, body));
  for (const part of signature.split(" ")) {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) continue;
    const given = Buffer.from(sig);
    if (given.length === expected.length && timingSafeEqual(given, expected)) return { ok: true };
  }
  return { ok: false, reason: "signature does not match" };
}
