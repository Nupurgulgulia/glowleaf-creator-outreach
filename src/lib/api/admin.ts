/**
 * The app has no login, so changing the mail account needs the admin secret: ADMIN_SECRET, or EVAL_SECRET when no
 * ADMIN_SECRET is set. Sent as the x-admin-secret header or a form field, never in the URL.
 */
import { timingSafeEqual } from "node:crypto";

export function adminSecret(): string | null {
  return process.env.ADMIN_SECRET?.trim() || process.env.EVAL_SECRET?.trim() || null;
}

export function isAdminSecret(given: string | null | undefined): boolean {
  const secret = adminSecret();
  if (!secret || !given) return false;
  const a = Buffer.from(given.trim());
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function adminFromHeaders(req: Request): boolean {
  return isAdminSecret(req.headers.get("x-admin-secret") ?? req.headers.get("x-eval-secret"));
}
