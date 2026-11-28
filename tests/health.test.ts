import { describe, it, expect, beforeEach } from "vitest";
import { healthReport } from "@/lib/health";
import { GET } from "@/app/api/health/route";

describe("health", () => {
  beforeEach(() => {
    delete process.env.DRY_RUN;
  });

  it("reports ok and defaults to DRY_RUN mail mode", () => {
    const r = healthReport(new Date("2026-11-29T00:00:00Z"));
    expect(r.ok).toBe(true);
    expect(r.mail_mode).toBe("DRY_RUN");
    expect(r.time).toBe("2026-11-29T00:00:00.000Z");
  });

  it("switches to LIVE when DRY_RUN=false", () => {
    process.env.DRY_RUN = "false";
    expect(healthReport().mail_mode).toBe("LIVE");
  });

  it("GET /api/health returns 200 JSON", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.service).toBe("glowleaf-creator-outreach");
  });
});
