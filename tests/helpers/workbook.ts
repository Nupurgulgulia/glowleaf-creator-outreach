import * as XLSX from "xlsx";

export type Grid = unknown[][];

export const CREATOR_HEADER = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
export const INVITE_HEADER = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];

export const riya = ["C001", "Riya Kapoor", "riya.kapoor@example.com", "Skincare", 10000, 14000];
export const inv1 = ["INV-001", "C001", "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", "manager@example.com"];

/** Build an .xlsx in memory. Pass `undefined` for a sheet to leave it out. */
export function makeWorkbook(sheets: Record<string, Grid | undefined>): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const [name, grid] of Object.entries(sheets)) {
    if (grid) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(grid), name);
  }
  if (wb.SheetNames.length === 0) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["x"]]), "Other");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}

export function standardWorkbook(creators: Grid = [riya], invites: Grid = [inv1]): Uint8Array {
  return makeWorkbook({ Creators: [CREATOR_HEADER, ...creators], Invitations: [INVITE_HEADER, ...invites] });
}
