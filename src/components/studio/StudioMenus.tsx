"use client";

// De menu's in de kopbalk van de studio: Dashboard, Tools en Setup, zoals in
// Pro Tools. Tools en Setup openen een zwevend venster boven de studio; de
// onderdelen daarin (stemapparaat, triads, motor, geluidsinstellingen) zijn
// dezelfde als vroeger in de app, in de donkere kleuren van de studio.

import { dropMenuOwner, setMenuOwner } from "@/lib/appMenu";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import type { Lang } from "@/i18n/dict";
import { STUDIO } from "@/i18n/studio";
import { api, apiBase, setAppToken, STATIC_STUDIO } from "@/lib/api";
import { askConfirm } from "./Dialog";
import { PROVIDER_NAMES } from "./LoginForm";
import { TunerWindow } from "./TunerViews";
import { TriadTrainer } from "@/components/TriadTrainer";
import { EngineSettings } from "./EngineSettings";
import { RemoteSetup } from "@/components/remote/RemoteSetup";
import { openRemotePanel } from "@/lib/remoteStatus";
import { hasEngine } from "@/lib/engine";
import { AudioSettings } from "@/components/AudioSettings";
import { announceMenu, onOtherMenu } from "@/lib/menus";
import { useHotkeys } from "./Hotkeys";
import { useDragWindow } from "./useDragWindow";
import { CustomizeBar, CustomizeCard } from "./CustomizeWindow";
import { ExplainBar } from "./Explain";
import { customizeHost, CZ_CLOSED, isPlace, nextCustomize, openCustomize, setCustomizeCard, setCustomizeMode, type CustomizeAt, type CustomizeSection, type CustomizeState } from "@/lib/customize";
import { comboOf, type CommandId } from "@/lib/hotkeys";

type WindowId = "tuner" | "triads" | "engine" | "prefs" | "hotkeys" | "remote";

// Welk zwevend venster open is, voor knoppen elders (het stemapparaat in de gereedschapsbalk licht op).
let openWin: WindowId | null = null;
const winListeners = new Set<() => void>();
function announceWin(w: WindowId | null) {
  if (w === openWin) return;
  openWin = w;
  winListeners.forEach((l) => l());
}
export function useOpenWindow(): WindowId | null {
  return useSyncExternalStore(
    (l) => {
      winListeners.add(l);
      return () => void winListeners.delete(l);
    },
    () => openWin,
    () => null,
  );
}
/** Een venster openen of (tweede klik) sluiten, zoals zijn sneltoets: `studio:toggle` met het commando. */
export function toggleStudioWindow(cmd: "tuner" | "triads" | "preferences" | "hotkeys") {
  window.dispatchEvent(new CustomEvent("studio:toggle", { detail: cmd }));
}

export interface Account {
  name: string;
  email: string;
  /** Welke inlog van buiten gekoppeld is, en welke er kunnen. */
  linked?: ("google" | "discord")[];
  providers?: ("google" | "discord")[];
}

/** Uitloggen: de sessie op de server weg, en in de app ook het token. */
async function signOut() {
  await api("/api/auth/logout", { method: "POST" }).catch(() => null);
  await setAppToken(null);
  window.location.assign("/login");
}

/**
 * Google of Discord aan je account koppelen. Op de site via de cookie; in de app
 * (eigen scherm, geen cookie) in de browser van het systeem, waar je met
 * hetzelfde account ingelogd moet zijn.
 */
async function linkProvider(p: string) {
  if (!STATIC_STUDIO) {
    location.href = `/api/auth/${p}?link=1&next=${encodeURIComponent(location.pathname)}`;
    return;
  }
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(`${apiBase()}/login?next=${encodeURIComponent(`/api/auth/${p}?link=1&next=/login/app?state=done`)}`);
}

