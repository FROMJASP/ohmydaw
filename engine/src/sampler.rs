//! De sampler (docs/sampler.md), zoals Simpler en Quick Sampler: een take als instrument. One-shot (het hele stuk, noot-uit
//! doet niets), classic (toonhoogte over het toetsenbord vanaf de root, loop, ADSR, filter) en slice (stukje i op noot
//! 36 + i). Het geluid en de instellingen zitten in een `SamplerSound` (gemaakt buiten de audiothread, gedeeld via een
//! `Arc`); een noot is een stem. Alleen het filter heeft toestand: per noot in de plan, vooraf gemaakt. Dezelfde rekensom
//! staat los in scripts/parity.mjs (verify:parity variant `sampler`): verander je hier iets, dan daar ook.
//!
//! Zones (multisample en aanslaglagen, zoals EXS24/Sampler en Kontakt): het hoofdgeluid is zone 0, `zones` zijn er meer,
//! elk met een eigen take, root, start, eind, lus, volume en een bereik van noten en aanslag. Een noot speelt elke zone
//! waar hij in valt, opgeteld (lagen); ADSR, filter en gain gelden voor allemaal. Slice kent alleen het hoofdgeluid.

use crate::synth::NoteSpec;
use serde::Deserialize;
use std::cell::UnsafeCell;
use std::sync::Arc;

/// Kortste aan- en uitloop (seconden): geen tik.
pub const MIN_RAMP: f64 = 0.002;
/// De eerste noot van slice-stand (C1).
pub const SLICE_BASE: i32 = 36;
/// Zo lang mag een sample zijn (seconden): langer wordt afgekapt.
pub const MAX_SECONDS: f64 = 600.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Oneshot,
    Classic,
    Slice,
}

/// Wat het scherm stuurt (`InstrumentSpec::Sampler`), tijden in seconden van de take.
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SamplerSpec {
    pub take_id: String,
    pub mode: Mode,
    #[serde(default = "root")]
    pub root: f64,
    #[serde(default)]
    pub start: f64,
    /// Het eind (0 of minder: het eind van de take).
    #[serde(default)]
    pub end: f64,
    #[serde(default)]
    pub loop_on: bool,
    #[serde(default)]
    pub loop_start: f64,
    #[serde(default)]
    pub loop_end: f64,
    /// ADSR: seconden, seconden, niveau 0 tot 1, seconden.
    #[serde(default)]
    pub attack: f64,
    #[serde(default)]
    pub decay: f64,
    #[serde(default = "one")]
    pub sustain: f64,
    #[serde(default = "release")]
    pub release: f64,
    /// Laagdoorlaat in Hz (20000 of meer: uit) en resonantie 0 tot 1.
    #[serde(default = "open")]
    pub cutoff: f64,
    #[serde(default)]
    pub res: f64,
    #[serde(default)]
    pub gain_db: f64,
    /// Begin van elk stukje (seconden); het eerste stukje begint bij `start` als de lijst leeg is.
    #[serde(default)]
    pub slices: Vec<f64>,
    /// Bereik van het hoofdgeluid: noten `lo..=hi`, aanslag `vel_lo..=vel_hi`.
    #[serde(default)]
    pub lo: u8,
    #[serde(default = "top")]
    pub hi: u8,
    #[serde(default)]
    pub vel_lo: u8,
    #[serde(default = "top")]
    pub vel_hi: u8,
    /// Meer zones (multisample, aanslaglagen).
    #[serde(default)]
    pub zones: Vec<ZoneSpec>,
    /// Overvloeien tussen aanslaglagen: zo breed (in aanslag) is de overgang aan elke binnenrand van een zone, gelijk
    /// verdeeld over beide kanten; 0 is een harde grens.
    #[serde(default)]
    pub vel_fade: f64,
    /// Round robin: zones met precies hetzelfde bereik (noten en aanslag) wisselen elkaar af, per toets geteld.
    #[serde(default)]
    pub round_robin: bool,
    /// Druk per noot (aftertouch per toets): waar hij heen gaat en hoe sterk (0 tot 1).
    #[serde(default)]
    pub press_to: PressTo,
    #[serde(default = "one")]
    pub press_amount: f64,
}

/// Wat de druk per noot (polyfone aftertouch) met een noot van de sampler doet.
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PressTo {
    #[default]
    Off,
    /// Het filter gaat open: cutoff maal 2^(PRESS_OCTAVES x druk x hoeveelheid).
    Filter,
    /// Er komt volume bij: PRESS_DB x druk x hoeveelheid dB.
    Volume,
}

/// Zoveel octaven gaat het filter open bij volle druk (zoals `PRESS_OCTAVES` in src/lib/sampler.ts).
pub const PRESS_OCTAVES: f64 = 5.0;
/// Zoveel dB komt erbij bij volle druk (zoals `PRESS_DB` in src/lib/sampler.ts).
pub const PRESS_DB: f64 = 12.0;

/// Een zone naast het hoofdgeluid: een eigen take en waar hij klinkt.
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ZoneSpec {
    pub take_id: String,
    #[serde(default = "root")]
    pub root: f64,
    #[serde(default)]
    pub lo: u8,
    #[serde(default = "top")]
    pub hi: u8,
    #[serde(default)]
    pub vel_lo: u8,
    #[serde(default = "top")]
    pub vel_hi: u8,
    #[serde(default)]
    pub start: f64,
    #[serde(default)]
    pub end: f64,
    #[serde(default)]
    pub loop_on: bool,
    #[serde(default)]
    pub loop_start: f64,
    #[serde(default)]
    pub loop_end: f64,
    #[serde(default)]
    pub gain_db: f64,
}
fn top() -> u8 {
    127
}
fn root() -> f64 {
    60.0
}
fn one() -> f64 {
    1.0
}
fn release() -> f64 {
    0.05
}
fn open() -> f64 {
    20000.0
}

/// Eén zone in monsters: het geluid, waar het speelt en waar hij klinkt.
pub struct Zone {
    pub ch: Vec<Vec<f32>>,
    pub root: f64,
    pub start: f64,
    pub end: f64,
    pub loop_on: bool,
    pub loop_start: f64,
    pub loop_end: f64,
    /// Volume van de zone (het hoofdgeluid 1).
    pub gain: f64,
    pub lo: u8,
    pub hi: u8,
    pub vel_lo: u8,
    pub vel_hi: u8,
    /// Round robin: zoveel zones met dit bereik, en de hoeveelste deze is (1 en 0 zonder round robin).
    pub rr_n: u32,
    pub rr_k: u32,
}

