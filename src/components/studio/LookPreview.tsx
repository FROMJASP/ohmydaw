"use client";

// De kleuren van een thema als een paar vlakjes (Customize > Theme). Tot 8-12-2026 stond hier een natekening van de studio
// (MiniStudio); die leek niet op het echte scherm en is vervangen door het echte voorbeeld in RealPreview.tsx.

import { resolved, slotColor, type Theme, type TokenName } from "@/lib/themeClean";

export interface Palette {
  win: string; panel: string; head: string; lanes: string; line: string; ink: string; ink2: string; ink3: string;
  hl: string; sel: string; play: string; bar: string; beat: string; btn: string; dark: string; light: string;
  tracks: [string, string, string];
}

const ROLE_FROM: Partial<Record<TokenName, string>> = { playhead: "bg100", selRange: "blue74", header: "bg22", button: "bg30", lanes: "bg15", gridBar: "bg30", gridBeat: "bg20" };

/** De kleuren die de tekening nodig heeft, uit een thema (rollen zonder eigen waarde volgen hun familie). */
export function paletteOf(t: Theme, accent?: string): Palette {
  const tk = resolved(t);
  const role = (k: TokenName) => (tk as Record<string, string | undefined>)[k] ?? slotColor(ROLE_FROM[k]!, tk);
  return {
    win: tk.window, panel: tk.panel, head: role("header"), lanes: role("lanes"), line: tk.line, ink: tk.ink, ink2: tk.ink2, ink3: tk.ink3,
    hl: accent ?? tk.hl, sel: role("selRange"), play: role("playhead"), bar: role("gridBar"), beat: role("gridBeat"), btn: role("button"),
    dark: tk.shadow, light: tk.white, tracks: [tk.blue, tk.green, tk.purple],
  };
}
