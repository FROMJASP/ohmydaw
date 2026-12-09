// Meer vensters van hetzelfde project (docs/vensters.md, 3-12-2026). Het hoofdvenster
// (label `main`) blijft de baas: het heeft de motor, slaat op en houdt de undo bij.
// Een extra venster (`edit-2`, `mix-3`, ...) draait een volledig Edit-venster met het
// hele project, maar elke wijziging gaat als patch (songPatch.ts) naar het hoofdvenster,
// dat hem toepast en aan alle vensters doorgeeft. Zoom, scroll, panelen en weergave
// zijn per venster. In de app via Tauri-events, in de browser via een BroadcastChannel.

import { hasEngine } from "./engine";
import { linkTransport, openLink } from "./mixLink";
import type { Op } from "./songPatch";
import type { Song, Take } from "@/db/schema";
import type { SongData, StudioState } from "./song";

/** Wat het hoofdvenster een nieuw venster geeft om mee te beginnen. */
export interface WinFull {
  song: Song;
  takes: Take[];
  title: string;
  challenge: unknown;
  account: unknown;
  local: boolean;
  /** Een projectmap: het pad (het venster opent hem zonder slot). */
  folder: string | null;
  shared: SharedStudio;
  tx: WinTx;
}

/** De studiostand die alle vensters delen (de rest, zoals zoom, is per venster). */
export type SharedStudio = Pick<
  StudioState,
  | "cursor" | "sel" | "click" | "countIn" | "loop" | "loopRange" | "mute" | "solo" | "clickAccent" | "clickRecOnly"
  | "countInBars" | "countInRecOnly" | "playFrom" | "clickWhilePlaying" | "autoArm" | "armFollows" | "preRollSec" | "recMode" | "beeps"
  | "punch" | "autoPunch" | "quickPunch" | "autoInput" | "postRollSec"
>;

/** Wat het transport van het hoofdvenster doet; de playhead rekent elk venster zelf uit. */
export interface WinTx {
  playing: boolean;
  recording: boolean;
  /** Afspelen via de motor: samplerate, begin van de lus en of hij lust. */
  sr?: number;
  from?: number;
  looping?: boolean;
  /** De volgorde van de sporen in de motor (de meters in de status volgen die). */
  order?: string[];
}

export type WinMsg =
  | { t: "hello"; song: string; win: string }
  | { t: "ping"; song: string; win: string }
  | { t: "bye"; song: string; win: string }
  /** Het hoofdvenster gaat dicht: alle andere ook. */
  | { t: "close"; song: string }
  | { t: "full"; song: string; to: string; full: WinFull }
  /** Een venster raakte uit de pas (een patch paste niet): alles opnieuw. */
  | { t: "want"; song: string; win: string }
  /** Vanuit het hoofdvenster: de wijziging van het project (zonder `studio`). */
  | { t: "ops"; song: string; ops: Op[] }
  /** Vanuit een extra venster: een bewerking, het hoofdvenster legt hem vast (met undo). */
  | { t: "edit"; song: string; win: string; ops: Op[]; label?: string }
  | { t: "takes"; song: string; takes: Take[]; from: string }
  | { t: "title"; song: string; title: string; from: string }
  | { t: "shared"; song: string; s: SharedStudio; from: string }
  | { t: "tx"; song: string; tx: WinTx }
  /** In de browser (geen motor): playhead en meters vanuit het hoofdvenster. */
  | { t: "pos"; song: string; at: number; m: Record<string, number[]> }
  /** Een handeling die het hoofdvenster doet (afspelen, opnemen, undo, exporteren, ...). */
  | { t: "call"; song: string; win: string; fn: string; args?: unknown[] }
  /** Een item uit de menubalk van macOS voor het venster dat vooraan staat. */
  | { t: "menu"; to: string; id: string };

const EVENT = "ohmydaw-win";

export interface WinLink {
  send(msg: WinMsg): void;
  sendNow(msg: WinMsg): Promise<void>;
  close(): void;
}

export const openWinLink = (onMsg: (msg: WinMsg) => void): WinLink => openLink<WinMsg>(EVENT, onMsg);

/** Zonder `studio`: dat deel is per venster. */
export function shareable(d: SongData): Omit<SongData, "studio"> {
  const { studio: _studio, ...rest } = d;
  void _studio;
  return rest;
}

/** Het label van dit venster: `main`, of `edit-2` / `mix-3` voor een extra venster. */
export function winOf(): string {
  if (typeof window === "undefined") return "main";
  return new URLSearchParams(window.location.search).get("win") ?? "main";
}

// ---------------------------------------------------------------- plek onthouden

const PLACES = "ohmydaw-window-places";
type Place = { x: number; y: number; w: number; h: number };

function places(): Record<string, Place> {
  try {
    return JSON.parse(localStorage.getItem(PLACES) ?? "{}") as Record<string, Place>;
  } catch {
    return {};
  }
}

