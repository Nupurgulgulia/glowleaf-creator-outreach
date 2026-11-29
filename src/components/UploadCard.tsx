"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

interface ApiError {
  code: string;
  sheet: string | null;
  row: number | null;
  field: string | null;
  message: string;
}

const FAST_TIMING = { reminder_after_s: 60, final_after_s: 60, hard_stop_s: 300 };

export function UploadCard() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [drag, setDrag] = useState(false);
  const [fast, setFast] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<ApiError[] | null>(null);
  const [notified, setNotified] = useState<string[]>([]);
  const [failure, setFailure] = useState<string | null>(null);

  function pick(f: File | undefined | null) {
    if (!f) return;
    setFile(f);
    setErrors(null);
    setFailure(null);
  }

  async function submit() {
    if (!file) return;
    setBusy(true);
    setErrors(null);
    setFailure(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (fast) fd.append("timing", JSON.stringify(FAST_TIMING));
      const res = await fetch("/api/runs", { method: "POST", body: fd });
      const body = await res.json().catch(() => ({}));
      if (res.status === 201) {
        router.push(`/runs/${body.run_id}`);
        return;
      }
      if (res.status === 422) {
        setErrors(body.errors ?? []);
        setNotified(body.manager_notified ?? []);
      } else {
        setFailure(body.message ?? `Upload failed (HTTP ${res.status}).`);
      }
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>Start a campaign run</h2>
      <div
        className={`drop ${drag ? "drop-active" : ""}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          pick(e.dataTransfer.files?.[0]);
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
      >
        <input
          ref={input}
          type="file"
          accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          hidden
          onChange={(e) => pick(e.target.files?.[0])}
        />
        {file ? (
          <>
            <span className="drop-icon" aria-hidden>✓</span>
            <strong>{file.name}</strong>
            <span className="muted small">{(file.size / 1024).toFixed(1)} KB · click to choose another</span>
          </>
        ) : (
          <>
            <span className="drop-icon" aria-hidden>⇪</span>
            <strong>Drop the campaign workbook here</strong>
            <span className="muted small">or click to choose an .xlsx with Creators and Invitations sheets</span>
          </>
        )}
      </div>

      <div className="row-between">
        <label className="check">
          <input type="checkbox" checked={fast} onChange={(e) => setFast(e.target.checked)} />
          Demo timings (reminder after 1 min, close after 1 more, hard stop at 5 min)
        </label>
        <button className="btn" disabled={!file || busy} onClick={submit}>
          {busy ? "Checking and sending..." : "Validate and send invitations"}
        </button>
      </div>

      {failure && <p className="alert alert-bad">{failure}</p>}

      {errors && (
        <div className="alert alert-bad">
          <strong>The file was rejected. No creator was contacted.</strong>
          <p className="small">
            {notified.length
              ? `The error list was emailed to ${notified.join(", ")}.`
              : "No valid manager email was found in the file, so the list is shown here only."}
          </p>
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Where</th>
                <th>Problem</th>
              </tr>
            </thead>
            <tbody>
              {errors.map((e, i) => (
                <tr key={i}>
                  <td>
                    <code>{e.code}</code>
                  </td>
                  <td className="nowrap">{[e.sheet, e.row !== null ? `row ${e.row}` : null, e.field].filter(Boolean).join(" · ") || "file"}</td>
                  <td>{e.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
