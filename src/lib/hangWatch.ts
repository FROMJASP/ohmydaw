"use client";

// Vastlopers vinden voordat Jasper ze vindt. In de app meet dit elk commando naar de
// Rust-kant: duurt er een langer dan HANG_MS (en hoort hij niet bij de commando's die
// lang mogen duren), dan gaat er een melding naar /api/client-error. Daarnaast een
// hartslag: staat het scherm zelf langer dan FREEZE_MS stil terwijl het venster in
// beeld is, dan ook een melding, met de commando's die op dat moment liepen.
// Zoeken: `docker logs <container> 2>&1 | grep -E "SlowCommand|Freeze"`.

import { api } from "@/lib/api";
import { engineWasOff, isEngineOff, watchUserActions } from "@/lib/engineOff";

const HANG_MS = 4000;
const FREEZE_MS = 3000;

/** Commando's die van zichzelf lang duren: scannen, rekenen, een systeemvenster dat op de gebruiker wacht. */
const SLOW_OK = [
  /^plugins_scan/,
  /_pick/,
  /^dawproject_open$/,
  /^engine_bounce$/,
  /^engine_render_take$/,
  /^engine_edit_take$/,
  /^engine_take_transients$/,
  /^engine_take_peaks$/,
  /^engine_capture_take$/,
  /^engine_load_/,
  /^engine_take_/,
  /^project_audio_/,
  /^export_write$/,
  /^remote_/,
  /^plugin:/,
];

/** Nog steeds geen antwoord: melden terwijl hij hangt (wat nooit klaar is, meldde zich anders nooit). */
const STUCK_MS = 20_000;

const inFlight = new Map<number, { cmd: string; t: number; told?: boolean }>();
/** De versie van de app, vooraf gevraagd: hangt alles, dan komt er op die vraag ook geen antwoord meer. */
let appName: string | null = null;
let seq = 0;
let sent = 0;

function report(message: string, stack?: string) {
  if (sent >= 10) return; // hooguit tien per sessie
  sent++;
  void (async () => {
    let app = appName ?? "web";
    try {
      if (!appName && (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) {
        const m = await import("@tauri-apps/api/app");
        app = appName = `app ${await Promise.race([m.getVersion(), new Promise<string>((r) => setTimeout(() => r("?"), 3000))])}`;
      }
    } catch {
      app = "app ?";
    }
    await api("/api/client-error", {
      method: "POST",
      body: JSON.stringify({ message, stack, url: location.href, app }),
    }).catch(() => {});
  })();
}

/** Meldingen die niets over onze code zeggen. */
const NOISE = [/ResizeObserver loop/, /^Script error\.?$/, /AbortError/, /The operation was aborted/, /Load failed$/, /Failed to fetch$/];
const seen = new Set<string>();
let watchingErrors = false;

/**
 * Onafgevangen fouten en promises die falen zonder catch (een commando dat faalt en
 * waar niemand op let) gaan ook naar /api/client-error, ook buiten de app. Elke
 * melding hooguit een keer per sessie.
 */
export function installErrorWatch(): () => void {
  if (watchingErrors || typeof window === "undefined") return () => {};
  watchingErrors = true;
  const send = (kind: string, e: unknown) => {
    const err = e instanceof Error ? e : null;
    const msg = err ? `${err.name}: ${err.message}` : typeof e === "string" ? e : (() => { try { return JSON.stringify(e); } catch { return String(e); } })();
    if (!msg || NOISE.some((r) => r.test(msg))) return;
    if (seen.has(msg)) return;
    seen.add(msg);
    report(`${kind}: ${msg}`, err?.stack);
  };
  const onError = (ev: ErrorEvent) => {
    if (!ev.message && !ev.error) return; // laadfout van een plaatje of script: dat doet assetGuard
    send("Uncaught", ev.error ?? ev.message);
  };
  const onReject = (ev: PromiseRejectionEvent) => {
    // Motor uit is een toestand, geen fout: niet in de log, wel een melding als de gebruiker net iets deed.
    if (isEngineOff(ev.reason)) {
      ev.preventDefault();
      return engineWasOff();
    }
    send("Unhandled", ev.reason);
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onReject);
  const stopActions = watchUserActions();
  return () => {
    stopActions();
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onReject);
    watchingErrors = false;
  };
}

let installed = false;

export function installHangWatch(): () => void {
  if (installed || typeof window === "undefined") return () => {};
  const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: (...a: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
  if (!internals?.invoke) return () => {};
  installed = true;
  void import("@tauri-apps/api/app").then((m) => m.getVersion()).then((v) => void (appName = `app ${v}`)).catch(() => {});

  const orig = internals.invoke;
  const timed = function (this: unknown, ...args: unknown[]) {
    const cmd = String(args[0]);
    const id = ++seq;
    const t = performance.now();
    inFlight.set(id, { cmd, t });
    const done = () => {
      inFlight.delete(id);
      const ms = performance.now() - t;
      if (ms > HANG_MS && !SLOW_OK.some((r) => r.test(cmd))) report(`SlowCommand: ${cmd} took ${Math.round(ms)} ms`);
    };
    const p = orig.apply(this, args);
    p.then(done, done);
    return p;
  };
  // In de Mac-app (WKWebView) is __TAURI_INTERNALS__.invoke alleen-lezen: toewijzen gooit daar
  // "Attempted to assign to readonly property" en dat liet elk scherm vastlopen (0.102.0 tot 0.140.0).
  // Lukt het niet, dan zonder tijdmeting per commando; de hartslag hieronder werkt altijd.
  let patched = false;
  try {
    internals.invoke = timed;
    patched = internals.invoke === timed;
  } catch {
    patched = false;
  }

  // Hartslag: een gat tussen twee tikken terwijl het venster zichtbaar bleef.
  let last = performance.now();
  let wasVisible = document.visibilityState === "visible";
  const tick = setInterval(() => {
    const now = performance.now();
    const visible = document.visibilityState === "visible";
    const gap = now - last;
    if (gap > FREEZE_MS && visible && wasVisible) {
      const running = [...inFlight.values()].map((f) => `${f.cmd} (${Math.round(now - f.t)} ms)`).join(", ");
      report(`Freeze: screen blocked ${Math.round(gap)} ms${running ? `; running: ${running}` : ""}`);
    }
    const stuck = [...inFlight.values()].filter((f) => !f.told && now - f.t > STUCK_MS && !SLOW_OK.some((r) => r.test(f.cmd)));
    if (stuck.length) {
      stuck.forEach((f) => (f.told = true));
      const all = [...inFlight.values()].map((f) => `${f.cmd} (${Math.round((now - f.t) / 1000)} s)`);
      report(`Stuck: ${stuck[0].cmd} has no answer; running: ${all.slice(0, 20).join(", ")}`);
    }
    last = now;
    wasVisible = visible;
  }, 500);

  return () => {
    clearInterval(tick);
    if (patched) {
      try {
        internals.invoke = orig;
      } catch {}
    }
    installed = false;
  };
}