impl Zone {
    fn new(ch: Vec<Vec<f32>>, sr: f64, z: &ZoneSpec) -> Zone {
        let mut ch: Vec<Vec<f32>> = ch.into_iter().take(2).collect();
        let max = (MAX_SECONDS * sr) as usize;
        for c in ch.iter_mut() {
            c.truncate(max);
        }
        let frames = ch.first().map(|c| c.len()).unwrap_or(0) as f64;
        let start = (z.start.max(0.0) * sr).min(frames);
        let end = if z.end > 0.0 { (z.end * sr).min(frames) } else { frames }.max(start);
        let loop_start = (z.loop_start * sr).clamp(start, end);
        let loop_end = if z.loop_end > 0.0 { (z.loop_end * sr).clamp(loop_start, end) } else { end };
        Zone {
            ch,
            root: z.root,
            start,
            end,
            loop_on: z.loop_on && loop_end - loop_start >= 4.0,
            loop_start,
            loop_end,
            gain: if z.gain_db == 0.0 { 1.0 } else { 10f64.powf(z.gain_db / 20.0) },
            lo: z.lo,
            hi: z.hi,
            vel_lo: z.vel_lo,
            vel_hi: z.vel_hi,
            rr_n: 1,
            rr_k: 0,
        }
    }

    /// Hoe hard de zone klinkt bij deze noot (0: niet). Binnen het bereik 1; met `fade` loopt hij aan een binnenrand
    /// (niet op 0 of 127) recht over `fade` aanslag, de helft aan elke kant van de grens halverwege twee waarden, zodat
    /// twee aansluitende lagen samen altijd 1 zijn. `rr`: de hoeveelste noot op deze toets (round robin).
    pub fn weight(&self, pitch: f64, vel: f64, fade: f64, rr: u32) -> f64 {
        let (p, v) = (pitch.round(), vel.round());
        if p < self.lo as f64 || p > self.hi as f64 || (self.rr_n > 1 && rr % self.rr_n != self.rr_k) {
            return 0.0;
        }
        if fade <= 0.0 {
            return if v >= self.vel_lo as f64 && v <= self.vel_hi as f64 { 1.0 } else { 0.0 };
        }
        let low = if self.vel_lo == 0 { 1.0 } else { ((v - (self.vel_lo as f64 - 0.5 - fade / 2.0)) / fade).clamp(0.0, 1.0) };
        let high = if self.vel_hi >= 127 { 1.0 } else { (((self.vel_hi as f64 + 0.5 + fade / 2.0) - v) / fade).clamp(0.0, 1.0) };
        low * high
    }

    /// Valt een noot met deze aanslag in de zone (harde grenzen, zonder round robin)?
    pub fn takes(&self, pitch: f64, vel: f64) -> bool {
        self.weight(pitch, vel, 0.0, 0) > 0.0
    }
}

/// Het geluid en de instellingen in monsters, klaar voor de audiothread.
pub struct SamplerSound {
    /// Zone 0 is het hoofdgeluid.
    pub zones: Vec<Zone>,
    pub mode: Mode,
    pub attack: f64,
    pub decay: f64,
    pub sustain: f64,
    pub release: f64,
    pub gain: f64,
    /// Biquad (b0, b1, b2, a1, a2), of None als het filter open staat.
    pub filter: Option<[f64; 5]>,
    /// Grenzen van de stukjes in monsters: stukje i is `edges[i]..edges[i + 1]`.
    pub edges: Vec<f64>,
    pub sr: f64,
    stereo: bool,
    /// Overvloeien tussen aanslaglagen (aanslag), 0 hard.
    pub vel_fade: f64,
    /// Druk per noot: waarheen, hoe sterk, en de cutoff en resonantie waar het filter vanaf opengaat.
    pub press_to: PressTo,
    pub press_amount: f64,
    cutoff: f64,
    res: f64,
}

/// RBJ-laagdoorlaat; None als hij open staat.
pub fn lowpass(cutoff: f64, res: f64, sr: f64) -> Option<[f64; 5]> {
    if !cutoff.is_finite() || cutoff >= 19999.0 || cutoff >= sr * 0.49 {
        return None;
    }
    let w0 = 2.0 * std::f64::consts::PI * cutoff.max(10.0) / sr;
    let q = std::f64::consts::FRAC_1_SQRT_2 + res.clamp(0.0, 1.0) * 9.3;
    let (s, c) = w0.sin_cos();
    let alpha = s / (2.0 * q);
    let a0 = 1.0 + alpha;
    Some([(1.0 - c) / 2.0 / a0, (1.0 - c) / a0, (1.0 - c) / 2.0 / a0, -2.0 * c / a0, (1.0 - alpha) / a0])
}

impl SamplerSound {
    /// Uit de spec en de monsters van de take (een of twee kanalen, op de samplerate van de motor). Zonder zones.
    pub fn new(spec: &SamplerSpec, ch: Vec<Vec<f32>>, sample_rate: u32) -> SamplerSound {
        SamplerSound::with_zones(spec, ch, vec![], sample_rate)
    }

    /// Met de monsters van de zones in `spec.zones` (in die volgorde; None: de take ontbreekt, de zone valt weg).
    pub fn with_zones(spec: &SamplerSpec, ch: Vec<Vec<f32>>, extra: Vec<Option<Vec<Vec<f32>>>>, sample_rate: u32) -> SamplerSound {
        let sr = sample_rate as f64;
        let main = ZoneSpec { take_id: String::new(), root: spec.root, lo: spec.lo, hi: spec.hi, vel_lo: spec.vel_lo, vel_hi: spec.vel_hi, start: spec.start, end: spec.end, loop_on: spec.loop_on, loop_start: spec.loop_start, loop_end: spec.loop_end, gain_db: 0.0 };
        let mut zones = vec![Zone::new(ch, sr, &main)];
        for (z, c) in spec.zones.iter().zip(extra) {
            if let Some(c) = c {
                zones.push(Zone::new(c, sr, z));
            }
        }
        let (start, end) = (zones[0].start, zones[0].end);
        let mut edges: Vec<f64> = spec.slices.iter().map(|s| (s * sr).clamp(start, end)).filter(|s| *s < end).collect();
        edges.sort_by(|a, b| a.partial_cmp(b).unwrap());
        edges.dedup_by(|a, b| (*a - *b).abs() < 1.0);
        if edges.first().is_none_or(|f| *f > start + 0.5) {
            edges.insert(0, start);
        }
        edges.push(end);
        let stereo = zones.iter().any(|z| z.ch.len() == 2);
        // Round robin: zones met hetzelfde bereik vormen een rij, in de volgorde van de lijst.
        if spec.round_robin {
            let key = |z: &Zone| (z.lo, z.hi, z.vel_lo, z.vel_hi);
            for i in 0..zones.len() {
                let k = key(&zones[i]);
                zones[i].rr_k = zones[..i].iter().filter(|z| key(z) == k).count() as u32;
                zones[i].rr_n = zones.iter().filter(|z| key(z) == k).count() as u32;
            }
        }
        SamplerSound {
            vel_fade: if spec.vel_fade.is_finite() { spec.vel_fade.clamp(0.0, 127.0) } else { 0.0 },
            zones,
            mode: spec.mode,
            stereo,
            attack: spec.attack.max(MIN_RAMP),
            decay: spec.decay.max(0.0),
            sustain: spec.sustain.clamp(0.0, 1.0),
            release: spec.release.max(MIN_RAMP),
            gain: 10f64.powf(spec.gain_db / 20.0),
            filter: lowpass(spec.cutoff, spec.res, sr),
            press_to: spec.press_to,
            press_amount: if spec.press_amount.is_finite() { spec.press_amount.clamp(0.0, 1.0) } else { 0.0 },
            cutoff: spec.cutoff,
            res: spec.res,
            edges,
            sr,
        }
    }

