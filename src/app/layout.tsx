import type { Metadata } from "next";
import { NavLinks } from "@/components/NavLinks";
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
            <span className="leaf" aria-hidden>
              ✿
            </span>
            Glowleaf <span className="muted brand-sub">Creator Outreach</span>
          </a>
          <NavLinks />
        </header>
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
