import { NextResponse } from "next/server";

/** Every API error is JSON with a machine-readable code. Never a bare 500. */
export function jsonError(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ status: "ERROR", code, message, ...extra }, { status, headers: { "Cache-Control": "no-store" } });
}

export function json(status: number, body: unknown) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