    /// Of de druk per noot iets doet.
    pub fn uses_press(&self) -> bool {
        self.press_to != PressTo::Off && self.press_amount > 0.0
    }

    /// Wat druk `p` (0 tot 1) met een noot doet: (versterking, filter). Rekent een filter uit (sin en cos): alleen
    /// aanroepen als de druk veranderde.
    pub fn pressed(&self, p: f64) -> (f64, Option<[f64; 5]>) {
        let k = p.clamp(0.0, 1.0) * self.press_amount;
        match self.press_to {
            PressTo::Volume => (10f64.powf(PRESS_DB * k / 20.0), self.filter),
            PressTo::Filter if k > 0.0 && self.filter.is_some() => (1.0, lowpass(self.cutoff * 2f64.powf(PRESS_OCTAVES * k), self.res, self.sr)),
            _ => (1.0, self.filter),
        }
    }

    pub fn stereo(&self) -> bool {
        self.stereo
    }

    /// De zones die een noot laat klinken, met hoe hard (slice: alleen het hoofdgeluid, zonder bereik).
    #[inline]
    fn playing(&self, pitch: f64, vel: f64, rr: u32) -> impl Iterator<Item = (&Zone, f64)> {
        let slice = self.mode == Mode::Slice;
        let fade = self.vel_fade;
        self.zones
            .iter()
            .take(if slice { 1 } else { usize::MAX })
            .map(move |z| (z, if slice { 1.0 } else { z.weight(pitch, vel, fade, rr) }))
            .filter(|(_, w)| *w > 0.0)
    }

    /// Waar een noot in zone `z` speelt: (begin, eind, snelheid, houdt hij rekening met noot-uit), of None (geen stukje).
    pub fn region_in(&self, z: &Zone, pitch: f64) -> Option<(f64, f64, f64, bool)> {
        match self.mode {
            Mode::Classic => Some((z.start, z.end, 2f64.powf((pitch - z.root) / 12.0), true)),
            Mode::Oneshot => Some((z.start, z.end, 1.0, false)),
            Mode::Slice => {
                let k = pitch.round() as i32 - SLICE_BASE;
                if k < 0 || k as usize + 1 >= self.edges.len() {
                    return None;
                }
                Some((self.edges[k as usize], self.edges[k as usize + 1], 1.0, false))
            }
        }
    }

    /// Het stuk van het hoofdgeluid.
    pub fn region(&self, pitch: f64) -> Option<(f64, f64, f64, bool)> {
        self.region_in(&self.zones[0], pitch)
    }

    /// Hoe lang een noot klinkt (seconden), met release: de langste zone die hij laat klinken.
    pub fn duration(&self, len: f64, pitch: f64, vel: f64, rr: u32) -> f64 {
        let mut d: f64 = 0.0;
        for (z, _) in self.playing(pitch, vel, rr) {
            let Some((b, e, rate, gated)) = self.region_in(z, pitch) else { continue };
            let sample = (e - b) / rate / self.sr;
            d = d.max(if gated {
                if z.loop_on { len + self.release } else { (len + self.release).min(sample) }
            } else {
                sample
            });
        }
        d
    }

    /// De omhullende op tijd `t` (seconden) van een noot die `len` ingedrukt was.
    pub fn env(&self, t: f64, len: f64) -> f64 {
        let held = |t: f64| {
            if t < self.attack {
                t / self.attack
            } else if t < self.attack + self.decay && self.decay > 0.0 {
                1.0 - (1.0 - self.sustain) * (t - self.attack) / self.decay
            } else {
                self.sustain
            }
        };
        if t < len {
            held(t)
        } else {
            (held(len) * (1.0 - (t - len) / self.release)).max(0.0)
        }
    }

    /// Monster `i` (vanaf het begin van de noot) van een noot, per kanaal, vóór het filter: de som van zijn zones. None:
    /// de noot is voorbij.
    #[inline]
    pub fn voice(&self, i: i64, len: f64, pitch: f64, vel: f64, rr: u32) -> Option<[f64; 2]> {
        let mut out = [0.0; 2];
        let mut any = false;
        for (z, w) in self.playing(pitch, vel, rr) {
            if let Some(v) = self.zone_voice(z, i, len, pitch, vel, w) {
                out[0] += v[0];
                out[1] += v[1];
                any = true;
            }
        }
        any.then_some(out)
    }

    #[inline]
    fn zone_voice(&self, z: &Zone, i: i64, len: f64, pitch: f64, vel: f64, w: f64) -> Option<[f64; 2]> {
        let (begin, stop, rate, gated) = self.region_in(z, pitch)?;
        let mut pos = begin + i as f64 * rate;
        if gated && z.loop_on && pos >= z.loop_end {
            pos = z.loop_start + (pos - z.loop_start) % (z.loop_end - z.loop_start);
        } else if pos >= stop {
            return None;
        }
        let t = i as f64 / self.sr;
        let mut g = self.gain * vel / 127.0 * z.gain;
        if w != 1.0 {
            g *= w;
        }
        if gated {
            g *= self.env(t, len);
        } else {
            // Geen noot-uit: alleen aan het begin en vlak voor het eind een korte loop.
            g *= (t / MIN_RAMP).min(1.0) * ((stop - pos) / (MIN_RAMP * self.sr * rate)).min(1.0);
        }
        let l = hermite(&z.ch[0], pos) * g;
        let r = if z.ch.len() == 2 { hermite(&z.ch[1], pos) * g } else { l };
        Some([l, r])
    }
}

