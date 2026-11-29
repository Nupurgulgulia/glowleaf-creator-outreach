/** E2 manager notifier. Builds and sends manager-facing emails. */
import type { Queryable } from "@/lib/db/client";
import type { ValidationError } from "@/lib/intake";
import { composeFileError } from "./templates";
import { deliver } from "./outbox";

/** Sends the FILE_ERROR report to every valid manager address found in the file. Never to a creator. */
export async function notifyFileError(
  q: Queryable,
  runId: string,
  errors: ValidationError[],
  managerEmails: string[],
  filename?: string | null,
): Promise<string[]> {
  const msg = composeFileError(errors, filename);
  const sentTo: string[] = [];
  for (const to of managerEmails) {
    await deliver(q, { runId, to, subject: msg.subject, text: msg.text, kind: msg.kind });
    sentTo.push(to);
  }
  return sentTo;
}
