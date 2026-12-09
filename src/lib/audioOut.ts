// Van uitgerekende monsters naar een bestand: omzetten naar een andere samplerate
// (de Kaiser-sinc van de tape-stand), mono, stilte ervoor en erna, de naklank tot
// het stil is, en de bestanden zelf: WAV (16, 24, 32 float), AIFF, FLAC (zelf
// geschreven, verliesvrij, nagerekend met ffmpeg) en MP3 (LAME via lamejs, LGPL).
// Zonder browser, zodat scripts/verify-export.ts alles kan narekenen.


export type Channels = Float32Array[];

// De resampler van de export: een gevensterde sinc (Kaiser), langer en steiler dan die
// van de tape-stand. Doorlaat tot 88% van de laagste Nyquist, ruim -90 dB vanaf Nyquist.
const SRC_HALF = 48;
const SRC_BETA = 9;
const SRC_CUT = 0.94;
const SRC_TABLE = 16384;
let srcTable: Float64Array | null = null;

function i0(x: number): number {
  let sum = 1;
  let term = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 80; k++) {
    term *= q / (k * k);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return sum;
}

function srcKernel(): Float64Array {
  if (srcTable) return srcTable;
  const t = new Float64Array(SRC_TABLE + 2);
  const ib = i0(SRC_BETA);
  for (let j = 0; j <= SRC_TABLE + 1; j++) {
    const v = Math.min(1, j / SRC_TABLE);
    const x = SRC_CUT * SRC_HALF * v;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    t[j] = v >= 1 ? 0 : sinc * (i0(SRC_BETA * Math.sqrt(Math.max(0, 1 - v * v))) / ib);
  }
  srcTable = t;
  return t;
}

/** Naar een andere samplerate. Omlaag wordt het filter breder, zodat niets terugvouwt. */
export function resampleTo(ch: Channels, from: number, to: number): Channels {
  if (from === to || !ch.length) return ch;
  const frames = Math.round((ch[0].length * to) / from);
  const step = from / to;
  const scale = Math.min(1, to / from);
  const width = SRC_HALF / scale;
  const taps = Math.ceil(width);
  const fc = SRC_CUT * scale;
  const t = srcKernel();
  const len = ch[0].length;
  const out = ch.map(() => new Float32Array(frames));
  const w = new Float64Array(2 * taps);
  const toTable = SRC_TABLE / width;
  for (let n = 0; n < frames; n++) {
    const p = n * step;
    const first = Math.floor(p) - taps + 1;
    for (let k = 0; k < 2 * taps; k++) {
      const d = Math.abs(p - (first + k)) * toTable;
      const j = Math.floor(d);
      w[k] = j >= SRC_TABLE ? 0 : fc * (t[j] + (t[j + 1] - t[j]) * (d - j));
    }
    const lo = Math.max(0, -first);
    const hi = Math.min(2 * taps, len - first);
    for (let c = 0; c < ch.length; c++) {
      const src = ch[c];
      let acc = 0;
      for (let k = lo; k < hi; k++) acc += src[first + k] * w[k];
      out[c][n] = acc;
    }
  }
  return out;
}

/** L en R samen tot één kanaal (de helft van elk, zodat mono niet harder is dan het midden). */
export function toMono(ch: Channels): Channels {
  if (ch.length < 2) return ch;
  const out = new Float32Array(ch[0].length);
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    for (const c of ch) s += c[i];
    out[i] = s / ch.length;
  }
  return [out];
}

/** Het laatste monster boven `floorDb` (in alle kanalen), of -1 bij stilte. */
export function lastSound(ch: Channels, floorDb = -90): number {
  const t = Math.pow(10, floorDb / 20);
  for (let i = (ch[0]?.length ?? 0) - 1; i >= 0; i--) for (const c of ch) if (Math.abs(c[i]) > t) return i;
  return -1;
}

/** Precies `frames` lang: afknippen of met stilte aanvullen. */
export function fitLength(ch: Channels, frames: number): Channels {
  return ch.map((c) => {
    if (c.length === frames) return c;
    const out = new Float32Array(frames);
    out.set(c.subarray(0, Math.min(frames, c.length)));
    return out;
  });
}

/** Stilte ervoor en erna. */
export function padSilence(ch: Channels, before: number, after: number): Channels {
  if (!before && !after) return ch;
  return ch.map((c) => {
    const out = new Float32Array(before + c.length + after);
    out.set(c, before);
    return out;
  });
}

export function peakOf(ch: Channels): number {
  let p = 0;
  for (const c of ch) for (let i = 0; i < c.length; i++) {
    const v = c[i] < 0 ? -c[i] : c[i];
    if (v > p) p = v;
  }
  return p;
}

