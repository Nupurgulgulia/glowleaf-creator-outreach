"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconGrid, IconMail, IconUpload } from "./Icons";

const ITEMS = [
  { href: "/", label: "Upload", Icon: IconUpload },
  { href: "/runs", label: "Dashboard", Icon: IconGrid },
  { href: "/settings/mail", label: "Email", Icon: IconMail },
];

export function NavLinks() {
  const path = usePathname();
  const on = (href: string) => (href === "/" ? path === "/" : path.startsWith(href) || (href === "/runs" && path.startsWith("/dashboard")));
  return (
    <>
      {ITEMS.map(({ href, label, Icon }) => (
        <Link key={href} href={href} className={`rail-item ${on(href) ? "on" : ""}`} aria-current={on(href) ? "page" : undefined}>
          <span className="rail-icon">
            <Icon />
          </span>
          {label}
        </Link>
      ))}
    </>
  );
}

/** Breadcrumb for the top bar: section name and today's date. */
export function Crumb() {
  const path = usePathname();
  const section = path.startsWith("/settings") ? "Email account" : path.startsWith("/runs/") ? "Run board" : path.startsWith("/runs") || path.startsWith("/dashboard") ? "Dashboard" : "Upload";
  const today = new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  return (
    <div className="crumb" suppressHydrationWarning>
      Workspace · <strong>{section}</strong>
      <span className="crumb-date"> · {today}</span>
    </div>
  );
}
