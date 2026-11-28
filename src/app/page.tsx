const STEPS = [
  ["Upload", "One .xlsx with a Creators sheet and an Invitations sheet."],
  ["Validate", "All-or-nothing checks. A bad file is rejected with exact reasons and no creator is emailed."],
  ["Outreach", "Each creator gets one invitation at the standard fee on file."],
  ["Negotiate", "Code, not the model, decides every fee. Never above the approved maximum."],
  ["Close", "Every invitation ends CONFIRMED, DECLINED, NO_RESPONSE or ESCALATED within 2 hours."],
  ["Report", "One summary email to the brand manager, one line per invitation."],
] as const;

export default function Home() {
  return (
    <>
      <section className="hero">
        <h1>Creator outreach, closed in under two hours.</h1>
        <p className="lead">
          Upload the campaign workbook. Glowleaf emails every invited creator, negotiates inside hard fee
          limits, escalates anything off-brief, and sends the brand manager a single summary.
        </p>
      </section>

      <section className="grid">
        {STEPS.map(([title, body], i) => (
          <div className="card" key={title}>
            <div className="step">{i + 1}</div>
            <h3>{title}</h3>
            <p>{body}</p>
          </div>
        ))}
      </section>

      <p className="muted small">
        Service status: <a href="/api/health">/api/health</a>
      </p>
    </>
  );
}
