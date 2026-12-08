// De ingebouwde effecten van de inserts: EQ, compressor, reverb, delay en een
// limiter. Elk effect wordt gebouwd uit Web Audio-bouwstenen, in een gewone of
// een offline context, zodat afspelen en exporteren hetzelfde klinken. Een
// schuif verzetten past de bestaande knopen aan; alleen een ander effect of
// een andere volgorde bouwt de keten opnieuw.

import { hasKeyComp, KEY_COMP } from "./keyComp";
import { isVoice, VOICE_NODES } from "./voiceFx";
import type { AbStore } from "./abCompare";
import { eqParamSpecs, eqShape, eqStages } from "./eq";
import { mbParamSpecs } from "./mbFx";
import { ampParamSpecs } from "./ampFx";

export type EffectType = "eq" | "comp" | "reverb" | "delay" | "limiter" | "deesser" | "gate" | "denoise" | "tune" | "chorus" | "flanger" | "phaser" | "tremolo" | "autofilter" | "saturate" | "multiband" | "amp" | "hwinsert" | "plugin";

/** Een plug-in van anderen (CLAP; later VST3 en AU): draait in de app, in een eigen proces. */
export interface PluginRef {
  format: string;
  /** Het bestand of de bundel op de computer waar hij gekozen is. */
  path: string;
  /** De id binnen dat bestand (CLAP: com.maker.naam). */
  id: string;
  name: string;
  vendor: string;
  version?: string;
  /** Kan ARA (docs/ara.md): als eerste insert ziet hij de regions van het spoor. */
  ara?: boolean;
}

export interface Effect {
  id: string;
  type: EffectType;
  bypass?: boolean;
  params: Record<string, number>;
  /** Bij `type: "plugin"`: welke plug-in, en zijn toestand (base64, van de plug-in zelf). */
  plugin?: PluginRef;
  state?: string;
  /** Sidechain (compressor of plug-in): de sleutel komt van een ander spoor (docs/sidechain.md). */
  sidechain?: Sidechain;
  /** Ruisonderdrukking: het ruisprofiel (`BINS` waarden, voiceFx.ts), geleerd uit een stuk stilte. */
  profile?: number[];
  /** A/B: de stand die nu niet klinkt (abCompare.ts). Zonder: alleen A. */
  ab?: AbStore;
  /** ARA (docs/ara.md): de bewerkingen van de plug-in op de regions van het spoor (archief, base64). */
  ara?: { archive?: string };
}

/**
 * Waar de sleutel van een sidechain vandaan komt: spoor `from`, na zijn fader en
 * volumelijn (zonder pan), of met `pre` na zijn inserts en fase. Zoals een send van
 * 0 dB: een gedempt spoor geeft geen sleutel. Wie een stille sleutel wil, gebruikt
 * een aux met de fader dicht en `pre`.
 */
export interface Sidechain {
  from: string;
  pre?: boolean;
}

/** Of een insert een sidechain kan hebben. */
export const takesKey = (e: Pick<Effect, "type">) => e.type === "comp" || e.type === "plugin";

export interface ParamSpec {
  key: string;
  min: number;
  max: number;
  step: number;
  def: number;
  unit: "dB" | "Hz" | "ms" | "%" | ":1" | "s" | "key" | "scale" | "stages" | "satmode" | "lfoshape" | "filtertype" | "°" | "oct" | "Q" | "ch" | "onoff" | "bands" | "ampmodel" | "cab" | "knob";
  /** Niet te automatiseren (de galm wordt dan opnieuw uitgerekend). */
  auto?: false;
}

