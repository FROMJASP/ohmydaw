"use client";

// Een vast proefproject, uitgerekend zoals de browser het laat horen (de
// export), plus alles wat de motor nodig heeft om hetzelfde te spelen. Het
// script scripts/parity.mjs haalt dit op, laat de motor het offline spelen en
// vergelijkt het geluid. Zo vallen verschillen op zonder dat iemand luistert.

import { timeMap } from "@/lib/tempoMap";
import { adoptDrumKind, notesInSeconds } from "@/lib/midi";
import { useEffect, useState } from "react";
import type { Take } from "@/db/schema";
import { renderMix, renderStem } from "@/lib/bounce";
import { defaultKit, drumNotes } from "@/lib/drums";
import { newEffect, type Effect } from "@/lib/effects";
import { upgradeEqSong } from "@/lib/eqUpgrade";
import { fxKey } from "@/lib/automation";
import { buildSpec, stemIsStereo, stemsNeeded, trackNotes, trimStem, type Stem } from "@/lib/nativeSpec";
import { samplerSpec, type SamplerInstrument } from "@/lib/sampler";
import { bars, type SongData } from "@/lib/song";
import { putTake } from "@/lib/takeStore";
import { encodeWav } from "@/lib/wav";
import type { MidiClip } from "@/lib/midi";
import { auxEffect, sendKey } from "@/lib/sends";
import { learnProfile } from "@/lib/voiceFx";
import { quantize } from "@/lib/audioQuantize";
import { regionTime } from "@/lib/regions";
import { bakeLaunches, clipFromRegion } from "@/lib/sessionView";

// Een EQ zoals voor 0.176.0 (drie banden). Openen zet hem om (upgradeEqSong); de proefprojecten houden hem zo, dan
// bewijzen hun afdrukken dat het omzetten precies hetzelfde geluid geeft.
const oldEq = (p: Record<string, number> = {}): Effect => ({ id: crypto.randomUUID(), type: "eq", params: { low: 0, mid: 0, midFreq: 1000, high: 0, lowCut: 20, ...p } });

const SR = 48000;

function tone(seconds: number, channels: number, freq: number) {
  const n = Math.round(seconds * SR);
  const data = Array.from({ length: channels }, (_, c) => {
    const a = new Float32Array(n);
    // Een toon met boventonen en een langzaam verloop, links en rechts anders.
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      a[i] = 0.3 * Math.sin(2 * Math.PI * freq * (1 + c * 0.01) * t) + 0.1 * Math.sin(2 * Math.PI * freq * 3 * t) * Math.cos(t * (2 + c));
    }
    return a;
  });
  return { numberOfChannels: channels, length: n, sampleRate: SR, getChannelData: (c: number) => data[c] };
}

const b64 = (a: Float32Array) => {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};

