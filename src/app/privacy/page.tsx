import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy policy · Glowleaf Creator Outreach" };

/** Public privacy policy (linked from the Google OAuth consent screen). */
export default function PrivacyPage() {
  return (
    <section className="panel legal">
      <h1 className="run-title">Privacy policy</h1>
      <p className="muted small">Glowleaf Creator Outreach · last updated 1 December 2026</p>

      <h2>What this app does</h2>
      <p>
        Glowleaf Creator Outreach is an internal tool for the Glowleaf brand team. A team member uploads a workbook of creators and
        campaign details; the app emails each creator an invitation, reads their replies, negotiates within fee limits the team set, and
        sends the team a summary.
      </p>

      <h2>Information the app handles</h2>
      <ul>
        <li>From the uploaded workbook: creator names, email addresses, niches and fee limits, and the campaign details and manager email addresses.</li>
        <li>The emails the app sends and the replies creators send back, and a log of every decision the app made.</li>
        <li>
          For the connected Google account: its email address and an OAuth refresh token. The token is stored encrypted and is used only to
          send the campaign emails from that account and to read replies to them. The account password is never seen or stored.
        </li>
      </ul>

      <h2>How it is used</h2>
      <p>
        Only to run the outreach described above: send invitations and follow-ups, understand replies, decide the next step, and report to
        the brand team. Reply text may be processed by an AI language model provider solely to classify the reply and draft the next email;
        fees and decisions are always set by the app&apos;s own rules. Nothing is sold, used for advertising, or shared with anyone else.
      </p>

      <h2>Google user data</h2>
      <p>
        The app&apos;s use and transfer of information received from Google APIs adheres to the{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements. Gmail access is used only to send the campaign&apos;s emails and to read replies to them.
        Other mail in the inbox is left untouched apart from being checked for a reply to a campaign email.
      </p>

      <h2>Storage and retention</h2>
      <p>
        Data is stored in the app&apos;s database (hosted on Vercel and Neon) and kept so the team can review past campaigns. The team can
        disconnect the Google account at any time on the Email settings page, which revokes the app&apos;s access, and can remove Glowleaf
        Creator Outreach under the Google account&apos;s third-party access settings (myaccount.google.com/permissions).
      </p>

      <h2>Contact</h2>
      <p>
        Creators can reply to any email from the app to reach the Glowleaf team, or ask not to be contacted again; the app stops emailing
        anyone who opts out.
      </p>
    </section>
  );
}