export const toDb = (lin: number) => (lin > 0 ? 20 * Math.log10(lin) : -Infinity);

/** Alles zoveel dB harder of zachter (in plaats). */
export function gainDb(ch: Channels, db: number) {
  if (!db) return;
  const k = Math.pow(10, db / 20);
  for (const c of ch) for (let i = 0; i < c.length; i++) c[i] *= k;
}

/** De piek op `db` dBFS (omhoog of omlaag). Stilte blijft stil. */
export function normalizePeak(ch: Channels, db: number) {
  const p = peakOf(ch);
  if (p > 0) gainDb(ch, db - toDb(p));
}

// ---------------------------------------------------------------- naar gehele getallen

/**
 * Naar gehele monsters van `bits` (16 of 24), met TPDF-dither als `dither`. Per monster
 * de kanalen na elkaar (zoals in een WAV).
 */
export function quantize(ch: Channels, bits: 16 | 24, dither: boolean, random: () => number = Math.random): Int32Array {
  const n = ch[0]?.length ?? 0;
  const out = new Int32Array(n * ch.length);
  const max = bits === 16 ? 32767 : 8388607;
  const min = -max - 1;
  let at = 0;
  for (let i = 0; i < n; i++) {
    for (const c of ch) {
      let x = c[i] * (c[i] < 0 ? max + 1 : max);
      if (dither) x += random() - random();
      out[at++] = Math.max(min, Math.min(max, Math.round(x)));
    }
  }
  return out;
}

class Bytes {
  buf: Uint8Array;
  v: DataView;
  at = 0;
  constructor(size: number) {
    this.buf = new Uint8Array(size);
    this.v = new DataView(this.buf.buffer);
  }
  text(s: string) {
    for (let i = 0; i < s.length; i++) this.buf[this.at++] = s.charCodeAt(i);
  }
  u16(x: number, le: boolean) { this.v.setUint16(this.at, x, le); this.at += 2; }
  u32(x: number, le: boolean) { this.v.setUint32(this.at, x, le); this.at += 4; }
}

// ---------------------------------------------------------------- WAV

/** WAV: 16 of 24 bit PCM, of 32 bit float (geen dither, geen afronding). */
export function wavFile(ch: Channels, sr: number, bits: 16 | 24 | 32, dither = bits === 16, random?: () => number): Uint8Array {
  const n = ch[0]?.length ?? 0;
  const nc = ch.length;
  const bps = bits / 8;
  const data = n * nc * bps;
  const b = new Bytes(44 + data);
  b.text("RIFF"); b.u32(36 + data, true); b.text("WAVE");
  b.text("fmt "); b.u32(16, true); b.u16(bits === 32 ? 3 : 1, true); b.u16(nc, true);
  b.u32(sr, true); b.u32(sr * nc * bps, true); b.u16(nc * bps, true); b.u16(bits, true);
  b.text("data"); b.u32(data, true);
  if (bits === 32) {
    for (let i = 0; i < n; i++) for (const c of ch) { b.v.setFloat32(b.at, c[i], true); b.at += 4; }
    return b.buf;
  }
  const q = quantize(ch, bits, dither, random);
  for (const x of q) {
    if (bits === 16) { b.v.setInt16(b.at, x, true); b.at += 2; }
    else { b.buf[b.at++] = x & 0xff; b.buf[b.at++] = (x >> 8) & 0xff; b.buf[b.at++] = (x >> 16) & 0xff; }
  }
  return b.buf;
}

// ---------------------------------------------------------------- AIFF

/** De samplerate als 80-bit extended (big-endian), zoals AIFF hem wil. */
function extended80(b: Bytes, x: number) {
  let exp = 16383 + 63;
  let m = x;
  while (m < 2 ** 63) { m *= 2; exp--; }
  while (m >= 2 ** 64) { m /= 2; exp++; }
  b.u16(exp, false);
  const hi = Math.floor(m / 2 ** 32);
  b.u32(hi >>> 0, false);
  b.u32((m - hi * 2 ** 32) >>> 0, false);
}

