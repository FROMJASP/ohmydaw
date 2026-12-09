// Standaard MIDI-bestanden (.mid, SMF formaat 0 en 1): lezen naar noten in tellen, en een MIDI-blok
// schrijven als formaat 0. Stap 5 van docs/midi.md. Los van het scherm, nagerekend in verify:theory.
//
// Lezen houdt de tellen aan, niet de seconden: het tempo van het bestand doet niet mee, de noten volgen
// het tempo van het project (zoals elke DAW een MIDI-bestand in een project zet).

import { audibleNotes, BEATS_PER_BAR, type MidiClip, type NoteExpr } from "./midi";
import { clipCcBeats, cleanPoints, isLane, laneCode, type CcLane, type CcLanes, type CcPoint } from "./midiCc";
import { cleanExpr, pressSteps } from "./mpe";

/** Een spoor uit een MIDI-bestand: naam (als het er een heeft) en noten in tellen vanaf het begin. */
export interface SmfTrack {
  name: string | null;
  /** `expr.press`: aftertouch per toets (0xA0) als druklijn van de noot, in tellen vanaf zijn begin. */
  notes: { pitch: number; start: number; length: number; vel: number; rel?: number; expr?: NoteExpr }[];
  /** Controllers, pitch bend, aftertouch en program change (docs/pianoroll.md stap 3). */
  cc?: CcLanes;
}

export interface Smf {
  /** Tellen per kwartnoot in het bestand. */
  division: number;
  /** Het eerste tempo in het bestand (bpm), of null. */
  bpm: number | null;
  tracks: SmfTrack[];
}

class Reader {
  i = 0;
  constructor(private b: Uint8Array) {}
  get done() {
    return this.i >= this.b.length;
  }
  u8() {
    if (this.i >= this.b.length) throw new Error("einde van het bestand");
    return this.b[this.i++];
  }
  u16() {
    return (this.u8() << 8) | this.u8();
  }
  u32() {
    return ((this.u8() << 24) >>> 0) + (this.u8() << 16) + (this.u8() << 8) + this.u8();
  }
  vlq() {
    let v = 0;
    for (let k = 0; k < 4; k++) {
      const c = this.u8();
      v = (v << 7) | (c & 0x7f);
      if (!(c & 0x80)) return v;
    }
    throw new Error("ongeldige lengte");
  }
  str(n: number) {
    let s = "";
    for (let k = 0; k < n; k++) s += String.fromCharCode(this.u8());
    return s;
  }
  bytes(n: number) {
    const out = this.b.subarray(this.i, this.i + n);
    this.i += n;
    return out;
  }
}

/** Een MIDI-bestand lezen. Gooit een fout bij iets dat geen MIDI-bestand is of een tijd in SMPTE heeft. */
export function readSmf(data: Uint8Array): Smf {
  const r = new Reader(data);
  if (r.str(4) !== "MThd") throw new Error("geen MIDI-bestand");
  const hlen = r.u32();
  const end = r.i + hlen;
  r.u16(); // formaat
  const count = r.u16();
  const division = r.u16();
  r.i = end;
  if (division & 0x8000) throw new Error("SMPTE-tijd wordt niet ondersteund");
  let bpm: number | null = null;
  const tracks: SmfTrack[] = [];
  for (let t = 0; t < count && !r.done; t++) {
    const id = r.str(4);
    const len = r.u32();
    if (id !== "MTrk") {
      r.i += len;
      continue;
    }
    const tr = new Reader(r.bytes(len));
    let tick = 0;
    let status = 0;
    let name: string | null = null;
    const open = new Map<number, { start: number; vel: number; seq: number }[]>();
    // Volgnummer van elk event: druk op dezelfde tick hoort alleen bij een noot als hij na diens note-on in het bestand staat.
    let seq = 0;
    const notes: SmfTrack["notes"] = [];
    const lanes = new Map<CcLane, CcPoint[]>();
    const point = (k: string, v: number) => {
      if (!isLane(k)) return;
      const list = lanes.get(k) ?? [];
      list.push({ at: tick / division, v });
      lanes.set(k, list);
    };
    // Aftertouch per toets (kanaal * 128 + toets): tick en druk, voor de noot die daar klinkt.
    const poly = new Map<number, [number, number, number][]>();
    const close = (key: number, at: number, rel = 0) => {
      const list = open.get(key);
      const on = list?.shift();
      if (!on) return;
      const length = Math.max(1, at - on.start) / division;
      const mine = (poly.get(key) ?? []).filter(([t, , q]) => q > on.seq && t < at);
      // Twee keer druk op dezelfde tick: de laatste geldt.
      const pts = mine.filter(([t], i) => mine[i + 1]?.[0] !== t).map(([t, v]) => ({ at: (t - on.start) / division, v }));
      const press = cleanExpr("press", pts, length);
      notes.push({ pitch: key & 0x7f, start: on.start / division, length, vel: on.vel, ...(rel ? { rel } : {}), ...(press ? { expr: { press } } : {}) });
    };
    while (!tr.done) {
      tick += tr.vlq();
      seq++;
      let b = tr.u8();
      if (b === 0xff) {
        const type = tr.u8();
        const l = tr.vlq();
        const body = tr.bytes(l);
        if (type === 0x03 && name === null) name = new TextDecoder().decode(body).trim() || null;
        if (type === 0x51 && l === 3 && bpm === null) bpm = Math.round((60_000_000 / ((body[0] << 16) | (body[1] << 8) | body[2])) * 1000) / 1000;
        if (type === 0x2f) break;
        continue;
      }
      if (b === 0xf0 || b === 0xf7) {
        tr.i += tr.vlq();
        continue;
      }
      let d1: number;
      if (b & 0x80) {
        status = b;
        d1 = tr.u8();
      } else {
        // Running status: dit is al het eerste databyte.
        d1 = b;
        b = status;
      }
      const kind = status & 0xf0;
      const chan = status & 0x0f;
      const two = kind !== 0xc0 && kind !== 0xd0;
      const d2 = two ? tr.u8() : 0;
      // Per kanaal en toets: kanaal 10 en 1 kunnen dezelfde toets tegelijk hebben.
      const key = chan * 128 + d1;
      if (kind === 0x90 && d2 > 0) {
        const list = open.get(key) ?? [];
        list.push({ start: tick, vel: d2, seq });
        open.set(key, list);
      } else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
        close(key, tick, kind === 0x80 && d2 !== 64 ? d2 : 0);
      } else if (kind === 0xb0) point(`cc${d1}`, d2);
      else if (kind === 0xe0) point("bend", (d2 << 7) | d1);
      else if (kind === 0xd0) point("pressure", d1);
      else if (kind === 0xa0) {
        const list = poly.get(key) ?? [];
        list.push([tick, d2, seq]);
        poly.set(key, list);
      }
      else if (kind === 0xc0) point("program", d1);
    }
    // Nooit losgelaten: tot het eind van het spoor.
    for (const key of [...open.keys()]) while (open.get(key)?.length) close(key, tick);
    notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    const cc: CcLanes = {};
    for (const [k, pts] of lanes) {
      const clean = cleanPoints(k, pts);
      if (clean?.length) cc[k] = clean;
    }
    tracks.push({ name, notes, ...(Object.keys(cc).length ? { cc } : {}) });
  }
  return { division, bpm, tracks };
}

