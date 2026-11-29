import type { RawSheet, RawRow } from "./parse";
import type { Creator, ErrorCode, Invitation, IntakeResult, ValidationError } from "./types";

export const CREATOR_COLUMNS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"] as const;
export const INVITATION_COLUMNS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"] as const;

const EMAIL_RE = /^[^\s@<>(),;:"[\]]+@[^\s@<>(),;:"[\]]+\.[a-z]{2,}$/i;

export function isValidEmail(s: string): boolean {
  return EMAIL_RE.test(s);
}

function text(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

/** Accepts 10000, "10,000", "₹10,000", "Rs. 10000/-". Returns null unless it is a positive whole number. */
export function coerceFee(v: unknown): number | null {
  if (typeof v === "number") return Number.isInteger(v) && v > 0 ? v : null;
  const s = text(v)
    .replace(/^(rs\.?|inr|₹)\s*/i, "")
    .replace(/\/-$/, "")
    .replace(/[,\s]/g, "");
  if (!/^\d+(\.0+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Excel date cell, Excel serial number, or text such as 2026-12-15 or 15/12/2026. Returns YYYY-MM-DD or null. */
export function coerceDate(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) {
    // SheetJS builds dates at local midnight; undo the offset so the calendar day is preserved.
    const d = new Date(v.getTime() - v.getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 10);
  }
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const ms = Math.round((v - 25569) * 86400000); // Excel serial -> Unix epoch
    return new Date(ms).toISOString().slice(0, 10);
  }
  const s = text(v);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); // Indian convention: day first
  if (m) return ymd(+m[3], +m[2], +m[1]);
  return null;
}

function ymd(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/**
 * B2 validator. All-or-nothing: collects every error rather than stopping at the first.
 * A sheet argument is undefined when that sheet is missing from the workbook.
 */
export function validate(creatorsSheet: RawSheet | undefined, invitationsSheet: RawSheet | undefined): IntakeResult {
  const errors: ValidationError[] = [];
  const managerEmails = new Set<string>();

  if (!creatorsSheet) {
    errors.push({ code: "MISSING_SHEET", sheet: "Creators", row: null, field: null, message: 'The workbook has no "Creators" sheet.' });
  }
  if (!invitationsSheet) {
    errors.push({ code: "MISSING_SHEET", sheet: "Invitations", row: null, field: null, message: 'The workbook has no "Invitations" sheet.' });
  }

  const creatorColsOk = creatorsSheet ? checkColumns(creatorsSheet, "Creators", CREATOR_COLUMNS, errors) : false;
  const inviteColsOk = invitationsSheet ? checkColumns(invitationsSheet, "Invitations", INVITATION_COLUMNS, errors) : false;

  // ---- Creators ----
  const creators: Creator[] = [];
  const creatorIds = new Map<string, number>(); // id -> first row seen
  if (creatorsSheet && creatorColsOk) {
    for (const r of creatorsSheet.rows) {
      const c = readCreator(r, errors, creatorIds);
      if (c) creators.push(c);
    }
  }

  // ---- Invitations ----
  const invitations: Invitation[] = [];
  if (invitationsSheet && inviteColsOk) {
    if (invitationsSheet.rows.length === 0) {
      errors.push({ code: "EMPTY_INVITATIONS", sheet: "Invitations", row: null, field: null, message: "The Invitations sheet has no invitations." });
    }
    const inviteIds = new Map<string, number>();
    for (const r of invitationsSheet.rows) {
      const inv = readInvitation(r, errors, inviteIds, managerEmails);
      // Cross-sheet check, only meaningful when the Creators sheet itself was readable.
      if (creatorsSheet && creatorColsOk && inv.creator_id && !creatorIds.has(inv.creator_id)) {
        errors.push({
          code: "UNKNOWN_CREATOR",
          sheet: "Invitations",
          row: r.row,
          field: "creator_id",
          message: `${inv.invite_id || `Row ${r.row}`} refers to ${inv.creator_id}, which is not on the Creators sheet`,
        });
      }
      invitations.push(inv);
    }
  } else if (invitationsSheet) {
    // Columns are missing, but still collect manager addresses so the report can reach someone.
    for (const r of invitationsSheet.rows) {
      const m = text(r.cells["manager_email"]).toLowerCase();
      if (m && isValidEmail(m)) managerEmails.add(m);
    }
  }

  if (errors.length > 0) {
    errors.sort(byLocation);
    return { ok: false, errors, managerEmails: [...managerEmails] };
  }
  return { ok: true, creators, invitations };
}

function checkColumns(sheet: RawSheet, label: "Creators" | "Invitations", required: readonly string[], errors: ValidationError[]): boolean {
  let ok = true;
  for (const col of required) {
    if (!sheet.headers.includes(col)) {
      ok = false;
      errors.push({ code: "MISSING_COLUMN", sheet: label, row: 1, field: col, message: `The ${label} sheet has no "${col}" column.` });
    }
  }
  return ok;
}

function readCreator(r: RawRow, errors: ValidationError[], seen: Map<string, number>): Creator | null {
  const err = (code: ErrorCode, field: string, message: string) =>
    errors.push({ code, sheet: "Creators", row: r.row, field, message });

  const id = text(r.cells.creator_id);
  const who = id || `Row ${r.row}`;
  if (!id) err("MISSING_VALUE", "creator_id", `Row ${r.row} has no creator_id`);
  else if (seen.has(id)) err("DUPLICATE_ID", "creator_id", `${id} appears more than once (first on row ${seen.get(id)})`);
  else seen.set(id, r.row);

  const name = text(r.cells.name);
  if (!name) err("MISSING_VALUE", "name", `${who} has no name`);

  const email = text(r.cells.email).toLowerCase();
  if (!email) err("CREATOR_NO_EMAIL", "email", `${who}${name ? ` (${name})` : ""} has no email address`);
  else if (!isValidEmail(email)) err("BAD_EMAIL", "email", `${who} has an invalid email address: "${text(r.cells.email)}"`);

  const standard = coerceFee(r.cells.standard_fee);
  const max = coerceFee(r.cells.max_fee);
  if (standard === null) err("BAD_FEE", "standard_fee", `${who} has a standard_fee that is not a positive whole number: "${text(r.cells.standard_fee)}"`);
  if (max === null) err("BAD_FEE", "max_fee", `${who} has a max_fee that is not a positive whole number: "${text(r.cells.max_fee)}"`);
  if (standard !== null && max !== null && max < standard) {
    err("MAX_BELOW_STANDARD", "max_fee", `${who} has max_fee ${max} below standard_fee ${standard}`);
  }

  if (!id || standard === null || max === null) return null;
  return { creator_id: id, name, email, niche: text(r.cells.niche), standard_fee: standard, max_fee: max };
}

function readInvitation(r: RawRow, errors: ValidationError[], seen: Map<string, number>, managers: Set<string>): Invitation {
  const err = (code: ErrorCode, field: string, message: string) =>
    errors.push({ code, sheet: "Invitations", row: r.row, field, message });

  const id = text(r.cells.invite_id);
  const who = id || `Row ${r.row}`;
  if (!id) err("MISSING_VALUE", "invite_id", `Row ${r.row} has no invite_id`);
  else if (seen.has(id)) err("DUPLICATE_ID", "invite_id", `${id} appears more than once (first on row ${seen.get(id)})`);
  else seen.set(id, r.row);

  const creatorId = text(r.cells.creator_id);
  if (!creatorId) err("MISSING_VALUE", "creator_id", `${who} has no creator_id`);

  const campaign = text(r.cells.campaign);
  if (!campaign) err("MISSING_VALUE", "campaign", `${who} has no campaign`);
  const deliverables = text(r.cells.deliverables);
  if (!deliverables) err("MISSING_VALUE", "deliverables", `${who} has no deliverables`);

  const rawDeadline = r.cells.post_deadline;
  const deadline = coerceDate(rawDeadline);
  if (text(rawDeadline) === "") err("MISSING_VALUE", "post_deadline", `${who} has no post_deadline`);
  else if (!deadline) err("BAD_DATE", "post_deadline", `${who} has a post_deadline that is not a date: "${text(rawDeadline)}"`);

  const manager = text(r.cells.manager_email).toLowerCase();
  if (!manager) err("NO_MANAGER_EMAIL", "manager_email", `${who} has no manager email`);
  else if (!isValidEmail(manager)) err("BAD_EMAIL", "manager_email", `${who} has an invalid manager email: "${text(r.cells.manager_email)}"`);
  else managers.add(manager);

  return {
    invite_id: id,
    creator_id: creatorId,
    campaign,
    product: text(r.cells.product) || campaign,
    deliverables,
    post_deadline: deadline ?? "",
    manager_email: manager,
  };
}

function byLocation(a: ValidationError, b: ValidationError): number {
  const sheetOrder = (s: ValidationError["sheet"]) => (s === null ? 0 : s === "Creators" ? 1 : 2);
  return sheetOrder(a.sheet) - sheetOrder(b.sheet) || (a.row ?? 0) - (b.row ?? 0);
}
