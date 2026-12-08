// Meters van effecten uit de motor (engine/src/fxmeter.rs, docs/multiband.md): de gain reduction per band van de
// multiband-compressor. Zoals scope.ts: wie meekijkt meldt zich met `watchFxMeter`, één lus haalt ~30 keer per seconde
// alle gevolgde inserts in één verzoek op (hooguit acht). Alleen in de app; daarbuiten krijgt een kijker niets.

import { engine, hasEngine } from "./engine";

export const FX_METER_SLOTS = 8;
export const FX_METER_VALUES = 4;

/** `vals` null: de motor schreef sinds de vorige keer niets (stilstand, of het effect rekent niet live). */
type Watcher = { id: string; cb: (vals: Float32Array | null) => void };

const watchers = new Set<Watcher>();
const seen = new Map<string, bigint>();
let timer: ReturnType<typeof setTimeout> | null = null;
let busy = false;
let backoff = 0;

/** Leest het antwoord van `engine_fx_meter`: per id 8 bytes teller en vier f32. Los voor de controles. */
export function readFxMeter(buf: ArrayBuffer, count: number): { gen: bigint; vals: Float32Array }[] {
  const v = new DataView(buf);
  const step = 8 + FX_METER_VALUES * 4;
  const out: { gen: bigint; vals: Float32Array }[] = [];
  for (let k = 0; k < count && (k + 1) * step <= buf.byteLength; k++) {
    const at = k * step;
    const vals = new Float32Array(FX_METER_VALUES);
    for (let i = 0; i < FX_METER_VALUES; i++) vals[i] = v.getFloat32(at + 8 + i * 4, true);
    out.push({ gen: v.getBigUint64(at, true), vals });
  }
  return out;
}

async function poll() {
  timer = null;
  if (!watchers.size) return;
  const ids = [...new Set([...watchers].map((w) => w.id))].slice(0, FX_METER_SLOTS);
  if (!busy) {
    busy = true;
    try {
      const got = readFxMeter(await engine.fxMeter(ids), ids.length);
      got.forEach(({ gen, vals }, k) => {
        const id = ids[k];
        const fresh = seen.get(id) !== gen;
        seen.set(id, gen);
        for (const w of watchers) if (w.id === id) w.cb(fresh ? vals : null);
      });
      backoff = 0;
    } catch {
      // Geen motor, of een app van voor 0.252.0: even wachten.
      backoff = Math.min(2000, backoff + 250);
    } finally {
      busy = false;
    }
  }
  if (watchers.size) timer = setTimeout(poll, 33 + backoff);
}

/** Meekijken met een insert (zijn `Effect.id`). Geeft het afmelden terug. */
export function watchFxMeter(id: string, cb: (vals: Float32Array | null) => void): () => void {
  if (!hasEngine()) return () => {};
  const w = { id, cb };
  watchers.add(w);
  if (!timer && !busy) timer = setTimeout(poll, 0);
  return () => {
    watchers.delete(w);
    if (!watchers.size) {
      if (timer) clearTimeout(timer);
      timer = null;
      seen.clear();
      void engine.fxMeter([]).catch(() => {});
    }
  };
}

/** Wat het venster toont: snel omhoog, rustig terug (`fall` dB per keer) als er niets of minder kwam. */
export function meterFall(shown: number, now: number | null, fall: number): number {
  if (now !== null && now >= shown) return now;
  return Math.max(now ?? 0, shown - fall);
}
