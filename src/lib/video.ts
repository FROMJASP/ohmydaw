"use client";

// Het videospoor (3-12-2026, docs/video.md): opnemen bij beeld, voor voice-over,
// nasynchronisatie en filmmuziek. Eén video per project (`SongData.video`), zoals
// in Pro Tools. Het bestand staat in het project (projectmap: `Video/`, anders de
// browseropslag), het beeld speelt in een gewoon <video>-element dat de klok van
// de motor volgt, en het geluid van de video is een gewone take op een eigen spoor.

import type { ProjectBackend } from "./projectStore";
import { getTake, putTake } from "./takeStore";

export interface VideoRef {
  id: string;
  name: string;
  mime: string;
  /** Pad in de projectmap (`Video/x.mp4`); zonder: in de browseropslag onder `video:<id>`. */
  file?: string;
  /** Seconden. */
  duration: number;
  /** Beelden per seconde, uit het bestand (of met de hand gekozen). */
  fps: number;
  width: number;
  height: number;
  /** Waar het eerste beeld op de tijdlijn staat, in seconden (beeld volgt de klok, niet de maten). */
  start: number;
  /** Timecode van het eerste beeld, in beelden op `tcFps` (uit een tmcd-spoor). */
  tcFrames?: number;
  tcFps?: number;
  tcDrop?: boolean;
  /** Het spoor en de take met het geluid van de video. */
  audioTrack?: string;
  audioTake?: string;
}

export const FPS_CHOICES = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60] as const;

/** 23.976 en 29.97 als breuk: zo valt elk beeld precies. */
export function exactFps(f: number): number {
  for (const n of [24, 30, 60]) if (Math.abs(f - (n * 1000) / 1001) < 0.01) return (n * 1000) / 1001;
  return f;
}

export const fpsLabel = (f: number) => (Number.isInteger(f) ? String(f) : f.toFixed(3).replace(/0+$/, ""));

// ---------------------------------------------------------------- timecode

/**
 * Een beeldnummer als uu:mm:ss:ff op `nominal` beelden per seconde. Met `drop`
 * (29.97 of 59.94 DF) slaat het label elke minuut de eerste twee (vier) nummers
 * over, behalve elke tiende minuut; dan staat er een puntkomma voor de beelden.
 */
