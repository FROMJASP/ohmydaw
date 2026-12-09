"use client";

// Eén export uitvoeren: per doel (Mix, Stems, Premaster, Master) uitrekenen via de
// browser (bounce.ts) of de motor (engineBounce.ts), omzetten naar de gekozen
// samplerate, nabewerken (normaliseren, luidheid, mono, stilte), coderen
// (audioOut.ts) en wegschrijven: Bounces van de projectmap, een gekozen map
// (de app, export_write) of een download. Met voortgang en Annuleren tussen de
// stappen. Alles in docs/export.md.

import type { Take } from "@/db/schema";
import { tracksOf, type SongData } from "./song";
import { applyLoudness, renderChannels, stemParts, saveFile, type BounceOptions } from "./bounce";
import { renderViaEngine, stemAudible } from "./engineBounce";
import { audioContext } from "./audio";
import { measureLoudness } from "./loudness";
import { zipStore } from "./zip";
import { projectFiles } from "./projectFiles";
import { aiffFile, fitLength, flacFile, lastSound, mp3File, mp3KeepLevel, normalizePeak, padSilence, peakOf, resampleTo, toDb, toMono, wavFile, MIME, type Channels } from "./audioOut";
import { effective, fileName, safeName, EXT, type BarRange, type ExportSettings, type ExportTarget, type TargetSettings } from "./exportPlan";
import { timeMap } from "./tempoMap";
import type { Effect } from "./effects";

export type ExportDest =
  | { kind: "bounces"; save(file: Blob, name: string, reveal: boolean): Promise<string> }
  | { kind: "folder"; dir: string }
  | { kind: "download" };

export interface ExportProgress {
  done: number;
  total: number;
  label: string;
}

export interface ExportJob {
  song: SongData;
  takes: Take[];
  title: string;
  settings: ExportSettings;
  range: BarRange;
  audible(id: string): boolean;
  accent: boolean;
  /** Via de motor van de app (plug-ins, instrumenten, stretch, en altijd als hij het kan). */
  viaEngine: boolean;
  projectRate: number;
  dest: ExportDest;
  names: { mix: string; click: string; targets: Record<ExportTarget, string> };
  onProgress(p: ExportProgress): void;
  signal: AbortSignal;
}

export interface ExportResult {
  /** Wat er geschreven is (namen of paden). */
  files: string[];
  /** Het hoofdbestand (of de map, de zip). */
  where: string;
  seconds: number;
  peak: number;
  lufs: number | null;
  truePeak: number | null;
  limited: boolean;
  sampleRate: number;
  frames: number;
}

/** Zonder inserts, fader, pan, fase, sends, groepen en automation; de master ook kaal. Instrumenten blijven. */
export function drySong(song: SongData): SongData {
  return {
    ...song,
    tracks: tracksOf(song).map((t) => ({ ...t, inserts: [], volumeDb: 0, pan: 0, phase: false, automation: undefined, sends: [], group: undefined, freeze: undefined })),
    mix: { ...(song.mix ?? {}), masterInserts: [], masterDb: 0, masterAutomation: undefined },
  } as SongData;
}

/** De master kaal (geen inserts, fader of lijnen): stems zijn voor een mixer, zonder de masterbus. */
export function noMaster(song: SongData): SongData {
  return { ...song, mix: { ...(song.mix ?? {}), masterInserts: [], masterDb: 0, masterAutomation: undefined } } as SongData;
}

/** Is dit een limiter op de master: de eigen, of een plug-in die zo heet. */
export const isLimiter = (e: Effect) => e.type === "limiter" || (e.type === "plugin" && /limit|maximi[sz]er|\bL[123]\b/i.test(e.plugin?.name ?? ""));

/** Limiters op de master overgeslagen (Premaster). */
export function bypassLimiters(song: SongData): SongData {
  const ins = song.mix?.masterInserts ?? [];
  if (!ins.some(isLimiter)) return song;
  return { ...song, mix: { ...(song.mix ?? {}), masterInserts: ins.map((e) => (isLimiter(e) ? { ...e, bypass: true } : e)) } } as SongData;
}