/// 4-punts Hermite (Catmull-Rom) op plek `x`; buiten het bestand stilte.
#[inline]
pub fn hermite(s: &[f32], x: f64) -> f64 {
    let i = x.floor();
    let f = x - i;
    let i = i as i64;
    let at = |k: i64| if k >= 0 && (k as usize) < s.len() { s[k as usize] as f64 } else { 0.0 };
    let (y0, y1, y2, y3) = (at(i - 1), at(i), at(i + 1), at(i + 2));
    let c = (y2 - y0) * 0.5;
    y1 + f * (c + f * (y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3 + f * (1.5 * (y1 - y2) + 0.5 * (y3 - y0))))
}

/// Het geluid van een sampler-spec uit de takes van de motor. Een take van schijf wordt één keer gelezen. Gedeeld tussen
/// arrangementen zolang spec en take gelijk blijven (een bewerking elders kopieert het geluid niet opnieuw). Niet op de
/// audiothread.
pub fn sound_for(spec: &SamplerSpec, samples: &std::collections::HashMap<String, Arc<crate::arrange::Sample>>, sample_rate: u32) -> Option<Arc<SamplerSound>> {
    use std::sync::{Mutex, Weak};
    static CACHE: Mutex<Vec<(String, Weak<SamplerSound>)>> = Mutex::new(Vec::new());
    let sample = samples.get(&spec.take_id)?;
    let mut key = format!("{:?}|{:p}|{sample_rate}", spec, Arc::as_ptr(sample));
    for z in &spec.zones {
        key += &format!("|{:p}", samples.get(&z.take_id).map(Arc::as_ptr).unwrap_or(std::ptr::null()));
    }
    let mut cache = CACHE.lock().unwrap();
    cache.retain(|(_, w)| w.strong_count() > 0);
    if let Some(s) = cache.iter().find(|(k, _)| *k == key).and_then(|(_, w)| w.upgrade()) {
        return Some(s);
    }
    let read = |sample: &crate::arrange::Sample| -> Vec<Vec<f32>> {
        let frames = sample.frames().min((MAX_SECONDS * sample_rate as f64) as usize);
        let n = sample.channel_count().clamp(1, 2);
        if sample.disk.is_none() {
            sample.channels.iter().take(n).map(|c| c[..frames.min(c.len())].to_vec()).collect()
        } else {
            let mut tap = sample.tap(true);
            (0..n).map(|c| (0..frames).map(|i| tap.get(c, i)).collect()).collect()
        }
    };
    let extra = spec.zones.iter().map(|z| samples.get(&z.take_id).map(|s| read(s))).collect();
    let s = Arc::new(SamplerSound::with_zones(spec, read(sample), extra, sample_rate));
    cache.push((key, Arc::downgrade(&s)));
    Some(s)
}

#[derive(Clone, Copy, Debug)]
struct NotePlan {
    start: i64,
    end: i64,
    len: f64,
    pitch: f64,
    vel: f64,
    /// Round robin: de hoeveelste noot op deze toets (vanaf 0, op volgorde van begin).
    rr: u32,
    /// Zijn druklijn in `SamplerPlan::press`: van, tot (leeg zonder druk).
    press: (u32, u32),
}

/// Per noot de hoeveelste op zijn toets (round robin): op volgorde van begin, bij gelijk begin de volgorde van de lijst.
/// Noten zonder lengte of begin tellen niet. Zo rekenen afspelen, export en de losse rekensom van parity hetzelfde.
pub fn round_robin_counts(notes: &[NoteSpec]) -> Vec<u32> {
    let mut order: Vec<usize> = (0..notes.len()).filter(|&i| notes[i].length > 0.0 && notes[i].start.is_finite()).collect();
    order.sort_by(|&a, &b| notes[a].start.partial_cmp(&notes[b].start).unwrap());
    let mut seen = std::collections::HashMap::<i64, u32>::new();
    let mut out = vec![0; notes.len()];
    for i in order {
        let c = seen.entry(notes[i].pitch.round() as i64).or_insert(0);
        out[i] = *c;
        *c += 1;
    }
    out
}

/// De filtertoestand van een noot: geldig als het afspelen precies bij `next` doorgaat.
#[derive(Clone, Copy, Default)]
struct VState {
    next: i64,
    z: [[f64; 2]; 2],
}

/// De noten van een spoor met de sampler, op volgorde van begin.
pub struct SamplerPlan {
    pub sound: Arc<SamplerSound>,
    notes: Vec<NotePlan>,
    /// De druk per noot (aftertouch per toets) als (monster, 0 tot 1), per noot op volgorde.
    press: Vec<(i64, f64)>,
    state: Vec<UnsafeCell<VState>>,
    span: i64,
}

// SAFETY: een spoor wordt per buffer door één thread gerekend (de rekenthread of één werkthread); de toestand per noot
// wordt alleen in `render` aangeraakt.
unsafe impl Sync for SamplerPlan {}

impl SamplerPlan {
    pub fn new(sound: Arc<SamplerSound>, notes: &[NoteSpec]) -> SamplerPlan {
        SamplerPlan::with_ccs(sound, notes, &[])
    }

