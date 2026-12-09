"use client";

// Het uitlegvak, zoals de Info View van Ableton (Jasper, 5-12-2026): wijs een knop aan en linksonder staat kort wat
// hij doet en waarvoor hij handig is. Standaard aan; × zet hem uit, Customize > Preferences weer aan (per computer).
// De teksten staan op één plek (src/i18n/explain.ts). Een knop met `data-cmd` (hot.hk) krijgt vanzelf zijn uitleg;
// een blok van de balk via BLOCK_SELECTOR; iets anders met `data-info="<sleutel van EXPLAIN_EXTRA>"`.
// Geen React per beweging van de muis: alleen bij een ander onderdeel verandert de stand.

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { STUDIO } from "@/i18n/studio";
import { CZ } from "@/i18n/customize";
import { BLOCK_SELECTOR, EXPLAIN_BLOCKS, EXPLAIN_CMDS, EXPLAIN_HEAD } from "@/i18n/explain";
import type { CommandId } from "@/lib/hotkeys";
import type { ToolBlock } from "@/lib/layout";
import "./explain.css";

const KEY = "ohmydaw-explain";
const listeners = new Set<() => void>();
function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}
export function setExplain(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // geldt dan alleen nu
  }
  listeners.forEach((l) => l());
}
export function useExplainOn(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    read,
    () => false,
  );
}

const BLOCK_NAMES: Record<ToolBlock, string> = {
  views: "Edit | Mix | Session",
  grid: "Grid",
  tempo: "Tempo",
  transport: "Transport",
  lowLatency: "Low Latency",
  countIn: "Count In",
  preRoll: "Pre-roll",
  tuner: "Tuner",
  patterns: "Patterns",
  link: "Link",
  remote: "Remote",
};

type Info = { title: string; text: string };

/** Wat er onder dit element uitgelegd wordt, of null. */
export function infoFor(el: Element | null): Info | null {
  if (!el?.closest) return null;
  const s = STUDIO.en;
  const cmd = el.closest("[data-cmd]")?.getAttribute("data-cmd") as CommandId | null;
  if (cmd && EXPLAIN_CMDS[cmd]) return { title: s.appMenu.short[cmd] ?? s.cmds[cmd] ?? cmd, text: EXPLAIN_CMDS[cmd] };
  if (el.closest(".hdtools > .b:not(.hidtog):not(.autotog)")) return { title: s.addTrack, text: EXPLAIN_HEAD.addTrack };
  for (const b of Object.keys(BLOCK_SELECTOR) as ToolBlock[]) {
    if (el.closest(BLOCK_SELECTOR[b])) return { title: BLOCK_NAMES[b], text: EXPLAIN_BLOCKS[b] };
  }
  return null;
}

/** Het vak zelf (in StudioMenus, dus in Edit, Mix en Projects). */
export function ExplainBar() {
  const on = useExplainOn();
  const [info, setInfo] = useState<Info | null>(null);
  const last = useRef<string | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!on) return;
    const over = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const target = e.target as Element | null;
      if (target?.closest?.(".xinfo")) return;
      const i = infoFor(target);
      if (i) {
        if (hideTimer.current) clearTimeout(hideTimer.current);
        hideTimer.current = null;
        const k = `${i.title}|${i.text}`;
        if (k !== last.current) {
          last.current = k;
          setInfo(i);
        }
      } else if (last.current && !hideTimer.current) {
        hideTimer.current = setTimeout(() => {
          hideTimer.current = null;
          last.current = null;
          setInfo(null);
        }, 900);
      }
    };
    window.addEventListener("pointerover", over, true);
    return () => {
      window.removeEventListener("pointerover", over, true);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [on]);

  if (!on || !info) return null;
  return (
    <div className="xinfo" role="note" aria-live="polite">
      <b>{info.title}</b>
      <span>{info.text}</span>
      <button className="x" title={CZ.explainOff} aria-label={CZ.explainOff} onClick={() => setExplain(false)}>×</button>
    </div>
  );
}

/** De schakelaar in Customize > Preferences. */
export function ExplainToggle() {
  const on = useExplainOn();
  return (
    <label className="xtoggle">
      <input type="checkbox" checked={on} onChange={(e) => setExplain(e.target.checked)} />
      <span>
        <b>{CZ.explain}</b>
        <small>{CZ.explainHint}</small>
      </span>
    </label>
  );
}