export const EFFECTS: Record<EffectType, ParamSpec[]> = {
  // Acht banden (eq.ts); het venster tekent de curve (EqEditor.tsx).
  eq: eqParamSpecs(),
  comp: [
    { key: "threshold", min: -60, max: 0, step: 0.5, def: -18, unit: "dB" },
    { key: "ratio", min: 1, max: 20, step: 0.1, def: 4, unit: ":1" },
    { key: "attack", min: 0.5, max: 200, step: 0.5, def: 10, unit: "ms" },
    { key: "release", min: 20, max: 1000, step: 5, def: 200, unit: "ms" },
    { key: "makeup", min: 0, max: 24, step: 0.5, def: 0, unit: "dB" },
  ],
  reverb: [
    { key: "size", min: 0.3, max: 6, step: 0.1, def: 2.2, unit: "s", auto: false },
    { key: "predelay", min: 0, max: 120, step: 1, def: 20, unit: "ms" },
    { key: "tone", min: 1000, max: 14000, step: 100, def: 6000, unit: "Hz", auto: false },
    { key: "mix", min: 0, max: 100, step: 1, def: 25, unit: "%" },
    // Het droge signaal; 0 op een aux (alleen de galm).
    { key: "dry", min: 0, max: 100, step: 1, def: 100, unit: "%" },
  ],
  delay: [
    { key: "time", min: 20, max: 2000, step: 1, def: 375, unit: "ms" },
    { key: "feedback", min: 0, max: 90, step: 1, def: 35, unit: "%" },
    { key: "tone", min: 500, max: 14000, step: 100, def: 4000, unit: "Hz" },
    { key: "mix", min: 0, max: 100, step: 1, def: 25, unit: "%" },
    { key: "dry", min: 0, max: 100, step: 1, def: 100, unit: "%" },
  ],
  limiter: [
    { key: "ceiling", min: -12, max: 0, step: 0.1, def: -1, unit: "dB" },
    { key: "gain", min: 0, max: 18, step: 0.5, def: 0, unit: "dB" },
  ],
  // Voor stem (voiceFx.ts en engine/src/fx/voice.rs).
  deesser: [
    { key: "freq", min: 2000, max: 12000, step: 50, def: 5500, unit: "Hz" },
    { key: "threshold", min: -60, max: 0, step: 0.5, def: -28, unit: "dB" },
    { key: "range", min: 0, max: 24, step: 0.5, def: 8, unit: "dB" },
  ],
  gate: [
    { key: "threshold", min: -80, max: 0, step: 0.5, def: -45, unit: "dB" },
    { key: "range", min: 0, max: 80, step: 1, def: 20, unit: "dB" },
    { key: "ratio", min: 1, max: 20, step: 0.1, def: 3, unit: ":1" },
    { key: "attack", min: 0.1, max: 50, step: 0.1, def: 2, unit: "ms" },
    { key: "release", min: 10, max: 1000, step: 5, def: 120, unit: "ms" },
  ],
  denoise: [{ key: "reduce", min: 0, max: 40, step: 0.5, def: 12, unit: "dB" }],
  // Toonhoogtecorrectie (tuneFx.ts en engine/src/fx/tune.rs, docs/pitchcorrect.md).
  tune: [
    { key: "key", min: 0, max: 11, step: 1, def: 0, unit: "key" },
    { key: "scale", min: 0, max: 2, step: 1, def: 0, unit: "scale" },
    { key: "speed", min: 0, max: 400, step: 1, def: 20, unit: "ms" },
    { key: "amount", min: 0, max: 100, step: 1, def: 100, unit: "%" },
  ],
  // Modulatie (modFx.ts en engine/src/fx/modfx.rs, docs/modfx.md).
  chorus: [
    { key: "rate", min: 0.05, max: 5, step: 0.01, def: 0.8, unit: "Hz" },
    { key: "depth", min: 0, max: 10, step: 0.1, def: 3, unit: "ms" },
    { key: "delay", min: 5, max: 30, step: 0.1, def: 15, unit: "ms" },
    { key: "mix", min: 0, max: 100, step: 1, def: 50, unit: "%" },
  ],
  flanger: [
    { key: "rate", min: 0.05, max: 5, step: 0.01, def: 0.25, unit: "Hz" },
    { key: "depth", min: 0, max: 5, step: 0.05, def: 2, unit: "ms" },
    { key: "delay", min: 0.1, max: 10, step: 0.05, def: 1, unit: "ms" },
    { key: "feedback", min: -95, max: 95, step: 1, def: 50, unit: "%" },
    { key: "mix", min: 0, max: 100, step: 1, def: 50, unit: "%" },
  ],
  phaser: [
    { key: "rate", min: 0.05, max: 5, step: 0.01, def: 0.4, unit: "Hz" },
    { key: "depth", min: 0, max: 100, step: 1, def: 70, unit: "%" },
    { key: "freq", min: 100, max: 4000, step: 10, def: 800, unit: "Hz" },
    { key: "feedback", min: 0, max: 90, step: 1, def: 40, unit: "%" },
    { key: "stages", min: 2, max: 8, step: 2, def: 4, unit: "stages", auto: false },
    { key: "mix", min: 0, max: 100, step: 1, def: 50, unit: "%" },
  ],
  // Saturatie en distortie met 4x oversampling (satFx.ts en engine/src/fx/satfx.rs, docs/saturate.md).
  // Tremolo en een filter met LFO (modFx.ts en engine/src/fx/modfx.rs, docs/modfx.md).
  tremolo: [
    { key: "rate", min: 0.1, max: 20, step: 0.1, def: 4, unit: "Hz" },
    { key: "depth", min: 0, max: 100, step: 1, def: 50, unit: "%" },
    { key: "shape", min: 0, max: 2, step: 1, def: 0, unit: "lfoshape", auto: false },
    { key: "spread", min: 0, max: 180, step: 1, def: 0, unit: "°" },
  ],
  autofilter: [
    { key: "type", min: 0, max: 2, step: 1, def: 0, unit: "filtertype", auto: false },
    { key: "freq", min: 50, max: 15000, step: 10, def: 800, unit: "Hz" },
    { key: "depth", min: 0, max: 4, step: 0.1, def: 2, unit: "oct" },
    { key: "rate", min: 0.05, max: 10, step: 0.05, def: 0.5, unit: "Hz" },
    { key: "q", min: 0.5, max: 10, step: 0.1, def: 2, unit: "Q" },
    { key: "spread", min: 0, max: 180, step: 1, def: 0, unit: "°" },
    { key: "mix", min: 0, max: 100, step: 1, def: 100, unit: "%" },
  ],
  saturate: [
    { key: "mode", min: 0, max: 2, step: 1, def: 0, unit: "satmode", auto: false },
    { key: "drive", min: 0, max: 36, step: 0.5, def: 12, unit: "dB" },
    { key: "tone", min: 1000, max: 20000, step: 100, def: 20000, unit: "Hz" },
    { key: "output", min: -24, max: 12, step: 0.5, def: 0, unit: "dB" },
    { key: "mix", min: 0, max: 100, step: 1, def: 100, unit: "%" },
  ],
  // Multiband-compressor met drie of vier banden (mbFx.ts en engine/src/fx/mbfx.rs, docs/multiband.md); het venster
  // tekent de banden (MultibandEditor.tsx).
  multiband: mbParamSpecs(),
  // Gitaarversterker met kast (ampFx.ts en engine/src/fx/ampfx.rs, docs/amp.md); het venster is AmpEditor.tsx.
  amp: ampParamSpecs(),
  // Hardware-insert (docs/hwinsert.md, engine/src/hwinsert.rs): uitgang en ingang van de kaart (index vanaf 0, bij
  // stereo het eerste kanaal van het paar), sturen en terug in dB, en de gemeten rondgang in ms (Ping).
  hwinsert: [
    { key: "out", min: 0, max: 255, step: 1, def: 2, unit: "ch", auto: false },
    { key: "in", min: 0, max: 255, step: 1, def: 0, unit: "ch", auto: false },
    { key: "stereo", min: 0, max: 1, step: 1, def: 1, unit: "onoff", auto: false },
    { key: "send", min: -24, max: 24, step: 0.5, def: 0, unit: "dB" },
    { key: "ret", min: -24, max: 24, step: 0.5, def: 0, unit: "dB" },
    { key: "latency", min: 0, max: 1000, step: 0.01, def: 0, unit: "ms", auto: false },
  ],
  // Een plug-in heeft zijn eigen knoppen, in zijn eigen venster.
  plugin: [],
};

