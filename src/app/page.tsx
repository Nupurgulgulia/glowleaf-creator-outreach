import { UploadCard } from "@/components/UploadCard";
import { RecentRuns } from "@/components/RecentRuns";

export const dynamic = "force-dynamic";

const STEPS = [
  ["Upload", "A workbook with Creators and Invitations sheets. A bad file is rejected whole and nobody is contacted."],
  ["Negotiate", "Every creator gets the standard fee. Asks up to the max are accepted; above it, one counter at max."],
  ["Escalate", "Exclusivity or ad reuse goes to the manager. Opt-outs stop at once."],
  ["Summarise", "Each manager gets one summary email. Everything closes within two hours."],
];

export default function Home() {
  return (
    <>
      <section className="welcome">
        <span className="eyebrow">Glowleaf creator outreach</span>
        <h1>
          Welcome back.
          <br />
          <span className="soft">Let&apos;s close every creator.</span>
        </h1>
        <p className="lead">Drop in the campaign workbook. Every creator is invited, negotiated within your limits and closed in under two hours.</p>
        <div className="quick">
          <a href="/runs" className="chip">
            Open dashboard
          </a>
          <a href="#recent" className="chip">
            Recent runs
          </a>
          <a href="/api/health" className="chip">
            Service status
          </a>
        </div>
      </section>
      <div className="command">
        <UploadCard />
      </div>
      <ol className="steps">
        {STEPS.map(([title, text], i) => (
          <li key={title}>
            <span className="step">{i + 1}</span>
            <div>
              <strong>{title}</strong>
              <span className="muted small">{text}</span>
            </div>
          </li>
        ))}
      </ol>
      <div className="home-grid" id="recent">
        <RecentRuns />
      </div>
    </>
  );
}
