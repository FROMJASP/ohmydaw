"use client";

// Het radial menu (pie menu, zoals in Blender; Jasper, 5-12-2026: mensen hoeven niet alle handelingen en
// sneltoetsen te onthouden). De toets (standaard die links van de 1: ` of §, per sneltoetsenset in te stellen
// als commando radialMenu) vasthouden, de muis naar een vak bewegen en loslaten voert uit. Kort tikken laat het
// open: kiezen met de muis of de pijltjes, dan klik of Enter. Een vak "More" opent een tweede ring. Elk vak toont
// zijn sneltoets. Wat erin staat hangt af van de plek (tijdselectie, region, playhead, piano roll) en is per set
// in te delen (RadialSettings.tsx). Het vaste vak onderaan zet het menu uit (ook in Preferences).
//
// De middelste muisknop opent hem niet: die schuift het beeld al (slepen, of klikken voor automatisch schuiven),
// en wachten om te zien of je sleept maakt dat trager. De zijknop van de muis kan wel (Preferences).
//
// Uitvoeren gaat via het menuregister (appMenu.ts): "cmd:<commando>" kent elk venster met een studio,
// "region:*" het Edit-venster (EditWindow), "roll:*" de piano roll (PianoRoll.tsx). Rekenwerk in src/lib/radial.ts.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import "./radial.css";
import type { StudioDict } from "@/i18n/studio";
import { RAD } from "@/i18n/radial";
import { comboOf, formatCombo, type CommandId } from "@/lib/hotkeys";
import { menuHas, runCommand } from "@/lib/appMenu";
import { arrowPick, OFF_ID, onRelease, pickSlot, placeCenter, placeOf, ringOf, slotPos, type RadialPlace } from "@/lib/radial";
import { layoutFor, radialPrefs, serverRadial, setRadialPrefs, subscribeRadial } from "@/lib/radialStore";
import type { HotkeysApi } from "./Hotkeys";

/** Een region als doel: de region onder de muis toen het menu openging. */
export interface RadialRegion {
  trackId: string;
  id: string;
}

let target: RadialRegion | null = null;
/** De region waar het menu voor openging (voor de handelingen "region:*" in EditWindow), of null. */
export const radialTarget = () => target;
let point = { x: 0, y: 0 };
/** Waar het menu openging (het midden), om er een gewoon menu te openen (Region FX). */
export const radialPoint = () => point;

const OPEN_EVENT = "ohmydaw:radial";
/** Openen zonder toets (menu, command palette): blijft open op de muis, kiezen met klik of pijltjes. */
export function openRadial() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

interface Open {
  cx: number;
  cy: number;
  place: RadialPlace;
  /** De vakken per richting (null leeg). */
  ring: (string | null)[];
  /** De tweede ring: van welk vak, en de eerste ring om naar terug te gaan. */
  parent: { ring: (string | null)[]; cx: number; cy: number } | null;
  /** Ingedrukt sinds (ms); null als er niets wordt vastgehouden (open laten, klikken). */
  held: number | null;
  /** De toets (KeyboardEvent.code) of "side" voor de zijknop. */
  by: string | null;
  at: number;
  /** Waar de muis is (voor de pijl in het midden). */
  mx: number;
  my: number;
}

/** Wat er onder de muis ligt, en welke region er is (EditWindow kent de sporen en maten). */
export type RadialWhere = (x: number, y: number) => { selection: boolean; region: RadialRegion | null };

