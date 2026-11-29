import { parseWorkbook } from "./parse";
import { validate } from "./validate";
import type { IntakeResult } from "./types";

export * from "./types";

/** B1 + B2: bytes in, either a clean roster or a complete error list. Never throws. */
export function intakeWorkbook(bytes: ArrayBuffer | Uint8Array): IntakeResult {
  try {
    const parsed = parseWorkbook(bytes);
    if (!parsed.ok) {
      return {
        ok: false,
        errors: [{ code: "FILE_UNREADABLE", sheet: null, row: null, field: null, message: parsed.message }],
        managerEmails: [],
      };
    }
    return validate(parsed.sheets.get("creators"), parsed.sheets.get("invitations"));
  } catch (e) {
    return {
      ok: false,
      errors: [{ code: "FILE_UNREADABLE", sheet: null, row: null, field: null, message: `The file could not be processed: ${(e as Error).message}` }],
      managerEmails: [],
    };
  }
}
