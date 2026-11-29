"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLinks() {
  const path = usePathname();
  const on = (href: string) => (href === "/" ? path === "/" : path.startsWith(href) || (href === "/runs" && path.startsWith("/dashboard")));
  return (
    <nav className="nav" aria-label="Main">
      <Link href="/" className={on("/") ? "nav-on" : undefined} aria-current={on("/") ? "page" : undefined}>
        Upload
      </Link>
      <Link href="/runs" className={on("/runs") ? "nav-on" : undefined} aria-current={on("/runs") ? "page" : undefined}>
        Dashboard
      </Link>
    </nav>
  );
}
