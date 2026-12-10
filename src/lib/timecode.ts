// Timecode van het project (10-12-2026, docs/video.md "Timecode en framerate"; Jasper: "video moet flink verbeterd worden je
// moet bijv fps kunnen instellen enzo zoals je bij pro video software kan"). Zoals Session Setup in Pro Tools en Project Setup
// in Nuendo: een eigen framerate voor het project (los van die van het bestand), drop frame, de timecode van het begin van de
// tijdlijn (01:00:00:00 bij film) en een sync-offset voor het beeld (vertraging van een scherm of tv). Geen React:
// scripts/verify-video.ts rekent het na.

import { exactFps, timecode, type VideoRef } from "./video";

export interface TcSettings {
  /** Framerate van het project; 29.97 en 23.976 als breuk (exactFps). */
  fps?: number;
  /** Drop frame (alleen bij 29.97 en 59.94). */
  drop?: boolean;
  /** Timecode van het begin van de tijdlijn, in beelden op deze framerate. */
  start?: number;
  /** Beeld later (+) of eerder (-) tonen dan het geluid, in ms (latentie van een scherm). */
  offsetMs?: number;
}

/** Alles wat een plek als timecode nodig heeft. */
export interface ProjectTc {
  /** Echte beelden per seconde (29.97 = 30000/1001). */
  fps: number;
  /** Nummers per seconde op het label (30 bij 29.97). */
  nominal: number;
  drop: boolean;
  /** Beelden op het begin van de tijdlijn. */
  start: number;
  offsetMs: number;
}

export interface TcRate {
  id: string;
  fps: number;
  drop: boolean;
}

/** De framerates van een project, zoals in Pro Tools; DF alleen waar het bestaat. */
export const TC_RATES: TcRate[] = [
  { id: "23.976", fps: 24000 / 1001, drop: false },
  { id: "24", fps: 24, drop: false },
  { id: "25", fps: 25, drop: false },
  { id: "29.97", fps: 30000 / 1001, drop: false },
  { id: "29.97 DF", fps: 30000 / 1001, drop: true },
  { id: "30", fps: 30, drop: false },
  { id: "50", fps: 50, drop: false },
  { id: "59.94", fps: 60000 / 1001, drop: false },
  { id: "59.94 DF", fps: 60000 / 1001, drop: true },
  { id: "60", fps: 60, drop: false },
];

export const canDrop = (fps: number) => Math.round(fps) % 30 === 0 && Math.abs(fps - Math.round(fps)) > 0.001;
export const rateId = (fps: number, drop: boolean) =>
  TC_RATES.find((r) => Math.abs(r.fps - fps) < 0.001 && r.drop === (drop && canDrop(fps)))?.id ?? String(Math.round(fps * 1000) / 1000);

/** De timecode van het project; zonder instellingen die van de video (of 25 zonder video). */
export function projectTc(set: TcSettings | undefined | null, video?: VideoRef | null): ProjectTc {
  const fps = exactFps(set?.fps ?? video?.fps ?? 25);
  const drop = (set?.fps != null ? !!set.drop : !!video?.tcDrop) && canDrop(fps);
  return { fps, nominal: Math.max(1, Math.round(fps)), drop, start: Math.max(0, Math.round(set?.start ?? 0)), offsetMs: set?.offsetMs ?? 0 };
}

/** Het beeld op `sec` van de tijdlijn, geteld vanaf het begin van de tijdlijn. */
export const frameOfSec = (tc: ProjectTc, sec: number) => Math.floor(sec * tc.fps + 1e-6);

/** De timecode op `sec` van de tijdlijn. */
export const tcAt = (tc: ProjectTc, sec: number) => timecode(tc.start + frameOfSec(tc, sec), tc.nominal, tc.drop);

/** De timecode van een beeldnummer (vanaf 00:00:00:00). */
export const tcLabel = (tc: Pick<ProjectTc, "nominal" | "drop">, frames: number) => timecode(frames, tc.nominal, tc.drop);

