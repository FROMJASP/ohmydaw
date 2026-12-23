"use client";

// De menubalk van macOS (3-12-2026, Jasper: "omdat we een native hebben: moeten we niet de
// toolbar van het OS gebruiken?"). Alleen in de app op een Mac en alleen vanuit het
// hoofdvenster; Windows en Linux houden de menu's in het venster. De menu's in het venster
// gaan op de Mac weg (`html.native-menu`). Wat een item doet staat bij wie het kent (zie
// src/lib/appMenu.ts); hier alleen de indeling, de namen en de sneltoetsen uit jouw set.

import { WS } from "@/i18n/workspaceShare";
import { cleanOpens, type Opens } from "@/lib/rack";
import { RACK } from "@/i18n/rack";
import { NOTES } from "@/i18n/notes";
import { SC } from "@/i18n/score";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import type { StudioDict } from "@/i18n/studio";
import { COMMANDS, type CommandId } from "@/lib/hotkeys";
import { hasEngine } from "@/lib/engine";
import { accelOf, menuChecked, menuHas, onMenuChange, runMenu } from "@/lib/appMenu";
import { openWinLink, type WinLink } from "@/lib/winLink";
import { layoutNow, setLayout, subscribeLayout, togglePanel } from "@/lib/layout";
import { BUILT_IN, useWorkspaces } from "@/lib/workspace";
import { DISCORD_URL, SOURCE_URL } from "@/lib/links";
import type { HotkeysApi } from "./Hotkeys";
import { DAWP } from "@/i18n/dawproject";

type Item =
  | { sep: true }
  | { pre: "Undo" | "Redo" | "Cut" | "Copy" | "Paste" | "SelectAll" | "Minimize" | "Maximize" | "Fullscreen" | "Hide" | "HideOthers" | "ShowAll" | "CloseWindow" | "Quit" | "Services" | "BringAllToFront"; text?: string }
  | { id: string; text: string; accel?: string | null; check?: boolean; always?: boolean };

const isMac = () => typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

async function isMainWindow(): Promise<boolean> {
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().label === "main";
  } catch {
    return false;
  }
}

/** Wat het menu zelf kan, zonder dat de studio open is. */
function own(id: string, go: (href: string) => void): boolean {
  if (id === "file:projects") return void go("/studio"), true;
  if (id === "file:new" && !menuHas(id)) return void go("/studio?new=1"), true;
  if (id === "file:open" && !menuHas(id)) return void go("/studio?open=1"), true;
  if (id === "file:importDaw" && !menuHas(id)) return void go("/studio?importDaw=1"), true;
  if (id === "app:updates") return void window.dispatchEvent(new Event("ohmydaw:check-updates")), true;
  const url = id === "help:devlog" ? "https://ohmydaw.com/devlog" : id === "help:discord" ? DISCORD_URL : id === "help:source" ? SOURCE_URL : null;
  if (url) {
    void import("@tauri-apps/plugin-opener").then(({ openUrl }) => openUrl(url)).catch(() => {});
    return true;
  }
  // De panelen en de weergave horen bij de indeling (deze computer); die kan het menu zelf zetten.
  const panel = id === "view:tracks" ? "tracks" : id === "view:inspector" ? "inspector" : id === "view:panel" ? "panel" : id === "view:browser" ? "browser" : id === "view:notes" ? "notes" : null;
  if (panel) return void setLayout(togglePanel(layoutNow(), panel)), true;
  if (id === "view:vertical") return void setLayout({ ...layoutNow(), vertical: !layoutNow().vertical }), true;
  // Hoe inserts en de mixer opengaan (docs/rack.md), per workspace.
  if (id === "view:insertRack" || id === "view:mixerWindow") {
    const o = cleanOpens(layoutNow().opens);
    const next = id === "view:insertRack" ? { ...o, insert: o.insert === "rack" ? "window" : "rack" } : { ...o, mixer: o.mixer === "window" ? "view" : "window" };
    return void setLayout({ ...layoutNow(), opens: next as Opens }), true;
  }
  if (id === "view:waveDb") {
    const l = layoutNow();
    return void setLayout({ ...l, waveform: (l.waveform ?? "db") === "db" ? "linear" : "db" }), true;
  }
  return false;
}