const vlq = (v: number) => {
  const out = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    out.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return out;
};
const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];

/** Een MIDI-blok als .mid (formaat 0, 480 tellen per kwartnoot): de noten die in het blok klinken, met het tempo en de naam. */
export function writeSmf(clip: MidiClip, bpm: number, name = ""): Uint8Array {
  const div = 480;
  const ev: { at: number; order: number; bytes: number[] }[] = [];
  for (const n of audibleNotes(clip)) {
    const a = Math.round(n.start * div);
    const b = Math.max(a + 1, Math.round((n.start + n.length) * div));
    ev.push({ at: a, order: 1, bytes: [0x90, n.pitch & 0x7f, Math.max(1, Math.min(127, Math.round(n.vel)))] });
    ev.push({ at: b, order: 0, bytes: [0x80, n.pitch & 0x7f, n.rel ? Math.min(127, Math.round(n.rel)) : 0] });
    // Druk per noot als aftertouch per toets, na de aanslag en voor het loslaten.
    for (const [q, v] of pressSteps(n.expr?.press, n.length)) {
      const at = Math.round((n.start + q) * div);
      if (at < b) ev.push({ at, order: 2, bytes: [0xa0, n.pitch & 0x7f, Math.max(0, Math.min(127, v))] });
    }
  }
  // Controllers vóór de noten op hetzelfde moment (een pedaal of program change eerst).
  for (const k of Object.keys(clip.cc ?? {})) {
    if (!isLane(k)) continue;
    const [kind, num] = laneCode(k);
    for (const [q, v] of clipCcBeats(clip, k)) {
      const bytes = kind === 0 ? [0xb0, num, v & 0x7f] : kind === 1 ? [0xe0, v & 0x7f, (v >> 7) & 0x7f] : kind === 2 ? [0xd0, v & 0x7f] : [0xc0, v & 0x7f];
      ev.push({ at: Math.round(q * div), order: kind === 3 ? -2 : -1, bytes });
    }
  }
  // Op tijd, en op hetzelfde moment eerst los en dan aan.
  ev.sort((x, y) => x.at - y.at || x.order - y.order);
  const tempo = Math.round(60_000_000 / bpm);
  const body: number[] = [];
  const title = [...new TextEncoder().encode(name)];
  if (title.length) body.push(0, 0xff, 0x03, ...vlq(title.length), ...title);
  body.push(0, 0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255);
  body.push(0, 0xff, 0x58, 4, 4, 2, 24, 8);
  let last = 0;
  for (const e of ev) {
    body.push(...vlq(e.at - last), ...e.bytes);
    last = e.at;
  }
  // Het spoor eindigt aan het eind van het blok.
  const end = Math.max(last, Math.round(clip.bars * BEATS_PER_BAR * div));
  body.push(...vlq(end - last), 0xff, 0x2f, 0);
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, ...u32(6), 0, 0, 0, 1, (div >> 8) & 255, div & 255, 0x4d, 0x54, 0x72, 0x6b, ...u32(body.length), ...body]);
}