/** AIFF: 16 of 24 bit, big-endian. */
export function aiffFile(ch: Channels, sr: number, bits: 16 | 24, dither = bits === 16, random?: () => number): Uint8Array {
  const n = ch[0]?.length ?? 0;
  const nc = ch.length;
  const bps = bits / 8;
  const data = n * nc * bps;
  const ssnd = 8 + data;
  const size = 4 + (8 + 18) + (8 + ssnd);
  const b = new Bytes(8 + size);
  b.text("FORM"); b.u32(size, false); b.text("AIFF");
  b.text("COMM"); b.u32(18, false); b.u16(nc, false); b.u32(n, false); b.u16(bits, false); extended80(b, sr);
  b.text("SSND"); b.u32(ssnd, false); b.u32(0, false); b.u32(0, false);
  const q = quantize(ch, bits, dither, random);
  for (const x of q) {
    if (bits === 16) { b.v.setInt16(b.at, x, false); b.at += 2; }
    else { b.buf[b.at++] = (x >> 16) & 0xff; b.buf[b.at++] = (x >> 8) & 0xff; b.buf[b.at++] = x & 0xff; }
  }
  return b.buf;
}

// ---------------------------------------------------------------- FLAC

class Bits {
  buf = new Uint8Array(1 << 16);
  len = 0; // in bits
  private grow(need: number) {
    if ((this.len + need + 7) >> 3 < this.buf.length) return;
    let n = this.buf.length * 2;
    while (n <= (this.len + need + 7) >> 3) n *= 2;
    const b = new Uint8Array(n);
    b.set(this.buf);
    this.buf = b;
  }
  /** `n` bits (tot 32) van `x`, hoogste eerst; per stuk tot de volgende byte. */
  put(x: number, n: number) {
    if (n > 24) {
      this.put(Math.floor(x / 0x1000000) & ((1 << (n - 24)) - 1), n - 24);
      this.put(x & 0xffffff, 24);
      return;
    }
    this.grow(n);
    const buf = this.buf;
    while (n > 0) {
      const room = 8 - (this.len & 7);
      const take = room < n ? room : n;
      const v = (x >>> (n - take)) & ((1 << take) - 1);
      buf[this.len >> 3] |= v << (room - take);
      this.len += take;
      n -= take;
    }
  }
  /** `q` nullen en dan een één. */
  unary(q: number) {
    this.grow(q + 1);
    this.len += q;
    this.buf[this.len >> 3] |= 0x80 >> (this.len & 7);
    this.len++;
  }
  align() {
    this.len = (this.len + 7) & ~7;
  }
  bytes(): Uint8Array {
    return this.buf.subarray(0, (this.len + 7) >> 3);
  }
}

let crc8t: Uint8Array | null = null;
let crc16t: Uint16Array | null = null;
function crc8(b: Uint8Array, from: number, to: number): number {
  if (!crc8t) {
    crc8t = new Uint8Array(256);
    for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff; crc8t[i] = c; }
  }
  let c = 0;
  for (let i = from; i < to; i++) c = crc8t[c ^ b[i]];
  return c;
}
function crc16(b: Uint8Array, from: number, to: number): number {
  if (!crc16t) {
    crc16t = new Uint16Array(256);
    for (let i = 0; i < 256; i++) { let c = i << 8; for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff; crc16t[i] = c; }
  }
  let c = 0;
  for (let i = from; i < to; i++) c = ((c << 8) & 0xffff) ^ crc16t[(c >> 8) ^ b[i]];
  return c;
}

const BLOCK = 4096;

/** De rest na een vaste voorspeller van orde `order` (0 tot 4), vanaf monster `order`. */
function fixedResidual(x: Int32Array, order: number): Int32Array {
  const n = x.length;
  const r = new Int32Array(Math.max(0, n - order));
  for (let i = order; i < n; i++) {
    let p = 0;
    switch (order) {
      case 1: p = x[i - 1]; break;
      case 2: p = 2 * x[i - 1] - x[i - 2]; break;
      case 3: p = 3 * x[i - 1] - 3 * x[i - 2] + x[i - 3]; break;
      case 4: p = 4 * x[i - 1] - 6 * x[i - 2] + 4 * x[i - 3] - x[i - 4]; break;
    }
    r[i - order] = x[i] - p;
  }
  return r;
}


type SubPlan =
  | { kind: "const"; bits: number }
  | { kind: "verbatim"; bits: number }
  | { kind: "fixed"; order: number; u: Float64Array; po: number; ks: number[]; bits: number };

/** Rice-parameter en geschatte bits uit de som van een stuk (zonder alle monsters te tellen). */
function riceOf(sum: number, cnt: number): { k: number; bits: number } {
  if (!cnt) return { k: 0, bits: 0 };
  const mean = sum / cnt;
  let k = mean > 1 ? Math.min(14, Math.floor(Math.log2(mean))) : 0;
  // De schatting kiest tussen k en k+1.
  const cost = (kk: number) => cnt * (kk + 1) + sum / 2 ** kk - (kk ? cnt / 2 : 0);
  if (k < 14 && cost(k + 1) < cost(k)) k++;
  return { k, bits: cost(k) };
}