    /// Met de controllers van het spoor (zoals `InstPlan::new`): aftertouch per toets (soort 4, nummer de toets) wordt
    /// de druk van de noot die op die toets klinkt, als de sampler er iets mee doet.
    pub fn with_ccs(sound: Arc<SamplerSound>, notes: &[NoteSpec], ccs: &[(f64, u8, u8, u16)]) -> SamplerPlan {
        let sr = sound.sr;
        let rr = round_robin_counts(notes);
        let mut plans: Vec<NotePlan> = notes
            .iter()
            .zip(rr)
            .filter(|(n, _)| n.length > 0.0 && n.start.is_finite())
            .filter_map(|(n, rr)| {
                let d = sound.duration(n.length, n.pitch, n.vel, rr);
                if d <= 0.0 {
                    return None;
                }
                let start = (n.start * sr).round() as i64;
                Some(NotePlan { start, end: start + (d * sr).ceil() as i64 + 1, len: n.length, pitch: n.pitch, vel: n.vel, rr, press: (0, 0) })
            })
            .collect();
        plans.sort_by_key(|n| n.start);
        // Druk per noot: punten op zijn toets vanaf (net voor) zijn begin tot het loslaten; daarna kan de toets een andere
        // noot zijn. Een punt tot 5 ms te vroeg telt op het begin (een keyboard stuurt hem vlak voor of na de aanslag).
        let mut press = vec![];
        if sound.uses_press() {
            let mut poly: Vec<(i64, u8, f64)> = ccs
                .iter()
                .filter(|c| c.0.is_finite() && c.1 & 15 == ohmydaw_plugins::shm::CTL_POLY)
                .map(|c| ((c.0 * sr).round() as i64, c.2 & 127, c.3.min(127) as f64 / 127.0))
                .collect();
            poly.sort_by_key(|c| c.0);
            let early = (0.005 * sr) as i64;
            for n in plans.iter_mut() {
                let key = n.pitch.round().clamp(0.0, 127.0) as u8;
                let off = n.start + (n.len * sr).round() as i64;
                let from = press.len() as u32;
                let lo = poly.partition_point(|c| c.0 < n.start - early);
                for &(t, k, v) in poly[lo..].iter().take_while(|c| c.0 < off) {
                    if k == key {
                        press.push((t.max(n.start), v));
                    }
                }
                n.press = (from, press.len() as u32);
            }
        }
        let span = plans.iter().map(|n| n.end - n.start).max().unwrap_or(0);
        let state = plans.iter().map(|_| UnsafeCell::new(VState { next: i64::MIN, z: [[0.0; 2]; 2] })).collect();
        SamplerPlan { sound, notes: plans, press, state, span }
    }

    pub fn stereo(&self) -> bool {
        self.sound.stereo()
    }

    /// Telt de noten op voor de monsters `from..from + n`: mono in `mono`, stereo in `left`/`right`. Een noot die al klonk
    /// voor `entry` komt in `edge` monsters op (zoals de synth). Geeft terug of er iets klonk.
    pub fn render(&self, from: i64, entry: i64, edge: f64, mono: &mut [f32], left: &mut [f32], right: &mut [f32]) -> bool {
        let n = mono.len().min(left.len()).min(right.len()) as i64;
        let s = &*self.sound;
        let stereo = s.stereo();
        let first = self.notes.partition_point(|x| x.start < from - self.span);
        let mut any = false;
        for (k, note) in self.notes.iter().enumerate().skip(first) {
            if note.start >= from + n {
                break;
            }
            let a = note.start.max(from);
            let b = note.end.min(from + n);
            if a >= b {
                continue;
            }
            any = true;
            // SAFETY: zie `unsafe impl Sync`.
            let st = unsafe { &mut *self.state[k].get() };
            if st.next != a {
                st.z = [[0.0; 2]; 2];
            }
            // Druk: de waarde die op `a` geldt, en elke volgende vanaf zijn monster (filter alleen opnieuw bij een wissel).
            let pts = &self.press[note.press.0 as usize..note.press.1 as usize];
            let mut pi = pts.partition_point(|x| x.0 <= a);
            let (mut pg, mut filt) = if pts.is_empty() { (1.0, s.filter) } else { s.pressed(if pi > 0 { pts[pi - 1].1 } else { 0.0 }) };
            for at in a..b {
                while pi < pts.len() && pts[pi].0 <= at {
                    (pg, filt) = s.pressed(pts[pi].1);
                    pi += 1;
                }
                let Some(mut v) = s.voice(at - note.start, note.len, note.pitch, note.vel, note.rr) else { break };
                if !pts.is_empty() {
                    v[0] *= pg;
                    v[1] *= pg;
                }
                if let Some(f) = filt {
                    for c in 0..2 {
                        let x = v[c];
                        let y = f[0] * x + st.z[c][0];
                        st.z[c][0] = f[1] * x - f[3] * y + st.z[c][1];
                        st.z[c][1] = f[2] * x - f[4] * y;
                        v[c] = y;
                    }
                }
                if note.start < entry && edge > 0.0 {
                    let g = ((at - entry) as f64 / edge).clamp(0.0, 1.0);
                    v[0] *= g;
                    v[1] *= g;
                }
                let j = (at - from) as usize;
                if stereo {
                    left[j] += v[0] as f32;
                    right[j] += v[1] as f32;
                } else {
                    mono[j] += v[0] as f32;
                }
            }
            st.next = b;
        }
        any
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(n: usize, f: f64) -> Vec<f32> {
        (0..n).map(|i| (i as f64 * f * 2.0 * std::f64::consts::PI / 48000.0).sin() as f32 * 0.5).collect()
    }
    fn spec(mode: Mode) -> SamplerSpec {
        SamplerSpec { take_id: "t".into(), mode, root: 60.0, start: 0.0, end: 0.0, loop_on: false, loop_start: 0.0, loop_end: 0.0, attack: 0.005, decay: 0.1, sustain: 0.6, release: 0.1, cutoff: 20000.0, res: 0.0, gain_db: 0.0, slices: vec![], lo: 0, hi: 127, vel_lo: 0, vel_hi: 127, zones: vec![], vel_fade: 0.0, round_robin: false, press_to: PressTo::Off, press_amount: 1.0 }
    }
    fn note(start: f64, length: f64, pitch: f64) -> NoteSpec {
        NoteSpec { start, length, pitch, vel: 127.0, rel: 0.0, ch: 0 }
    }
    fn render(p: &SamplerPlan, frames: usize, block: usize) -> Vec<f32> {
        let mut m = vec![0f32; frames];
        let (mut l, mut r) = (vec![0f32; frames], vec![0f32; frames]);
        let mut at = 0;
        while at < frames {
            let e = (at + block).min(frames);
            p.render(at as i64, 0, 0.0, &mut m[at..e], &mut l[at..e], &mut r[at..e]);
            at = e;
        }
        m
    }

    #[test]
    fn in_stukjes_is_hetzelfde_als_in_een_keer_ook_met_filter() {
        let mut sp = spec(Mode::Classic);
        sp.cutoff = 1500.0;
        sp.res = 0.4;
        sp.loop_on = true;
        sp.loop_start = 0.2;
        sp.loop_end = 0.4;
        let s = Arc::new(SamplerSound::new(&sp, vec![sine(48000, 440.0)], 48000));
        let notes = [note(0.0, 1.5, 60.0), note(0.3, 0.5, 67.0), note(0.31, 0.2, 48.0)];
        let whole = render(&SamplerPlan::new(s.clone(), &notes), 96000, 96000);
        let parts = render(&SamplerPlan::new(s, &notes), 96000, 333);
        assert_eq!(whole, parts);
        assert!(whole.iter().any(|v| v.abs() > 0.1));
    }

    #[test]
    fn classic_volgt_de_toonhoogte_en_de_lus() {
        // Een octaaf hoger leest twee keer zo snel: monster i is bron 2i.
        let src: Vec<f32> = (0..48000).map(|i| i as f32 / 48000.0).collect();
        let mut sp = spec(Mode::Classic);
        sp.attack = 0.0;
        sp.sustain = 1.0;
        let s = SamplerSound::new(&sp, vec![src.clone()], 48000);
        let v = s.voice(1000, 1.0, 72.0, 127.0, 0).unwrap()[0];
        assert!((v - src[2000] as f64).abs() < 1e-6, "{v}");
        // Met lus 0,25 tot 0,5 s: voorbij het eind van de lus terug naar het begin.
        sp.loop_on = true;
        sp.loop_start = 0.25;
        sp.loop_end = 0.5;
        let s = SamplerSound::new(&sp, vec![src.clone()], 48000);
        let v = s.voice(24000 + 600, 2.0, 60.0, 127.0, 0).unwrap()[0];
        assert!((v - src[12000 + 600] as f64).abs() < 1e-6, "{v}");
        // Zonder lus: na het eind stil.
        assert!(SamplerSound::new(&spec(Mode::Classic), vec![src], 48000).voice(48001, 5.0, 60.0, 127.0, 0).is_none());
    }

    #[test]
    fn oneshot_speelt_door_na_noot_uit_en_slice_kiest_het_stukje() {
        let src: Vec<f32> = (0..48000).map(|i| i as f32 / 48000.0).collect();
        let s = SamplerSound::new(&spec(Mode::Oneshot), vec![src.clone()], 48000);
        assert!(s.voice(30000, 0.01, 90.0, 127.0, 0).is_some());
        assert!((s.duration(0.01, 60.0, 127.0, 0) - 1.0).abs() < 1e-9);
        let mut sp = spec(Mode::Slice);
        sp.slices = vec![0.0, 0.25, 0.5];
        let s = SamplerSound::new(&sp, vec![src.clone()], 48000);
        assert_eq!(s.region(37.0).map(|r| (r.0, r.1)), Some((12000.0, 24000.0)));
        assert_eq!(s.region(38.0).map(|r| (r.0, r.1)), Some((24000.0, 48000.0)));
        assert!(s.region(39.0).is_none() && s.region(35.0).is_none());
        // Stukje 1 begint op de bron bij 0,25 s.
        let v = s.voice(200, 1.0, 37.0, 127.0, 0).unwrap()[0];
        assert!((v - src[12200] as f64).abs() < 1e-6);
    }

    #[test]
    fn begint_en_eindigt_zonder_tik() {
        let s = Arc::new(SamplerSound::new(&spec(Mode::Classic), vec![vec![0.8; 48000]], 48000));
        let out = render(&SamplerPlan::new(s, &[note(0.0, 0.2, 60.0)]), 30000, 512);
        assert!(out[0].abs() < 1e-6);
        let step = out.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0f32, f32::max);
        assert!(step < 0.01, "sprong {step}");
        assert_eq!(out[((0.2 + 0.1) * 48000.0) as usize + 200..].iter().fold(0f32, |m, v| m.max(v.abs())), 0.0);
    }

