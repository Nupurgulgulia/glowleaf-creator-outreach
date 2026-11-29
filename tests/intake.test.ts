import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { intakeWorkbook, type IntakeResult, type ValidationError } from "@/lib/intake";
import { coerceDate, coerceFee, isValidEmail } from "@/lib/intake/validate";
import { CREATOR_HEADER, INVITE_HEADER, inv1, makeWorkbook, riya, standardWorkbook } from "./helpers/workbook";

function errorsOf(r: IntakeResult): ValidationError[] {
  if (r.ok) throw new Error("expected the file to be rejected");
  return r.errors;
}
const codes = (r: IntakeResult) => errorsOf(r).map((e) => e.code);

describe("intake: valid files", () => {
  it("accepts the official Glowleaf template", () => {
    const r = intakeWorkbook(readFileSync("tests/fixtures/template.xlsx"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.creators).toEqual([
      { creator_id: "C001", name: "Riya Kapoor", email: "riya.kapoor@example.com", niche: "Skincare", standard_fee: 10000, max_fee: 14000 },
    ]);
    expect(r.invitations).toEqual([
      {
        invite_id: "INV-001",
        creator_id: "C001",
        campaign: "Glow Serum Launch",
        product: "Glow Serum Launch",
        deliverables: "1 Reel and 2 Stories",
        post_deadline: "2026-12-15",
        manager_email: "manager@example.com",
      },
    ]);
  });

  it("tolerates sheet-name case, header case, stray spaces and blank rows", () => {
    const bytes = makeWorkbook({
      " creators ": [["Creator ID", " Name", "EMAIL ", "Niche", "Standard Fee", "max-fee"], [], [" C001 ", "Riya", " Riya.Kapoor@Example.com ", "Skin", "₹10,000", "Rs. 14000/-"]],
      INVITATIONS: [["Invite_ID", "creator_id", "Campaign", "Deliverables", "Post Deadline", "Manager Email", "Product"], ["INV-001", "C001", "Glow", "1 Reel", "15/12/2026", "Manager@Example.com", "Glow Serum"]],
    });
    const r = intakeWorkbook(bytes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.creators[0]).toMatchObject({ creator_id: "C001", email: "riya.kapoor@example.com", standard_fee: 10000, max_fee: 14000 });
    expect(r.invitations[0]).toMatchObject({ post_deadline: "2026-12-15", manager_email: "manager@example.com", product: "Glow Serum" });
  });

  it("reads real Excel date cells", () => {
    const bytes = standardWorkbook([riya], [["INV-001", "C001", "Glow", "1 Reel", new Date(2026, 11, 15), "m@example.com"]]);
    const r = intakeWorkbook(bytes);
    expect(r.ok && r.invitations[0].post_deadline).toBe("2026-12-15");
  });
});

describe("intake: each fault named in the brief", () => {
  it("FILE_UNREADABLE for a non-Excel file", () => {
    expect(codes(intakeWorkbook(new TextEncoder().encode("invite_id,creator_id\nINV-001,C001")))).toEqual(["FILE_UNREADABLE"]);
  });

  it("FILE_UNREADABLE for an empty or corrupt file", () => {
    expect(codes(intakeWorkbook(new Uint8Array()))).toEqual(["FILE_UNREADABLE"]);
    expect(codes(intakeWorkbook(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3])))).toEqual(["FILE_UNREADABLE"]);
  });

  it("MISSING_SHEET for a missing Creators sheet, still finding the manager to tell", () => {
    const r = intakeWorkbook(makeWorkbook({ Invitations: [INVITE_HEADER, inv1] }));
    expect(codes(r)).toEqual(["MISSING_SHEET"]);
    expect(errorsOf(r)[0]).toMatchObject({ sheet: "Creators" });
    expect(!r.ok && r.managerEmails).toEqual(["manager@example.com"]);
  });

  it("MISSING_SHEET for a missing Invitations sheet", () => {
    const r = intakeWorkbook(makeWorkbook({ Creators: [CREATOR_HEADER, riya] }));
    expect(errorsOf(r)).toEqual([expect.objectContaining({ code: "MISSING_SHEET", sheet: "Invitations" })]);
    expect(!r.ok && r.managerEmails).toEqual([]);
  });

  it("MISSING_SHEET twice when both are missing", () => {
    expect(codes(intakeWorkbook(makeWorkbook({ Sheet1: [["a"]] })))).toEqual(["MISSING_SHEET", "MISSING_SHEET"]);
  });

  it("MISSING_COLUMN names each missing column", () => {
    const r = intakeWorkbook(makeWorkbook({
      Creators: [["creator_id", "name", "email", "niche", "standard_fee"], ["C001", "Riya", "r@example.com", "Skin", 10000]],
      Invitations: [INVITE_HEADER.filter((h) => h !== "manager_email"), inv1.slice(0, 5)],
    }));
    expect(errorsOf(r)).toEqual([
      expect.objectContaining({ code: "MISSING_COLUMN", sheet: "Creators", field: "max_fee" }),
      expect.objectContaining({ code: "MISSING_COLUMN", sheet: "Invitations", field: "manager_email" }),
    ]);
  });

  it("EMPTY_INVITATIONS when the sheet only has a header", () => {
    expect(codes(intakeWorkbook(standardWorkbook([riya], [])))).toEqual(["EMPTY_INVITATIONS"]);
  });

  it("UNKNOWN_CREATOR with the invite id, row and field", () => {
    const r = intakeWorkbook(standardWorkbook([riya], [inv1, ["INV-002", "C009", "Glow", "1 Reel", "2026-12-15", "manager@example.com"]]));
    expect(errorsOf(r)).toEqual([
      { code: "UNKNOWN_CREATOR", sheet: "Invitations", row: 3, field: "creator_id", message: "INV-002 refers to C009, which is not on the Creators sheet" },
    ]);
  });

  it("CREATOR_NO_EMAIL for a creator with a blank email", () => {
    const r = intakeWorkbook(standardWorkbook([["C001", "Riya Kapoor", "", "Skincare", 10000, 14000]]));
    expect(errorsOf(r)).toEqual([
      { code: "CREATOR_NO_EMAIL", sheet: "Creators", row: 2, field: "email", message: "C001 (Riya Kapoor) has no email address" },
    ]);
  });

  it("BAD_EMAIL for malformed creator and manager emails", () => {
    const r = intakeWorkbook(standardWorkbook(
      [["C001", "Riya", "riya.kapoor@", "Skin", 10000, 14000]],
      [["INV-001", "C001", "Glow", "1 Reel", "2026-12-15", "manager at example dot com"]],
    ));
    expect(errorsOf(r)).toEqual([
      expect.objectContaining({ code: "BAD_EMAIL", sheet: "Creators", field: "email" }),
      expect.objectContaining({ code: "BAD_EMAIL", sheet: "Invitations", field: "manager_email" }),
    ]);
  });

  it("NO_MANAGER_EMAIL, while other valid managers are still collected for the report", () => {
    const r = intakeWorkbook(standardWorkbook([riya], [
      inv1,
      ["INV-002", "C001", "Glow", "1 Reel", "2026-12-15", ""],
    ]));
    expect(errorsOf(r)).toEqual([
      { code: "NO_MANAGER_EMAIL", sheet: "Invitations", row: 3, field: "manager_email", message: "INV-002 has no manager email" },
    ]);
    expect(!r.ok && r.managerEmails).toEqual(["manager@example.com"]);
  });

  it("DUPLICATE_ID for repeated creator_id and invite_id", () => {
    const r = intakeWorkbook(standardWorkbook([riya, riya], [inv1, inv1]));
    expect(errorsOf(r)).toEqual([
      expect.objectContaining({ code: "DUPLICATE_ID", sheet: "Creators", row: 3, field: "creator_id" }),
      expect.objectContaining({ code: "DUPLICATE_ID", sheet: "Invitations", row: 3, field: "invite_id" }),
    ]);
  });

  it("BAD_FEE for blank, zero, negative, fractional and text fees", () => {
    for (const bad of ["", 0, -5, 10000.5, "ten thousand", "abc"]) {
      const r = intakeWorkbook(standardWorkbook([["C001", "Riya", "r@example.com", "Skin", bad, 14000]]));
      expect(codes(r), `standard_fee=${String(bad)}`).toEqual(["BAD_FEE"]);
    }
  });

  it("MAX_BELOW_STANDARD", () => {
    const r = intakeWorkbook(standardWorkbook([["C001", "Riya", "r@example.com", "Skin", 14000, 10000]]));
    expect(errorsOf(r)).toEqual([
      { code: "MAX_BELOW_STANDARD", sheet: "Creators", row: 2, field: "max_fee", message: "C001 has max_fee 10000 below standard_fee 14000" },
    ]);
  });

  it("MISSING_VALUE and BAD_DATE for empty required cells and impossible dates", () => {
    const r = intakeWorkbook(standardWorkbook([riya], [["INV-001", "C001", "", "", "31/02/2026", "m@example.com"]]));
    expect(errorsOf(r).map((e) => [e.code, e.field])).toEqual([
      ["MISSING_VALUE", "campaign"],
      ["MISSING_VALUE", "deliverables"],
      ["BAD_DATE", "post_deadline"],
    ]);
  });

  it("collects every error in one pass instead of stopping at the first", () => {
    const r = intakeWorkbook(standardWorkbook(
      [["C001", "Riya", "", "Skin", 10000, 14000], ["C002", "Aman", "aman@example.com", "Skin", 15000, 12000]],
      [inv1, ["INV-002", "C009", "Glow", "1 Reel", "2026-12-15", "m@example.com"], ["INV-003", "C002", "Glow", "1 Reel", "2026-12-15", ""]],
    ));
    expect(codes(r)).toEqual(["CREATOR_NO_EMAIL", "MAX_BELOW_STANDARD", "UNKNOWN_CREATOR", "NO_MANAGER_EMAIL"]);
  });
});