/** Een insert met een plug-in van anderen. */
export function newPluginEffect(plugin: PluginRef): Effect {
  return { id: crypto.randomUUID(), type: "plugin", params: {}, plugin };
}

/** De naam van een insert zoals de knop hem toont. */
export const effectName = (e: Effect, names: Record<string, string>) => (e.type === "plugin" ? (e.plugin?.name ?? names.plugin ?? "Plugin") : (names[e.type] ?? e.type));

export function newEffect(type: EffectType): Effect {
  return { id: crypto.randomUUID(), type, params: Object.fromEntries(EFFECTS[type].map((p) => [p.key, p.def])) };
}

/**
 * De stemketen (één klik in het insertmenu): gate (zacht, een expander), EQ met het laag
 * eraf, de-esser, compressor en limiter op -1 dB. Voor voice-over en podcast.
 */
export function voiceChain(): Effect[] {
  const fx = (type: EffectType, p: Record<string, number>): Effect => {
    const e = newEffect(type);
    e.params = { ...e.params, ...p };
    return e;
  };
  return [
    fx("gate", { threshold: -50, range: 15, ratio: 2.5, attack: 2, release: 150 }),
    fx("eq", { b1on: 1, b1type: 3, b1freq: 80, b1slope: 24, b2gain: -1, b7gain: 1.5 }),
    fx("deesser", { freq: 6000, threshold: -30, range: 6 }),
    fx("comp", { threshold: -20, ratio: 3, attack: 10, release: 120, makeup: 4 }),
    fx("limiter", { ceiling: -1, gain: 0 }),
  ];
}

