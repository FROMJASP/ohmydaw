"use client";

// Het hoofdvenster van de nieuwe app haalt één keer de opslag van het oude adres
// op (zie src/lib/carry.ts). Tot dat klaar is staat er een rustig scherm; zonder
// internet geeft het het na 15 s op en probeert het bij de volgende start weer.

import { useEffect, useState, useSyncExternalStore } from "react";
import { hasEngine } from "@/lib/engine";
import { apiBase, setAppToken, STATIC_STUDIO } from "@/lib/api";
import { putTake, runIn, type StoreName } from "@/lib/takeStore";
import { base64ToBytes, CARRY_ACK, CARRY_DONE, CARRY_EVENT, CARRY_SKIP, CARRY_STORES, CARRY_WINDOW, type CarryItem } from "@/lib/carry";

const FIRST_WAIT_MS = 15_000;
const QUIET_MS = 60_000;

async function carry(): Promise<boolean> {
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const { listen, emitTo } = await import("@tauri-apps/api/event");
  let changed = false;
  let chunks: Uint8Array<ArrayBuffer>[] = [];
  let finish: (ok: boolean) => void = () => {};
  const done = new Promise<boolean>((r) => (finish = r));
  let timer = setTimeout(() => finish(false), FIRST_WAIT_MS);
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => finish(false), QUIET_MS);
  };

  const has = (store: StoreName, key: string) => runIn(store, "readonly", (s) => s.count(key)).then((n) => n > 0, () => false);

  const un = await listen<CarryItem>(CARRY_EVENT, async (e) => {
    alive();
    const m = e.payload;
    try {
      if (m.kind === "ls") {
        for (const [k, v] of m.entries) {
          if (CARRY_SKIP.has(k) || localStorage.getItem(k) !== null) continue;
          localStorage.setItem(k, v);
          changed = true;
        }
      } else if (m.kind === "token") {
        await setAppToken(m.token);
        changed = true;
      } else if (m.kind === "chunk") {
        chunks.push(base64ToBytes(m.data));
      } else if (m.kind === "idb") {
        const store = m.store as StoreName;
        if ((CARRY_STORES as readonly string[]).includes(store) && !(await has(store, m.key))) {
          if (m.blob) await putTake(m.key, new Blob(chunks, { type: m.blob.type }));
          else await runIn(store, "readwrite", (s) => s.put(m.value, m.key));
          changed = true;
        }
        chunks = [];
      } else if (m.kind === "done") {
        finish(true);
        return;
      }
    } catch (err) {
      console.warn("[carry]", err);
    }
    await emitTo(CARRY_WINDOW, CARRY_ACK, null).catch(() => {});
  });

  const old = await WebviewWindow.getByLabel(CARRY_WINDOW);
  await old?.destroy().catch(() => {});
  const w = new WebviewWindow(CARRY_WINDOW, { url: `${apiBase()}/carry`, visible: false, focus: false, title: "OhMyDAW", dragDropEnabled: false });
  w.once("tauri://error", () => finish(false));

  const ok = await done;
  clearTimeout(timer);
  un();
  await w.destroy().catch(() => {});
  if (ok) localStorage.setItem(CARRY_DONE, String(Date.now()));
  return ok && changed;
}

// Eén keer per start beslist: moet er verhuisd worden?
let needed: boolean | null = null;
function needsCarry(): boolean {
  if (needed === null) {
    const label = (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
    // Alleen het hoofdvenster, één keer per installatie (en één poging per start).
    needed = STATIC_STUDIO && hasEngine() && label === "main" && !localStorage.getItem(CARRY_DONE) && !sessionStorage.getItem(CARRY_DONE);
    if (needed) sessionStorage.setItem(CARRY_DONE, "1");
  }
  return needed;
}
const noop = () => () => {};

export function CarryOver({ children }: { children: React.ReactNode }) {
  const need = useSyncExternalStore(noop, needsCarry, () => null);
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    if (!need) return;
    void carry()
      .catch(() => false)
      .then((changed) => {
        // Indeling, accentkleur en sneltoetsen worden bij het laden gelezen.
        if (changed) window.location.reload();
        else setFinished(true);
      });
  }, [need]);
  if (need === false || finished) return <>{children}</>;
  return (
    <div className="studio carrying">
      {need && <p className="carry-note">Moving your settings to this version…</p>}
    </div>
  );
}