export function timecode(frames: number, nominal: number, drop = false): string {
  const neg = frames < 0;
  let n = Math.abs(Math.floor(frames));
  const fps = Math.max(1, Math.round(nominal));
  if (drop && (fps === 30 || fps === 60)) {
    const dropN = fps / 15;
    const per10 = fps * 600 - dropN * 9;
    const perMin = fps * 60 - dropN;
    const d = Math.floor(n / per10);
    const m = n % per10;
    n += dropN * 9 * d + (m > dropN ? dropN * Math.floor((m - dropN) / perMin) : 0);
  }
  const ff = n % fps;
  const s = Math.floor(n / fps);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${neg ? "-" : ""}${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}${drop ? ";" : ":"}${p(ff)}`;
}

/** Welk beeld van de video op `sec` (tijdlijn) te zien is; negatief voor het begin. */
export function frameAt(v: Pick<VideoRef, "start" | "fps">, sec: number): number {
  return Math.floor((sec - v.start) * v.fps + 1e-6);
}

/** De timecode op de tijdlijn: die van het bestand (tmcd) plus het beeld. */
export function timecodeAt(v: VideoRef, sec: number): string {
  const f = frameAt(v, sec);
  const nominal = v.tcFps ?? Math.round(v.fps);
  // Timecode telt in nominale beelden: bij 29.97 is beeld 30 de eerste van seconde één.
  return timecode((v.tcFrames ?? 0) + f, nominal, !!v.tcDrop);
}

// ---------------------------------------------------------------- de klok

// De playhead (showPos in EditWindow) zet hier waar hij is; het videovenster leest het
// elk beeld. Tijdens afspelen loopt de klok tussen twee meldingen door (hooguit 250 ms),
// zodat het beeld niet met de poll van de motor mee hapert.
let clk = { sec: 0, at: 0, playing: false };
export function setVideoClock(sec: number, playing: boolean) {
  const now = performance.now();
  // Tijdens afspelen komt de stand per schermbeeld binnen, met wat ruis: dicht bij de
  // verwachting schuift de klok er maar een stukje naartoe, een sprong (zoeken, lus) neemt hij meteen over.
  if (playing && clk.playing) {
    const predicted = clk.sec + (now - clk.at) / 1000;
    const err = sec - predicted;
    if (Math.abs(err) < 0.08) sec = predicted + err * 0.2;
  }
  clk = { sec, at: now, playing };
}
export function videoClockNow(): { sec: number; playing: boolean } {
  if (!clk.playing) return { sec: clk.sec, playing: false };
  return { sec: clk.sec + Math.min(0.25, (performance.now() - clk.at) / 1000), playing: true };
}
if (typeof window !== "undefined") (window as unknown as { __ohmydawVideoClock?: unknown }).__ohmydawVideoClock = videoClockNow;

// Cues voor streamers (opnemen op beeld, ADR): het opnamepunt en, als je dat wilt, de markers. Seconden op de tijdlijn,
// gezet door EditWindow; het videovenster tekent er een streamer naartoe en een punch op (docs/video.md).
let cues: number[] = [];
export function setVideoCues(list: number[]) {
  cues = [...list].sort((a, b) => a - b);
}
/** De eerstvolgende cue binnen `ahead` seconden na `sec`, of de cue die net (binnen `after`) voorbij is. */
export function cueNear(sec: number, ahead: number, after: number): { at: number; left: number } | null {
  for (const c of cues) {
    if (c < sec - after) continue;
    if (c - sec > ahead) return null;
    return { at: c, left: c - sec };
  }
  return null;
}

/** Hoe het beeld getoond wordt (StudioState.videoLook): timecode, veilige zones, masker, streamers. */
export interface VideoLook {
  /** Timecode in het beeld: van het project (standaard), van het bestand, of niet. */
  tc?: "session" | "source" | "off";
  /** Action safe (93%) en title safe (90%) als lijnen. */
  safe?: boolean;
  /** Een masker voor een andere beeldverhouding (1.85, 2.39); 0 of niets is geen masker. */
  mask?: number;
  /** Streamer in seconden voor een cue (0 of niets: uit). */
  streamer?: number;
  /** Ook streamers op de markers, niet alleen op het opnamepunt. */
  markerCues?: boolean;
}
export const MASKS = [1.85, 2.39] as const;
export const STREAMERS = [1, 2, 3] as const;
export function cleanVideoLook(x: unknown): VideoLook {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const out: VideoLook = {};
  if (o.tc === "source" || o.tc === "off") out.tc = o.tc;
  if (o.safe === true) out.safe = true;
  if (MASKS.includes(o.mask as never)) out.mask = o.mask as number;
  if (STREAMERS.includes(o.streamer as never)) out.streamer = o.streamer as number;
  if (o.markerCues === true) out.markerCues = true;
  return out;
}

// ---------------------------------------------------------------- opslag

const idbKey = (id: string) => `video:${id}`;

/** Het bestand in het project zetten; geeft de video terug met zijn pad (projectmap). */
export async function storeVideo(store: ProjectBackend, v: VideoRef, file: Blob): Promise<VideoRef> {
  if (store.putVideo) return { ...v, file: await store.putVideo(v, file) };
  await putTake(idbKey(v.id), file);
  return v;
}

async function blobOf(store: ProjectBackend, v: VideoRef): Promise<Blob | null> {
  if (v.file && store.getVideo) return store.getVideo(v.file, v.mime);
  return getTake(idbKey(v.id));
}

const urls = new Map<string, Promise<string | null>>();
/** Een adres voor het <video>-element; één per video zolang het venster open is. */
export function videoUrl(store: ProjectBackend, v: VideoRef): Promise<string | null> {
  const k = `${v.id}|${v.file ?? ""}`;
  let p = urls.get(k);
  if (!p) {
    p = blobOf(store, v).then((b) => (b ? URL.createObjectURL(b) : null)).catch(() => null);
    urls.set(k, p);
  }
  return p;
}
/** Na "Locate": het oude adres vergeten. */
export function forgetVideoUrl(v: VideoRef) {
  for (const k of [...urls.keys()]) if (k.startsWith(`${v.id}|`)) urls.delete(k);
}

/** Of een bestand een video is (op naam of type). */
export const isVideoFile = (f: File) => /^video\//.test(f.type) || /\.(mp4|m4v|mov)$/i.test(f.name);

/** Wat het <video>-element zelf over het bestand zegt (lengte, maat), als de mp4-lezer niets vond. */
export function probeVideo(url: string): Promise<{ duration: number; width: number; height: number } | null> {
  return new Promise((res) => {
    const el = document.createElement("video");
    el.muted = true;
    el.preload = "metadata";
    const done = (v: { duration: number; width: number; height: number } | null) => {
      el.removeAttribute("src");
      el.load();
      res(v);
    };
    el.onloadedmetadata = () => done({ duration: el.duration, width: el.videoWidth, height: el.videoHeight });
    el.onerror = () => done(null);
    setTimeout(() => done(null), 10000);
    el.src = url;
  });
}

// ---------------------------------------------------------------- miniaturen

export const THUMB_H = 72;

/**
 * Miniaturen van een video, eens per `step` seconden, uitgerekend met een verborgen
 * <video> (zoeken, tekenen op een klein canvas). Eerst grof (elke zestiende), dan
 * steeds fijner, zodat de baan snel iets laat zien. Per video één keer.
 */
export class Thumbs {
  readonly step: number;
  readonly frames: (HTMLCanvasElement | null)[];
  private listeners = new Set<() => void>();
  private stopped = false;
  private notifyRaf = 0;
  constructor(readonly url: string, readonly duration: number, readonly aspect: number) {
    this.step = Math.max(0.5, duration / 600);
    this.frames = new Array(Math.max(1, Math.ceil(duration / this.step))).fill(null);
    void this.run();
  }
  on(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  /** Het dichtstbijzijnde klaarstaande beeld bij `sec` (videotijd). */
  near(sec: number): HTMLCanvasElement | null {
    const i = Math.max(0, Math.min(this.frames.length - 1, Math.floor(sec / this.step)));
    for (let d = 0; d < this.frames.length; d++) {
      const a = this.frames[i - d];
      if (a) return a;
      const b = this.frames[i + d];
      if (b) return b;
      if (i - d < 0 && i + d >= this.frames.length) break;
    }
    return null;
  }
  stop() {
    this.stopped = true;
  }
  private notify() {
    if (this.notifyRaf) return;
    this.notifyRaf = requestAnimationFrame(() => {
      this.notifyRaf = 0;
      this.listeners.forEach((l) => l());
    });
  }
  private async run() {
    const el = document.createElement("video");
    el.muted = true;
    el.preload = "auto";
    el.src = this.url;
    await new Promise<void>((res) => {
      el.onloadeddata = () => res();
      el.onerror = () => res();
      setTimeout(res, 10000);
    });
    const w = Math.max(8, Math.round(THUMB_H * this.aspect));
    const order: number[] = [];
    const seen = new Set<number>();
    for (const stride of [16, 8, 4, 2, 1])
      for (let i = 0; i < this.frames.length; i += stride) {
        if (seen.has(i)) continue;
        seen.add(i);
        order.push(i);
      }
    for (const i of order) {
      if (this.stopped) break;
      const t = Math.min(this.duration - 0.01, i * this.step + this.step / 2);
      const ok = await new Promise<boolean>((res) => {
        const to = setTimeout(() => res(false), 3000);
        el.onseeked = () => (clearTimeout(to), res(true));
        el.currentTime = Math.max(0, t);
      });
      if (!ok) continue;
      const c = document.createElement("canvas");
      c.width = w;
      c.height = THUMB_H;
      c.getContext("2d")?.drawImage(el, 0, 0, w, THUMB_H);
      this.frames[i] = c;
      this.notify();
    }
    el.removeAttribute("src");
    el.load();
  }
}

const thumbCache = new Map<string, Thumbs>();
export function thumbsFor(v: VideoRef, url: string): Thumbs {
  const k = `${v.id}|${url}`;
  let t = thumbCache.get(k);
  if (!t) {
    t = new Thumbs(url, v.duration, v.width && v.height ? v.width / v.height : 16 / 9);
    thumbCache.set(k, t);
  }
  return t;
}

// ---------------------------------------------------------------- piepjes

/** Aftellen bij opnemen op beeld: drie piepjes, één per seconde, vóór het opnamepunt. */
export const BEEPS = 3;
export const BEEP_HZ = 1000;
export const BEEP_SEC = 0.08;

/**
 * De piepjes als één stuk geluid van `BEEPS` seconden (mono, float): op 0, 1 en 2 s
 * een toon van 1 kHz met korte randen; seconde 3 is het opnamepunt. Zo speelt de
 * motor ze als een gewone region, op de uitgang van je geluidskaart.
 */
export function beepPcm(sr: number): Float32Array {
  const out = new Float32Array(Math.round(BEEPS * sr));
  const len = Math.round(BEEP_SEC * sr);
  const edge = Math.round(0.003 * sr);
  for (let b = 0; b < BEEPS; b++) {
    const at = b * sr;
    for (let i = 0; i < len; i++) {
      const env = Math.min(1, i / edge, (len - 1 - i) / edge);
      out[at + i] = 0.35 * env * Math.sin((2 * Math.PI * BEEP_HZ * i) / sr);
    }
  }
  return out;
}