    #[test]
    fn druk_per_toets_op_volume_en_filter() {
        use ohmydaw_plugins::shm::CTL_POLY;
        let peak = |v: &[f32]| v.iter().fold(0f32, |m, x| m.max(x.abs()));
        // Volume: volle druk op toets 60 is +12 dB, toets 64 krijgt niets; zonder druk-instelling doet hij niets.
        let mut sp = spec(Mode::Oneshot);
        sp.attack = 0.0;
        sp.press_to = PressTo::Volume;
        let s = Arc::new(SamplerSound::new(&sp, vec![vec![0.1; 48000]], 48000));
        let notes = [note(0.0, 1.0, 60.0), note(0.0, 1.0, 64.0)];
        let ccs = [(0.5, CTL_POLY, 60u8, 127u16)];
        let one = |n: &NoteSpec, ccs: &[(f64, u8, u8, u16)], s: &Arc<SamplerSound>| render(&SamplerPlan::with_ccs(s.clone(), std::slice::from_ref(n), ccs), 48000, 300);
        let a = one(&notes[0], &ccs, &s);
        assert!((peak(&a[..24000]) - 0.1).abs() < 1e-4, "{}", peak(&a[..24000]));
        assert!((peak(&a[24000..30000]) / 0.1 - 10f32.powf(12.0 / 20.0)).abs() < 1e-3);
        let b = one(&notes[1], &ccs, &s);
        assert!((peak(&b[24000..30000]) - 0.1).abs() < 1e-4);
        // In stukjes gelijk aan in een keer, beide noten samen.
        let p = SamplerPlan::with_ccs(s.clone(), &notes, &ccs);
        assert_eq!(render(&p, 48000, 48000), render(&SamplerPlan::with_ccs(s, &notes, &ccs), 48000, 77));
        let off = Arc::new(SamplerSound::new(&spec(Mode::Oneshot), vec![vec![0.1; 48000]], 48000));
        assert!(peak(&one(&notes[0], &ccs, &off)[24000..30000]) < 0.1001);
        // Een punt vlak voor de aanslag (binnen 5 ms) geldt vanaf het begin.
        let early = one(&notes[0], &[(-0.003, CTL_POLY, 60, 127)], &Arc::new(SamplerSound::new(&sp, vec![vec![0.1; 48000]], 48000)));
        assert!(peak(&early[..2000]) > 0.39);
        // Filter: dicht op 300 Hz dempt 5 kHz, volle druk zet hem vijf octaven open.
        let mut sp = spec(Mode::Oneshot);
        sp.cutoff = 300.0;
        sp.press_to = PressTo::Filter;
        let s = Arc::new(SamplerSound::new(&sp, vec![sine(48000, 5000.0)], 48000));
        let f = one(&note(0.0, 1.0, 60.0), &[(0.5, CTL_POLY, 60, 127)], &s);
        assert!(peak(&f[4800..24000]) < 0.01);
        assert!(peak(&f[28800..48000]) > 0.2, "{}", peak(&f[28800..48000]));
    }

    #[test]
    fn filter_dempt_het_hoog() {
        let mut sp = spec(Mode::Oneshot);
        sp.cutoff = 300.0;
        let hi = Arc::new(SamplerSound::new(&sp, vec![sine(48000, 5000.0)], 48000));
        let out = render(&SamplerPlan::new(hi, &[note(0.0, 1.0, 60.0)]), 48000, 256);
        let peak = out[4800..].iter().fold(0f32, |m, v| m.max(v.abs()));
        assert!(peak < 0.01, "{peak}");
    }

