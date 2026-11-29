export type ErrorCode =
  | "FILE_UNREADABLE"
  | "MISSING_SHEET"
  | "MISSING_COLUMN"
  | "EMPTY_INVITATIONS"
  | "UNKNOWN_CREATOR"
  | "CREATOR_NO_EMAIL"
  | "BAD_EMAIL"
  | "NO_MANAGER_EMAIL"
  | "DUPLICATE_ID"
  | "BAD_FEE"
  | "MAX_BELOW_STANDARD"
  | "MISSING_VALUE"
  | "BAD_DATE";

export interface ValidationError {
  code: ErrorCode;
  sheet: "Creators" | "Invitations" | null;
  /** Excel row number as the manager sees it (header is row 1). Null for file- or sheet-level errors. */
  row: number | null;
  field: string | null;
  message: string;
}

export interface Creator {
  creator_id: string;
  name: string;
  email: string;
  niche: string;
  standard_fee: number;
  max_fee: number;
}

export interface Invitation {
  invite_id: string;
  creator_id: string;
  campaign: string;
  product: string;
  deliverables: string;
  /** ISO date, YYYY-MM-DD */
  post_deadline: string;
  manager_email: string;
}

export type IntakeResult =
  | { ok: true; creators: Creator[]; invitations: Invitation[] }
  | { ok: false; errors: ValidationError[]; managerEmails: string[] };