/**
 * De stemketen op een spoor zetten dat al effecten heeft: eigen effecten van dezelfde
 * soort (gate, EQ, de-esser, compressor, limiter) gaan eruit, zodat er niets dubbel
 * staat. Ruisonderdrukking blijft vooraan, galm, delay en plug-ins komen erachter.
 */
export function withVoiceChain(list: Effect[]): Effect[] {
  const chain = voiceChain();
  const same = new Set(chain.map((e) => e.type));
  const before = list.filter((e) => e.type === "denoise");
  const after = list.filter((e) => e.type !== "denoise" && !same.has(e.type));
  return [...before, ...chain, ...after];
}

const dbGain = (db: number) => Math.pow(10, db / 20);
const p = (e: Effect, key: string) => e.params[key] ?? EFFECTS[e.type].find((x) => x.key === key)!.def;

/** Een galm van ruis die uitsterft, per kanaal anders, en donkerder naarmate `tone` lager is. */
const impulses = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
function impulse(ctx: BaseAudioContext, size: number, tone: number): AudioBuffer {
  let map = impulses.get(ctx);
  if (!map) impulses.set(ctx, (map = new Map()));
  const key = `${size.toFixed(1)}:${Math.round(tone)}`;
  let buf = map.get(key);
  if (buf) return buf;
  const sr = ctx.sampleRate;
  const n = Math.max(1, Math.round(size * sr));
  buf = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let seed = 0x9e3779b9 ^ (c * 7919);
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
    };
    // Eén-polig laagdoorlaat: hogere tonen sterven sneller uit.
    const a = Math.exp((-2 * Math.PI * tone) / sr);
    let y = 0;
    for (let i = 0; i < n; i++) {
      y = (1 - a) * rnd() + a * y;
      d[i] = y * Math.exp((-6.9 * i) / n) * 3;
    }
  }
  map.set(key, buf);
  return buf;
}

export interface Built {
  input: AudioNode;
  output: AudioNode;
  /**
   * Nieuwe instellingen, zonder de keten opnieuw te bouwen. Parameters in
   * `skip` worden door automation bestuurd en blijven staan.
   */
  update(e: Effect, skip?: ReadonlySet<string>): void;
  /** Waar een parameter in de knopen terechtkomt, voor automation. */
  targets(key: string): Target[];
  /** Een compressor met sidechain: hier gaat de sleutel in (ingang 1 van deze knoop). */
  key?: AudioNode;
}

/** Een AudioParam en hoe de waarde van een parameter erin gaat (zie automation.ts). */
export interface Target {
  param: AudioParam;
  map: (v: number) => number;
  /** Exponentieel: een waarde in dB die een versterking wordt. */
  exp?: boolean;
}

const lin = (param: AudioParam, a = 1, b = 0): Target => ({ param, map: a === 1 && b === 0 ? (v) => v : (v) => a * v + b });
const gainDb = (param: AudioParam): Target => ({ param, map: dbGain, exp: true });

/**
 * Een effect uit een tabel: per parameter de AudioParams waar hij in gaat.
 * Bijwerken zet `map(waarde)`, automation plant dezelfde `map` in.
 */
