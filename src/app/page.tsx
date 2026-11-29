import { UploadCard } from "@/components/UploadCard";
import { RecentRuns } from "@/components/RecentRuns";

export const dynamic = "force-dynamic";

export default function Home() {
  return (
    <>
      <section className="hero">
        <h1>Creator outreach, closed in under two hours.</h1>
        <p className="lead">
          Upload the campaign workbook. Glowleaf emails every invited creator at the standard fee, negotiates inside
          hard fee limits, escalates anything off-brief, and sends the brand manager one summary. Every invitation ends
          CONFIRMED, DECLINED, NO_RESPONSE or ESCALATED.
        </p>
      </section>
      <UploadCard />
      <RecentRuns />
      <p className="small">
        <a href="/runs">Open the dashboard</a> to see every run with its outcome counts and how each outcome is decided.
      </p>
      <p className="muted small">
        Service status: <a href="/api/health">/api/health</a>
      </p>
    </>
  );
}