/** Kies constant, vast (orde 0 tot 4, beste verdeling) of letterlijk, wat het kleinst is. */
function planSub(x: Int32Array, bps: number): SubPlan {
  const n = x.length;
  let same = true;
  for (let i = 1; i < n && same; i++) same = x[i] === x[0];
  if (same) return { kind: "const", bits: 8 + bps };
  let best: SubPlan = { kind: "verbatim", bits: 8 + n * bps };
  for (let order = 0; order <= Math.min(4, n - 1); order++) {
    const r = fixedResidual(x, order);
    const u = new Float64Array(r.length);
    const pre = new Float64Array(u.length + 1);
    for (let i = 0; i < u.length; i++) {
      const v = r[i];
      u[i] = v >= 0 ? 2 * v : -2 * v - 1;
      pre[i + 1] = pre[i] + u[i];
    }
    for (let po = 0; po <= 8; po++) {
      const parts = 1 << po;
      if (n % parts || n / parts <= order) break;
      const size = n / parts;
      const ks: number[] = [];
      let bits = 8 + order * bps + 6;
      for (let p = 0; p < parts; p++) {
        const from = p === 0 ? 0 : p * size - order;
        const to = (p + 1) * size - order;
        const c = riceOf(pre[to] - pre[from], to - from);
        ks.push(c.k);
        bits += 4 + c.bits;
      }
      if (bits < best.bits) best = { kind: "fixed", order, u, po, ks, bits };
    }
  }
  return best;
}

function writeSub(out: Bits, x: Int32Array, bps: number, plan: SubPlan) {
  const mask = 2 ** bps - 1;
  if (plan.kind === "const") {
    out.put(0, 8);
    out.put(x[0] & mask, bps);
    return;
  }
  if (plan.kind === "verbatim") {
    out.put(2, 8); // 0, 000001, 0
    for (let i = 0; i < x.length; i++) out.put(x[i] & mask, bps);
    return;
  }
  out.put((8 | plan.order) << 1, 8);
  for (let i = 0; i < plan.order; i++) out.put(x[i] & mask, bps);
  out.put(0, 2); // Rice, 4-bit parameters
  out.put(plan.po, 4);
  const parts = 1 << plan.po;
  const size = x.length / parts;
  for (let p = 0; p < parts; p++) {
    const k = plan.ks[p];
    out.put(k, 4);
    const from = p === 0 ? 0 : p * size - plan.order;
    const to = (p + 1) * size - plan.order;
    const d = 2 ** k;
    for (let i = from; i < to; i++) {
      const v = plan.u[i];
      const q = Math.floor(v / d);
      out.unary(q);
      if (k) out.put(v - q * d, k);
    }
  }
}

/** Het framenummer als "UTF-8" (zoals FLAC het wil): 1 tot 6 bytes. */
function utf8(out: Bits, v: number) {
  if (v < 0x80) return out.put(v, 8);
  const n = v < 0x800 ? 2 : v < 0x10000 ? 3 : v < 0x200000 ? 4 : v < 0x4000000 ? 5 : 6;
  const lead = (0xff00 >> n) & 0xff;
  out.put(lead | Math.floor(v / 2 ** (6 * (n - 1))), 8);
  for (let i = n - 2; i >= 0; i--) out.put(0x80 | (Math.floor(v / 2 ** (6 * i)) & 0x3f), 8);
}