describe("coercion helpers", () => {
  it("coerceFee", () => {
    expect(coerceFee(10000)).toBe(10000);
    expect(coerceFee("12,000")).toBe(12000);
    expect(coerceFee("₹12,000")).toBe(12000);
    expect(coerceFee("Rs. 12000/-")).toBe(12000);
    expect(coerceFee("INR 9000")).toBe(9000);
    expect(coerceFee("12k")).toBeNull();
    expect(coerceFee(null)).toBeNull();
  });

  it("coerceDate", () => {
    expect(coerceDate("2026-12-15")).toBe("2026-12-15");
    expect(coerceDate("15/12/2026")).toBe("2026-12-15");
    expect(coerceDate("15.12.2026")).toBe("2026-12-15");
    expect(coerceDate(46371)).toBe("2026-12-15"); // Excel serial
    expect(coerceDate("2026-02-30")).toBeNull();
    expect(coerceDate("next week")).toBeNull();
  });

  it("isValidEmail", () => {
    expect(isValidEmail("riya.kapoor@example.com")).toBe(true);
    expect(isValidEmail("a+tag@sub.example.in")).toBe(true);
    expect(isValidEmail("riya@example")).toBe(false);
    expect(isValidEmail("riya example.com")).toBe(false);
    expect(isValidEmail("<riya@example.com>")).toBe(false);
  });
});