export function RadialMenu({ s, hot, where, onRegion, onNotice }: { s: StudioDict; hot: HotkeysApi; where: RadialWhere; onRegion(t: RadialRegion): void; onNotice(msg: string): void }) {
  const prefs = useSyncExternalStore(subscribeRadial, radialPrefs, serverRadial);
  const [open, setOpenState] = useState<Open | null>(null);
  const openRef = useRef<Open | null>(null);
  const mouse = useRef({ x: -1, y: -1 });
  const dwell = useRef<{ i: number; t: number } | null>(null);
  const live = useRef({ hot, where, onRegion, onNotice, prefs });
  useLayoutEffect(() => {
    live.current = { hot, where, onRegion, onNotice, prefs };
  });

  useEffect(() => {
    // De stand ook meteen in de ref: de volgende toets of beweging kan komen voor React opnieuw tekent.
    const setOpen = (o: Open | null) => {
      openRef.current = o;
      setOpenState(o);
    };
    const L = () => live.current;
    const blocked = () => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return true;
      if (L().hot.mapping || L().hot.listening) return true;
      // Musical typing (.mtyping) speelt op de lettertoetsen, ook W: dan is de toets van het klavier.
      return !!document.querySelector(".win-overlay, .askover, .cpal-back, .ctxmenu, .selmenu, .drop, .mtyping");
    };
    const show = (x: number, y: number, held: boolean, by: string | null) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const px = x < 0 ? vw / 2 : x;
      const py = y < 0 ? vh / 2 : y;
      const el = document.elementFromPoint(px, py);
      const info = L().where(px, py);
      const place = placeOf({ overRoll: !!el?.closest(".proll"), selection: info.selection, region: !!info.region });
      target = place === "region" ? info.region : null;
      if (target) L().onRegion(target);
      const slots = layoutFor(L().hot.active.id)[place];
      const c = placeCenter(px, py, vw, vh);
      point = { x: px, y: py };
      dwell.current = null;
      setOpen({ cx: c.x, cy: c.y, place, ring: ringOf(slots.map((x) => x.id), true), parent: null, held: held ? performance.now() : null, by, at: -1, mx: px, my: py });
    };
    const close = () => {
      dwell.current = null;
      setOpen(null);
    };
    /** Een vak uitvoeren: dicht, dan de handeling (zodat een venster of vraag die opent de focus krijgt). */
    const run = (o: Open, i: number) => {
      const id = o.ring[i];
      if (!id) return close();
      if (id === OFF_ID) {
        setRadialPrefs((p) => ({ ...p, off: true }));
        close();
        L().onNotice(RAD.offDone);
        return;
      }
      if (id.startsWith("group:")) {
        const slots = layoutFor(L().hot.active.id)[o.place];
        const sub = slots.find((x) => x.id === id)?.sub ?? [];
        const p = slotPos(i);
        const c = placeCenter(o.cx + p.x, o.cy + p.y, window.innerWidth, window.innerHeight);
        dwell.current = null;
        setOpen({ ...o, cx: c.x, cy: c.y, ring: ringOf(sub, false), parent: { ring: o.ring, cx: o.cx, cy: o.cy }, at: -1 });
        return;
      }
      if (!menuHas(id)) return;
      close();
      setTimeout(() => runCommand(id), 0);
    };
    const back = (o: Open) => (o.parent ? setOpen({ ...o, ring: o.parent.ring, cx: o.parent.cx, cy: o.parent.cy, parent: null, at: -1 }) : close());
    const hover = (o: Open, x: number, y: number) => {
      const i = pickSlot(x - o.cx, y - o.cy);
      const at = i >= 0 && o.ring[i] ? i : -1;
      setOpen({ ...o, at, mx: x, my: y });
      // Even stil op een tweede ring terwijl je vasthoudt: die opent.
      const id = at >= 0 ? o.ring[at] : null;
      if (id?.startsWith("group:") && o.held !== null) {
        if (dwell.current?.i !== at) dwell.current = { i: at, t: performance.now() };
      } else dwell.current = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const o = openRef.current;
      if (o) {
        // Open: de pijltjes kiezen, Enter of spatie voert uit, Esc of Backspace gaat terug of sluit.
        const k = e.key;
        const arrow = k === "ArrowUp" ? "Up" : k === "ArrowDown" ? "Down" : k === "ArrowLeft" ? "Left" : k === "ArrowRight" ? "Right" : null;
        if (arrow) setOpen({ ...o, at: arrowPick(o.ring, o.at, arrow) });
        else if (k === "Enter" || k === " ") {
          if (o.at >= 0) run(o, o.at);
        } else if (k === "Escape" || k === "Backspace") back(o);
        else if (e.code === o.by) {
          // Dezelfde toets nog eens (open gelaten): dicht.
          if (!e.repeat && o.held === null) close();
        } else return;
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (blocked()) return;
      const combo = comboOf(e, L().hot.mac);
      if (!combo || !L().hot.keys("radialMenu" as CommandId).includes(combo)) return;
      // Ook uit of herhaald: de toets is van het menu, niet van het gewone commando (dat opent hem vanuit een menu).
      e.preventDefault();
      e.stopImmediatePropagation();
      if (L().prefs.off || e.repeat) return;
      show(mouse.current.x, mouse.current.y, true, e.code);
    };
    const release = (by: string) => {
      const o = openRef.current;
      if (!o || o.by !== by || o.held === null) return;
      const what = onRelease(performance.now() - o.held, o.at);
      if (what === "run") run(o, o.at);
      else if (what === "stay") setOpen({ ...o, held: null });
      else close();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const o = openRef.current;
      if (!o || o.by !== e.code) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      release(e.code);
    };
    const onMove = (e: PointerEvent) => {
      mouse.current = { x: e.clientX, y: e.clientY };
      const o = openRef.current;
      if (o) hover(o, e.clientX, e.clientY);
    };
    const onDown = (e: PointerEvent) => {
      const o = openRef.current;
      if (!o && e.button === 3 && L().prefs.side && !L().prefs.off && !blocked()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        mouse.current = { x: e.clientX, y: e.clientY };
        show(e.clientX, e.clientY, true, "side");
        return;
      }
      if (!o) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.button === 3) return;
      // Klikken: op een vak voert uit, in het midden of ernaast sluit.
      const i = pickSlot(e.clientX - o.cx, e.clientY - o.cy);
      if (e.button === 0 && i >= 0 && o.ring[i]) run(o, i);
      else if (e.button === 2 && o.parent) back(o);
      else close();
    };
    const onUp = (e: PointerEvent) => {
      if (e.button === 3) {
        if (openRef.current || L().prefs.side) e.preventDefault();
        release("side");
      }
    };
    // De zijknop is in een browser "terug": niet laten navigeren.
    const noBack = (e: MouseEvent) => {
      if (e.button === 3 && (openRef.current || L().prefs.side)) e.preventDefault();
    };
    const onCmd = () => {
      if (!openRef.current && !blocked()) show(mouse.current.x, mouse.current.y, false, null);
    };
    const tick = setInterval(() => {
      const o = openRef.current;
      const d = dwell.current;
      if (o && d && o.at === d.i && performance.now() - d.t > 320) run(o, d.i);
    }, 60);
    const blur = () => openRef.current && close();
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("mouseup", noBack, true);
    window.addEventListener("auxclick", noBack, true);
    window.addEventListener("blur", blur);
    window.addEventListener(OPEN_EVENT, onCmd);
    return () => {
      clearInterval(tick);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("mouseup", noBack, true);
      window.removeEventListener("auxclick", noBack, true);
      window.removeEventListener("blur", blur);
      window.removeEventListener(OPEN_EVENT, onCmd);
    };
  }, []);

  if (!open) return null;
  const name = (id: string) => {
    if (id === OFF_ID) return RAD.off;
    if (id.startsWith("group:")) return RAD.more;
    if (id.startsWith("cmd:")) {
      const c = id.slice(4);
      return RAD.short[c] ?? (s.appMenu.short as Record<string, string>)[c] ?? s.cmds[c as CommandId] ?? c;
    }
    return RAD.actions[id] ?? id;
  };
  const keyOf = (id: string) => {
    if (id.startsWith("cmd:")) return hot.keys(id.slice(4) as CommandId).map((k) => formatCombo(k, hot.mac))[0] ?? "";
    const k = RAD.rollKeys[id];
    return k ? formatCombo(k, hot.mac) : "";
  };
  const dx = open.mx - open.cx;
  const dy = open.my - open.cy;
  const angle = open.at >= 0 ? open.at * 45 : (Math.atan2(dx, -dy) * 180) / Math.PI;
  return (
    <div className={`radial ${open.held === null ? "sticky" : ""}`} role="menu" aria-label={RAD.title} data-place={open.place} data-sub={open.parent ? "1" : undefined}>
      <div className="radial-hub" style={{ left: open.cx, top: open.cy }}>
        <svg viewBox="-40 -40 80 80" width="80" height="80" aria-hidden>
          <circle r="18" className="rh-ring" />
          {(open.at >= 0 || Math.hypot(dx, dy) > 22) && <path className={`rh-dir ${open.at >= 0 ? "on" : ""}`} d="M -11 -16 A 20 20 0 0 1 11 -16 L 0 -30 Z" transform={`rotate(${angle})`} />}
          <circle r="4" className="rh-dot" />
        </svg>
        <span className="rh-title">{open.parent ? RAD.more : RAD.places[open.place]}</span>
      </div>
      {open.ring.map((id, i) => {
        if (!id) return null;
        const p = slotPos(i);
        const side = Math.abs(p.x) < 1 ? "mid" : p.x > 0 ? "right" : "left";
        const off = id === OFF_ID;
        const disabled = !off && !id.startsWith("group:") && !menuHas(id);
        const k = keyOf(id);
        return (
          <button
            key={`${i}:${id}`}
            role="menuitem"
            data-id={id}
            data-i={i}
            className={`radial-item ${side} ${open.at === i ? "on" : ""} ${off ? "off" : ""} ${disabled ? "dis" : ""} ${id.startsWith("group:") ? "grp" : ""}`}
            style={{ left: open.cx + p.x, top: open.cy + p.y }}
            tabIndex={-1}
          >
            {off && (
              <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><path d="M6 1.5v4M3.4 3.2a4 4 0 1 0 5.2 0" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
            )}
            <span className="ri-name">{name(id)}</span>
            {k && <kbd>{k}</kbd>}
            {id.startsWith("group:") && <span className="ri-more" aria-hidden>▸</span>}
          </button>
        );
      })}
    </div>
  );
}