/** FLAC, 16 of 24 bit, verliesvrij. Stereo kiest per blok tussen los en mid/side. */
export function flacFile(ch: Channels, sr: number, bits: 16 | 24, dither = bits === 16, random?: () => number): Uint8Array {
  const n = ch[0]?.length ?? 0;
  const nc = ch.length;
  const q = quantize(ch, bits, dither, random);
  const out = new Bits();
  out.put(0x664c6143, 32); // fLaC
  // STREAMINFO (laatste blok)
  out.put(1, 1); out.put(0, 7); out.put(34, 24);
  out.put(BLOCK, 16); out.put(BLOCK, 16);
  out.put(0, 24); out.put(0, 24);
  out.put(sr, 20); out.put(nc - 1, 3); out.put(bits - 1, 5);
  out.put(Math.floor(n / 2 ** 32), 4); out.put(n >>> 0, 32);
  for (let i = 0; i < 16; i++) out.put(0, 8); // MD5 onbekend
  let frame = 0;
  for (let start = 0; start < n; start += BLOCK, frame++) {
    const len = Math.min(BLOCK, n - start);
    const chans: Int32Array[] = [];
    for (let c = 0; c < nc; c++) {
      const a = new Int32Array(len);
      for (let i = 0; i < len; i++) a[i] = q[(start + i) * nc + c];
      chans.push(a);
    }
    // Mid/side proberen bij stereo.
    let assign = nc - 1;
    let subs = chans.map((x) => ({ x, bps: bits as number, plan: planSub(x, bits) }));
    if (nc === 2) {
      const m = new Int32Array(len);
      const sd = new Int32Array(len);
      for (let i = 0; i < len; i++) {
        sd[i] = chans[0][i] - chans[1][i];
        m[i] = (chans[0][i] + chans[1][i]) >> 1;
      }
      const ms = [{ x: m, bps: bits as number, plan: planSub(m, bits) }, { x: sd, bps: bits + 1, plan: planSub(sd, bits + 1) }];
      if (ms[0].plan.bits + ms[1].plan.bits < subs[0].plan.bits + subs[1].plan.bits) {
        subs = ms;
        assign = 10;
      }
    }
    const hdrAt = out.len >> 3;
    out.put(0x3ffe, 14); out.put(0, 1); out.put(0, 1);
    out.put(len === BLOCK ? 12 : 7, 4);
    out.put(0, 4); // samplerate uit STREAMINFO
    out.put(assign, 4);
    out.put(bits === 16 ? 4 : 6, 3);
    out.put(0, 1);
    utf8(out, frame);
    if (len !== BLOCK) out.put(len - 1, 16);
    out.put(crc8(out.buf, hdrAt, out.len >> 3), 8);
    for (const e of subs) writeSub(out, e.x, e.bps, e.plan);
    out.align();
    out.put(crc16(out.buf, hdrAt, out.len >> 3), 16);
  }
  return out.bytes().slice();
}

// ---------------------------------------------------------------- MP3

/**
 * LAME zet bij een vaste bitrate het geluid zachter (de kolom `scale` van zijn presets, ook in lamejs):
 * tot 160 kbps 0,95 (-0,45 dB), 192 0,97, 224 0,98, vanaf 256 niets. Gemeten met ffmpeg, gelijk voor
 * elke frequentie en elk niveau.
 */
export function lameScale(kbps: number): number {
  return kbps >= 256 ? 1 : kbps >= 224 ? 0.98 : kbps >= 192 ? 0.97 : 0.95;
}

/**
 * Mag een mp3 het zachter zetten van LAME opheffen (`keepLevel`)? Alleen na een luidheidsdoel (dan moet
 * het niveau kloppen) en als de pieken er dan nog onder vol bereik blijven; anders zou het clippen.
 */
export function mp3KeepLevel(ch: Channels, kbps: number, loudness: boolean): boolean {
  return loudness && peakOf(ch) / lameScale(kbps) <= 0.999;
}

/**
 * MP3 met LAME (lamejs, LGPL-3.0); alleen 32, 44,1 en 48 kHz, 1 of 2 kanalen. `keepLevel` maakt het
 * zachter zetten van LAME vooraf ongedaan, zodat een luidheidsdoel ook in de mp3 klopt; gebruik het
 * alleen als er onder vol bereik ruimte is (een plafond van -1 dBTP is genoeg tot 160 kbps).
 */
export async function mp3File(ch: Channels, sr: number, kbps: number, keepLevel = false): Promise<Uint8Array> {
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const up = keepLevel ? 1 / lameScale(kbps) : 1;
  const q = quantize(up === 1 ? ch : ch.map((c) => c.map((v) => v * up)), 16, true);
  const nc = Math.min(2, ch.length);
  const n = ch[0]?.length ?? 0;
  const enc = new Mp3Encoder(nc, sr, kbps);
  const parts: Uint8Array[] = [];
  const STEP = 1152 * 8;
  for (let s = 0; s < n; s += STEP) {
    const len = Math.min(STEP, n - s);
    const l = new Int16Array(len);
    const r = new Int16Array(len);
    for (let i = 0; i < len; i++) {
      l[i] = q[(s + i) * ch.length];
      r[i] = q[(s + i) * ch.length + (nc > 1 ? 1 : 0)];
    }
    const b = nc > 1 ? enc.encodeBuffer(l, r) : enc.encodeBuffer(l);
    if (b.length) parts.push(new Uint8Array(b));
  }
  const last = enc.flush();
  if (last.length) parts.push(new Uint8Array(last));
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const MIME: Record<string, string> = { wav: "audio/wav", aif: "audio/aiff", flac: "audio/flac", mp3: "audio/mpeg", zip: "application/zip" };
