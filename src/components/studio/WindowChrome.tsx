"use client";

// De titelbalk in de desktop-app. Op Windows en Linux staat de rand van het
// systeem uit en is de balk van de studio de titelbalk: slepen, dubbelklikken
// om te maximaliseren, en rechts de knoppen. Op de Mac zweven de drie bolletjes
// links over de balk; daar maakt dit alleen ruimte voor ze. In de browser, of
// in een oudere app met de gewone titelbalk, doet dit niets.

import { useEffect, useState } from "react";
import { hasEngine } from "@/lib/engine";

type Mode = "none" | "custom" | "mac";

/** Via `app_close` (closing.rs): dat werkt ook als de andere commando's vastzitten. Een oudere app kent hem niet. */
async function closeWindow() {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("app_close").catch(async () => (await import("@tauri-apps/api/window")).getCurrentWindow().close());
}

export function WindowChrome() {
  const [mode, setMode] = useState<Mode>("none");
  const [max, setMax] = useState(false);

  useEffect(() => {
    if (!hasEngine()) return;
    let live = true;
    void (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const w = getCurrentWindow();
        const mac = /Mac/.test(navigator.userAgent);
        let m: Mode = "none";
        if (mac) {
          // Alleen een app die de bolletjes over de balk zet (vanaf 0.8.0).
          const { getVersion } = await import("@tauri-apps/api/app");
          const [a, b] = (await getVersion()).split(".").map(Number);
          if (a > 0 || b >= 8) m = "mac";
        } else if (!(await w.isDecorated())) {
          m = "custom";
          setMax(await w.isMaximized());
        }
        if (!live) return;
        setMode(m);
        document.documentElement.dataset.chrome = m;
      } catch {
        // geen rechten (oudere app): dan blijft de gewone titelbalk
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  if (mode !== "custom") return null;
  const win = async () => (await import("@tauri-apps/api/window")).getCurrentWindow();
  return (
    <span className="winbtns">
      <button title="Minimize" onClick={() => void win().then((w) => w.minimize())}>
        <svg viewBox="0 0 10 10"><path d="M1 5h8" stroke="currentColor" strokeWidth="1" /></svg>
      </button>
      <button
        title={max ? "Restore" : "Maximize"}
        onClick={() => void win().then(async (w) => { await w.toggleMaximize(); setMax(await w.isMaximized()); })}
      >
        <svg viewBox="0 0 10 10">
          {max ? (
            <path d="M3 1h6v6M1 3h6v6H1z" fill="none" stroke="currentColor" strokeWidth="1" />
          ) : (
            <rect x="1" y="1" width="8" height="8" fill="none" stroke="currentColor" strokeWidth="1" />
          )}
        </svg>
      </button>
      <button className="close" title="Close" onClick={() => void closeWindow()}>
        <svg viewBox="0 0 10 10"><path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" strokeWidth="1" /></svg>
      </button>
    </span>
  );
}