export function StudioMenus({ lang, children, account, setupItems }: { lang: Lang; children?: React.ReactNode; account?: Account | null; setupItems?: React.ReactNode }) {
  const s = STUDIO[lang];
  const [menu, setMenu] = useState<"tools" | "setup" | null>(null);
  const [win, setWin] = useState<WindowId | null>(null);
  /** Customize (CustomizeWindow.tsx): de stand met zijn balk, en het open kaartje. */
  const [cz, setCz] = useState<CustomizeState>(CZ_CLOSED);
  useEffect(() => {
    const on = (e: Event) => {
      const { section, toggle, at } = (e as CustomEvent<{ section?: CustomizeSection; toggle?: boolean; at?: CustomizeAt }>).detail ?? {};
      setMenu(null);
      setCz((cur) => nextCustomize(cur, section, toggle, at));
      // Niet aangeklikt maar gezocht of uit een menu: het ding in beeld brengen (Mix voor de stroken).
      if (section && !at && isPlace(section)) customizeHost()?.reveal(section);
    };
    window.addEventListener("studio:customize", on);
    return () => window.removeEventListener("studio:customize", on);
  }, []);
  useEffect(() => {
    setCustomizeMode(cz.mode);
    return () => setCustomizeMode(false);
  }, [cz.mode]);
  useEffect(() => {
    setCustomizeCard(cz.card);
    return () => setCustomizeCard(null);
  }, [cz.card]);
  const bar = useRef<HTMLSpanElement>(null);
  const hot = useHotkeys();

  // Eén menu tegelijk: ging een ander menu (View) open, dan gaat dit dicht.
  useEffect(() => onOtherMenu("studio", () => setMenu(null)), []);
  useEffect(() => {
    if (menu) announceMenu("studio");
  }, [menu]);

  // Vensters openen vanuit een sneltoets of van elders in de studio.
  useEffect(() => {
    const onOpen = (e: Event) => {
      setMenu(null);
      const w = (e as CustomEvent<WindowId>).detail;
      // Sneltoetsen en Preferences staan sinds 0.209.0 in Customize.
      if (w === "hotkeys" || w === "prefs") return openCustomize(w === "hotkeys" ? "keys" : "prefs");
      setWin(w);
    };
    window.addEventListener("studio:open", onOpen);
    return () => window.removeEventListener("studio:open", onOpen);
  }, []);

  // De sneltoetsen voor vensters en de mapping-stand; de rest doet de studio zelf.
  const winKeys = useRef<(cmd: CommandId) => boolean>(() => false);
  useEffect(() => {
    winKeys.current = (cmd) => {
      const map: Partial<Record<CommandId, WindowId>> = { tuner: "tuner", triads: "triads" };
      if (cmd === "preferences" || cmd === "hotkeys") {
        openCustomize(cmd === "hotkeys" ? "keys" : "prefs", true);
        return true;
      }
      if (cmd === "mapping") {
        setWin(null);
        hot.setMapping(!hot.mapping);
        return true;
      }
      const w = map[cmd];
      if (!w) return false;
      setWin((cur) => (cur === w ? null : w));
      return true;
    };
  });
  useEffect(() => announceWin(win), [win]);
  useEffect(() => () => announceWin(null), []);
  useEffect(() => {
    const onToggle = (e: Event) => void winKeys.current((e as CustomEvent<CommandId>).detail);
    // Preferences > Audio…: Customize dicht, Tools > Audio open.
    const onAudio = () => {
      setMenu(null);
      setCz(CZ_CLOSED);
      setWin("engine");
    };
    window.addEventListener("studio:toggle", onToggle);
    window.addEventListener("studio:audio", onAudio);
    return () => {
      window.removeEventListener("studio:toggle", onToggle);
      window.removeEventListener("studio:audio", onAudio);
    };
  }, []);
  // De menubalk van macOS: Tools en Setup.
  useEffect(() => {
    const via = (cmd: CommandId) => () => void winKeys.current(cmd);
    setMenuOwner(
      "studiomenus",
      { "cmd:tuner": via("tuner"), "cmd:triads": via("triads"), "cmd:preferences": via("preferences"), "cmd:hotkeys": via("hotkeys"), "cmd:mapping": via("mapping"), "setup:audio": () => { setMenu(null); setWin("engine"); }, "setup:remote": () => { setMenu(null); if (!openRemotePanel()) setWin("remote"); } },
      { "cmd:mapping": hot.mapping },
    );
  });
  useEffect(() => () => dropMenuOwner("studiomenus"), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      const combo = comboOf(e, hot.mac);
      const cmd = combo ? hot.commandFor(combo) : null;
      if (cmd && winKeys.current(cmd)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hot]);

  // Een open menu gaat dicht bij een klik ernaast; een venster bij Esc.
  useEffect(() => {
    if (!menu) return;
    // Alleen een klik in dit menu zelf houdt het open; een ander menu aanklikken sluit het.
    const close = (e: PointerEvent) => {
      const own = (e.target as Element | null)?.closest?.("[data-menu]")?.getAttribute("data-menu");
      if (own !== menu) setMenu(null);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);
  useEffect(() => {
    if (!win) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setWin(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [win]);

  const open = (w: WindowId) => {
    setMenu(null);
    setWin(w);
  };
  const titles: Record<WindowId, string> = { tuner: s.tuner, triads: s.triadTrainer, engine: s.audioTitle, prefs: s.preferences, hotkeys: s.cmds.hotkeys, remote: "Remote" };

  return (
    <>
      <span className="menus" ref={bar}>
        <Link className="m" href="/studio">{s.dashboard}</Link>
        {children}
        <span className="mw">
          <button data-menu="tools" className={`m ${menu === "tools" ? "on" : ""}`} onClick={() => setMenu(menu === "tools" ? null : "tools")}>{s.tools}</button>
          {menu === "tools" && (
            <span className="drop" data-menu="tools">
              <button {...hot.hk("tuner")} onClick={() => open("tuner")}>{s.tuner}<kbd>{hot.label("tuner")}</kbd></button>
              <button {...hot.hk("triads")} onClick={() => open("triads")}>{s.triadTrainer}<kbd>{hot.label("triads")}</kbd></button>
            </span>
          )}
        </span>
        <span className="mw">
          <button data-menu="setup" className={`m ${menu === "setup" ? "on" : ""}`} onClick={() => setMenu(menu === "setup" ? null : "setup")}>{s.setup}</button>
          {menu === "setup" && (
            <span className="drop" data-menu="setup" onClick={(e) => (e.target as Element).closest("[data-close]") && setMenu(null)}>
              {setupItems && <>{setupItems}<hr /></>}
              <button onClick={() => open("engine")}>{s.audioSetup}</button>
              {hasEngine() && <button onClick={() => { if (openRemotePanel()) setMenu(null); else open("remote"); }}>Remote…</button>}
              <button {...hot.hk("hotkeys")} onClick={() => openCustomize("keys")}>{s.cmds.hotkeys}<kbd>{hot.label("hotkeys")}</kbd></button>
              <button {...hot.hk("preferences")} onClick={() => openCustomize("prefs")}>{s.preferences}<kbd>{hot.label("preferences")}</kbd></button>
              {!account && (
                <>
                  <hr />
                  <Link href="/login?next=/studio" className="as-btn">{s.signInToSync}</Link>
                </>
              )}
              {account && (
                <>
                  <hr />
                  <span className="who">
                    {account.name || account.email}
                    {!!account.linked?.length && (
                      <small>{s.authLinked} {account.linked.map((p) => PROVIDER_NAMES[p]).join(", ")}</small>
                    )}
                  </span>
                  {(account.providers ?? []).filter((p) => !account.linked?.includes(p)).map((p) => (
                    <button key={p} onClick={() => void linkProvider(p)}>
                      {s.authLink(PROVIDER_NAMES[p])}
                    </button>
                  ))}
                  <button onClick={() => void signOut()}>{s.signOut}</button>
                  <button
                    className="danger"
                    onClick={async () => {
                      setMenu(null);
                      const yes = await askConfirm(s.deleteAccountAsk, { title: s.deleteAccountTitle, ok: s.deleteAccountOk, danger: true });
                      if (!yes) return;
                      const r = await api("/api/account", { method: "DELETE" }).catch(() => null);
                      if (r?.ok) {
                        await setAppToken(null);
                        window.location.replace("/studio");
                      }
                    }}
                  >
                    {s.deleteAccount}…
                  </button>
                </>
              )}
            </span>
          )}
        </span>
        <button
          className={`m keys ${hot.mapping ? "on" : ""}`}
          data-hk-ui
          {...hot.hk("mapping")}
          title={s.cmds.mapping}
          onClick={() => hot.setMapping(!hot.mapping)}
        >
          {s.hkKeysButton}
        </button>
      </span>

      {/* Het stemapparaat zweeft: je ziet en bedient de rest gewoon (5-12-2026). */}
      {win === "tuner" && <TunerWindow onClose={() => setWin(null)} />}
      {win && win !== "tuner" && (
        <SetupWindow key={win} kind={win} title={titles[win]} closeLabel={s.close} onClose={() => setWin(null)}>
          {win === "triads" && <TriadTrainer />}
          {win === "engine" && (hasEngine() ? <EngineSettings s={s} /> : <div className="prefs"><AudioSettings /></div>)}
          {win === "remote" && <RemoteSetup />}
        </SetupWindow>
      )}
      <ExplainBar />
      {cz.mode && <CustomizeBar s={s} card={cz.card} onClose={() => setCz(CZ_CLOSED)} />}
      {cz.card && (
        <CustomizeCard key={`${cz.card}-${cz.at?.x}-${cz.at?.y}`} s={s} section={cz.card} at={cz.at} onClose={() => setCz((c) => ({ mode: c.mode, card: null }))} />
      )}
    </>
  );
}

/** Breedte van Audio, Remote en de triad-trainer (zoals `.win` in studio.css). */
const SETUP_W = 760;

/**
 * Audio, Remote en de triad-trainer: te verslepen aan de kop (plek per venster bewaard), een klik ernaast sluit.
 * Daarvoor stond het venster vast in het midden en selecteerde slepen aan de kop alle labels als tekst.
 */
function SetupWindow({ kind, title, closeLabel, onClose, children }: { kind: string; title: string; closeLabel: string; onClose(): void; children: React.ReactNode }) {
  const w = Math.min(SETUP_W, typeof window === "undefined" ? SETUP_W : window.innerWidth - 48);
  const drag = useDragWindow(`setup-${kind}`, w, () => ({ x: Math.round((window.innerWidth - w) / 2), y: Math.max(24, Math.round(window.innerHeight * 0.12)) }));
  return (
    <div className="win-overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="win placed" role="dialog" aria-label={title} data-setup={kind} style={drag.style}>
        <div className="wt" {...drag.handle}>
          <span>{title}</span>
          <button className="b dark" onClick={onClose} aria-label={closeLabel}>×</button>
        </div>
        <div className="wb legacy">{children}</div>
      </div>
    </div>
  );
}
