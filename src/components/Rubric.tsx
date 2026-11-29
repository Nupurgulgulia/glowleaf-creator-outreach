import { OUTCOME_ORDER, PRIORITY_NOTE, RUBRIC } from "@/lib/rubric";

/** How each outcome is decided. Rule ids match the audit log and the "why" line on each invitation. */
export function Rubric() {
  return (
    <section className="panel">
      <h2>How outcomes are decided</h2>
      <p className="muted small">{PRIORITY_NOTE}</p>
      <div className="rubric">
        {OUTCOME_ORDER.map((o) => (
          <div key={o} className="rubric-col">
            <div className="row-between">
              <span className={`pill pill-${o.toLowerCase()}`}>{o.replace("_", " ")}</span>
            </div>
            <p className="small">{RUBRIC[o].summary}</p>
            <ul className="rubric-list small">
              {RUBRIC[o].rows.map((r, i) => (
                <li key={i}>
                  <span className="rule">{r.rule}</span> <strong>{r.when}</strong>
                  <div className="muted">{r.then}</div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