    #[test]
    fn stereo_gaat_naar_links_en_rechts() {
        let s = Arc::new(SamplerSound::new(&spec(Mode::Oneshot), vec![vec![0.5; 4800], vec![-0.25; 4800]], 48000));
        let p = SamplerPlan::new(s, &[note(0.0, 0.1, 60.0)]);
        let (mut m, mut l, mut r) = (vec![0f32; 4800], vec![0f32; 4800], vec![0f32; 4800]);
        p.render(0, 0, 0.0, &mut m, &mut l, &mut r);
        assert!(m.iter().all(|v| *v == 0.0));
        assert!((l[1000] - 0.5).abs() < 1e-6 && (r[1000] + 0.25).abs() < 1e-6);
    }

    fn zone(take: &str, root: f64, lo: u8, hi: u8, vel_lo: u8, vel_hi: u8) -> ZoneSpec {
        ZoneSpec { take_id: take.into(), root, lo, hi, vel_lo, vel_hi, start: 0.0, end: 0.0, loop_on: false, loop_start: 0.0, loop_end: 0.0, gain_db: 0.0 }
    }

    #[test]
    fn zones_kiezen_op_noot_en_aanslag() {
        // Drie bronnen met een vaste waarde, zodat je hoort welke zone speelt. Hoofdgeluid tot noot 59 (0,1), zone 1
        // vanaf 60 zacht tot aanslag 64 (0,2), zone 2 vanaf 60 hard vanaf 65 (0,4), met -6,0206 dB (half zo hard).
        let mut sp = spec(Mode::Oneshot);
        sp.hi = 59;
        sp.zones = vec![zone("a", 60.0, 60, 127, 0, 64), ZoneSpec { gain_db: -20.0 * 2f64.log10(), ..zone("b", 60.0, 60, 127, 65, 127) }];
        let s = SamplerSound::with_zones(&sp, vec![vec![0.1; 4800]], vec![Some(vec![vec![0.2; 4800]]), Some(vec![vec![0.4; 4800]])], 48000);
        let at = |p: f64, v: f64| s.voice(1000, 0.05, p, v, 0).map(|x| x[0]);
        assert!((at(48.0, 127.0).unwrap() - 0.1).abs() < 1e-6);
        assert!((at(60.0, 64.0).unwrap() - 0.2 * 64.0 / 127.0).abs() < 1e-6);
        assert!((at(72.0, 65.0).unwrap() - 0.4 * 0.5 * 65.0 / 127.0).abs() < 1e-6);
        // Aanslag 64,4 rondt af naar 64: de zachte laag.
        assert!((at(60.0, 64.4).unwrap() - 0.2 * 64.4 / 127.0).abs() < 1e-6);
        // Een zone zonder take valt weg: noot 60 hard is stil.
        let s2 = SamplerSound::with_zones(&sp, vec![vec![0.1; 4800]], vec![Some(vec![vec![0.2; 4800]]), None], 48000);
        assert!(s2.voice(1000, 0.05, 60.0, 100.0, 0).is_none() && s2.duration(0.05, 60.0, 100.0, 0) == 0.0);
    }

    #[test]
    fn lagen_tellen_op_en_de_langste_bepaalt_de_duur() {
        // Hoofdgeluid 0,1 s (4800) en zone 1 0,5 s (24000) over het hele bereik: samen 0,3, daarna alleen 0,2.
        let mut sp = spec(Mode::Oneshot);
        sp.zones = vec![zone("a", 60.0, 0, 127, 0, 127)];
        let s = SamplerSound::with_zones(&sp, vec![vec![0.1; 4800]], vec![Some(vec![vec![0.2; 24000]])], 48000);
        assert!((s.voice(1000, 0.05, 60.0, 127.0, 0).unwrap()[0] - 0.3).abs() < 1e-6);
        assert!((s.voice(10000, 0.05, 60.0, 127.0, 0).unwrap()[0] - 0.2).abs() < 1e-6);
        assert!((s.duration(0.05, 60.0, 127.0, 0) - 0.5).abs() < 1e-6);
        // Classic: elke zone zijn eigen root. Zone 1 met root 72 op noot 72 leest op ware snelheid.
        let src: Vec<f32> = (0..48000).map(|i| i as f32 / 48000.0).collect();
        let mut sp = spec(Mode::Classic);
        sp.attack = 0.0;
        sp.sustain = 1.0;
        sp.hi = 65;
        sp.zones = vec![zone("a", 72.0, 66, 127, 0, 127)];
        let s = SamplerSound::with_zones(&sp, vec![src.clone()], vec![Some(vec![src.clone()])], 48000);
        assert!((s.voice(1000, 1.0, 72.0, 127.0, 0).unwrap()[0] - src[1000] as f64).abs() < 1e-6);
        assert!((s.voice(1000, 1.0, 65.0, 127.0, 0).unwrap()[0] - src[(1000.0 * 2f64.powf(5.0 / 12.0)) as usize] as f64).abs() < 1e-4);
    }

    #[test]
    fn slice_kent_alleen_het_hoofdgeluid_en_mono_zone_in_stereo() {
        let mut sp = spec(Mode::Slice);
        sp.hi = 10; // telt niet in slice
        sp.zones = vec![zone("a", 60.0, 0, 127, 0, 127)];
        let s = SamplerSound::with_zones(&sp, vec![vec![0.1; 4800]], vec![Some(vec![vec![0.2; 4800]])], 48000);
        assert!((s.voice(1000, 0.05, 36.0, 127.0, 0).unwrap()[0] - 0.1).abs() < 1e-6);
        // Een stereo-hoofdgeluid en een mono zone: de zone komt in beide kanten.
        let mut sp = spec(Mode::Oneshot);
        sp.zones = vec![zone("a", 60.0, 0, 127, 0, 127)];
        let s = Arc::new(SamplerSound::with_zones(&sp, vec![vec![0.5; 4800], vec![-0.25; 4800]], vec![Some(vec![vec![0.1; 4800]])], 48000));
        assert!(s.stereo());
        let p = SamplerPlan::new(s, &[note(0.0, 0.05, 60.0)]);
        let (mut m, mut l, mut r) = (vec![0f32; 4800], vec![0f32; 4800], vec![0f32; 4800]);
        p.render(0, 0, 0.0, &mut m, &mut l, &mut r);
        assert!((l[1000] - 0.6).abs() < 1e-6 && (r[1000] + 0.15).abs() < 1e-6);
    }

