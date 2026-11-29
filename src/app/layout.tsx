import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Glowleaf Creator Outreach",
  description:
    "Upload one Excel file. Every invited creator is emailed, negotiated with inside hard fee limits, and closed within two hours.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <a href="/" className="brand">
            <span className="leaf" aria-hidden>●</span> Glowleaf <span className="muted">Creator Outreach</span>
          </a>
          <nav className="nav">
            <a href="/">Upload</a>
            <a href="/runs">Dashboard</a>
          </nav>
        </header>
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
