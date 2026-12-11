import { after } from "next/server";

/** Runs work after the response is sent, so a page load never waits on overdue sending. */
export async function background(work: () => Promise<unknown>, label: string): Promise<void> {
  const run = () => work().catch((e) => console.error(label, e));
  try {
    after(run);
  } catch {
    await run(); // outside a Next.js request (tests): do it now
  }
}