function bound(input: AudioNode, output: AudioNode, e: Effect, table: Record<string, Target[]>, extra?: (x: Effect, skip: ReadonlySet<string>) => void): Built {
  const update = (x: Effect, skip: ReadonlySet<string> = new Set()) => {
    for (const [key, list] of Object.entries(table)) {
      if (skip.has(key)) continue;
      const v = p(x, key);
      for (const t of list) t.param.value = t.map(v);
    }
    extra?.(x, skip);
  };
  update(e);
  return { input, output, update, targets: (key) => table[key] ?? [] };
}

export function buildEffect(ctx: BaseAudioContext, e: Effect): Built {
  const input = ctx.createGain();
  const output = ctx.createGain();
  if (e.type === "plugin" || e.type === "hwinsert") {
    // Een plug-in van anderen en een hardware-insert klinken alleen in de app (de motor); hier gaat het geluid erlangs.
    input.connect(output);
    return { input, output, update: () => {}, targets: () => [] };
  }
  if (isVoice(e.type)) {
    // Stem- en modulatie-effecten: een worklet (voiceFx.ts, modFx.ts), altijd stereo zoals de motor. Zonder worklet erlangs.
    if (!hasKeyComp(ctx)) {
      input.connect(output);
      return { input, output, update: () => {}, targets: () => [] };
    }
    const node = new AudioWorkletNode(ctx, VOICE_NODES[e.type], {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
      processorOptions: e.type === "denoise" ? { profile: e.profile ?? null } : {},
    });
    input.connect(node).connect(output);
    return bound(input, output, e, Object.fromEntries(EFFECTS[e.type].map((x) => [x.key, [lin(node.parameters.get(x.key)!)]])));
  }
  if (e.type === "eq") {
    // Een biquad per trap (eq.ts), band na band, dan de uitgang. Frequentie en gain zijn te automatiseren; de rest
    // hoort bij de vorm (`eqShape` in chainShape) en bouwt opnieuw. Q per trap wordt bij bijwerken gezet.
    const stages = eqStages(e.params);
    const nodes = stages.map((st) => {
      const f = ctx.createBiquadFilter();
      f.type = st.shape;
      return f;
    });
    const out = ctx.createGain();
    let at: AudioNode = input;
    for (const f of nodes) at = at.connect(f);
    at.connect(out).connect(output);
    const table: Record<string, Target[]> = {};
    stages.forEach((st, i) => {
      (table[`b${st.band}freq`] ??= []).push(lin(nodes[i].frequency));
      if (st.shape !== "highpass" && st.shape !== "lowpass" && st.shape !== "notch") (table[`b${st.band}gain`] ??= []).push(lin(nodes[i].gain));
    });
    return bound(input, output, e, table, (x, skip) => {
      // Q (en de uitgang) uit de trappen van nu; de vorm is gelijk gebleven, anders was er herbouwd.
      eqStages(x.params).forEach((st, i) => {
        if (nodes[i]) nodes[i].Q.value = st.q;
      });
      if (!skip.has("out")) out.gain.value = dbGain(p(x, "out"));
    });
  }
  if (e.type === "comp" && e.sidechain && hasKeyComp(ctx)) {
    // Met een sleutel: dezelfde compressor als worklet met een tweede ingang (keyComp.ts).
    const node = new AudioWorkletNode(ctx, KEY_COMP, { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2] });
    const makeup = ctx.createGain();
    input.connect(node, 0, 0).connect(makeup).connect(output);
    const param = (k: string) => node.parameters.get(k)!;
    param("knee").value = 6;
    const built = bound(input, output, e, {
      threshold: [lin(param("threshold"))],
      ratio: [lin(param("ratio"))],
      attack: [lin(param("attack"), 1 / 1000)],
      release: [lin(param("release"), 1 / 1000)],
      makeup: [gainDb(makeup.gain)],
    });
    return { ...built, key: node };
  }
  if (e.type === "comp" || e.type === "limiter") {
    const comp = ctx.createDynamicsCompressor();
    const pre = ctx.createGain();
    const makeup = ctx.createGain();
    input.connect(pre).connect(comp).connect(makeup).connect(output);
    if (e.type === "limiter") {
      // Een limiter: zo hard mogelijk dichtknijpen boven het plafond.
      comp.knee.value = 0;
      comp.ratio.value = 20;
      comp.attack.value = 0.001;
      comp.release.value = 0.08;
      makeup.gain.value = 1;
      return bound(input, output, e, { gain: [gainDb(pre.gain)], ceiling: [lin(comp.threshold)] });
    }
    pre.gain.value = 1;
    comp.knee.value = 6;
    return bound(input, output, e, {
      threshold: [lin(comp.threshold)],
      ratio: [lin(comp.ratio)],
      attack: [lin(comp.attack, 1 / 1000)],
      release: [lin(comp.release, 1 / 1000)],
      makeup: [gainDb(makeup.gain)],
    });
  }
  if (e.type === "reverb") {
    const dry = ctx.createGain();
    const dryLvl = ctx.createGain();
    const wet = ctx.createGain();
    const pre = ctx.createDelay(0.5);
    const conv = ctx.createConvolver();
    input.connect(dry).connect(dryLvl).connect(output);
    input.connect(pre).connect(conv).connect(wet).connect(output);
    let shape = "";
    return bound(
      input,
      output,
      e,
      { mix: [lin(dry.gain, -0.5 / 100, 1), lin(wet.gain, 1 / 100)], dry: [lin(dryLvl.gain, 1 / 100)], predelay: [lin(pre.delayTime, 1 / 1000)] },
      (x) => {
        const next = `${p(x, "size")}:${p(x, "tone")}`;
        if (next !== shape) {
          shape = next;
          conv.buffer = impulse(ctx, p(x, "size"), p(x, "tone"));
        }
      },
    );
  }
  // delay
  const dry = ctx.createGain();
  const dryLvl = ctx.createGain();
  const wet = ctx.createGain();
  const delay = ctx.createDelay(2.5);
  const tone = ctx.createBiquadFilter();
  tone.type = "lowpass";
  const fb = ctx.createGain();
  input.connect(dry).connect(dryLvl).connect(output);
  input.connect(delay).connect(tone).connect(wet).connect(output);
  tone.connect(fb).connect(delay);
  return bound(input, output, e, {
    mix: [lin(dry.gain, -0.5 / 100, 1), lin(wet.gain, 1 / 100)],
    dry: [lin(dryLvl.gain, 1 / 100)],
    time: [lin(delay.delayTime, 1 / 1000)],
    feedback: [lin(fb.gain, 1 / 100)],
    tone: [lin(tone.frequency)],
  });
}

