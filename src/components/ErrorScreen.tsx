"use client";

// Ons eigen foutscherm in plaats van "This page couldn't load" van Next.js: het
// zegt wat er misging, stuurt dat naar de server (/api/client-error) en laat je
// de details kopiëren. Gebruikt door app/global-error.tsx en (studio)/error.tsx.

import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import { canUpdate, updateNow, type UpdateStatus } from "@/lib/appUpdate";
import { reportBroken } from "@/lib/appHealth";

async function appVersion(): Promise<string> {
  try {
    if (!("__TAURI_INTERNALS__" in window)) return "browser";
    const m = await import("@tauri-apps/api/app");
    return `app ${await m.getVersion()}`;
  } catch {
    return "app ?";
  }
}

const noop = () => () => {};

export function ErrorScreen({ error, retry }: { error: Error & { digest?: string }; retry?: () => void }) {
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const [app, setApp] = useState("");
  const [upd, setUpd] = useState<UpdateStatus | null>(null);
  const inApp = useSyncExternalStore(noop, canUpdate, () => false);
  const details = `${error.name}: ${error.message}${error.digest ? `\ndigest ${error.digest}` : ""}\n${typeof location !== "undefined" ? location.href : ""}\n${app}\n\n${error.stack ?? ""}`;

  // De app biedt dan zelf een update aan (nood-updater), ook als deze knop niet werkt.
  useEffect(() => reportBroken(`${error.name}: ${error.message}`), [error]);

  useEffect(() => {
    let sent = false;
    void appVersion().then((v) => {
      setApp(v);
      if (sent) return;
      sent = true;
      void api("/api/client-error", {
        method: "POST",
        body: JSON.stringify({ message: `${error.name}: ${error.message}`, stack: error.stack, digest: error.digest, url: location.href, app: v }),
      }).catch(() => {});
    });
  }, [error]);

  const btn: React.CSSProperties = { font: "inherit", fontSize: 13, fontWeight: 600, padding: "7px 14px", borderRadius: 5, border: "1px solid #3a3a3d", background: "#2a2a2c", color: "#eee", cursor: "var(--cur-pointer, pointer)" };
  return (
    <div data-error-screen="" style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#0b0b0c", color: "#e8e8e8", fontFamily: "system-ui, -apple-system, sans-serif", padding: 24 }}>
      <div style={{ width: "min(560px, 100%)", display: "grid", gap: 12 }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>This screen hit a snag</h1>
        <p style={{ margin: 0, color: "#a8a8ad", fontSize: 14, lineHeight: 1.5 }}>
          Your project is safe; everything up to this moment is saved. We&apos;ve been told about it automatically, so there&apos;s nothing you need to send.
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
          <button style={{ ...btn, background: "#e8e8e8", color: "#111", borderColor: "#e8e8e8" }} onClick={() => location.reload()}>Reload</button>
          <button style={btn} onClick={() => location.replace(location.origin + "/studio")}>Back to Projects</button>
          {/* Een kapotte versie moet zichzelf kunnen vervangen: de updater werkt ook als de studio niet laadt. */}
          {inApp && (
            <button style={btn} disabled={!!upd && upd.at !== "none" && upd.at !== "failed"} onClick={() => void updateNow(setUpd)}>
              {!upd
                ? "Check for updates"
                : upd.at === "checking"
                  ? "Checking…"
                  : upd.at === "none"
                    ? "No update yet. Check again"
                    : upd.at === "downloading"
                      ? `Updating to ${upd.version}${upd.pct === null ? "…" : ` ${upd.pct}%`}`
                      : upd.at === "restarting"
                        ? "Restarting…"
                        : "Update failed. Try again"}
            </button>
          )}
        </div>
        {upd?.at === "failed" && <p style={{ margin: 0, color: "#a8a8ad", fontSize: 12 }}>{upd.message}</p>}
        <button
          style={{ all: "unset", justifySelf: "start", marginTop: 8, color: "#77777d", fontSize: 12, textDecoration: "underline", cursor: "var(--cur-pointer, pointer)" }}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "Hide details" : "Show details"}
        </button>
        {open && (
          <>
            <pre style={{ margin: 0, padding: 12, maxHeight: 180, overflow: "auto", background: "#151517", border: "1px solid #2a2a2d", borderRadius: 6, fontSize: 12, color: "#a8a8ad", whiteSpace: "pre-wrap", userSelect: "text" }}>
              {error.name}: {error.message}
            </pre>
            <div style={{ display: "flex", gap: 8 }}>
              {retry && <button style={btn} onClick={() => retry()}>Try again</button>}
              <button
                style={btn}
                onClick={() =>
                  void navigator.clipboard?.writeText(details).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  })
                }
              >
                {copied ? "Copied" : "Copy details"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
