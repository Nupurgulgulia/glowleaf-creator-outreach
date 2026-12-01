import type { Metadata } from "next";
import Link from "next/link";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Crumb, NavLinks } from "@/components/NavLinks";
import { ThemeToggle } from "@/components/ThemeToggle";
import { IconPlus } from "@/components/Icons";
import { StatusChip } from "@/components/StatusChip";
import "./globals.css";

const sans = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", display: "swap" });

export const metadata: Metadata = {
  title: "Glowleaf · Creator Outreach",
  description:
    "Upload one Excel file. Every invited creator is emailed, negotiated with inside hard fee limits, and closed within two hours.",
};

// Applies the saved theme before first paint so the page never flashes the wrong one.
const themeScript = `try{var t=localStorage.getItem("glowleaf-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t;}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <div className="shell">
          <nav className="rail" aria-label="Main">
            <Link href="/" className="rail-logo" aria-label="Glowleaf home">
              ✿
            </Link>
            <NavLinks />
            <div className="rail-spacer" />
            <ThemeToggle />
            <div className="rail-avatar" aria-hidden>
              GL
            </div>
          </nav>
          <div className="main">
            <header className="topbar">
              <Crumb />
              <div className="top-actions">
                <StatusChip />
                <Link href="/" className="btn btn-sm">
                  <IconPlus /> New run
                </Link>
              </div>
            </header>
            <main className="container">
              {children}
              <footer className="site-foot">Glowleaf Skincare · creator outreach · every invitation closed within two hours</footer>
            </main>
          </div>
        </div>
      </body>
    </html>
  );
}
