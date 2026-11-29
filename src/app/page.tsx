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
      <section className="hero">
        <div>
          <span className="eyebrow">Creator outreach · 9 days → 2 hours</span>
          <h1>
            Every creator, invited and closed <span className="gold">before lunch.</span>
          </h1>
          <p className="lead">
            Plain code decides every fee and every email; the language model only reads replies. Each invitation ends
            CONFIRMED, DECLINED, NO_RESPONSE or ESCALATED.
          </p>
          <a href="/runs" className="btn btn-ghost">
            Open the dashboard →
          </a>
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
      </section>
      <div className="home-grid">
        <UploadCard />
        <RecentRuns />
      </div>
      <p className="muted small" style={{ marginTop: 8 }}>
        Service status: <a href="/api/health">/api/health</a>
      </p>
    </>
  );
}
