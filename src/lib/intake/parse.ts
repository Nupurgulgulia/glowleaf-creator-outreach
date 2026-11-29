import * as XLSX from "xlsx";

/** One data row: normalised header -> raw cell value, plus its Excel row number. */
export interface RawRow {
  row: number;
  cells: Record<string, unknown>;
}

export interface RawSheet {
  /** The sheet name exactly as it appears in the file. */
  name: string;
  headers: string[];
  rows: RawRow[];
}

export type ParseResult =
  | { ok: true; sheets: Map<string, RawSheet> }
  | { ok: false; message: string };

/** "Creator ID " -> "creator_id", "Max-Fee" -> "max_fee". */
export function normaliseHeader(h: unknown): string {
  return String(h ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

export function normaliseSheetName(n: string): string {
  return n.trim().toLowerCase();
}

function looksLikeSpreadsheet(buf: Uint8Array): boolean {
  if (buf.length < 4) return false;
  const zip = buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04; // .xlsx (zip)
  const cfb = buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0; // legacy .xls
  return zip || cfb;
}

export function isBlank(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === "string" && v.trim() === "");
}

/**
 * B1 workbook parser. Reads every sheet into normalised rows keyed by the lowercased, trimmed sheet name.
 * It never throws: an unreadable file comes back as { ok: false }.
 */
export function parseWorkbook(input: ArrayBuffer | Uint8Array): ParseResult {
  const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!looksLikeSpreadsheet(buf)) {
    return { ok: false, message: "The file is not an Excel workbook (.xlsx). Please upload the Glowleaf template." };
  }
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buf, { type: "array", cellDates: true });
  } catch {
    return { ok: false, message: "The Excel file could not be opened. It may be corrupt or password-protected." };
  }

  const sheets = new Map<string, RawSheet>();
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: true });
    // The header row is the first non-empty row.
    let headerIdx = grid.findIndex((r) => Array.isArray(r) && r.some((c) => !isBlank(c)));
    if (headerIdx === -1) headerIdx = 0;
    const headers = (grid[headerIdx] ?? []).map(normaliseHeader);
    const rows: RawRow[] = [];
    for (let i = headerIdx + 1; i < grid.length; i++) {
      const r = grid[i] ?? [];
      if (!r.some((c) => !isBlank(c))) continue; // skip fully blank rows
      const cells: Record<string, unknown> = {};
      headers.forEach((h, j) => {
        if (h && !(h in cells)) cells[h] = r[j] ?? null;
      });
      rows.push({ row: i + 1, cells });
    }
    const key = normaliseSheetName(name);
    if (!sheets.has(key)) sheets.set(key, { name, headers, rows });
  }
  return { ok: true, sheets };
}
