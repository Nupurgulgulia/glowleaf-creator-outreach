import type { Metadata } from "next";
import { Bricolage_Grotesque, Inter, JetBrains_Mono } from "next/font/google";
import { NavLinks } from "@/components/NavLinks";
import { ThemeToggle } from "@/components/ThemeToggle";
import "./globals.css";

const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-bricolage", display: "swap" });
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
    <html lang="en" data-theme="dark" className={`${display.variable} ${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <header className="topbar">
          <a href="/" className="brand">
            <span className="leaf" aria-hidden>
              ✿
            </span>
            <span className="brand-name">Glowleaf</span> <span className="muted brand-sub">Creator Outreach</span>
          </a>
          <div style={{ display: "flex", alignItems: "center" }}>
            <NavLinks />
            <ThemeToggle />
          </div>
        </header>
        <main className="container">
          {children}
          <footer className="site-foot">Glowleaf Skincare · creator outreach · every invitation closed within two hours</footer>
        </main>
      </body>
    </html>
  );
}