const abort = (s: AbortSignal) => {
  if (s.aborted) throw new DOMException("Export cancelled", "AbortError");
};

/** `loud`: er is op een luidheidsdoel gezet, dus een mp3 moet dat niveau houden (mp3KeepLevel). */
async function encode(ch: Channels, sr: number, t: TargetSettings & { sampleRate: number }, loud = false): Promise<Uint8Array> {
  const dither = t.dither && t.bits === 16;
  switch (t.format) {
    case "aiff":
      return aiffFile(ch, sr, t.bits === 16 ? 16 : 24, dither);
    case "flac":
      return flacFile(ch, sr, t.bits === 16 ? 16 : 24, dither);
    case "mp3":
      return mp3File(ch, sr, t.kbps, mp3KeepLevel(ch, t.kbps, loud));
    default:
      return wavFile(ch, sr, t.bits, dither);
  }
}

/** Een AudioBuffer-vorm om losse kanalen, voor applyLoudness. */
const asBuffer = (ch: Channels, sr: number) =>
  ({ numberOfChannels: ch.length, sampleRate: sr, length: ch[0]?.length ?? 0, getChannelData: (c: number) => ch[c] }) as unknown as AudioBuffer;

export async function runExport(job: ExportJob): Promise<ExportResult> {
  const { settings: s, signal } = job;
  const target = s.target;
  const t = effective(s.per[target], job.projectRate);
  const sr = t.sampleRate;
  // Welk project klinkt: stems droog of zonder masterbus, premaster zonder limiter.
  let song = job.song;
  if (target === "stems") song = t.dry ? drySong(song) : noMaster(song);
  if (target === "premaster" && t.bypassLimiter) song = bypassLimiters(song);
  const auto = s.tail === -1;
  const tail = auto ? 10 : s.tail;
  const renderRate = job.viaEngine ? 0 : (await audioContext()).sampleRate;
  const o: BounceOptions = {
    song, takes: job.takes, from: job.range.from, to: job.range.to, sampleRate: renderRate, chords: false,
    click: t.click && target !== "premaster" && target !== "master", accent: job.accent, audible: job.audible, tail,
  };
  /** Eén deel uitrekenen op de doelsamplerate. null = de mix. */
  const renderPart = async (id: string | null): Promise<Channels> => {
    let ch: Channels;
    let rate: number;
    if (job.viaEngine) {
      const audible = id === "__click" ? (x: string) => x === "__click" : id ? stemAudible(song, id) : job.audible;
      const r = await renderViaEngine(o, audible, id === "__click" ? true : id ? false : o.click);
      ch = r.ch;
      rate = r.sampleRate;
    } else {
      ch = await renderChannels(o, id ?? undefined);
      rate = renderRate;
    }
    return resampleTo(ch, rate, sr);
  };

  const parts: { id: string | null; name: string }[] = [];
  if (target !== "stems") parts.push({ id: null, name: job.names.targets[target] });
  else {
    if (t.withMix) parts.push({ id: null, name: job.names.mix });
    parts.push(...stemParts({ ...o, song }, t.stemsBy));
    if (t.click) parts.push({ id: "__click", name: job.names.click });
  }
  if (!parts.length) throw new Error("nothing to export");
  // Naklank automatisch bij stems zonder mix: eerst de mix om te meten hoe lang het doorklinkt.
  const measureFirst = auto && target === "stems" && !t.withMix;
  const total = parts.length + (measureFirst ? 1 : 0) + 1;
  let done = 0;
  const step = (label: string) => job.onProgress({ done: done++, total, label });

  const map = timeMap(song);
  const body = Math.round(map.secBetween(job.range.from, job.range.to) * sr);
  let frames = Math.round((map.secBetween(job.range.from, job.range.to) + tail) * sr);
  const autoLength = (ch: Channels) => {
    // Tot het stil is (onder -90 dBFS), plus 50 ms; nooit korter dan het bereik.
    const last = lastSound(ch.map((c) => c.subarray(body)));
    return Math.min(ch[0].length, body + (last < 0 ? 0 : last + 1 + Math.round(0.05 * sr)));
  };
  if (measureFirst) {
    step(job.names.mix);
    frames = autoLength(await renderPart(null));
    abort(signal);
  }

  const stamp = new Date();
  const vars = { project: job.title, target: job.names.targets[target], version: s.version, date: stamp };
  const ext = EXT[t.format];
  const pre = Math.round(s.pre * sr);
  const post = Math.round(s.post * sr);
  const zip = target === "stems" && (t.zip || job.dest.kind === "download");
  const zipped: { name: string; data: Uint8Array }[] = [];
  const written: string[] = [];
  const sub = target === "stems" && !zip ? fileName(`{project} stems`, vars, s.stamp) : undefined;
  let main: { ch: Channels } | null = null;
  let limited = false;
  let lastPath = "";

  const write = async (name: string, bytes: Uint8Array, mime: string, last: boolean) => {
    const file = `${name}.${mime === MIME.zip ? "zip" : ext}`;
    if (job.dest.kind === "folder") {
      const path = await projectFiles.exportWrite(job.dest.dir, sub ?? null, name, mime === MIME.zip ? "zip" : ext, bytes);
      written.push(path);
      lastPath = path;
    } else if (job.dest.kind === "bounces") {
      const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });
      written.push(await job.dest.save(blob, file, last && s.reveal));
    } else {
      saveFile(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }), file);
      written.push(file);
    }
  };

  let n = 1;
  for (let i = 0; i < parts.length; i++) {
    abort(signal);
    const part = parts[i];
    step(part.name);
    let ch = await renderPart(part.id);
    abort(signal);
    if (auto && i === 0 && !measureFirst) frames = autoLength(ch);
    ch = fitLength(ch, frames);
    if (t.mono) ch = toMono(ch);
    let loud = false;
    // De nabewerking van het doel (stems blijven zoals ze klinken, zodat ze samen de mix zijn).
    if (part.id === null) {
      const goal = target === "master" ? t.loudness : target === "mix" && t.normalize.kind === "lufs" ? t.normalize : null;
      if (goal) {
        const done = applyLoudness(asBuffer(ch, sr), goal);
        limited = !!done?.limited;
        loud = !!done;
      } else if (target === "premaster") normalizePeak(ch, t.headroom);
      else if (target === "mix" && t.normalize.kind === "peak") normalizePeak(ch, t.normalize.db);
      if (!main) main = { ch };
    } else if (!main) main = { ch };
    ch = padSilence(ch, pre, post);
    const bytes = await encode(ch, sr, t, loud);
    abort(signal);
    const name =
      target === "stems"
        ? fileName(s.per.stems.name, { ...vars, track: part.name, n: part.id === null ? 0 : n++ }, s.stamp)
        : fileName(s.per[target].name, vars, s.stamp);
    if (zip) zipped.push({ name: `${name}.${ext}`, data: bytes });
    else await write(name, bytes, MIME[ext], i === parts.length - 1);
  }
  step("");
  if (zip) {
    abort(signal);
    await write(fileName(`{project} stems`, vars, s.stamp), zipStore(zipped), MIME.zip, true);
  }
  if (job.dest.kind === "folder" && s.reveal && lastPath) void projectFiles.reveal(lastPath).catch(() => {});
  job.onProgress({ done: total, total, label: "" });

  const m = main ? measureLoudness(main.ch, sr) : { integrated: null, truePeak: null };
  const where = zip ? written[written.length - 1] : sub ? (job.dest.kind === "folder" ? `${job.dest.dir}/${safeName(sub)}` : written[0]) : written[0];
  return {
    files: written,
    where,
    seconds: (frames + pre + post) / sr,
    peak: main ? toDb(peakOf(main.ch)) : -Infinity,
    lufs: m.integrated,
    truePeak: m.truePeak,
    limited,
    sampleRate: sr,
    frames: frames + pre + post,
  };
}