export function rememberPlace(label: string, p: Place) {
  try {
    localStorage.setItem(PLACES, JSON.stringify({ ...places(), [label]: p }));
  } catch {}
}

/** Ligt de plek nog op een scherm? Anders niet gebruiken (scherm losgekoppeld). */
async function onScreen(p: Place): Promise<boolean> {
  if (!hasEngine()) return p.x + p.w > 40 && p.y + p.h > 40;
  try {
    const { availableMonitors } = await import("@tauri-apps/api/window");
    const list = await availableMonitors();
    return list.some((m) => {
      const s = m.scaleFactor || 1;
      const x = m.position.x / s;
      const y = m.position.y / s;
      return p.x + 40 < x + m.size.width / s && p.x + p.w - 40 > x && p.y >= y - 10 && p.y < y + m.size.height / s - 40;
    });
  } catch {
    return false;
  }
}

/** Het eerste vrije label van deze soort: edit-2, edit-3, ... */
async function freeLabel(kind: "edit" | "mix"): Promise<string> {
  if (!hasEngine()) {
    const n = (Number(sessionStorage.getItem(`ohmydaw-win-${kind}`)) || 1) + 1;
    sessionStorage.setItem(`ohmydaw-win-${kind}`, String(n));
    return `${kind}-${n}`;
  }
  const { getAllWebviewWindows } = await import("@tauri-apps/api/webviewWindow");
  const used = new Set((await getAllWebviewWindows()).map((w) => w.label));
  let n = 2;
  while (used.has(`${kind}-${n}`)) n++;
  return `${kind}-${n}`;
}

/**
 * Een nieuw Edit- of Mix-venster van dit project. Het venster opent `/studio/window`
 * en krijgt het project van het hoofdvenster.
 */
export async function openProjectWindow(song: string, kind: "edit" | "mix", title: string, opts: { label?: string; w?: number; h?: number } = {}): Promise<string> {
  // Een paneelvenster (panelWindows.ts) heeft een vast label: bestaat hij al, dan naar voren.
  const label = opts.label ?? (await freeLabel(kind));
  if (opts.label && hasEngine()) {
    const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    const open = await WebviewWindow.getByLabel(opts.label);
    if (open) {
      await open.setFocus();
      return opts.label;
    }
  }
  const W = opts.w ?? 1280;
  const H = opts.h ?? 800;
  const url = `${window.location.origin}/studio/window?song=${encodeURIComponent(song)}&win=${label}`;
  const saved = places()[label];
  const p = saved && (await onScreen(saved)) ? saved : null;
  if (!hasEngine()) {
    const size = p ? `,left=${p.x},top=${p.y},width=${p.w},height=${p.h}` : `,width=${W},height=${H}`;
    window.open(url, `ohmydaw-${song}-${label}`, `popup${size}`);
    return label;
  }
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const w = new WebviewWindow(label, {
    url,
    title,
    width: p?.w ?? W,
    height: p?.h ?? H,
    ...(p ? { x: p.x, y: p.y } : {}),
    minWidth: Math.min(480, W),
    minHeight: 360,
    acceptFirstMouse: true,
    // Slepen binnen de pagina (browser, clips, sporen) en bestanden uit de Finder doet de pagina zelf: met de
    // bestandssleep van Tauri aan kreeg WebKit (Mac) of WebView2 (Windows) geen drop (docs/layers.md).
    dragDropEnabled: false,
    titleBarStyle: "overlay",
    hiddenTitle: true,
  });
  await new Promise<void>((resolve, reject) => {
    void w.once("tauri://created", () => resolve());
    void w.once("tauri://error", (e) => reject(new Error(String(e.payload))));
  });
  return label;
}

/** In een extra venster: plek en maat bijhouden, zodat hij de volgende keer daar opent. */
export function trackPlace(label: string): () => void {
  if (!hasEngine()) {
    const save = () => rememberPlace(label, { x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight });
    const t = setInterval(save, 2000);
    window.addEventListener("pagehide", save);
    return () => {
      clearInterval(t);
      window.removeEventListener("pagehide", save);
    };
  }
  let stop = () => {};
  let alive = true;
  void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
    const w = getCurrentWindow();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          const s = await w.scaleFactor();
          const pos = (await w.outerPosition()).toLogical(s);
          const size = (await w.innerSize()).toLogical(s);
          rememberPlace(label, { x: pos.x, y: pos.y, w: size.width, h: size.height });
        } catch {}
      }, 300);
    };
    const a = await w.onMoved(save);
    const b = await w.onResized(save);
    stop = () => {
      a();
      b();
    };
    if (!alive) stop();
  });
  return () => {
    alive = false;
    stop();
  };
}

/** Dit venster sluiten (extra venster). */
export async function closeThisWindow() {
  const tr = linkTransport();
  if (tr) return tr.closeWindow?.();
  if (hasEngine()) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().close();
  } else window.close();
}
