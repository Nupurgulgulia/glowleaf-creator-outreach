/** E2 manager notifier. Builds and sends manager-facing emails. */
import type { ValidationError } from "@/lib/intake";
import { composeFileError } from "./templates";
import { sendMail } from "./sender";

export interface NotifyResult {
  to: string;
  status: string;
}

/** Sends the FILE_ERROR report to every valid manager address found in the file. Never to a creator. */
export async function notifyFileError(
  errors: ValidationError[],
  managerEmails: string[],
  filename?: string | null,
): Promise<NotifyResult[]> {
  const msg = composeFileError(errors, filename);
  const results: NotifyResult[] = [];
  for (const to of managerEmails) {
    const r = await sendMail({ to, subject: msg.subject, text: msg.text, kind: msg.kind });
    results.push({ to, status: r.status });
  }
  return results;
}
