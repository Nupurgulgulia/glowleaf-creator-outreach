/**
 * Thin A2 adapter: turns whatever the caller sent into (bytes, filename, timing).
 * Accepted shapes, so a test script can use any of them:
 *   1. multipart/form-data with a `file` field (or any single file field), optional `timing` JSON field
 *   2. application/json  { "file_base64" | "file": "<base64>", "filename"?: "...", "timing"?: {...} }
 *   3. a raw .xlsx body (application/octet-stream or the xlsx MIME type), timing via ?timing=<json>
 * When the grader's exact format arrives, only this file changes.
 */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export type UploadInput =
  | { ok: true; bytes: Uint8Array; filename: string | null; timing: Record<string, unknown> | null }
  | { ok: false; status: number; code: string; message: string };

function parseTiming(v: unknown): Record<string, unknown> | null | "invalid" {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  if (typeof v === "string") {
    try {
      const o = JSON.parse(v);
      return o && typeof o === "object" && !Array.isArray(o) ? o : "invalid";
    } catch {
      return "invalid";
    }
  }
  return "invalid";
}

function decodeBase64(s: string): Uint8Array | null {
  const clean = s.replace(/^data:[^;]+;base64,/, "").replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/_-]*=*$/.test(clean) || clean.length === 0) return null;
  return new Uint8Array(Buffer.from(clean, "base64"));
}

const tooBig = (): UploadInput => ({ ok: false, status: 413, code: "FILE_TOO_LARGE", message: `The file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` });
const badTiming = (): UploadInput => ({ ok: false, status: 400, code: "BAD_TIMING", message: "`timing` must be a JSON object, e.g. {\"reminder_after_s\": 20}." });

export async function readUpload(req: Request): Promise<UploadInput> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  const url = new URL(req.url);

  if (type.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return { ok: false, status: 400, code: "BAD_REQUEST", message: "The multipart body could not be read." };
    }
    let file = form.get("file");
    if (!(file instanceof Blob)) {
      file = [...form.values()].find((v): v is File => v instanceof Blob) ?? null;
    }
    if (!(file instanceof Blob)) {
      return { ok: false, status: 400, code: "NO_FILE", message: "Attach the workbook in a form field named `file`." };
    }
    if (file.size > MAX_UPLOAD_BYTES) return tooBig();
    const timing = parseTiming(form.get("timing"));
    if (timing === "invalid") return badTiming();
    const filename = "name" in file && typeof file.name === "string" ? file.name : null;
    return { ok: true, bytes: new Uint8Array(await file.arrayBuffer()), filename, timing };
  }

  if (type.includes("application/json")) {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return { ok: false, status: 400, code: "BAD_JSON", message: "The request body is not valid JSON." };
    }
    const b64 = body?.file_base64 ?? body?.file;
    if (typeof b64 !== "string") {
      return { ok: false, status: 400, code: "NO_FILE", message: "Send the workbook as base64 in `file_base64`." };
    }
    const bytes = decodeBase64(b64);
    if (!bytes) return { ok: false, status: 400, code: "BAD_BASE64", message: "`file_base64` is not valid base64." };
    if (bytes.length > MAX_UPLOAD_BYTES) return tooBig();
    const timing = parseTiming(body.timing);
    if (timing === "invalid") return badTiming();
    return { ok: true, bytes, filename: typeof body.filename === "string" ? body.filename : null, timing };
  }

  // Raw body.
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.length === 0) {
    return { ok: false, status: 400, code: "NO_FILE", message: "No file was uploaded. Send multipart/form-data with a `file` field." };
  }
  if (buf.length > MAX_UPLOAD_BYTES) return tooBig();
  const timing = parseTiming(url.searchParams.get("timing"));
  if (timing === "invalid") return badTiming();
  return { ok: true, bytes: buf, filename: url.searchParams.get("filename"), timing };
}