    #[test]
    fn met_zones_in_stukjes_is_hetzelfde_als_in_een_keer() {
        let mut sp = spec(Mode::Classic);
        sp.cutoff = 3000.0;
        sp.hi = 62;
        sp.zones = vec![ZoneSpec { loop_on: true, loop_start: 0.1, loop_end: 0.3, ..zone("a", 67.0, 63, 127, 0, 90) }, zone("b", 67.0, 63, 127, 91, 127)];
        let s = Arc::new(SamplerSound::with_zones(&sp, vec![sine(48000, 440.0)], vec![Some(vec![sine(48000, 330.0)]), Some(vec![sine(48000, 550.0)])], 48000));
        let notes = [note(0.0, 1.2, 60.0), NoteSpec { vel: 80.0, ..note(0.2, 0.9, 70.0) }, note(0.25, 0.5, 64.0)];
        let whole = render(&SamplerPlan::new(s.clone(), &notes), 96000, 96000);
        let parts = render(&SamplerPlan::new(s, &notes), 96000, 211);
        assert_eq!(whole, parts);
        assert!(whole[(0.9 * 48000.0) as usize..].iter().any(|v| v.abs() > 0.05), "de lus van zone 1 klinkt door");
    }

    #[test]
    fn lagen_vloeien_over() {
        // Zacht tot 63 (0,2), hard vanaf 64 (0,4), overgang 20 breed rond 63,5: van 53,5 tot 73,5.
        let mut sp = spec(Mode::Oneshot);
        sp.vel_hi = 63;
        sp.vel_fade = 20.0;
        sp.zones = vec![zone("b", 60.0, 0, 127, 64, 127)];
        let s = SamplerSound::with_zones(&sp, vec![vec![0.2; 4800]], vec![Some(vec![vec![0.4; 4800]])], 48000);
        let at = |v: f64| s.voice(1000, 0.05, 60.0, v, 0).unwrap()[0] / (v / 127.0);
        // Aanslag 60: zacht (73,5 - 60) / 20 = 0,675, hard (60 - 53,5) / 20 = 0,325.
        assert!((at(60.0) - (0.2 * 0.675 + 0.4 * 0.325)).abs() < 1e-6);
        // Aanslag 50 en 80: buiten de overgang alleen de eigen laag.
        assert!((at(50.0) - 0.2).abs() < 1e-6 && (at(80.0) - 0.4).abs() < 1e-6);
        // Op de grens 63,5 zou het half om half zijn; 63 en 64 liggen er even ver vanaf: 0,525 en 0,475.
        assert!((at(63.0) - (0.2 * 0.525 + 0.4 * 0.475)).abs() < 1e-6);
        assert!((at(64.0) - (0.2 * 0.475 + 0.4 * 0.525)).abs() < 1e-6);
        // De buitenranden (0 en 127) lopen niet af: aanslag 1 en 127 vol.
        assert!((at(1.0) - 0.2).abs() < 1e-6 && (at(127.0) - 0.4).abs() < 1e-6);
        // Zonder overgang hard: 63 alleen zacht.
        sp.vel_fade = 0.0;
        let h = SamplerSound::with_zones(&sp, vec![vec![0.2; 4800]], vec![Some(vec![vec![0.4; 4800]])], 48000);
        assert!((h.voice(1000, 0.05, 60.0, 63.0, 0).unwrap()[0] - 0.2 * 63.0 / 127.0).abs() < 1e-6);
    }

    #[test]
    fn round_robin_per_toets() {
        // Op volgorde van begin: 36 op 0, 36 op 0,25, 38 op 0,5, 36 op 1. In de lijst staan ze anders.
        let notes = [note(0.0, 0.1, 36.0), note(0.5, 0.1, 38.0), note(1.0, 0.1, 36.0), note(0.25, 0.1, 36.0), note(2.0, 0.0, 36.0)];
        assert_eq!(round_robin_counts(&notes), vec![0, 0, 2, 1, 0]);
        // Drie zones met hetzelfde bereik (0,1, 0,2, 0,3) en een andere (0,05 vanaf aanslag 100) wisselen per noot.
        let mut sp = spec(Mode::Oneshot);
        sp.round_robin = true;
        sp.vel_hi = 99;
        sp.zones = vec![zone("a", 60.0, 0, 127, 0, 99), zone("b", 60.0, 0, 127, 0, 99), zone("c", 60.0, 0, 127, 100, 127)];
        let s = SamplerSound::with_zones(&sp, vec![vec![0.1; 4800]], vec![Some(vec![vec![0.2; 4800]]), Some(vec![vec![0.3; 4800]]), Some(vec![vec![0.05; 4800]])], 48000);
        let at = |rr: u32, v: f64| s.voice(1000, 0.05, 60.0, v, rr).unwrap()[0] / (v / 127.0);
        assert!((at(0, 64.0) - 0.1).abs() < 1e-6 && (at(1, 64.0) - 0.2).abs() < 1e-6 && (at(2, 64.0) - 0.3).abs() < 1e-6 && (at(3, 64.0) - 0.1).abs() < 1e-6);
        // De zone die alleen staat speelt elke keer.
        assert!((at(0, 110.0) - 0.05).abs() < 1e-6 && (at(1, 110.0) - 0.05).abs() < 1e-6);
        // Zonder round robin klinken ze samen.
        sp.round_robin = false;
        let all = SamplerSound::with_zones(&sp, vec![vec![0.1; 4800]], vec![Some(vec![vec![0.2; 4800]]), Some(vec![vec![0.3; 4800]]), Some(vec![vec![0.05; 4800]])], 48000);
        assert!((all.voice(1000, 0.05, 60.0, 127.0, 5).unwrap()[0] / 1.0 - 0.05).abs() < 1e-6);
        assert!((all.voice(1000, 0.05, 60.0, 64.0, 5).unwrap()[0] / (64.0 / 127.0) - 0.6).abs() < 1e-6);
        // In een plan: twee noten op 60 na elkaar klinken eerst 0,1 en dan 0,2.
        let soft = |t: f64| NoteSpec { vel: 63.5, ..note(t, 0.05, 60.0) };
        let p = SamplerPlan::new(Arc::new(s), &[soft(0.0), soft(0.1)]);
        let out = render(&p, 9600, 9600);
        assert!((out[1000] as f64 - 0.05).abs() < 1e-6 && (out[4800 + 1000] as f64 - 0.1).abs() < 1e-6);
    }
}
