"use client";

import { useEffect, useState } from "react";
import { IconMoon, IconSun } from "./Icons";

/** Light is the default; the choice is remembered in this browser only. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<"dark" | "light">("light");
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  }, []);
  const flip = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("glowleaf-theme", next);
    } catch {}
  };
  return (
    <button className="theme-toggle" onClick={flip} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} title="Switch theme">
      {theme === "dark" ? <IconSun /> : <IconMoon />}
    </button>
  );
}
