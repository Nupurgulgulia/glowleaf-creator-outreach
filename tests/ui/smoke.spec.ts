/**
 * UI smoke test: a manager uploads a workbook, watches the run board, gets a reply, reads the conversation log and the
 * annotated thread, and downloads the transcript. Also checks that a broken file is rejected with no creator contacted.
 */
import { test, expect } from "@playwright/test";
import * as XLSX from "xlsx";

const CREATORS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
const INVITES = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];

function workbook(sheets: Record<string, unknown[][]>): Buffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

test("upload, board, reply, conversation log, thread view and download", async ({ page, request }) => {
  const file = workbook({
    Creators: [CREATORS, ["C1", "Riya Kapoor", "riya.kapoor@example.com", "Skincare", 10000, 14000]],
    Invitations: [INVITES, ["INV-001", "C1", "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", "manager@example.com"]],
  });

  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles({ name: "smoke.xlsx", mimeType: XLSX_MIME, buffer: file });
  await expect(page.getByText("smoke.xlsx")).toBeVisible();
  await page.getByRole("button", { name: "Validate and send invitations" }).click();

  // Run board
  await page.waitForURL(/\/runs\/[0-9a-f-]{36}$/);
  const runId = page.url().split("/").pop()!;
  await expect(page.getByRole("heading", { name: "smoke.xlsx" })).toBeVisible();
  await expect(page.getByText("Riya Kapoor").first()).toBeVisible();

  // A creator replies (through the reply injector, as an email reply would arrive).
  const r = await request.post("/api/replies", { data: { run_id: runId, invite_id: "INV-001", from: "riya.kapoor@example.com", body: "Can you do 12k?" } });
  expect(r.status()).toBe(202);

  // Conversation log
  await page.getByRole("link", { name: "Conversation log" }).click();
  await expect(page.getByRole("heading", { name: "Conversation log" })).toBeVisible();
  // "Sent …" in live mode, "Recorded (not sent): …" in log-only mode.
  await expect(page.getByText(/invite email to riya\.kapoor@example\.com/)).toBeVisible();
  await expect(page.getByText(/Reply from riya\.kapoor@example\.com/)).toBeVisible();
  await page.getByRole("group", { name: "Direction" }).getByRole("button", { name: "Received" }).click();
  await expect(page.getByText(/Showing 1 of \d+ entries/)).toBeVisible();
  await expect(page.getByText(/invite email to riya/)).toHaveCount(0);

  // Download the transcript from the button.
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Transcript .txt" }).first().click()]);
  expect(download.suggestedFilename()).toMatch(/^glowleaf-run-[0-9a-f]{8}-log\.txt$/);
  const txt = await (await request.get(`/api/runs/${runId}/log?format=txt`)).text();
  expect(txt).toContain("CONVERSATION LOG");
  expect(txt).toContain("Can you do 12k?");

  // Thread view with annotations
  await page.getByRole("link", { name: /INV-001 · Riya Kapoor → thread/ }).first().click();
  await expect(page.getByRole("heading", { name: "INV-001 · Riya Kapoor" })).toBeVisible();
  await expect(page.getByText("Can you do 12k?")).toBeVisible();
  await expect(page.getByText("Understood").first()).toBeVisible();
  await expect(page.getByText(/asks ₹12,000/)).toBeVisible();
  await expect(page.getByText(/confirmed/i).first()).toBeVisible();
});

test("a broken file is rejected on the page and no creator is contacted", async ({ page }) => {
  const file = workbook({ Creators: [CREATORS, ["C1", "Riya", "not-an-email", "Skincare", 10000, 14000]] });
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles({ name: "broken.xlsx", mimeType: XLSX_MIME, buffer: file });
  await page.getByRole("button", { name: "Validate and send invitations" }).click();
  await expect(page.getByText("The file was rejected. No creator was contacted.")).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});