let winLink: WinLink | null = null;
/** Een extra Edit- of Mix-venster dat vooraan staat krijgt het item zelf (zoom, weergave, ...). */
async function focusedExtra(id: string): Promise<boolean> {
  if (!id.startsWith("cmd:") && !id.startsWith("view:")) return false;
  try {
    const { getAllWebviewWindows } = await import("@tauri-apps/api/webviewWindow");
    for (const w of await getAllWebviewWindows()) {
      if (!/^(edit|mix)-\d+$/.test(w.label) || !(await w.isFocused())) continue;
      winLink ??= openWinLink(() => {});
      winLink.send({ t: "menu", to: w.label, id });
      return true;
    }
  } catch {}
  return false;
}

/** Ids die het menu zelf afhandelt en die in de studio aan moeten staan. */
const STUDIO_ONLY = new Set(["view:tracks", "view:inspector", "view:panel", "view:browser", "view:notes", "view:vertical", "view:waveDb", "view:insertRack", "view:mixerWindow"]);

export function AppMenu({ s, hot }: { s: StudioDict; hot: HotkeysApi }) {
  const [on, setOn] = useState(false);
  const router = useRouter();
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  });
  const ws = useWorkspaces();
  const layout = useSyncExternalStore(subscribeLayout, layoutNow, layoutNow);

  useEffect(() => {
    if (!hasEngine() || !isMac()) return;
    let alive = true;
    void isMainWindow().then((m) => alive && setOn(m));
    return () => {
      alive = false;
    };
  }, []);

  // De indeling; opnieuw bouwen als de sneltoetsen of de workspaces veranderen.
  const keyOf = (cmd: CommandId) => accelOf(hot.keys(cmd).find((k) => accelOf(k)));
  const c = (cmd: CommandId, text?: string, check?: boolean): Item => ({ id: `cmd:${cmd}`, text: text ?? s.appMenu.short[cmd] ?? s.cmds[cmd], accel: keyOf(cmd), check });
  const M = s.appMenu;
  /** Commando's die er misschien nog niet zijn (een andere sessie bouwt ze): alleen als ze bestaan. */
  const later = (...ids: string[]): Item[] =>
    ids.filter((id) => COMMANDS.some((x) => x.id === id) && (s.cmds as Record<string, string>)[id]).map((id) => c(id as CommandId));
  const workspaces = [...ws.own, ...BUILT_IN].filter((w) => !w.like || w.id === ws.active);
  const menus: { text: string; items: Item[] }[] = [
    {
      text: "OhMyDAW",
      items: [
        { id: "app:about", text: M.about, always: true },
        { id: "app:updates", text: M.updates, always: true },
        { sep: true },
        { ...(c("preferences", M.settings) as { id: string; text: string }), accel: keyOf("preferences") },
        { sep: true },
        { pre: "Services" },
        { sep: true },
        { pre: "Hide" },
        { pre: "HideOthers" },
        { pre: "ShowAll" },
        { sep: true },
        { pre: "Quit" },
      ],
    },
    {
      text: M.file,
      items: [
        { id: "file:new", text: M.newProject, always: true },
        { id: "file:open", text: M.open, always: true },
        { id: "file:projects", text: M.projects, always: true },
        { id: "file:importDaw", text: DAWP.importMenu, always: true },
        { sep: true },
        c("importAudio"),
        c("importVideo"),
        c("bounce", M.export),
        { id: "file:dawproject", text: DAWP.exportMenu },
        { id: "file:printScore", text: SC.printScore },
        { sep: true },
        { id: "file:template", text: M.saveTemplate },
        { id: "file:reveal", text: M.reveal },
        c("missingAudio"),
        { sep: true },
        { pre: "CloseWindow" },
      ],
    },
    {
      text: M.edit,
      items: [
        c("undo", M.undo),
        c("redo", M.redo),
        c("undoHistory"),
        { sep: true },
        { pre: "Cut" },
        { pre: "Copy" },
        { pre: "Paste" },
        { pre: "SelectAll" },
        { sep: true },
        c("duplicate"),
        c("split"),
        c("crossfade"),
        c("quantizeAudio"),
        c("nudgeLeft"),
        c("nudgeRight"),
        c("spot"),
        { sep: true },
        c("editSlip", undefined, true),
        c("editShuffle", undefined, true),
        c("editRippleAll", undefined, true),
        c("gridRelative", undefined, true),
        c("musicalTyping", undefined, true),
        c("captureMidi"),
        c("capture"),
        c("compPromote"),
        c("compPrevTake"),
        c("compNextTake"),
        { sep: true },
        c("joinRegions"),
        c("trimToSelection"),
        c("trimStartToCursor"),
        c("trimEndToCursor"),
        c("insertTime"),
        c("removeTime"),
        c("newScratchPad"),
        c("transposeUp"),
        c("transposeDown"),
        c("nextTransient"),
        c("prevTransient"),
        { sep: true },
        c("clear", M.delete),
        { sep: true },
        c("loopSelection"),
        c("autoPunch"),
        c("quickPunch"),
        c("punchFromSel"),
        { sep: true },
        c("addMarker"),
        c("prevMarker"),
        c("nextMarker"),
        c("goToTimecode"),
        c("framePrev"),
        c("frameNext"),
        c("gridCycle"),
      ],
    },
    {
      text: M.track,
      items: [
        c("newMono"),
        c("newStereo"),
        c("groupTracks"),
        c("folderTracks"),
        c("vcaTracks"),
        { sep: true },
        c("renameTrack"),
        c("renameTracks"),
        c("pinTrack"),
        c("armTrack"),
        c("muteTrack"),
        c("soloTrack"),
        c("hideTrack"),
        { sep: true },
        ...later("freezeTrack", "bounceInPlace", "detectChords"),
      ],
    },
    {
      text: M.view,
      items: [
        ...workspaces.flatMap((w, i): Item[] => [...(i && w.builtIn && !workspaces[i - 1].builtIn ? [{ sep: true } as Item] : []), { id: `ws:${w.id}`, text: w.builtIn ? (s.wsNames as Record<string, string>)[w.id] ?? w.name : w.name, check: true }]),
        { id: "ws:save", text: `${s.wsSaveAs}…` },
        { id: "ws:shareThis", text: WS.shareThis },
        { id: "ws:browseShared", text: WS.browseShared },
        { sep: true },
        { id: "view:tracks", text: s.layTracks, accel: keyOf("toggleTracks"), check: true },
        { id: "view:inspector", text: s.viewInspector, accel: keyOf("inspector"), check: true },
        { id: "view:browser", text: s.viewBrowser, accel: keyOf("toggleBrowser"), check: true },
        { id: "view:notes", text: NOTES.title, accel: keyOf("toggleNotes"), check: true },
        c("modulators"),
        c("analyzer"),
        c("rack"),
        c("patterns"),
        c("markerList"),
        c("sessionView"),
        c("commandPalette"),
        c("radialMenu"),
        { id: "view:panel", text: s.viewPanel, accel: keyOf("togglePanel"), check: true },
        { id: "view:capture", text: s.captureShow, check: true },
        c("showHidden"),
        c("showAutomation", undefined, true),
        c("autoFocus", undefined, true),
        c("clipGain", undefined, true),
        { sep: true },
        { id: "view:vertical", text: s.viewVertical, check: true },
        { id: "view:waveDb", text: s.viewWaveDb, check: true },
        { id: "view:insertRack", text: RACK.insertRack, check: true },
        { id: "view:mixerWindow", text: RACK.mixerWindow, check: true },
        c("zoomIn"),
        c("zoomOut"),
        { sep: true },
        c("customizeLayout"),
      ],
    },
    {
      text: M.transport,
      items: [c("play"), c("toStart"), c("record"), c("loop", undefined, true), { sep: true }, c("click", undefined, true), c("countIn", undefined, true), c("preRoll", undefined, true), c("tapTempo"), { sep: true }, { id: "rec:armFollows", text: s.armFollows, check: true }, c("lowLatency", undefined, true)],
    },
    {
      text: s.tools,
      items: [c("tuner"), c("triads"), { sep: true }, { id: "setup:audio", text: s.audioSetup }, { id: "setup:remote", text: "Remote…" }, c("hotkeys"), c("mapping", M.keys, true)],
    },
    {
      text: M.window,
      items: [
        c("showEdit"),
        c("showMix"),
        c("newEditWindow"),
        c("newMixWindow"),
        c("videoWindow"),
        c("videoSettings"),
        { sep: true },
        { pre: "Minimize" },
        { pre: "Maximize" },
        { pre: "Fullscreen" },
        { sep: true },
        { pre: "BringAllToFront" },
      ],
    },
    {
      text: M.help,
      items: [
        { id: "help:devlog", text: M.devlog, always: true },
        { id: "help:discord", text: "Discord", always: true },
        { id: "help:source", text: M.source, always: true },
      ],
    },
  ];
  const shape = JSON.stringify(menus);

  // Bouwen en neerzetten.
  const [items, setItems] = useState<Map<string, { setEnabled(v: boolean): Promise<void>; setChecked?(v: boolean): Promise<void> }> | null>(null);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    void (async () => {
      const api = await import("@tauri-apps/api/menu");
      const refs = new Map<string, { setEnabled(v: boolean): Promise<void>; setChecked?(v: boolean): Promise<void> }>();
      const act = (id: string) => {
        if (id === "app:about") return void window.dispatchEvent(new CustomEvent("studio:open", { detail: "prefs" }));
        // Staat een extra venster vooraan (docs/vensters.md), dan is het item voor dat venster.
        void focusedExtra(id).then((done) => {
          if (!done && !runMenu(id)) own(id, (href) => routerRef.current.push(href));
        });
      };
      const subs = [];
      for (const m of menus) {
        const list = [];
        for (const it of m.items) {
          if ("sep" in it) list.push(await api.PredefinedMenuItem.new({ item: "Separator" }));
          else if ("pre" in it) list.push(await api.PredefinedMenuItem.new({ item: it.pre, text: it.text }));
          else {
            const opts = { id: it.id, text: it.text, accelerator: it.accel ?? undefined, action: () => act(it.id) };
            const made = it.check ? await api.CheckMenuItem.new({ ...opts, checked: false }) : await api.MenuItem.new(opts);
            if (!it.always) refs.set(it.id, made as never);
            list.push(made);
          }
        }
        subs.push(await api.Submenu.new({ text: m.text, items: list }));
      }
      const menu = await api.Menu.new({ items: subs });
      if (!alive) return;
      await menu.setAsAppMenu();
      document.documentElement.classList.add("native-menu");
      setItems(refs);
    })().catch(() => {
      // Lukt het niet, dan blijven de menu's in het venster gewoon staan.
      document.documentElement.classList.remove("native-menu");
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, shape]);

  // Grijs wat nu niemand kan, vinkjes zoals ze staan.
  useEffect(() => {
    if (!items) return;
    const sync = () => {
      const inStudio = menuHas("cmd:play");
      for (const [id, ref] of items) {
        const can = id.startsWith("ws:") ? menuHas("ws:") : STUDIO_ONLY.has(id) ? inStudio : menuHas(id);
        void ref.setEnabled(can).catch(() => {});
        if (!ref.setChecked) continue;
        let v = menuChecked(id);
        if (id.startsWith("ws:")) v = ws.active === id.slice(3);
        if (id === "view:tracks") v = layout.left.includes("tracks") || layout.right.includes("tracks");
        if (id === "view:inspector") v = layout.left.includes("inspector") || layout.right.includes("inspector");
        if (id === "view:panel") v = layout.left.includes("panel") || layout.right.includes("panel");
        if (id === "view:browser") v = layout.left.includes("browser") || layout.right.includes("browser");
        if (id === "view:notes") v = layout.left.includes("notes") || layout.right.includes("notes");
        if (id === "view:vertical") v = !!layout.vertical;
        if (id === "view:waveDb") v = (layout.waveform ?? "db") === "db";
        if (id === "view:insertRack") v = cleanOpens(layout.opens).insert === "rack";
        if (id === "view:mixerWindow") v = cleanOpens(layout.opens).mixer === "window";
        void ref.setChecked(!!v).catch(() => {});
      }
    };
    sync();
    return onMenuChange(sync);
  }, [items, ws.active, layout]);

  return null;
}
