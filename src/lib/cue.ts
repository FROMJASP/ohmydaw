// Cue-mixen (docs/cue.md, lijst uit docs/gaten.md stap 5): een koptelefoonmix op een eigen uitgangspaar van de kaart.
// Twee manieren, zoals in Pro Tools en REAPER: een spoor (vaak een aux) speelt in een uitgangspaar in plaats van de
// master (`TrackSpec.output`), of een send gaat rechtstreeks naar een uitgangspaar (`Send.to` = "out:<kanaal>").
// Kanalen tellen vanaf nul; 0-1 is de master, dus een cue begint op 2 of hoger. Wat in een cue speelt zit niet in de
// export. Zonder React, zodat scripts/verify-cue.ts het narekent.

import { channelText, type ChannelNames } from "./channelNames";
import type { MonitorSpec } from "./engine";
import type { Send } from "./sends";
import type { TrackSpec } from "./song";

export const CUE_PREFIX = "out:";
/** Zoveel uitgangsparen tegelijk (zoals MAX_CUES in engine/src/arrange.rs). */
export const MAX_CUES = 4;

/** Het doel van een send naar uitgangspaar `ch`. */
export const cueTo = (ch: number) => `${CUE_PREFIX}${ch}`;

/** Het eerste kanaal van een cue-doel, of null (een gewoon spoor, of 1-2: dat is de master). */
export function cueChannel(to: string): number | null {
  if (!to.startsWith(CUE_PREFIX)) return null;
  const n = Number(to.slice(CUE_PREFIX.length));
  return Number.isInteger(n) && n >= 2 ? n : null;
}

/** "Out 3-4" voor kanaal 2; met de namen van de kaart "3-4 Phones L/R" (docs/channelnames.md). */
export const outLabel = (ch: number, names?: ChannelNames) => channelText(names, ch, true, `Out ${ch + 1}-${ch + 2}`);

/** De uitgangsparen naast de master die een kaart met `outputs` uitgangen heeft: 2, 4, ... */
export function outputPairs(outputs: number): number[] {
  const out: number[] = [];
  for (let ch = 2; ch + 1 < outputs; ch += 2) out.push(ch);
  return out;
}

/** Het uitgangspaar waar een spoor in speelt, of null (de master, of zijn groep). */
export function trackCue(tr: Pick<TrackSpec, "output" | "group">, inGroup: boolean): number | null {
  if (inGroup) return null;
  return typeof tr.output === "number" && Number.isInteger(tr.output) && tr.output >= 2 ? tr.output : null;
}

/** De sends van een spoor naar een uitgangspaar die klinken (niet uitgezet). */
export const cueSends = (tr: Pick<TrackSpec, "sends">): Send[] => (tr.sends ?? []).filter((s) => !s.off && cueChannel(s.to) !== null);

/**
 * Meeluisteren in de cue-mixen: per uitgangspaar het niveau. Een pre-fader send alleen zijn eigen niveau, een
 * post-fader send plus de fader (`faderDb`, met die van de groep). Speelt het spoor zelf in een cue, dan gaat het
 * meeluisteren daarheen in plaats van de master (`main` vals), met de fader en pan van het spoor.
 */
export function monitorCues(tr: Pick<TrackSpec, "output" | "group" | "sends" | "pan">, inGroup: boolean, faderDb: number): Pick<MonitorSpec, "main" | "cues"> {
  const cues: NonNullable<MonitorSpec["cues"]> = [];
  const own = trackCue(tr, inGroup);
  if (own !== null) cues.push({ ch: own, volumeDb: faderDb, pan: tr.pan ?? 0 });
  for (const s of cueSends(tr)) {
    const ch = cueChannel(s.to)!;
    if (cues.some((c) => c.ch === ch)) continue;
    cues.push({ ch, volumeDb: (s.db ?? 0) + (s.pre ? 0 : faderDb), pan: s.pan ?? 0 });
  }
  return own !== null ? { main: false, cues } : cues.length ? { cues } : {};
}