export function ParityRunner() {
  const [state, setState] = useState("rekenen…");
  useEffect(() => {
    void (async () => {
      const t1 = tone(5, 1, 220);
      const t2 = tone(6, 2, 330);
      await putTake("parity-t1", new Blob([encodeWav(t1, 24, false) as Uint8Array<ArrayBuffer>], { type: "audio/wav" }));
      await putTake("parity-t2", new Blob([encodeWav(t2, 24, false) as Uint8Array<ArrayBuffer>], { type: "audio/wav" }));
      const take = (id: string, trackId: string, ms: number): Take => ({
        id, songId: "parity", name: id, storage: "local", file: "", mime: "audio/wav", durationMs: ms, offsetMs: 0,
        startBar: 0, barCount: 2, bpm: 120, lap: 0, trackId, createdAt: new Date(0),
      });
      // ?tape=1: tape-stand aan, en de opnames op een ander tempo dan het stuk (120):
      // de gitaar op 97 (1,237 keer zo snel, de motor resamplet), de zang op 150
      // (0,8 keer, door zijn inserts een stem die de export resamplet).
      const params = new URLSearchParams(location.search);
      const tape = params.get("tape") === "1";
      // ?legacy=1: zoals een app van voor 0.24.0 (sporen met effecten als stem, geen effecten in de motor).
      const engineFx = params.get("legacy") !== "1";
      const takes = [take("parity-t1", "gtr", 5000), take("parity-t2", "voc", 6000)];
      if (tape) {
        takes[0].bpm = 97;
        takes[1].bpm = 150;
      }
      const kit = defaultKit("Beat");
      const song: SongData = {
        key: { tonic: "C", mode: "major" },
        bpm: 120,
        sections: [{ id: "a", name: "A", bars: bars(6) }],
        tracks: [
          { id: "gtr", name: "Guitar", channel: 0, armed: false, volumeDb: -3, pan: -0.4, group: "bus" },
          { id: "voc", name: "Vocal", channel: 1, armed: false, pan: 0.3, phase: true, inserts: [oldEq(), newEffect("delay")] },
          { id: "drm", name: "Drums", channel: 0, armed: false, kind: "drums", drums: kit, volumeDb: -6, pan: 0.2, group: "bus" },
          { id: "bus", name: "Band", channel: 0, armed: false, kind: "group", volumeDb: -2, pan: 0.15 },
        ],
        regions: {
          // Gebogen fades (fadeShape.ts): S-curve in, gelijk vermogen uit; r2 een logaritmische uit.
          gtr: [{ id: "r1", takeId: "parity-t1", start: 0.5, offset: 0.25, length: 3, fadeIn: 0.1, fadeOut: 0.2, gainDb: -2, fadeInShape: { kind: "s", bend: 0.6 }, fadeOutShape: { kind: "eqp" } }],
          // r2m is gedempt (Region.mute): klinkt in geen van beide; vergeet een pad hem, dan wijkt het af.
          // r2 heeft een clip gain-lijn (clipGain.ts) met een punt voor zijn begin en een na zijn eind.
          voc: [{ id: "r2", takeId: "parity-t2", start: 2, offset: 0, length: 4, fadeIn: 0, fadeOut: 0.5, fadeOutShape: { kind: "curve", bend: -0.6 }, gainLine: [{ at: 0.4, db: -9 }, { at: 1.2, db: 3 }, { at: 1.25, db: 3 }, { at: 2.6, db: -4.5 }, { at: 5, db: 0 }] }, { id: "r2m", takeId: "parity-t1", start: 6.5, offset: 0, length: 2, fadeIn: 0, fadeOut: 0, mute: true }],
        },
        drumClips: { drm: [{ id: "c1", patternId: kit.patterns[0].id, start: 0, bars: 4 }] },
        mix: { masterDb: -1, chords: { volumeDb: -8, pan: -0.1 } },
        tape,
      };
      // ?auto=1: automation op volume, pan, een EQ-parameter (in de stem), de groep en de master.
      if (new URLSearchParams(location.search).get("auto") === "1") {
        const [gtr, voc, drm, bus] = song.tracks!;
        const eq = voc.inserts![0];
        gtr.automation = { volume: [{ at: 0.5, v: -3 }, { at: 1.4, v: -24 }, { at: 2.2, v: 2 }], pan: [{ at: 1, v: -1 }, { at: 3, v: 0.8 }] };
        voc.automation = { pan: [{ at: 2.5, v: 0.9 }, { at: 4.5, v: -0.6 }], volume: [{ at: 3, v: 0 }, { at: 5.5, v: -18 }], [fxKey(eq.id, "high")]: [{ at: 2, v: -12 }, { at: 4, v: 9 }] };
        drm.automation = { volume: [{ at: 0, v: -30 }, { at: 2, v: 0 }] };
        bus.automation = { pan: [{ at: 0, v: -0.5 }, { at: 4, v: 0.5 }] };
        song.mix!.masterAutomation = { volume: [{ at: 4, v: 0 }, { at: 6, v: -40 }] };
      }
      // ?fx=1: alle vijf ingebouwde effecten, live in de motor: mono en stereo sporen,
      // een groep met effecten, de master, en lijnen op effectparameters.
      if (params.get("fx") === "1") {
        const [gtr, voc, drm, bus] = song.tracks!;
        const fx = (type: Parameters<typeof newEffect>[0], p: Record<string, number>) => {
          const e = newEffect(type);
          Object.assign(e.params, p);
          return e;
        };
        const comp = fx("comp", { threshold: -24, ratio: 6, attack: 5, release: 120, makeup: 4 });
        gtr.inserts = [comp, fx("reverb", { size: 1.2, predelay: 30, tone: 5000, mix: 35 })];
        const dly = fx("delay", { time: 250, feedback: 45, tone: 3000, mix: 40 });
        voc.inserts = [oldEq({ low: 4, mid: -3, midFreq: 800, high: 5, lowCut: 80 }), dly, fx("limiter", { ceiling: -6, gain: 6 })];
        drm.inserts = [oldEq({ low: -6, high: 3 }), fx("comp", { threshold: -30, ratio: 3, attack: 20, release: 300 })];
        bus.inserts = [fx("reverb", { size: 0.6, predelay: 0, tone: 9000, mix: 20 })];
        const bypassed = oldEq({ low: 15 });
        bypassed.bypass = true;
        const keys = { id: "keys", name: "Keys", channel: 0, armed: false, volumeDb: -4, pan: 0.6, inserts: [fx("delay", { time: 180, feedback: 60, tone: 6000, mix: 50 }), bypassed, oldEq({ mid: 6, midFreq: 2000 })] };
        song.tracks!.push(keys);
        song.regions!.keys = [{ id: "r3", takeId: "parity-t1", start: 3, offset: 1, length: 1.5, fadeIn: 0.05, fadeOut: 0.3 }];
        const lim = fx("limiter", { ceiling: -3, gain: 3 });
        song.mix!.masterInserts = [oldEq({ low: 2, lowCut: 40 }), lim];
        gtr.automation = { ...gtr.automation, [fxKey(comp.id, "threshold")]: [{ at: 0.5, v: -10 }, { at: 3, v: -40 }] };
        voc.automation = { ...voc.automation, [fxKey(dly.id, "time")]: [{ at: 2, v: 250 }, { at: 5, v: 400 }], [fxKey(dly.id, "mix")]: [{ at: 3, v: 10 }, { at: 4, v: 80 }] };
        song.mix!.masterAutomation = { ...song.mix!.masterAutomation, [fxKey(lim.id, "gain")]: [{ at: 1, v: 0 }, { at: 4, v: 9 }] };
      }
      // ?sends=1: sends pre en post naar twee aux-sporen (galm en delay helemaal nat), een send
      // met een lijn, een aux die naar een andere aux stuurt, een aux in een groep, en een
      // spoor met eigen geluid dat ook een send ontvangt.
      if (params.get("sends") === "1") {
        const [gtr, voc, drm] = song.tracks!;
        const verb = { id: "verb", name: "Reverb", channel: 0, armed: false, volumeDb: -2, pan: -0.1, group: "bus", inserts: [auxEffect("reverb", "fx-verb")] };
        verb.inserts[0].params.size = 1.4;
        const dly = { id: "dly", name: "Delay", channel: 0, armed: false, volumeDb: -5, pan: 0.4, inserts: [auxEffect("delay", "fx-dly")], sends: [{ id: "s-dv", to: "verb", db: -8 }] };
        const ld = { id: "ld", name: "Lead", channel: 0, armed: false, volumeDb: -6, pan: -0.3 };
        gtr.sends = [{ id: "s-gv", to: "verb", db: -4, pan: -0.5 }];
        gtr.automation = { [sendKey("s-gv")]: [{ at: 1, v: -20 }, { at: 3, v: 0 }] };
        voc.volumeDb = -10;
        voc.sends = [{ id: "s-vv", to: "verb", db: -6, pre: true }, { id: "s-vl", to: "ld", db: -3, pan: 0.7 }, { id: "s-uit", to: "dly", off: true }];
        drm.sends = [{ id: "s-dd", to: "dly", db: -10, pan: 0.2 }];
        song.tracks!.push(verb, dly, ld);
        song.regions!.ld = [{ id: "r4", takeId: "parity-t1", start: 1, offset: 0.5, length: 2, fadeIn: 0.05, fadeOut: 0.1 }];
      }
      // ?sc=1: sidechain. De gitaar (mono, in een groep) duikt op de drums (post fader); de zang
      // duikt op een stille aux (fader dicht, pre fader) waar de drums naar sturen; een tweede
      // sleutel op de gitaar van zijn eigen groep is een kring en telt niet (hij luistert dan
      // naar zichzelf).
      if (params.get("sc") === "1") {
        const [gtr, voc, drm] = song.tracks!;
        const comp = (from: string, pre: boolean, p: Record<string, number> = {}) => {
          const e = newEffect("comp");
          Object.assign(e.params, { threshold: -30, ratio: 8, attack: 2, release: 150, makeup: 3, ...p });
          e.sidechain = { from, ...(pre ? { pre: true } : {}) };
          return e;
        };
        gtr.inserts = [comp("drm", false), comp("bus", false, { threshold: -12, ratio: 3 })];
        gtr.automation = { [fxKey(gtr.inserts[0].id, "threshold")]: [{ at: 1, v: -20 }, { at: 3, v: -40 }] };
        voc.inserts = [oldEq(), comp("key", true, { threshold: -40, ratio: 12, release: 80 })];
        drm.sends = [{ id: "s-dk", to: "key", db: 0 }];
        song.tracks!.push({ id: "key", name: "Key", channel: 0, armed: false, volumeDb: -100, pan: 0 });
      }
      // ?voice=1: de stemeffecten (gate, de-esser, ruisonderdrukking) op een mono spoor in een groep
      // en een stereo spoor, met een lijn op een parameter en een geleerd ruisprofiel.
      if (params.get("voice") === "1") {
        const [gtr, voc] = song.tracks!;
        const fx = (type: Parameters<typeof newEffect>[0], p: Record<string, number>) => {
          const e = newEffect(type);
          e.params = { ...e.params, ...p };
          return e;
        };
        const des = fx("deesser", { freq: 600, threshold: -30, range: 10 });
        gtr.inserts = [fx("gate", { threshold: -14, range: 30, ratio: 8, attack: 1, release: 80 }), des];
        gtr.automation = { [fxKey(des.id, "threshold")]: [{ at: 1, v: -40 }, { at: 3, v: -10 }] };
        const dn = fx("denoise", { reduce: 18 });
        dn.profile = learnProfile([t2.getChannelData(0).subarray(0, SR / 2), t2.getChannelData(1).subarray(0, SR / 2)])!;
        voc.inserts = [dn, fx("gate", { threshold: -20, range: 40, ratio: 20, attack: 0.5, release: 200 })];
        song.mix!.masterInserts = [fx("deesser", { freq: 2500, threshold: -40, range: 6 })];
      }
      // ?tune=1: toonhoogtecorrectie (tune.rs en tuneFx.ts) op een spoor in C majeur, snel, en op de master chromatisch
      // met een lijn op de sterkte.
      if (params.get("tune") === "1") {
        const [gtr, voc] = song.tracks!;
        const fx = (type: Parameters<typeof newEffect>[0], p: Record<string, number>) => {
          const e = newEffect(type);
          e.params = { ...e.params, ...p };
          return e;
        };
        gtr.inserts = [fx("tune", { key: 0, scale: 1, speed: 0, amount: 100 })];
        const mt = fx("tune", { speed: 40, amount: 60 });
        voc.inserts = [fx("tune", { key: 9, scale: 2, speed: 80, amount: 80 })];
        song.mix!.masterInserts = [mt];
        song.mix!.masterAutomation = { [fxKey(mt.id, "amount")]: [{ at: 1, v: 0 }, { at: 3, v: 100 }] };
      }
      // ?modfx=1: chorus, flanger en phaser (modfx.rs en modFx.ts): chorus op het eerste spoor met een lijn op de diepte,
      // flanger met negatieve terugkoppeling op het tweede (mono, wordt stereo), phaser met zes trappen op de master met een
      // lijn op de frequentie.
      if (params.get("modfx") === "1") {
        const [gtr, voc] = song.tracks!;
        const fx = (type: Parameters<typeof newEffect>[0], p: Record<string, number>) => {
          const e = newEffect(type);
          e.params = { ...e.params, ...p };
          return e;
        };
        const ch = fx("chorus", { rate: 1.3, depth: 4, delay: 12, mix: 60 });
        gtr.inserts = [ch];
        gtr.automation = { [fxKey(ch.id, "depth")]: [{ at: 1, v: 1 }, { at: 3, v: 8 }] };
        voc.inserts = [fx("flanger", { rate: 0.6, depth: 3, delay: 0.8, feedback: -70, mix: 50 })];
        const ph = fx("phaser", { rate: 0.9, depth: 80, freq: 700, feedback: 60, stages: 6, mix: 50 });
        song.mix!.masterInserts = [ph];
        song.mix!.masterAutomation = { [fxKey(ph.id, "freq")]: [{ at: 1, v: 300 }, { at: 3, v: 2000 }] };
      }
      // ?sat=1: saturatie (satfx.rs en satFx.ts): tape met een lijn op de drive op het eerste spoor, buis met tone en half
      // droog op het tweede (mono, wordt stereo), harde clip op de master.
      if (params.get("sat") === "1") {
        const [gtr, voc] = song.tracks!;
        const fx = (type: Parameters<typeof newEffect>[0], p: Record<string, number>) => {
          const e = newEffect(type);
          e.params = { ...e.params, ...p };
          return e;
        };
        const tape = fx("saturate", { mode: 0, drive: 18, output: -6 });
        gtr.inserts = [tape];
        gtr.automation = { [fxKey(tape.id, "drive")]: [{ at: 1, v: 3 }, { at: 3, v: 30 }] };
        voc.inserts = [fx("saturate", { mode: 1, drive: 20, tone: 6000, output: -8, mix: 60 })];
        song.mix!.masterInserts = [fx("saturate", { mode: 2, drive: 6, output: -3 })];
      }
      // ?amp=1: gitaarversterker (ampfx.rs en ampFx.ts): high gain met de 4x12 en lijnen op gain en treble op het eerste
      // spoor, crunch met de 2x12 en half droog op het tweede (mono, wordt stereo), clean zonder kast op de master.
      if (params.get("amp") === "1") {
        const [gtr, voc] = song.tracks!;
        const fx = (type: Parameters<typeof newEffect>[0], p: Record<string, number>) => {
          const e = newEffect(type);
          e.params = { ...e.params, ...p };
          return e;
        };
        const lead = fx("amp", { model: 2, gain: 7, bass: 6, mid: 3.5, treble: 6, presence: 7, master: -10, cab: 3 });
        gtr.inserts = [lead];
        gtr.automation = {
          [fxKey(lead.id, "gain")]: [{ at: 1, v: 2 }, { at: 3, v: 9 }],
          [fxKey(lead.id, "treble")]: [{ at: 1, v: 8 }, { at: 3, v: 1 }],
        };
        voc.inserts = [fx("amp", { model: 1, gain: 5, mid: 7, cab: 2, master: -4, mix: 50 })];
        song.mix!.masterInserts = [fx("amp", { model: 0, gain: 3, bass: 4, treble: 6.5, cab: 0, master: -2 })];
      }
      // ?mb=1: multiband (mbfx.rs en mbFx.ts): drie banden met een lijn op wissel 1 en op de drempel van band 2 op het eerste
      // spoor, vier banden met solo, bypass en half droog op het tweede (mono, wordt stereo), vier banden op de master.
      if (params.get("mb") === "1") {
        const [gtr, voc] = song.tracks!;
        const fx = (type: Parameters<typeof newEffect>[0], p: Record<string, number>) => {
          const e = newEffect(type);
          e.params = { ...e.params, ...p };
          return e;
        };
        const mb = fx("multiband", { bands: 3, x1: 200, x2: 3000, b1thr: -30, b1ratio: 4, b2thr: -28, b2ratio: 3, b2gain: 3, b3thr: -35, b3ratio: 6, b3att: 0.5, output: 2 });
        gtr.inserts = [mb];
        gtr.automation = {
          [fxKey(mb.id, "x1")]: [{ at: 1, v: 100 }, { at: 3, v: 900 }],
          [fxKey(mb.id, "b2thr")]: [{ at: 1, v: -10 }, { at: 3, v: -40 }],
        };
        voc.inserts = [fx("multiband", { bands: 4, x1: 150, x2: 1200, x3: 6000, b2solo: 1, b3solo: 1, b3byp: 1, b2thr: -40, b2ratio: 8, mix: 50 })];
        song.mix!.masterInserts = [fx("multiband", { bands: 4, x1: 90, x2: 900, x3: 7000, b1thr: -24, b4thr: -30, b4ratio: 3, b4gain: -2, output: 1 })];
      }
      // ?trem=1: tremolo en auto filter (modfx.rs en modFx.ts): tremolo met driehoek en autopan op het eerste spoor met een
      // lijn op de snelheid, hoogdoorlaat met spreiding op het tweede (mono, wordt stereo), banddoorlaat op de master met
      // een lijn op de frequentie.
      if (params.get("trem") === "1") {
        const [gtr, voc] = song.tracks!;
        const fx = (type: Parameters<typeof newEffect>[0], p: Record<string, number>) => {
          const e = newEffect(type);
          e.params = { ...e.params, ...p };
          return e;
        };
        const tr = fx("tremolo", { rate: 5, depth: 80, shape: 1, spread: 180 });
        gtr.inserts = [tr];
        gtr.automation = { [fxKey(tr.id, "rate")]: [{ at: 1, v: 2 }, { at: 3, v: 12 }] };
        voc.inserts = [fx("autofilter", { type: 1, freq: 600, depth: 1.5, rate: 0.7, q: 3, spread: 90, mix: 80 })];
        const af = fx("autofilter", { type: 2, freq: 1200, depth: 1, rate: 0.3, q: 1.5, mix: 50 });
        song.mix!.masterInserts = [af];
        song.mix!.masterAutomation = { [fxKey(af.id, "freq")]: [{ at: 1, v: 400 }, { at: 3, v: 4000 }] };
      }
      // ?mod=1: modulatoren (modulators.ts): een LFO op pan en een envelope op volume van het eerste spoor, een LFO op de
      // frequentie van een EQ op het tweede (bovenop een lijn), en een LFO op het volume van de master.
      if (params.get("mod") === "1") {
        const [gtr, voc] = song.tracks!;
        gtr.mods = [
          { id: "m1", target: "pan", kind: "lfo", rate: 0.5, depth: 0.7, shape: "sine" },
          { id: "m2", target: "volume", kind: "env", rate: 0.25, depth: -9, attack: 15, release: 250 },
        ];
        const eq = oldEq({ mid: 9, midFreq: 900 });
        voc.inserts = [eq];
        voc.automation = { [fxKey(eq.id, "midFreq")]: [{ at: 0, v: 600 }, { at: 4, v: 2400 }] };
        voc.mods = [{ id: "m3", target: fxKey(eq.id, "midFreq"), kind: "lfo", rate: 1, depth: 400, shape: "triangle", phase: 0.1 }];
        song.mix!.masterMods = [{ id: "m4", target: "volume", kind: "lfo", rate: 2, depth: 3, shape: "saw" }];
      }
      // ?vca=1: een VCA (docs/vca.md) over de eerste twee sporen, met een lijn die een sprong heeft; het eerste spoor heeft
      // ook een eigen lijn, het tweede alleen zijn fader. Motor en export vouwen hem met withVcas in de leden.
      if (params.get("vca") === "1") {
        const [gtr, voc] = song.tracks!;
        gtr.vca = voc.vca = "vca1";
        gtr.automation = { ...(gtr.automation ?? {}), volume: [{ at: 1, v: -2 }, { at: 3, v: -8 }] };
        voc.volumeDb = -1;
        song.tracks!.push({ id: "vca1", name: "VCA", channel: 0, armed: false, kind: "vca", volumeDb: -4, automation: { volume: [{ at: 0.5, v: 0 }, { at: 2.5, v: -12 }, { at: 2.5, v: -3 }] } });
      }
      // ?midi=1: twee MIDI-sporen met het eigen instrument (alleen in de motor). De
      // export van de browser laat ze niet horen; scripts/parity.mjs rekent ze er met een
      // eigen, losse rekensom bij (midiRef) en vergelijkt dan.
      let midiRef: unknown = null;
      if (params.get("midi") === "1") {
        const keys: MidiClip = { id: "mc1", start: 0.5, bars: 3, offset: 0.5, notes: [
          { id: "a", pitch: 60, start: 0, length: 3, vel: 100 }, // begint voor het venster: klinkt niet
          { id: "b", pitch: 64, start: 2, length: 1.5, vel: 90 },
          { id: "c", pitch: 67, start: 2.5, length: 2, vel: 127 },
          { id: "d", pitch: 72, start: 6.25, length: 0.5, vel: 40 },
          { id: "e", pitch: 71, start: 12, length: 4, vel: 70 }, // loopt over het eind: ingekort
        ] };
        const bass: MidiClip = { id: "mc2", start: 2, bars: 2, notes: [
          { id: "f", pitch: 36, start: 0, length: 1, vel: 110 },
          { id: "g", pitch: 43, start: 1.5, length: 0.5, vel: 100 },
          { id: "h", pitch: 36, start: 4, length: 3.75, vel: 120 },
        ] };
        const pad: MidiClip = { id: "mc3", start: 1, bars: 2, notes: [55, 59, 62].map((p, i) => ({ id: `p${i}`, pitch: p, start: 0, length: 6, vel: 80 })) };
        song.tracks!.push(
          { id: "syn", name: "Keys", channel: 0, armed: false, instrument: { type: "synth", preset: "keys" }, volumeDb: -4, pan: -0.5 },
          { id: "bas", name: "Bass", channel: 0, armed: false, instrument: { type: "synth", preset: "bass" }, volumeDb: 2, pan: 0.1 },
          { id: "pad", name: "Pad", channel: 0, armed: false, instrument: { type: "synth", preset: "pad" }, pan: 0.7 },
        );
        // Een MIDI-blok op het drumspoor: de kit speelt het via de GM-map (export en stem, dezelfde code).
        const groove: MidiClip = { id: "mcd", start: 4, bars: 1, notes: [36, 38, 42, 44, 49, 81].map((p, i) => ({ id: `g${i}`, pitch: p, start: i * 0.5, length: 0.25, vel: 60 + i * 10 })) };
        song.midiClips = { syn: [keys], bas: [bass], pad: [pad], drm: [groove] };
        // Een patroonblok op een spoor met de eigen synth: de slagen als GM-noten naar het instrument in de motor.
        const gk = defaultKit("Beat");
        song.tracks!.push({ id: "gmk", name: "GM", channel: 0, armed: false, instrument: { type: "synth", preset: "pluck" }, drums: gk, volumeDb: -6, pan: -0.3 });
        song.drumClips = { ...song.drumClips, gmk: [{ id: "c2", patternId: gk.patterns[0].id, start: 1, bars: 2 }] };
        midiRef = {
          bpm: song.bpm,
          masterDb: song.mix!.masterDb,
          tracks: [
            ...song.tracks!.filter((t) => ["syn", "bas", "pad"].includes(t.id)).map((t) => ({ volumeDb: t.volumeDb ?? 0, pan: t.pan ?? 0, preset: t.instrument?.type === "synth" ? t.instrument.preset : "keys", clips: song.midiClips![t.id] })),
            { volumeDb: -6, pan: -0.3, preset: "pluck", clips: [], timed: drumNotes(gk, song.drumClips.gmk, timeMap(song)) },
          ],
        };
      }
      // ?tempo=1: tempo- en maatsoortwisselingen. Een sprong midden in maat 2, een ramp naar maat 3,
      // 3/4 vanaf maat 2 en 7/8 vanaf maat 4; regions en drums over de wissels heen, automation en
      // een MIDI-spoor (de noten in seconden komen uit de kaart, het instrument rekent parity.mjs los).
      if (params.get("tempo") === "1") {
        song.tempos = [{ bar: 1.5, bpm: 90 }, { bar: 3, bpm: 140, ramp: true }];
        song.meters = [{ bar: 2, num: 3, den: 4 }, { bar: 4, num: 7, den: 8 }];
        const [gtr, voc] = song.tracks!;
        gtr.automation = { volume: [{ at: 0.5, v: -3 }, { at: 2.5, v: -20 }, { at: 3.5, v: 1 }], pan: [{ at: 1, v: -1 }, { at: 4, v: 0.8 }] };
        voc.automation = { volume: [{ at: 2.2, v: 0 }, { at: 5, v: -12 }] };
        // Geen master-automation: de losse rekensom van het instrument in parity.mjs kent die niet.
        const lead: MidiClip = { id: "mt", start: 1, bars: 3, notes: [
          { id: "a", pitch: 62, start: 0, length: 1, vel: 100 },
          { id: "b", pitch: 65, start: 2.5, length: 2, vel: 90 }, // over de sprong naar 90
          { id: "c", pitch: 69, start: 6, length: 3, vel: 110 }, // in de ramp; loopt over het eind van het blok
        ] };
        song.tracks!.push({ id: "tsy", name: "Lead", channel: 0, armed: false, instrument: { type: "synth", preset: "pluck" }, volumeDb: -3, pan: -0.2 });
        song.midiClips = { tsy: [lead] };
        const map = timeMap(song);
        midiRef = {
          bpm: song.bpm,
          masterDb: song.mix!.masterDb,
          tracks: [{ volumeDb: -3, pan: -0.2, preset: "pluck", clips: [], timed: notesInSeconds([lead], map) }],
        };
      }
      // ?stretch=1: elastische regions (docs/stretch.md) over een tempowissel en een ramp heen, een
      // getransponeerde (+3,25 halve toon), een ritmische (knippen op aanslagen) en een die alleen
      // getransponeerd is (-5). Rekent alleen de motor.
      if (params.get("stretch") === "1") {
        song.tempos = [{ bar: 1.5, bpm: 96 }, { bar: 3.5, bpm: 132, ramp: true }];
        song.regions!.gtr = [
          { id: "r1", takeId: "parity-t1", start: 0.5, offset: 0.25, length: 2, fadeIn: 0.1, fadeOut: 0.2, gainDb: -2, elastic: { bpm: 104 } },
          { id: "r1b", takeId: "parity-t1", start: 3.5, offset: 2.5, length: 2, fadeIn: 0.05, fadeOut: 0.2, elastic: { bpm: 140, mode: "rhythmic" } },
        ];
        song.regions!.voc = [
          { id: "r2", takeId: "parity-t2", start: 2, offset: 0, length: 2.5, fadeIn: 0, fadeOut: 0.5, elastic: { bpm: 150 }, pitch: 3.25 },
          { id: "r2b", takeId: "parity-t2", start: 4.5, offset: 3, length: 1.5, fadeIn: 0.05, fadeOut: 0.3, pitch: -5 },
        ];
      }
      // ?warp=1: warp-markers binnen een region (audio kwantiseren, docs/quantize.md). Gekwantiseerd
      // met vaste aanslagen: polyfoon met swing, ritmisch, en twee regions gekoppeld (zelfde verschuiving),
      // over een tempowissel en een ramp. Rekent alleen de motor.
      if (params.get("warp") === "1") {
        song.tempos = [{ bar: 2, bpm: 100 }, { bar: 4, bpm: 128, ramp: true }];
        const rt = regionTime(song, takes);
        const g1 = { id: "w1", takeId: "parity-t1", start: 0.25, offset: 0.1, length: 3, fadeIn: 0.05, fadeOut: 0.2 };
        const g2 = { id: "w2", takeId: "parity-t1", start: 3.5, offset: 1, length: 2.5, fadeIn: 0.02, fadeOut: 0.3, elastic: { bpm: 120, mode: "rhythmic" as const } };
        const v1 = { id: "w3", takeId: "parity-t2", start: 1, offset: 0, length: 3.5, fadeIn: 0, fadeOut: 0.4, pitch: 2 };
        const v2 = { id: "w4", takeId: "parity-t2", start: 1, offset: 0, length: 3.5, fadeIn: 0, fadeOut: 0.4 };
        const a = quantize([{ region: g1, onsets: [0.33, 0.61, 1.07, 1.52, 2.2, 2.71] }], rt, { grid: 0.5, strength: 80, swing: 40, window: 100 }, false).get("w1")!;
        const b = quantize([{ region: g2, onsets: [1.3, 1.78, 2.4, 3.1] }], rt, { grid: 0.25, strength: 100, swing: 0, window: 100 }, false).get("w2")!;
        const linked = quantize([{ region: v1, onsets: [0.4, 1.15, 2.05] }, { region: v2, onsets: [0.41, 1.6, 2.9] }], rt, { grid: 1, strength: 100, swing: 0, window: 100 }, true);
        song.regions!.gtr = [a, b];
        song.regions!.voc = [linked.get("w3")!];
        song.tracks!.push({ id: "room", name: "Room", channel: 1, armed: false, volumeDb: -4, pan: -0.3 });
        song.regions!.room = [linked.get("w4")!];
      }
      // ?session=1: Session View (sessionView.ts): clips in vakken en starts op de maat, door bakeLaunches tot tijdlijn
      // gemaakt, precies zoals de studio ze tijdens het spelen aan de motor geeft: een region in een lus op de gitaar,
      // wisselen naar een tweede clip (follow action, legato, repeat), de zang gestopt, de drums gestopt en weer terug naar hun tijdlijn.
      if (params.get("session") === "1") {
        const rt = regionTime(song, takes);
        song.session = {
          scenes: [{ id: "s1", name: "1" }, { id: "s2", name: "2" }],
          slots: {
            gtr: {
              // Na 1 maat gaat Loop vanzelf naar Two (follow action); Two neemt de plek over (legato).
              s1: { ...clipFromRegion("k1", "Loop", { id: "x1", takeId: "parity-t1", start: 0, offset: 0.5, length: 1.6, fadeIn: 0.02, fadeOut: 0.05 }, rt), follow: { a: "next", b: "none", chance: 100, bars: 1 } },
              s2: { ...clipFromRegion("k2", "Two", { id: "x2", takeId: "parity-t1", start: 0, offset: 2, length: 0.7, fadeIn: 0, fadeOut: 0.1, gainDb: -4 }, rt), legato: true },
            },
          },
        };
        let n = 0;
        const launches = [
          { track: "gtr", scene: "s1", at: 1 },
          { track: "drm", scene: null, at: 2 },
          { track: "voc", scene: null, at: 3 },
          // Repeat: elke halve maat opnieuw.
          { track: "gtr", scene: "s2", at: 4, every: 0.5 },
          { track: "drm", scene: "arrangement", at: 4 },
        ];
        Object.assign(song, bakeLaunches(song, launches, 6, rt, timeMap(song), () => `sv${n++}`));
      }
      // ?padsmp=1: samples op pads (docs/sampler.md, stap 2): de kick als sample van de mono take met decay, de snare
      // als de stereo take een terts hoger, open en dicht hi-hat in choke-groep 1 (en een clap ook, die kapt ze af).
      if (params.get("padsmp") === "1") {
        const drm = song.tracks!.find((t) => t.id === "drm")!;
        drm.drums = {
          ...drm.drums!,
          pads: drm.drums!.pads.map((p) =>
            p.sound === "kick" ? { ...p, sample: { take: "parity-t1" }, decay: 300 }
            : p.sound === "snare" ? { ...p, sample: { take: "parity-t2" }, tune: 4, decay: 150 }
            : p.sound === "hatOpen" || p.sound === "hatClosed" || p.sound === "clap" ? { ...p, choke: 1 }
            : p,
          ),
        };
      }
      // ?sampler=1: drie samplers (docs/sampler.md): classic met lus, ADSR en filter op de mono take, one-shot op een
      // stuk van de stereo take, en slice met vier stukjes. Ze klinken alleen in de motor; parity.mjs rekent ze los na.
      let samplerRef: unknown = null;
      if (params.get("sampler") === "1") {
        const n = (id: string, pitch: number, start: number, length: number, vel = 110) => ({ id, pitch, start, length, vel });
        song.tracks!.push(
          { id: "sm1", name: "Classic", channel: 0, armed: false, volumeDb: -2, pan: -0.3, instrument: { type: "sampler", take: "parity-t1", mode: "classic", root: 57, loop: { on: true, start: 0.5, end: 0.9 }, adsr: { a: 10, d: 150, s: 0.6, r: 200 }, filter: { cutoff: 2000, res: 0.3 }, gain: -3 } },
          { id: "sm2", name: "One-shot", channel: 0, armed: false, pan: 0.4, instrument: { type: "sampler", take: "parity-t2", mode: "oneshot", start: 0.2, end: 1.0 } },
          { id: "sm3", name: "Slices", channel: 0, armed: false, volumeDb: -4, instrument: { type: "sampler", take: "parity-t1", mode: "slice", slices: [0, 0.3, 0.7, 1.2] } },
          // Zones: zacht en hard op de mono take onder noot 60 (de harde laag vanaf 0,1 s), de stereo take erboven met lus.
          { id: "sm4", name: "Zones", channel: 0, armed: false, volumeDb: -3, pan: 0.2, instrument: { type: "sampler", take: "parity-t1", mode: "classic", root: 57, hi: 59, vhi: 80, adsr: { a: 5, d: 100, s: 0.7, r: 150 }, filter: { cutoff: 5000, res: 0.1 }, zones: [
            { take: "parity-t1", root: 57, lo: 0, hi: 59, vlo: 81, vhi: 127, start: 0.1, gain: 2 },
            { take: "parity-t2", root: 64, lo: 60, hi: 127, vlo: 0, vhi: 127, loop: { on: true, start: 0.3, end: 0.7 }, gain: -4 },
          ] } },
          // Overvloeien (24 breed rond 70,5) en round robin: de zachte laag wisselt tussen twee takes, de harde staat alleen.
          { id: "sm5", name: "Round robin", channel: 0, armed: false, volumeDb: -4, pan: -0.2, instrument: { type: "sampler", take: "parity-t1", mode: "oneshot", root: 60, vhi: 70, end: 0.6, velFade: 24, roundRobin: true, zones: [
            { take: "parity-t2", root: 60, lo: 0, hi: 127, vlo: 0, vhi: 70, end: 0.6 },
            { take: "parity-t1", root: 60, lo: 0, hi: 127, vlo: 71, vhi: 127, start: 0.2, end: 0.8, gain: -3 },
          ] } },
        );
        song.midiClips = {
          ...song.midiClips,
          sm1: [{ id: "s1", start: 0, bars: 3, notes: [n("a", 57, 0, 3), n("b", 64, 2, 1.5, 90), n("c", 69, 4.5, 6, 127)] }],
          sm2: [{ id: "s2", start: 1, bars: 2, notes: [n("d", 60, 0, 0.25), n("e", 72, 3, 0.1, 70)] }],
          sm3: [{ id: "s3", start: 0.5, bars: 2, notes: [n("f", 36, 0, 1), n("g", 38, 1, 1), n("h", 37, 2.5, 0.5), n("i", 39, 4, 1), n("j", 40, 5, 1)] }],
          sm4: [{ id: "s4", start: 0, bars: 3, notes: [n("k", 55, 0, 1, 60), n("l", 55, 1.5, 1, 120), n("m", 67, 2, 4, 100), n("o", 59, 3, 1.5, 81), n("q", 60, 6, 2, 80)] }],
          sm5: [{ id: "s5", start: 0, bars: 3, notes: [n("r", 50, 0, 0.5, 65), n("s", 50, 1, 0.5, 75), n("t", 50, 2, 0.5, 40), n("u", 50, 3, 0.5, 100), n("v", 52, 3.5, 0.5, 70), n("w", 50, 5, 0.5, 60)] }],
        };
        const map = timeMap(song);
        samplerRef = {
          masterDb: song.mix!.masterDb,
          tracks: song.tracks!.filter((t) => t.instrument?.type === "sampler").map((t) => ({ volumeDb: t.volumeDb ?? 0, pan: t.pan ?? 0, spec: samplerSpec(t.instrument as SamplerInstrument), notes: trackNotes(song, t, map) })),
        };
      }
      // ?layers=1: instrumentlagen (docs/layers.md): een spoor op -3 dB met de eigen synth (keys, tot B3, -2 dB, links)
      // als eerste laag, een sampler (vanaf C4 en aanslag 50, -3 dB, rechts) als tweede en een gedempte derde. In de motor
      // zijn het sub-sporen in de ingang van het spoor; parity.mjs rekent de lagen los na als losse sporen (faders opgeteld).
      if (params.get("layers") === "1") {
        const n = (id: string, pitch: number, start: number, length: number, vel = 100) => ({ id, pitch, start, length, vel });
        const smp: SamplerInstrument = { type: "sampler", take: "parity-t1", mode: "classic", root: 60, adsr: { a: 5, d: 120, s: 0.7, r: 150 } };
        song.tracks!.push({
          id: "lay", name: "Layers", channel: 0, armed: false, volumeDb: -3,
          instrument: { type: "synth", preset: "keys" }, layerMain: { hi: 59, db: -2, pan: -0.4 },
          layers: [{ id: "smp", inst: smp, lo: 60, vlo: 50, db: -3, pan: 0.3 }, { id: "off", inst: { type: "synth", preset: "pluck" }, mute: true }],
        });
        song.midiClips = { ...song.midiClips, lay: [{ id: "lc", start: 0, bars: 3, notes: [n("a", 48, 0, 2), n("b", 64, 1, 1.5, 90), n("c", 67, 3, 1, 40), n("d", 55, 4, 2, 70), n("e", 72, 6, 2, 120), n("f", 59, 8, 1, 127)] }] };
        const map = timeMap(song);
        const lay = song.tracks!.find((t) => t.id === "lay")!;
        const notes = trackNotes(song, lay, map);
        midiRef = { bpm: song.bpm, masterDb: song.mix!.masterDb, tracks: [{ volumeDb: -5, pan: -0.4, preset: "keys", clips: [], timed: notes.filter((x) => x.pitch <= 59) }] };
        samplerRef = { masterDb: song.mix!.masterDb, tracks: [{ volumeDb: -6, pan: 0.3, spec: samplerSpec(smp), notes: notes.filter((x) => x.pitch >= 60 && x.vel >= 50) }] };
      }
      // ?eq=1: de EQ met acht banden (eq.ts): elk type, cuts van 12 tot 48 dB, een notch, de uitgang, lijnen op
      // frequentie en gain, op een mono en een stereo spoor en de master.
      if (params.get("eq") === "1") {
        const [, voc, drm] = song.tracks!;
        const eq8 = (p: Record<string, number>) => {
          const e = newEffect("eq");
          Object.assign(e.params, p);
          return e;
        };
        const ve = eq8({
          b1on: 1, b1type: 3, b1freq: 90, b1q: 0.9, b1slope: 48,
          b2type: 1, b2freq: 150, b2gain: 3,
          b3freq: 400, b3gain: -4, b3q: 2,
          b4type: 5, b4freq: 1000, b4q: 8,
          b5freq: 2500, b5gain: 5, b5q: 0.7,
          b6type: 2, b6freq: 7000, b6gain: -2,
          b7type: 4, b7freq: 12000, b7slope: 24,
          out: -2,
        });
        voc.inserts = [ve];
        voc.automation = { [fxKey(ve.id, "b5freq")]: [{ at: 0.5, v: 800 }, { at: 4, v: 5000 }], [fxKey(ve.id, "b2gain")]: [{ at: 1, v: -6 }, { at: 3, v: 8 }] };
        const de = eq8({ b1on: 1, b1type: 3, b1freq: 60, b1q: 2, b1slope: 12, b3gain: 6, b3q: 4, b7gain: 3, b8on: 1, b8slope: 36, b8freq: 9000 });
        drm.inserts = [de];
        drm.automation = { [fxKey(de.id, "b3freq")]: [{ at: 0, v: 200 }, { at: 5, v: 3000 }] };
        song.mix!.masterInserts = [eq8({ b8on: 1, b8freq: 15000, b8slope: 48, b4gain: -3, b4q: 0.5, out: 1.5 })];
        song.mix!.masterAutomation = { [fxKey(song.mix!.masterInserts[0].id, "b4gain")]: [{ at: 2, v: -3 }, { at: 5, v: 4 }] };
      }
      ["C", "Am", "F", "G"].forEach((c, i) => (song.sections[0].bars[i].chord = c));
      // Het drumspoor is er een van voor 0.55.0 (`kind: "drums"`); openen zet het om, zoals in de studio.
      if (params.get("raw") !== "1") adoptDrumKind(song);
      upgradeEqSong(song);
      // ?only=<spoor> rekent één spoor (of __chords) uit, om een verschil te vinden.
      const only = new URLSearchParams(location.search).get("only");
      const audible = (id: string) => id !== "__click" && (!only || id === only);

      // Zoals de browser het laat horen.
      const mix = await renderMix({ song, takes, from: 0, to: 6, sampleRate: SR, bits: 24, chords: false, click: false, accent: false, audible, tail: 2 });

      // Wat de motor krijgt.
      const stems: Record<string, Stem | null> = {};
      const samples: { id: string; channels: string[] }[] = [];
      for (const id of stemsNeeded(song, new Set(), engineFx)) {
        const buf = await renderStem(song, takes, id, SR, 2, [], engineFx);
        const t = trimStem(buf.getChannelData(0), buf.getChannelData(1), SR, `stem-${id}`, stemIsStereo(song, id));
        stems[id] = t?.stem ?? null;
        if (t) samples.push({ id: t.stem.sampleId, channels: t.channels.map(b64) });
      }
      for (const [id, src] of [["parity-t1", t1], ["parity-t2", t2]] as const) {
        samples.push({ id, channels: Array.from({ length: src.numberOfChannels }, (_, c) => b64(src.getChannelData(c))) });
      }
      const spec = buildSpec({ song, takes, audible, stems, fx: engineFx });
      (window as unknown as { __parity: unknown }).__parity = {
        sampleRate: SR,
        frames: mix.length,
        mix: [b64(mix.getChannelData(0)), b64(mix.getChannelData(1))],
        spec,
        samples,
        midiRef,
        samplerRef,
      };
      setState("klaar");
    })().catch((e) => setState(`fout: ${e instanceof Error ? e.message : String(e)}`));
  }, []);
  return <pre id="parity">{state}</pre>;
}