/**
 * Een getypte timecode als beeldnummer (vanaf 00:00:00:00). Neemt uu:mm:ss:ff, ook met ; of . en zonder voorste
 * delen (`10:00` is tien seconden, `1:00:00:00` een uur), en acht cijfers zonder scheiding (`01000000`).
 * Drop frame: de label-nummers die niet bestaan (00:01:00;00) worden het eerste bestaande.
 */
export function framesOf(text: string, nominal: number, drop = false): number | null {
  let t = text.trim();
  if (/^\d{3,8}$/.test(t)) t = t.padStart(8, "0").replace(/(\d\d)(?=\d)/g, "$1:");
  if (!/^\d{1,3}([:;.]\d{1,2}){0,3}$/.test(t)) return null;
  const p = t.split(/[:;.]/).map(Number);
  while (p.length < 4) p.unshift(0);
  const [h, m, s, f] = p;
  if (m > 59 || s > 59 || f >= nominal) return null;
  const mins = h * 60 + m;
  let n = (mins * 60 + s) * nominal + f;
  if (drop && canDropNominal(nominal)) {
    const d = nominal / 15;
    // Elke minuut behalve de tiende slaat het label d nummers over.
    n -= d * (mins - Math.floor(mins / 10));
    if (s === 0 && f < d && mins % 10 !== 0) n += d - f;
  }
  return n;
}
const canDropNominal = (n: number) => n === 30 || n === 60;

/** Een getypte timecode als seconde op de tijdlijn (kan voor het begin liggen: negatief). */
export function secOfTc(tc: ProjectTc, text: string): number | null {
  const f = framesOf(text, tc.nominal, tc.drop);
  return f == null ? null : (f - tc.start) / tc.fps;
}

/** Het raster "Frames" in de balk (StudioState.grid); snappen rekent het om naar -fps (TimeMap.snap). */
export const FRAME_GRID = -1;

/** Op een heel beeld leggen (seconden). */
export const snapFrame = (sec: number, fps: number) => Math.round(sec * fps - 1e-9) / fps;

/**
 * De stap van de timecodeliniaal: een label om de `label` beelden, streepjes om de `tick` beelden, zo dat labels
 * minstens `minPx` uit elkaar staan. `pxPerSec` is hoe breed een seconde is.
 */
export function tcSteps(pxPerSec: number, tc: Pick<ProjectTc, "nominal" | "fps">, minPx = 90): { label: number; tick: number } {
  const n = tc.nominal;
  const pxF = pxPerSec / tc.fps;
  const sec = (k: number) => k * n;
  const ladder = [1, 2, 5, 10, Math.round(n / 2), sec(1), sec(2), sec(5), sec(10), sec(15), sec(30), sec(60), sec(120), sec(300), sec(600), sec(1800), sec(3600)]
    .filter((x, i, a) => x > 0 && a.indexOf(x) === i)
    .sort((a, b) => a - b);
  const label = ladder.find((k) => k * pxF >= minPx) ?? ladder[ladder.length - 1];
  const ticks = ladder.filter((k) => k < label && label % k === 0 && k * pxF >= 6);
  return { label, tick: ticks.length ? ticks[ticks.length - 1] : label };
}

/** De verschuiving van het beeld in seconden (sync-offset). */
export const offsetSec = (tc: ProjectTc) => tc.offsetMs / 1000;

/** De video op zijn eigen timecode (tmcd) zetten: waar die timecode in het project valt. */
export function spotToSource(tc: ProjectTc, v: VideoRef): number | null {
  if (v.tcFrames == null) return null;
  // De timecode van het bestand telt op zijn eigen framerate; omgerekend naar seconden en dan naar het project.
  const srcFps = exactFps(v.tcFps === Math.round(v.fps) ? v.fps : (v.tcFps ?? v.fps));
  const label = timecode(v.tcFrames, Math.round(srcFps), !!v.tcDrop);
  return secOfTc(tc, label) ?? (v.tcFrames / srcFps - tc.start / tc.fps);
}