/** Een kort kenmerk van een ruisprofiel: een ander profiel bouwt het effect opnieuw. */
function profileTag(e: Effect): string {
  if (!e.profile) return "";
  let h = 0;
  for (const v of e.profile) h = (Math.imul(h, 31) + Math.round(v * 1e6)) | 0;
  return `${e.profile.length}.${h}`;
}

/** Wat bepaalt of een keten opnieuw gebouwd moet worden: welke effecten, in welke volgorde, en wat overgeslagen wordt. */
export function chainShape(effects: Effect[]): string {
  return effects.map((e) => `${e.id}:${e.type}:${e.bypass ? 1 : 0}:${e.sidechain ? `${e.sidechain.from}${e.sidechain.pre ? "<" : ">"}` : ""}:${profileTag(e)}${e.type === "eq" ? `:${eqShape(e.params)}` : ""}`).join("|");
}

/** De sleutel-ingangen van een gebouwde keten: per sleutelspoor de knopen (ingang 1) en of het pre fader is. */
export function keyInputs(effects: Effect[], built: Map<string, Built>): { from: string; pre: boolean; node: AudioNode }[] {
  const out: { from: string; pre: boolean; node: AudioNode }[] = [];
  for (const e of effects) {
    const node = built.get(e.id)?.key;
    if (node && e.sidechain) out.push({ from: e.sidechain.from, pre: !!e.sidechain.pre, node });
  }
  return out;
}

/**
 * Een keten tussen `from` en `to`. Overgeslagen effecten doen niet mee. Geeft
 * de gebouwde effecten terug, om later bij te werken of los te koppelen.
 */
export function connectChain(ctx: BaseAudioContext, effects: Effect[], from: AudioNode, to: AudioNode): Map<string, Built> {
  const built = new Map<string, Built>();
  let at: AudioNode = from;
  for (const e of effects) {
    if (e.bypass) continue;
    const b = buildEffect(ctx, e);
    at.connect(b.input);
    at = b.output;
    built.set(e.id, b);
  }
  at.connect(to);
  return built;
}

/** Zoveel inserts per spoor en op de master (het Mix-venster toont plekken A tot J). */
export const MAX_INSERTS = 10;
