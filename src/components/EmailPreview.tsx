"use client";

import { useMemo, useRef, useState } from "react";
import { renderEmailHtml } from "@/lib/mail/html";

/**
 * Shows an outgoing email the way the recipient sees it (the same HTML the app sends), with a switch to the plain-text
 * version. Rendered in a sandboxed iframe with scripts disabled.
 */
export function EmailPreview({ kind, subject, body, defaultView = "formatted" }: { kind: string; subject: string; body: string; defaultView?: "formatted" | "plain" }) {
  const [view, setView] = useState(defaultView);
  const [height, setHeight] = useState(320);
  const frame = useRef<HTMLIFrameElement>(null);
  const html = useMemo(() => renderEmailHtml({ kind, subject, text: body }), [kind, subject, body]);

  return (
    <div className="email-preview">
      <div className="seg seg-sm" role="group" aria-label="Email view">
        <button aria-pressed={view === "formatted"} onClick={() => setView("formatted")}>
          Formatted
        </button>
        <button aria-pressed={view === "plain"} onClick={() => setView("plain")}>
          Plain text
        </button>
      </div>
      {view === "formatted" ? (
        <iframe
          ref={frame}
          title={`Email: ${subject}`}
          sandbox="allow-same-origin"
          srcDoc={html}
          className="email-frame"
          style={{ height }}
          scrolling="no"
          onLoad={() => {
            const fit = () => {
              const doc = frame.current?.contentDocument;
              if (doc?.body) setHeight(Math.min(Math.max(doc.body.scrollHeight + 4, 160), 2000));
            };
            fit();
            setTimeout(fit, 60);
            setTimeout(fit, 300);
          }}
        />
      ) : (
        <pre className="bubble-body">{body}</pre>
      )}
    </div>
  );
}
