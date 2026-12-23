//! Stap 4 van docs/midi.md: MIDI-invoer van een keyboard, live spelen en opnemen.
//!
//! - **Invoer**: midir opent elke MIDI-ingang. De callback van midir (een gewone thread)
//!   zet noten en het sustainpedaal met een tijdstempel in één ring (achter een slot dat
//!   alleen de MIDI-threads delen); de uitgang van de geluidskaart is de enige lezer.
//! - **Live spelen** gaat op het live pad, ook als het transport stilstaat. De uitgang
//!   leest de ring elke buffer (`Live::process`), legt een noot op het monster waar hij
//!   hoort (een vaste vertraging van één buffer in plaats van schommelen), past het
//!   sustainpedaal toe en speelt hem:
//!   - het eigen instrument rekent de uitgang zelf (stateloos, zie synth.rs), door fader
//!     en pan van het spoor en de master, zonder de inserts (zoals meeluisteren);
//!   - een instrument-plug-in krijgt de noot via de rekenthread: tijdens het afspelen in
//!     de events van het volgende blok (`Mixdown::live`), bij stilstand rekent die thread
//!     alleen de keten van dat spoor (`Player::render_live`) in een eigen ring.
//! - **Opnemen**: elke noot krijgt de plek op de tijdbalk die je hoorde toen je hem
//!   speelde (de plek van de buffer min buffer en uitgangsvertraging) en gaat in een
//!   tweede ring; `assemble` maakt er noten van, met de lusronde erbij.
//!
//! Geen slot en geen allocatie in de uitgang: vaste rijen, ringen en atomics.

use std::sync::{Arc, Mutex};
use std::time::Instant;

use crate::synth::Preset;

/// Zoveel MIDI-ingangen houden we uit elkaar (meer krijgen allemaal de laatste).
pub const MAX_PORTS: usize = 32;
/// Zoveel stemmen van het eigen instrument klinken tegelijk (daarna de oudste weg).
pub const MAX_VOICES: usize = 64;
/// Zoveel sporen tegelijk als live doel.
pub const MAX_TARGETS: usize = 32;

/// Een bericht van een MIDI-ingang.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LiveMsg {
    pub port: u8,
    /// MIDI-kanaal (0 tot 15): bij een MPE-keyboard heeft elke noot zijn eigen kanaal.
    pub ch: u8,
    pub kind: MsgKind,
    pub at: Instant,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum MsgKind {
    /// vel 0: los.
    Note { key: u8, vel: u8 },
    Sustain(bool),
    AllOff,
    /// Een controller, pitch bend (a lsb, b msb), aftertouch (a), programmawissel (a) of aftertouch per toets (a toets,
    /// b druk), als in `shm::CTL_*`:
    /// gaat live naar instrument-plug-ins.
    Ctl { kind: u8, a: u8, b: u8 },
}

/// Een MIDI-bericht lezen: noten, het sustainpedaal (CC 64) en alles uit (CC 120/123).
/// Een note-on met velocity 0 is een note-off.
pub fn parse(bytes: &[u8]) -> Option<MsgKind> {
    let (&status, rest) = bytes.split_first()?;
    let d1 = *rest.first()?;
    let d2 = rest.get(1).copied().unwrap_or(0);
    match status & 0xF0 {
        0x90 => Some(MsgKind::Note { key: d1 & 0x7F, vel: d2 & 0x7F }),
        0x80 => Some(MsgKind::Note { key: d1 & 0x7F, vel: 0 }),
        0xB0 => match d1 {
            64 => Some(MsgKind::Sustain(d2 >= 64)),
            120 | 123 => Some(MsgKind::AllOff),
            _ => Some(MsgKind::Ctl { kind: ohmydaw_plugins::shm::CTL_CC, a: d1 & 0x7F, b: d2 & 0x7F }),
        },
        0xE0 => Some(MsgKind::Ctl { kind: ohmydaw_plugins::shm::CTL_BEND, a: d1 & 0x7F, b: d2 & 0x7F }),
        0xD0 => Some(MsgKind::Ctl { kind: ohmydaw_plugins::shm::CTL_PRESSURE, a: d1 & 0x7F, b: 0 }),
        // Aftertouch per toets: `a` de toets, `b` de druk.
        0xA0 => Some(MsgKind::Ctl { kind: ohmydaw_plugins::shm::CTL_POLY, a: d1 & 0x7F, b: d2 & 0x7F }),
        0xC0 => Some(MsgKind::Ctl { kind: ohmydaw_plugins::shm::CTL_PROGRAM, a: d1 & 0x7F, b: 0 }),
        _ => None,
    }
}

/// Een spoor dat live noten krijgt.
pub use crate::arrange::ALL_KEYS;

#[derive(Clone, Copy, Debug)]
pub struct LiveTarget {
    /// Plek in het arrangement.
    pub track: usize,
    /// Een instrumentlaag (docs/layers.md): alleen deze toetsen en aanslagen (laagste, hoogste toets, laagste,
    /// hoogste aanslag); `ALL_KEYS` voor alles. Loslaten gaat altijd door.
    pub keys: [u8; 4],
    /// Alleen deze ingang (None: alle).
    pub port: Option<u8>,
    /// Het eigen instrument met deze preset, of (None) een instrument-plug-in.
    pub synth: Option<Preset>,
    /// De sampler (sampler.rs): plek in `LiveTargets::sounds`.
    pub sampler: Option<u8>,
    /// MIDI-effecten tussen het keyboard en het instrument (midifx.rs).
    pub fx: Option<crate::midifx::Spec>,
    /// Een extern instrument (alleen met een effectketen; zonder gaat de doorvoer rechtstreeks, midictl.rs): de noten
    /// gaan als `ExtEv` naar de uitgaande MIDI-thread.
    pub ext: bool,
}

/// Waar de noten van een doel heen gaan.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Dest {
    Synth(Preset),
    /// De sampler met dit geluid (plek in `LiveTargets::sounds`).
    Sampler(u8),
    Plugin,
    External,
}

impl LiveTarget {
    /// Of deze toets met deze aanslag hier klinkt (een laag met een bereik); loslaten (0) altijd.
    pub fn takes(&self, key: u8, vel: u8) -> bool {
        let [lo, hi, vlo, vhi] = self.keys;
        vel == 0 || (key >= lo && key <= hi && vel >= vlo && vel <= vhi)
    }

    pub fn dest(&self) -> Dest {
        match (self.ext, self.synth) {
            (true, _) => Dest::External,
            (false, _) if self.sampler.is_some() => Dest::Sampler(self.sampler.unwrap_or(0)),
            (false, Some(p)) => Dest::Synth(p),
            (false, None) => Dest::Plugin,
        }
    }
}

/// Een noot voor een extern instrument (door de MIDI-effecten), voor de uitgaande MIDI-thread: het spoor (plek in het
/// arrangement), toets, aanslag (0 is los) en wanneer hij weg moet.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ExtEv {
    pub track: u16,
    pub key: u8,
    pub vel: u8,
    pub at: Instant,
}

#[derive(Default)]
pub struct LiveTargets {
    pub list: Vec<LiveTarget>,
    /// De geluiden van de samplers in `list` (een stem houdt er een kloon van, zonder allocatie).
    pub sounds: Vec<Arc<crate::sampler::SamplerSound>>,
}

impl LiveTargets {
    pub fn plugin_tracks(&self) -> impl Iterator<Item = usize> + '_ {
        self.list.iter().filter(|t| t.dest() == Dest::Plugin).map(|t| t.track)
    }
}

/// Een opgenomen bericht: de plek op de tijdbalk (monsters) die je hoorde, de lusronde.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RecMsg {
    pub pos: f64,
    pub lap: u64,
    pub port: u8,
    pub key: u8,
    /// 0: los.
    pub vel: u8,
    /// Gespeeld terwijl er opgenomen werd; zonder: alleen meegenomen voor Capture MIDI.
    pub rec: bool,
    /// De afspeelronde (`starts` van de motor): Capture MIDI neemt de laatste.
    pub run: u64,
    /// 0: een noot. Anders een controller: `shm::CTL_*` plus 1, met `key` en `vel` als de twee databytes.
    pub ctl: u8,
    /// MIDI-kanaal (MPE: per noot een eigen kanaal; een noot-los via het pedaal krijgt dat van het pedaal).
    pub ch: u8,
}

/// Een opgenomen controller, in monsters op de tijdbalk: soort als `shm::CTL_*`, nummer (CC, of de toets bij aftertouch
/// per toets), waarde (pitch bend 0 tot 16383).
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecCc {
    pub pos: f64,
    pub lap: u64,
    pub port: u8,
    pub kind: u8,
    pub num: u8,
    pub v: u16,
    pub ch: u8,
}

/// Opgenomen controllers op hun plek, elke lusronde apart (zoals de noten in `assemble`).
pub fn assemble_ccs(events: &[RecMsg], looped: Option<(f64, f64)>) -> Vec<RecCc> {
    use ohmydaw_plugins::shm::{CTL_BEND, CTL_CC, CTL_POLY};
    let mut out: Vec<RecCc> = events
        .iter()
        .filter(|e| e.ctl > 0)
        .map(|e| {
            let (pos, lap) = norm_lap(e.pos, e.lap, looped);
            let kind = e.ctl - 1;
            let (num, v) = match kind {
                CTL_CC | CTL_POLY => (e.key, e.vel as u16),
                CTL_BEND => (0, (e.vel as u16) << 7 | e.key as u16),
                _ => (0, e.key as u16),
            };
            RecCc { pos, lap, port: e.port, kind, num, v, ch: e.ch }
        })
        .collect();
    out.sort_by(|a, b| a.lap.cmp(&b.lap).then(a.pos.total_cmp(&b.pos)));
    out
}

/// Een plek in een lus naar zijn ronde: na het eind hoort bij de volgende, voor het begin (de vertraging trok hem
/// terug over de grens) bij de vorige.
fn norm_lap(pos: f64, lap: u64, looped: Option<(f64, f64)>) -> (f64, u64) {
    match looped {
        Some((a, b)) if b > a => {
            let len = b - a;
            if pos >= b {
                (pos - len, lap + 1)
            } else if pos < a && lap > 0 {
                (pos + len, lap - 1)
            } else {
                (pos, lap)
            }
        }
        _ => (pos, lap),
    }
}

/// Een opgenomen noot, in monsters op de tijdbalk.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecNote {
    pub start: f64,
    pub length: f64,
    pub pitch: u8,
    pub vel: u8,
    pub lap: u64,
    pub port: u8,
    /// Het kanaal van de aanslag (MPE: de expressie van deze noot staat op dit kanaal).
    pub ch: u8,
}

/// Van berichten naar noten. Een ronde van een lus (`looped`, van tot in monsters) telt
/// apart: een plek na het eind hoort bij de volgende ronde, een plek voor het begin (de
/// vertraging trok hem terug over de grens) bij de vorige. Een noot die over de grens
/// loopt houdt op aan het eind van zijn ronde; wat aan het eind nog vastgehouden wordt
/// houdt op bij `end`.
pub fn assemble(events: &[RecMsg], looped: Option<(f64, f64)>, end: Option<(f64, u64)>) -> Vec<RecNote> {
    let norm = |pos: f64, lap: u64| norm_lap(pos, lap, looped);
    let mut open: Vec<(u8, u8, f64, u64, u8, u8)> = vec![];
    let mut out = vec![];
    let close = |o: (u8, u8, f64, u64, u8, u8), pos: f64, lap: u64, out: &mut Vec<RecNote>| {
        let (port, key, start, slap, vel, ch) = o;
        let stop = if lap != slap {
            match looped {
                Some((_, b)) => b,
                None => pos,
            }
        } else {
            pos
        };
        out.push(RecNote { start, length: (stop - start).max(1.0), pitch: key, vel, lap: slap, port, ch });
    };
    for e in events.iter().filter(|e| e.ctl == 0) {
        let (pos, lap) = norm(e.pos, e.lap);
        if let Some(i) = open.iter().position(|o| o.0 == e.port && o.1 == e.key) {
            // Los, of opnieuw aangeslagen: de vorige houdt hier op.
            let o = open.remove(i);
            close(o, pos, lap, &mut out);
        }
        if e.vel > 0 {
            open.push((e.port, e.key, pos, lap, e.vel, e.ch));
        }
    }
    for o in open {
        let (pos, lap) = match end {
            Some((p, l)) => norm(p, l),
            None => (o.2, o.3),
        };
        close(o, pos, lap, &mut out);
    }
    out.sort_by(|a, b| a.lap.cmp(&b.lap).then(a.start.total_cmp(&b.start)).then(a.pitch.cmp(&b.pitch)));
    out
}

/// Het sustainpedaal per ingang: een toets die je loslaat terwijl het pedaal ingetrapt is
/// klinkt door tot het pedaal omhoog gaat. Daarna ziet alles (eigen instrument, plug-ins,
/// opnemen) gewone noten.
pub struct Sustain {
    pedal: [bool; MAX_PORTS],
    down: [[bool; 128]; MAX_PORTS],
    held: [[bool; 128]; MAX_PORTS],
}

impl Default for Sustain {
    fn default() -> Sustain {
        Sustain { pedal: [false; MAX_PORTS], down: [[false; 128]; MAX_PORTS], held: [[false; 128]; MAX_PORTS] }
    }
}

impl Sustain {
    /// Geeft de noten door via `emit(toets, velocity)` (0: los).
    pub fn apply(&mut self, port: u8, kind: MsgKind, mut emit: impl FnMut(u8, u8)) {
        let p = (port as usize).min(MAX_PORTS - 1);
        match kind {
            MsgKind::Note { key, vel } => {
                let k = key as usize & 127;
                if vel > 0 {
                    if self.held[p][k] {
                        emit(key, 0);
                        self.held[p][k] = false;
                    }
                    self.down[p][k] = true;
                    emit(key, vel);
                } else if self.down[p][k] {
                    self.down[p][k] = false;
                    if self.pedal[p] {
                        self.held[p][k] = true;
                    } else {
                        emit(key, 0);
                    }
                }
            }
            MsgKind::Sustain(on) => {
                self.pedal[p] = on;
                if !on {
                    for k in 0..128 {
                        if self.held[p][k] {
                            self.held[p][k] = false;
                            emit(k as u8, 0);
                        }
                    }
                }
            }
            MsgKind::Ctl { .. } => {}
            MsgKind::AllOff => {
                for k in 0..128 {
                    if self.down[p][k] || self.held[p][k] {
                        self.down[p][k] = false;
                        self.held[p][k] = false;
                        emit(k as u8, 0);
                    }
                }
            }
        }
    }
}

/// Een stem van het eigen instrument.
#[derive(Clone, Copy)]
struct Voice {
    on: bool,
    track: usize,
    key: u8,
    vel: u8,
    preset: Preset,
    /// Het monster (van de eigen teller) waarop hij begon.
    t0: i64,
    /// Hoe lang de toets ingedrukt was, in monsters (None: nog ingedrukt).
    len: Option<i64>,
}

const SILENT: Voice = Voice {
    on: false,
    track: 0,
    key: 0,
    vel: 0,
    preset: Preset { ratio: 1.0, i0: 0.0, i1: 0.0, idecay: 1.0, attack: 0.01, decay: 1.0, sustain: 0.0, release: 0.01, level: 0.0, detune: 0.0 },
    t0: 0,
    len: None,
};

/// De ringen en gedeelde stand tussen MIDI-threads, uitgang, rekenthread en motor.
pub struct MidiSide {
    /// Naar de uitgang. Het slot delen alleen de MIDI-threads (en `inject`).
    pub tx: Arc<Mutex<rtrb::Producer<LiveMsg>>>,
    /// Opgenomen berichten, van de uitgang.
    pub rec_rx: rtrb::Consumer<RecMsg>,
    /// Noten voor externe instrumenten na de MIDI-effecten, naar de uitgaande MIDI-thread.
    pub ext_rx: rtrb::Consumer<ExtEv>,
}

/// De rekenkant van live spelen met een instrument-plug-in.
pub struct LiveRender {
    /// (spoor, event) van de uitgang.
    pub plug_rx: rtrb::Consumer<(u16, u32)>,
    /// Geluid bij stilstand (links, rechts) naar de uitgang.
    pub idle_tx: rtrb::Producer<(f32, f32)>,
}

/// De uitgangskant: leest de invoer, het eigen instrument, en wat de rekenthread bij
/// stilstand van plug-ins klaarzette.
pub struct Live {
    rx: rtrb::Consumer<LiveMsg>,
    plug_tx: rtrb::Producer<(u16, u32)>,
    idle_rx: rtrb::Consumer<(f32, f32)>,
    rec_tx: rtrb::Producer<RecMsg>,
    ext_tx: rtrb::Producer<ExtEv>,
    sustain: Sustain,
    voices: [Voice; MAX_VOICES],
    /// Per stem: het geluid van de sampler (None bij de synth) en de filtertoestand.
    snd: [Option<Arc<crate::sampler::SamplerSound>>; MAX_VOICES],
    vz: [[[f64; 2]; 2]; MAX_VOICES],
    /// Round robin (sampler.rs): per stem de hoeveelste noot op zijn toets, en de teller per toets.
    rr: [u32; MAX_VOICES],
    rr_count: [u32; 128],
    /// Druk per stem van de sampler (aftertouch per toets, 0 tot 1).
    press: [f64; MAX_VOICES],
    clock: i64,
    sr: f64,
    scratch: Vec<f32>,
    /// Per plek in de lijst doelen een MIDI-effectketen, vooraf gemaakt, met het spoor waar hij bij hoort.
    chains: Vec<crate::midifx::Chain>,
    chain_track: [Option<(usize, Dest)>; MAX_TARGETS],
}

/// Grootte van de ring met geluid bij stilstand.
pub const IDLE_RING: usize = 16384;

/// Alleen de ringen tussen de rekenthread en een nagebootste uitgang (`Simulated`).
#[allow(clippy::type_complexity)]
pub fn idle_link() -> (rtrb::Producer<(u16, u32)>, rtrb::Consumer<(f32, f32)>, LiveRender) {
    let (plug_tx, plug_rx) = rtrb::RingBuffer::<(u16, u32)>::new(16);
    let (idle_tx, idle_rx) = rtrb::RingBuffer::<(f32, f32)>::new(IDLE_RING);
    (plug_tx, idle_rx, LiveRender { plug_rx, idle_tx })
}

pub fn link(sample_rate: u32) -> (MidiSide, Live, LiveRender) {
    let (tx, rx) = rtrb::RingBuffer::<LiveMsg>::new(4096);
    let (plug_tx, plug_rx) = rtrb::RingBuffer::<(u16, u32)>::new(4096);
    let (idle_tx, idle_rx) = rtrb::RingBuffer::<(f32, f32)>::new(IDLE_RING);
    let (rec_tx, rec_rx) = rtrb::RingBuffer::<RecMsg>::new(1 << 17);
    let (ext_tx, ext_rx) = rtrb::RingBuffer::<ExtEv>::new(4096);
    (
        MidiSide { tx: Arc::new(Mutex::new(tx)), rec_rx, ext_rx },
        Live { rx, plug_tx, idle_rx, rec_tx, ext_tx, sustain: Sustain::default(), voices: [SILENT; MAX_VOICES],
            snd: std::array::from_fn(|_| None),
            vz: [[[0.0; 2]; 2]; MAX_VOICES],
            rr: [0; MAX_VOICES],
            rr_count: [0; 128],
            press: [0.0; MAX_VOICES],
            clock: 0,
            sr: sample_rate as f64,
            scratch: vec![0.0; 8192],
            chains: (0..MAX_TARGETS).map(|_| crate::midifx::Chain::new()).collect(),
            chain_track: [None; MAX_TARGETS],
        },
        LiveRender { plug_rx, idle_tx },
    )
}

/// Wat de uitgang per buffer over het afspelen weet.
pub struct Heard {
    pub playing: bool,
    /// Bewaren: transport loopt en de start is verwerkt (opnemen, of meenemen voor Capture MIDI).
    pub record: bool,
    /// MIDI-opname staat aan (anders telt het bericht alleen voor Capture MIDI).
    pub rec: bool,
    /// De afspeelronde.
    pub run: u64,
    /// De plek op de tijdbalk van het eerste monster van deze buffer (min wat er nog af te
    /// tellen is), en de lusronde aan het begin van de buffer.
    pub pos: f64,
    pub lap: u64,
    /// Buffer plus uitgangsvertraging in monsters: zo lang na het spelen hoor je dit monster.
    pub delay: f64,
}

/// Per spoor de versterking links en rechts (fader, pan, master), of None als het er niet is.
pub trait Gains {
    fn gains(&self, track: usize) -> Option<(f32, f32)>;
    fn peak(&self, track: usize, l: f32, r: f32);
}

impl Live {
    /// Eén buffer: berichten lezen, noten verdelen, het eigen instrument en het geluid van
    /// plug-ins bij stilstand optellen bij `l` en `r`. `now` is het begin van deze callback.
    pub fn process(&mut self, targets: &LiveTargets, heard: &Heard, now: Instant, g: &impl Gains, l: &mut [f32], r: &mut [f32]) -> usize {
        let frames = l.len();
        let mut count = 0;
        let span = frames as f64 / self.sr;
        while let Ok(m) = self.rx.pop() {
            count += 1;
            // Gespeeld `age` geleden: hoort een buffer na het spelen, dus op monster (B - age).
            let age = now.saturating_duration_since(m.at).as_secs_f64();
            let k = (((span - age) * self.sr).floor().max(0.0) as usize).min(frames.saturating_sub(1));
            // Controllers, pitch bend en aftertouch: meteen naar de instrument-plug-ins (het eigen instrument kent alleen
            // het sustainpedaal).
            if let MsgKind::Ctl { kind, a, b } = m.kind {
                if heard.record {
                    let _ = self.rec_tx.push(RecMsg { pos: heard.pos + k as f64 - heard.delay, lap: heard.lap, port: m.port, key: a, vel: b, rec: heard.rec, run: heard.run, ctl: kind + 1, ch: m.ch });
                }
                for t in targets.list.iter().filter(|t| t.dest() == Dest::Plugin && t.port.is_none_or(|p| p == m.port)) {
                    let _ = self.plug_tx.push((t.track as u16, ohmydaw_plugins::shm::NoteEvent::Ctl { frame: 0, kind, a, b }.pack()));
                }
                // Aftertouch per toets naar de sampler: de druk van de stem die op die toets klinkt (filter of volume).
                if kind == ohmydaw_plugins::shm::CTL_POLY {
                    for t in targets.list.iter().filter(|t| matches!(t.dest(), Dest::Sampler(_)) && t.port.is_none_or(|p| p == m.port)) {
                        for (vi, v) in self.voices.iter().enumerate() {
                            if v.on && v.track == t.track && v.key == a && v.len.is_none() && self.snd[vi].is_some() {
                                self.press[vi] = b as f64 / 127.0;
                            }
                        }
                    }
                }
                continue;
            }
            let (rec_tx, clock, chains) = (&mut self.rec_tx, self.clock, &mut self.chains);
            let mut out = Outs { voices: &mut self.voices, snd: &mut self.snd, vz: &mut self.vz, rr: &mut self.rr, rr_count: &mut self.rr_count, press: &mut self.press, sounds: &targets.sounds, plug_tx: &mut self.plug_tx, ext_tx: &mut self.ext_tx, now, clock, sr: self.sr };
            self.sustain.apply(m.port, m.kind, |key, vel| {
                if heard.record {
                    let _ = rec_tx.push(RecMsg { pos: heard.pos + k as f64 - heard.delay, lap: heard.lap, port: m.port, key, vel, rec: heard.rec, run: heard.run, ctl: 0, ch: m.ch });
                }
                for (i, t) in targets.list.iter().enumerate().filter(|(_, t)| t.port.is_none_or(|p| p == m.port) && t.takes(key, vel)) {
                    match (t.fx, chains.get_mut(i)) {
                        // Door de MIDI-effecten: eerst verzamelen, na het lezen rekent de keten de buffer.
                        (Some(_), Some(c)) => c.input_push(crate::midifx::Ev { t: clock + k as i64, key, vel }),
                        _ => out.send(t.track, t.dest(), key, vel, clock + k as i64),
                    }
                }
            });
        }
        // De MIDI-effectketens: wat binnenkwam plus wat ze gepland hadden (arpeggiator, echo's).
        let end = self.clock + frames as i64;
        for i in 0..MAX_TARGETS {
            let t = targets.list.get(i).filter(|t| t.fx.is_some());
            let here = t.map(|t| (t.track, t.dest()));
            let chain = &mut self.chains[i];
            let mut out = Outs { voices: &mut self.voices, snd: &mut self.snd, vz: &mut self.vz, rr: &mut self.rr, rr_count: &mut self.rr_count, press: &mut self.press, sounds: &targets.sounds, plug_tx: &mut self.plug_tx, ext_tx: &mut self.ext_tx, now, clock: self.clock, sr: self.sr };
            if self.chain_track[i] != here {
                // Een ander spoor (of geen keten meer) op deze plek: wat de keten liet klinken gaat los.
                if let Some((track, dest)) = self.chain_track[i] {
                    chain.release(self.clock, |e| out.send(track, dest, e.key, 0, e.t));
                }
                self.chain_track[i] = here;
            }
            let Some(t) = t else { continue };
            let (Some(spec), track, dest) = (t.fx, t.track, t.dest()) else { continue };
            chain.set(&spec, self.clock, |e| out.send(track, dest, e.key, 0, e.t));
            chain.run(end, self.sr, |e| out.send(track, dest, e.key, e.vel, e.t));
        }
        // Stemmen van een spoor dat geen doel meer is: loslaten.
        for v in self.voices.iter_mut().filter(|v| v.on && v.len.is_none()) {
            if !targets.list.iter().any(|t| t.track == v.track && (t.synth.is_some() || t.sampler.is_some())) {
                v.len = Some((self.clock - v.t0).max(1));
            }
        }
        self.render(g, l, r);
        // Plug-ins bij stilstand; tijdens het afspelen hoort hun geluid bij het afspelen.
        let n = self.idle_rx.slots();
        if heard.playing {
            if let Ok(c) = self.idle_rx.read_chunk(n) {
                c.commit_all();
            }
        } else {
            for i in 0..frames.min(n) {
                if let Ok((a, b)) = self.idle_rx.pop() {
                    l[i] += a;
                    r[i] += b;
                }
            }
        }
        self.clock += frames as i64;
        count
    }

    fn render(&mut self, g: &impl Gains, l: &mut [f32], r: &mut [f32]) {
        let frames = l.len();
        if self.scratch.len() < frames {
            self.scratch.resize(frames, 0.0);
        }
        // Per spoor: zijn stemmen samen, dan fader en pan.
        let mut done = [usize::MAX; MAX_VOICES];
        let mut nd = 0;
        for i in 0..MAX_VOICES {
            if !self.voices[i].on {
                continue;
            }
            let track = self.voices[i].track;
            if done[..nd].contains(&track) {
                continue;
            }
            done[nd] = track;
            nd += 1;
            let buf = &mut self.scratch[..frames];
            buf.fill(0.0);
            for vi in 0..MAX_VOICES {
                let v = &mut self.voices[vi];
                if !(v.on && v.track == track) {
                    continue;
                }
                let len = v.len.map(|n| n as f64 / self.sr).unwrap_or(f64::INFINITY);
                // De sampler (sampler.rs): de stem als mono-som, met zijn eigen filtertoestand.
                if let Some(s) = self.snd[vi].as_deref() {
                    let z = &mut self.vz[vi];
                    let mut ended = false;
                    // Druk per noot: eens per buffer (een filter uitrekenen kost sin en cos).
                    let (pg, filt) = if s.uses_press() { s.pressed(self.press[vi]) } else { (1.0, s.filter) };
                    for (j, out) in buf.iter_mut().enumerate() {
                        let at = self.clock + j as i64 - v.t0;
                        if at < 0 {
                            continue;
                        }
                        let Some(mut x) = s.voice(at, len, v.key as f64, v.vel as f64, self.rr[vi]) else {
                            ended = true;
                            break;
                        };
                        x[0] *= pg;
                        x[1] *= pg;
                        if let Some(f) = filt {
                            for c in 0..2 {
                                let y = f[0] * x[c] + z[c][0];
                                z[c][0] = f[1] * x[c] - f[3] * y + z[c][1];
                                z[c][1] = f[2] * x[c] - f[4] * y;
                                x[c] = y;
                            }
                        }
                        *out += ((x[0] + x[1]) * 0.5) as f32;
                        if v.len.is_some() && at as f64 / self.sr > s.duration(len, v.key as f64, v.vel as f64, self.rr[vi]) {
                            ended = true;
                            break;
                        }
                    }
                    if ended {
                        v.on = false;
                    }
                    continue;
                }
                let mut last = 0.0;
                for (j, out) in buf.iter_mut().enumerate() {
                    let at = self.clock + j as i64 - v.t0;
                    if at < 0 {
                        continue;
                    }
                    let t = at as f64 / self.sr;
                    last = t;
                    *out += v.preset.sample(t, len, v.key as f64, v.vel as f64) as f32;
                }
                if v.len.is_some() && last > len + v.preset.release {
                    v.on = false;
                }
            }
            match g.gains(track) {
                Some((gl, gr)) => {
                    let (mut pl, mut pr) = (0f32, 0f32);
                    for j in 0..frames {
                        let (a, b) = (buf[j] * gl, buf[j] * gr);
                        l[j] += a;
                        r[j] += b;
                        pl = pl.max(a.abs());
                        pr = pr.max(b.abs());
                    }
                    g.peak(track, pl, pr);
                }
                None => {
                    for v in self.voices.iter_mut().filter(|v| v.track == track) {
                        v.on = false;
                    }
                }
            }
        }
    }
}

/// Waar `Outs::send` een noot kwijt kan.
struct Outs<'a> {
    voices: &'a mut [Voice; MAX_VOICES],
    snd: &'a mut [Option<Arc<crate::sampler::SamplerSound>>; MAX_VOICES],
    vz: &'a mut [[[f64; 2]; 2]; MAX_VOICES],
    rr: &'a mut [u32; MAX_VOICES],
    rr_count: &'a mut [u32; 128],
    press: &'a mut [f64; MAX_VOICES],
    sounds: &'a [Arc<crate::sampler::SamplerSound>],
    plug_tx: &'a mut rtrb::Producer<(u16, u32)>,
    ext_tx: &'a mut rtrb::Producer<ExtEv>,
    /// Het begin van deze buffer, als tijd en als monster van de klok van `Live`.
    now: Instant,
    clock: i64,
    sr: f64,
}

impl Outs<'_> {
    fn send(&mut self, track: usize, dest: Dest, key: u8, vel: u8, at: i64) {
        match dest {
            Dest::External => {
                // Even ver na het begin van deze buffer als de noot erin valt.
                let after = std::time::Duration::from_secs_f64(((at - self.clock).max(0) as f64 / self.sr).min(10.0));
                let _ = self.ext_tx.push(ExtEv { track: track as u16, key, vel, at: self.now + after });
            }
            Dest::Synth(p) => send(self.voices, self.plug_tx, track, Some(p), key, vel, at),
            Dest::Sampler(k) => {
                let Some(sound) = self.sounds.get(k as usize) else { return };
                if let Some(slot) = voice(self.voices, track, SILENT.preset, key, vel, at) {
                    // Een kloon van de Arc: geen allocatie. De stem rekent met dit geluid tot hij klaar is.
                    self.snd[slot] = Some(sound.clone());
                    self.vz[slot] = [[0.0; 2]; 2];
                    self.press[slot] = 0.0;
                    if vel > 0 {
                        let c = &mut self.rr_count[(key & 127) as usize];
                        self.rr[slot] = *c;
                        *c = c.wrapping_add(1);
                    }
                }
            }
            Dest::Plugin => send(self.voices, self.plug_tx, track, None, key, vel, at),
        }
    }
}

/// Een noot naar het instrument van een spoor: een stem van het eigen instrument op monster `at`, of een event
/// voor de instrument-plug-in (die krijgt hem aan het begin van zijn volgende buffer).
fn send(voices: &mut [Voice; MAX_VOICES], plug_tx: &mut rtrb::Producer<(u16, u32)>, track: usize, synth: Option<Preset>, key: u8, vel: u8, at: i64) {
    match synth {
        Some(preset) => {
            voice(voices, track, preset, key, vel, at);
        }
        None => {
            let e = if vel > 0 {
                ohmydaw_plugins::shm::NoteEvent::On { frame: 0, key, vel }
            } else {
                ohmydaw_plugins::shm::NoteEvent::Off { frame: 0, key, vel: 0 }
            };
            let _ = plug_tx.push((track as u16, e.pack()));
        }
    }
}

/// Een noot aan of los op een stem van het eigen instrument.
/// Geeft de plek van een nieuwe stem (None bij loslaten).
fn voice(voices: &mut [Voice; MAX_VOICES], track: usize, preset: Preset, key: u8, vel: u8, at: i64) -> Option<usize> {
    if vel == 0 {
        for v in voices.iter_mut().filter(|v| v.on && v.track == track && v.key == key && v.len.is_none()) {
            v.len = Some((at - v.t0).max(1));
        }
        return None;
    }
    // Opnieuw aangeslagen: de vorige stem van deze toets laat los.
    for v in voices.iter_mut().filter(|v| v.on && v.track == track && v.key == key && v.len.is_none()) {
        v.len = Some((at - v.t0).max(1));
    }
    let slot = voices.iter().position(|v| !v.on).unwrap_or_else(|| {
        // Vol: de oudste weg.
        let mut best = 0;
        for (i, v) in voices.iter().enumerate() {
            if v.t0 < voices[best].t0 {
                best = i;
            }
        }
        best
    });
    voices[slot] = Voice { on: true, track, key, vel, preset, t0: at, len: None };
    Some(slot)
}

/// De MIDI-ingangen van deze computer, open zolang de motor draait. Een poort houdt zijn
/// nummer zolang de motor draait (ook als hij even weg is).
pub struct MidiInputs {
    tx: Arc<Mutex<rtrb::Producer<LiveMsg>>>,
    names: Mutex<Vec<String>>,
    open: Mutex<Vec<(String, midir::MidiInputConnection<()>)>>,
    /// Bediening, klok en MTC (midictl.rs): elk bericht gaat eerst daarheen.
    pub ctl: Arc<crate::midictl::Ctl>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub name: String,
    pub open: bool,
    /// Het nummer van de poort (zoals in de berichten van `Ctl::poll`).
    #[serde(default)]
    pub id: u8,
    /// Berichten tot nu toe (het lampje: verandert het, dan komt er iets binnen).
    #[serde(default)]
    pub activity: u64,
}

const CLIENT: &str = "OhMyDAW";

impl MidiInputs {
    pub fn new(tx: Arc<Mutex<rtrb::Producer<LiveMsg>>>) -> MidiInputs {
        MidiInputs { tx, names: Mutex::new(vec![]), open: Mutex::new(vec![]), ctl: Arc::new(crate::midictl::Ctl::default()) }
    }

    /// Het nummer van een poort (een nieuwe naam krijgt het volgende).
    pub fn port_id(&self, name: &str) -> u8 {
        let mut names = self.names.lock().unwrap();
        match names.iter().position(|n| n == name) {
            Some(i) => i.min(MAX_PORTS - 1) as u8,
            None => {
                names.push(name.to_string());
                (names.len() - 1).min(MAX_PORTS - 1) as u8
            }
        }
    }

    pub fn port_name(&self, id: u8) -> Option<String> {
        self.names.lock().unwrap().get(id as usize).cloned()
    }

    /// Nieuwe ingangen openen, verdwenen ingangen sluiten. Geeft de ingangen van nu.
    pub fn refresh(&self) -> Vec<PortInfo> {
        let Ok(probe) = midir::MidiInput::new(CLIENT) else { return vec![] };
        let now: Vec<(midir::MidiInputPort, String)> = probe
            .ports()
            .into_iter()
            .filter_map(|p| probe.port_name(&p).ok().map(|n| (p, n)))
            .collect();
        let mut open = self.open.lock().unwrap();
        open.retain(|(n, _)| now.iter().any(|(_, m)| m == n));
        let mut out = vec![];
        for (port, name) in &now {
            if !open.iter().any(|(n, _)| n == name) {
                let id = self.port_id(name);
                let tx = self.tx.clone();
                let ctl = self.ctl.clone();
                if let Ok(mut input) = midir::MidiInput::new(CLIENT) {
                    // Klok, MTC en MMC (sysex) wel (midictl.rs), active sensing niet.
                    input.ignore(midir::Ignore::ActiveSense);
                    let cb = move |_: u64, bytes: &[u8], _: &mut ()| {
                        let at = Instant::now();
                        if !ctl.feed(id, bytes, at) {
                            return;
                        }
                        if let Some(kind) = parse(bytes) {
                            if let Ok(mut t) = tx.lock() {
                                let _ = t.push(LiveMsg { port: id, ch: bytes[0] & 15, kind, at });
                            }
                        }
                    };
                    if let Ok(c) = input.connect(port, "ohmydaw-in", cb, ()) {
                        open.push((name.clone(), c));
                    }
                }
            }
            let id = self.port_id(name);
            let activity = self.ctl.act_in[id as usize].load(std::sync::atomic::Ordering::Relaxed);
            out.push(PortInfo { name: name.clone(), open: open.iter().any(|(n, _)| n == name), id, activity });
        }
        out
    }

    /// Een bericht alsof het van poort `port` kwam (proeven, en later een toetsenbord op het scherm).
    pub fn inject(&self, port: Option<&str>, bytes: &[u8]) -> bool {
        let id = port.map(|p| self.port_id(p)).unwrap_or(0);
        if !self.ctl.feed(id, bytes, Instant::now()) {
            // Alleen bediening (of ingeslikt): wel aangekomen.
            return true;
        }
        match parse(bytes) {
            Some(kind) => self.tx.lock().map(|mut t| t.push(LiveMsg { port: id, ch: bytes.first().map_or(0, |b| b & 15), kind, at: Instant::now() }).is_ok()).unwrap_or(false),
            None => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::synth::preset;

    #[test]
    fn berichten_lezen() {
        assert_eq!(parse(&[0x90, 60, 100]), Some(MsgKind::Note { key: 60, vel: 100 }));
        assert_eq!(parse(&[0x93, 60, 0]), Some(MsgKind::Note { key: 60, vel: 0 }));
        assert_eq!(parse(&[0x80, 61, 64]), Some(MsgKind::Note { key: 61, vel: 0 }));
        assert_eq!(parse(&[0xB0, 64, 127]), Some(MsgKind::Sustain(true)));
        assert_eq!(parse(&[0xB0, 64, 0]), Some(MsgKind::Sustain(false)));
        assert_eq!(parse(&[0xB0, 123, 0]), Some(MsgKind::AllOff));
        assert_eq!(parse(&[0xB0, 7, 100]), Some(MsgKind::Ctl { kind: 0, a: 7, b: 100 }));
        assert_eq!(parse(&[0xF8]), None);
        assert_eq!(parse(&[]), None);
    }

    #[test]
    fn sustain_houdt_vast_tot_het_pedaal_omhoog_gaat() {
        let mut s = Sustain::default();
        let mut got = vec![];
        let mut run = |s: &mut Sustain, k: MsgKind, got: &mut Vec<(u8, u8)>| s.apply(0, k, |a, b| got.push((a, b)));
        run(&mut s, MsgKind::Note { key: 60, vel: 90 }, &mut got);
        run(&mut s, MsgKind::Sustain(true), &mut got);
        run(&mut s, MsgKind::Note { key: 60, vel: 0 }, &mut got);
        assert_eq!(got, vec![(60, 90)]);
        // Opnieuw aanslaan terwijl hij doorklinkt: eerst los, dan aan.
        run(&mut s, MsgKind::Note { key: 60, vel: 70 }, &mut got);
        run(&mut s, MsgKind::Note { key: 60, vel: 0 }, &mut got);
        run(&mut s, MsgKind::Note { key: 64, vel: 80 }, &mut got);
        run(&mut s, MsgKind::Note { key: 64, vel: 0 }, &mut got);
        run(&mut s, MsgKind::Sustain(false), &mut got);
        // Het pedaal is nog ingetrapt: 60 en 64 klinken door tot het omhoog gaat.
        assert_eq!(got, vec![(60, 90), (60, 0), (60, 70), (64, 80), (60, 0), (64, 0)]);
        // Los zonder aan: niets.
        got.clear();
        run(&mut s, MsgKind::Note { key: 50, vel: 0 }, &mut got);
        assert!(got.is_empty());
    }

    fn m(pos: f64, lap: u64, key: u8, vel: u8) -> RecMsg {
        RecMsg { pos, lap, port: 0, key, vel, rec: true, run: 0, ctl: 0, ch: 0 }
    }

    #[test]
    fn noten_uit_berichten() {
        let ev = [m(100.0, 0, 60, 90), m(150.0, 0, 64, 70), m(200.0, 0, 60, 0), m(260.0, 0, 64, 0)];
        let n = assemble(&ev, None, None);
        assert_eq!(n.len(), 2);
        assert_eq!((n[0].start, n[0].length, n[0].pitch, n[0].vel), (100.0, 100.0, 60, 90));
        assert_eq!((n[1].start, n[1].length, n[1].pitch), (150.0, 110.0, 64));
    }

    #[test]
    fn aan_zonder_los_houdt_op_bij_het_eind_en_dubbel_aan_sluit_de_vorige() {
        let ev = [m(0.0, 0, 60, 90), m(50.0, 0, 60, 80), m(80.0, 0, 62, 70)];
        let n = assemble(&ev, None, Some((120.0, 0)));
        assert_eq!(n.iter().map(|x| (x.start, x.length, x.pitch)).collect::<Vec<_>>(), vec![(0.0, 50.0, 60), (50.0, 70.0, 60), (80.0, 40.0, 62)]);
    }

    #[test]
    fn lusrondes_apart_en_over_de_grens() {
        // Lus 1000..2000. Een noot op 2010 in ronde 0 hoort bij ronde 1 op 1010; een noot op
        // 990 in ronde 2 (terug over de grens getrokken) bij ronde 1 op 1990.
        let ev = [m(1100.0, 0, 60, 90), m(1200.0, 0, 60, 0), m(2010.0, 0, 62, 90), m(2050.0, 0, 62, 0), m(990.0, 2, 64, 90), m(1100.0, 2, 64, 0)];
        let n = assemble(&ev, Some((1000.0, 2000.0)), None);
        assert_eq!(n.iter().map(|x| (x.lap, x.start, x.pitch)).collect::<Vec<_>>(), vec![(0, 1100.0, 60), (1, 1010.0, 62), (1, 1990.0, 64)]);
        // Over de grens: houdt op aan het eind van zijn ronde.
        assert_eq!(n[2].length, 10.0);
    }

    struct G;
    impl Gains for G {
        fn gains(&self, _t: usize) -> Option<(f32, f32)> {
            Some((0.5, 0.5))
        }
        fn peak(&self, _t: usize, _l: f32, _r: f32) {}
    }

    #[test]
    fn laag_speelt_alleen_zijn_bereik() {
        // Een instrumentlaag (docs/layers.md) van C4 tot B4 vanaf aanslag 50: daarbuiten geen noot, loslaten altijd.
        let t = LiveTarget { keys: [60, 71, 50, 127], track: 0, port: None, synth: Some(preset("keys")), fx: None, ext: false, sampler: None };
        assert!(t.takes(60, 100) && t.takes(71, 50));
        assert!(!t.takes(59, 100) && !t.takes(72, 100) && !t.takes(65, 49));
        assert!(t.takes(30, 0), "loslaten gaat altijd door");
        let (side, mut live, _render) = link(48000);
        let targets = LiveTargets { list: vec![t], sounds: vec![] };
        let heard = Heard { playing: false, record: false, rec: false, run: 0, pos: 0.0, lap: 0, delay: 0.0 };
        let now = Instant::now();
        side.tx.lock().unwrap().push(LiveMsg { port: 0, ch: 0, kind: MsgKind::Note { key: 40, vel: 100 }, at: now }).unwrap();
        let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
        for _ in 0..4 {
            live.process(&targets, &heard, now, &G, &mut l, &mut r);
        }
        assert!(live.voices.iter().all(|v| !v.on), "een toets buiten het bereik klinkt niet");
        side.tx.lock().unwrap().push(LiveMsg { port: 0, ch: 0, kind: MsgKind::Note { key: 64, vel: 100 }, at: now }).unwrap();
        live.process(&targets, &heard, now, &G, &mut l, &mut r);
        assert!(live.voices.iter().any(|v| v.on && v.key == 64), "binnen het bereik wel");
    }

    #[test]
    fn live_spelen_klinkt_en_houdt_op() {
        let sr = 48000;
        let (side, mut live, _render) = link(sr);
        let targets = LiveTargets { list: vec![LiveTarget { keys: crate::midiin::ALL_KEYS, track: 0, port: None, synth: Some(preset("keys")), fx: None, ext: false, sampler: None }], sounds: vec![] };
        let heard = Heard { playing: false, record: false, rec: false, run: 0, pos: 0.0, lap: 0, delay: 0.0 };
        let t = Instant::now();
        side.tx.lock().unwrap().push(LiveMsg { port: 0, ch: 0, kind: MsgKind::Note { key: 60, vel: 100 }, at: t }).unwrap();
        let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
        live.process(&targets, &heard, t, &G, &mut l, &mut r);
        // Gespeeld op het moment van de callback: hoort op het laatste monster.
        assert!(l[..255].iter().all(|v| *v == 0.0));
        let mut loud = 0f32;
        for _ in 0..20 {
            l.fill(0.0);
            r.fill(0.0);
            live.process(&targets, &heard, t, &G, &mut l, &mut r);
            loud = loud.max(l.iter().fold(0f32, |m, v| m.max(v.abs())));
        }
        assert!(loud > 0.01, "{loud}");
        side.tx.lock().unwrap().push(LiveMsg { port: 0, ch: 0, kind: MsgKind::Note { key: 60, vel: 0 }, at: t }).unwrap();
        // Na de release (0,25 s) stil, en de stem is vrij.
        for _ in 0..60 {
            l.fill(0.0);
            live.process(&targets, &heard, t, &G, &mut l, &mut r);
        }
        assert!(l.iter().all(|v| *v == 0.0));
        assert!(live.voices.iter().all(|v| !v.on));
    }

    #[test]
    fn controllers_bend_en_aftertouch_naar_plugins() {
        use ohmydaw_plugins::shm::{NoteEvent, CTL_BEND, CTL_CC, CTL_PRESSURE, CTL_PROGRAM};
        assert_eq!(parse(&[0xB0, 1, 64]), Some(MsgKind::Ctl { kind: CTL_CC, a: 1, b: 64 }));
        assert_eq!(parse(&[0xE3, 0, 64]), Some(MsgKind::Ctl { kind: CTL_BEND, a: 0, b: 64 }));
        assert_eq!(parse(&[0xD0, 90]), Some(MsgKind::Ctl { kind: CTL_PRESSURE, a: 90, b: 0 }));
        assert_eq!(parse(&[0xC0, 5]), Some(MsgKind::Ctl { kind: CTL_PROGRAM, a: 5, b: 0 }));
        let (side, mut live, mut render) = link(48000);
        // Een plug-in-spoor krijgt ze, het eigen instrument niet, een spoor op een andere ingang ook niet.
        let targets = LiveTargets {
            list: vec![
                LiveTarget { keys: crate::midiin::ALL_KEYS, track: 2, port: None, synth: None, fx: None, ext: false, sampler: None },
                LiveTarget { keys: crate::midiin::ALL_KEYS, track: 0, port: None, synth: Some(preset("keys")), fx: None, ext: false, sampler: None },
                LiveTarget { keys: crate::midiin::ALL_KEYS, track: 3, port: Some(1), synth: None, fx: None, ext: false, sampler: None },
            ],
            sounds: vec![],
        };
        let heard = Heard { playing: false, record: false, rec: false, run: 0, pos: 0.0, lap: 0, delay: 0.0 };
        let t = Instant::now();
        for bytes in [[0xB0u8, 1, 64], [0xE0, 0, 96], [0xD0, 90, 0]] {
            side.tx.lock().unwrap().push(LiveMsg { port: 0, ch: 0, kind: parse(&bytes).unwrap(), at: t }).unwrap();
        }
        let (mut l, mut r) = (vec![0f32; 64], vec![0f32; 64]);
        live.process(&targets, &heard, t, &G, &mut l, &mut r);
        let mut got = vec![];
        while let Ok(e) = render.plug_rx.pop() {
            got.push(e);
        }
        let ctl = |kind, a, b| (2u16, NoteEvent::Ctl { frame: 0, kind, a, b }.pack());
        assert_eq!(got, vec![ctl(CTL_CC, 1, 64), ctl(CTL_BEND, 0, 96), ctl(CTL_PRESSURE, 90, 0)]);
        assert!(live.voices.iter().all(|v| !v.on));
    }

    #[test]
    fn aftertouch_per_toets_naar_plugin_sampler_en_opname() {
        use ohmydaw_plugins::shm::{NoteEvent, CTL_POLY};
        assert_eq!(parse(&[0xA2, 60, 99]), Some(MsgKind::Ctl { kind: CTL_POLY, a: 60, b: 99 }));
        let sp: crate::sampler::SamplerSpec = serde_json::from_str(r#"{"takeId":"t","mode":"oneshot","pressTo":"volume"}"#).unwrap();
        let snd = Arc::new(crate::sampler::SamplerSound::new(&sp, vec![vec![0.1; 48000]], 48000));
        let targets = LiveTargets {
            list: vec![
                LiveTarget { keys: crate::midiin::ALL_KEYS, track: 2, port: None, synth: None, fx: None, ext: false, sampler: None },
                LiveTarget { keys: crate::midiin::ALL_KEYS, track: 5, port: None, synth: None, fx: None, ext: false, sampler: Some(0) },
            ],
            sounds: vec![snd],
        };
        let (side, mut live, mut render) = link(48000);
        let mut rec = side.rec_rx;
        let heard = Heard { playing: true, record: true, rec: true, run: 1, pos: 0.0, lap: 0, delay: 0.0 };
        let t = Instant::now();
        let send = |bytes: [u8; 3]| side.tx.lock().unwrap().push(LiveMsg { port: 0, ch: 0, kind: parse(&bytes).unwrap(), at: t }).unwrap();
        let peak = |l: &[f32]| l.iter().fold(0f32, |m, v| m.max(v.abs()));
        send([0x90, 60, 127]);
        send([0x90, 64, 127]);
        let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
        live.process(&targets, &heard, t, &G, &mut l, &mut r);
        let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
        live.process(&targets, &heard, t, &G, &mut l, &mut r);
        let before = peak(&l);
        assert!(before > 0.05, "{before}");
        // Volle druk op toets 60: die stem +12 dB, toets 64 blijft.
        send([0xA0, 60, 127]);
        let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
        live.process(&targets, &heard, t, &G, &mut l, &mut r);
        let after = peak(&l);
        let want = before / 2.0 * (1.0 + 10f32.powf(12.0 / 20.0));
        assert!((after - want).abs() < want * 0.01, "{after} {want}");
        let pressed: Vec<f64> = live.press.iter().copied().filter(|&p| p > 0.0).collect();
        assert_eq!(pressed, vec![1.0]);
        // De plug-in krijgt het als controller, de opname bewaart toets en druk.
        let mut got = vec![];
        while let Ok(e) = render.plug_rx.pop() {
            got.push(e);
        }
        assert!(got.contains(&(2u16, NoteEvent::Ctl { frame: 0, kind: CTL_POLY, a: 60, b: 127 }.pack())));
        let mut msgs = vec![];
        while let Ok(m) = rec.pop() {
            msgs.push(m);
        }
        let ccs = assemble_ccs(&msgs, None);
        assert_eq!(ccs.iter().map(|c| (c.kind, c.num, c.v)).collect::<Vec<_>>(), vec![(CTL_POLY, 60, 127)]);
    }

    #[test]
    fn controllers_opnemen() {
        use ohmydaw_plugins::shm::{CTL_BEND, CTL_CC, CTL_PRESSURE};
        let (side, mut live, _render) = link(1000);
        let mut rec = side.rec_rx;
        let heard = Heard { playing: true, record: true, rec: true, run: 1, pos: 5000.0, lap: 0, delay: 0.0 };
        let t = Instant::now();
        for bytes in [[0xB0u8, 1, 64], [0xE0, 0, 96], [0x90, 60, 100]] {
            side.tx.lock().unwrap().push(LiveMsg { port: 0, ch: 0, kind: parse(&bytes).unwrap(), at: t }).unwrap();
        }
        let (mut l, mut r) = (vec![0f32; 100], vec![0f32; 100]);
        live.process(&LiveTargets::default(), &heard, t, &G, &mut l, &mut r);
        let mut msgs = vec![];
        while let Ok(m) = rec.pop() {
            msgs.push(m);
        }
        assert_eq!(msgs.len(), 3);
        // De noot staat los van de controllers; de controllers op hun plek met hun waarde.
        assert_eq!(assemble(&msgs, None, None).len(), 1);
        let ccs = assemble_ccs(&msgs, None);
        assert_eq!(ccs.iter().map(|c| (c.kind, c.num, c.v)).collect::<Vec<_>>(), vec![(CTL_CC, 1, 64), (CTL_BEND, 0, 96 << 7)]);
        assert_eq!(ccs[0].pos, 5099.0);
        // In een lus: na het eind hoort bij de volgende ronde.
        let late = RecMsg { pos: 2100.0, lap: 0, port: 0, key: 90, vel: 0, rec: true, run: 1, ctl: CTL_PRESSURE + 1, ch: 0 };
        let c = &assemble_ccs(&[late], Some((1000.0, 2000.0)))[0];
        assert_eq!((c.pos, c.lap, c.kind, c.v), (1100.0, 1, CTL_PRESSURE, 90));
    }

    #[test]
    fn mpe_kanalen_opnemen() {
        // Een MPE-keyboard: elke noot een eigen kanaal, met pitch bend op dat kanaal.
        let (side, mut live, _render) = link(1000);
        let mut rec = side.rec_rx;
        let heard = Heard { playing: true, record: true, rec: true, run: 1, pos: 0.0, lap: 0, delay: 0.0 };
        let t = Instant::now();
        for bytes in [[0x91u8, 60, 100], [0x92, 64, 90], [0xE2, 0, 80], [0x81, 60, 0]] {
            side.tx.lock().unwrap().push(LiveMsg { port: 0, ch: bytes[0] & 15, kind: parse(&bytes).unwrap(), at: t }).unwrap();
        }
        let (mut l, mut r) = (vec![0f32; 50], vec![0f32; 50]);
        live.process(&LiveTargets::default(), &heard, t, &G, &mut l, &mut r);
        let mut msgs = vec![];
        while let Ok(m) = rec.pop() {
            msgs.push(m);
        }
        let notes = assemble(&msgs, None, Some((100.0, 0)));
        assert_eq!(notes.iter().map(|n| (n.pitch, n.ch)).collect::<Vec<_>>(), vec![(60, 1), (64, 2)]);
        let ccs = assemble_ccs(&msgs, None);
        assert_eq!(ccs.iter().map(|c| (c.kind, c.ch, c.v)).collect::<Vec<_>>(), vec![(ohmydaw_plugins::shm::CTL_BEND, 2, 80 << 7)]);
    }

    #[test]
    fn live_door_de_midi_effecten() {
        use crate::midifx::{Kind, Spec, Stage};
        let (side, mut live, mut render) = link(48000);
        // Akkoord (drieklank in C) op het eigen instrument, en een echo op een plug-in-spoor.
        let mut chord = Spec { scale: 0b1010_1011_0101, bpm: 120.0, n: 1, ..Default::default() };
        chord.stages[0] = Stage { kind: Kind::Chord, p: [0.0; 4] };
        let mut echo = Spec { bpm: 120.0, n: 1, ..Default::default() };
        echo.stages[0] = Stage { kind: Kind::Echo, p: [0.25, 1.0, 0.5, 0.0] };
        let targets = LiveTargets {
            list: vec![LiveTarget { keys: crate::midiin::ALL_KEYS, track: 0, port: None, synth: Some(preset("keys")), fx: Some(chord), ext: false, sampler: None }, LiveTarget { keys: crate::midiin::ALL_KEYS, track: 1, port: None, synth: None, fx: Some(echo), ext: false, sampler: None }],
            sounds: vec![],
        };
        let heard = Heard { playing: false, record: false, rec: false, run: 0, pos: 0.0, lap: 0, delay: 0.0 };
        let t = Instant::now();
        side.tx.lock().unwrap().push(LiveMsg { port: 0, ch: 0, kind: MsgKind::Note { key: 60, vel: 100 }, at: t }).unwrap();
        let (mut l, mut r) = (vec![0f32; 512], vec![0f32; 512]);
        live.process(&targets, &heard, t, &G, &mut l, &mut r);
        let mut keys: Vec<u8> = live.voices.iter().filter(|v| v.on).map(|v| v.key).collect();
        keys.sort();
        assert_eq!(keys, vec![60, 64, 67]);
        // De plug-in krijgt de noot meteen en een tel (24000 monsters) later de echo, zachter.
        let mut got = vec![];
        for _ in 0..60 {
            live.process(&targets, &heard, t, &G, &mut l, &mut r);
            while let Ok((track, e)) = render.plug_rx.pop() {
                got.push((track, e));
            }
        }
        let on = |vel| ohmydaw_plugins::shm::NoteEvent::On { frame: 0, key: 60, vel }.pack();
        assert_eq!(got, vec![(1, on(100)), (1, on(50))]);
        // Het spoor is geen doel meer: wat de keten liet klinken gaat los.
        live.process(&LiveTargets::default(), &heard, t, &G, &mut l, &mut r);
        assert!(live.voices.iter().filter(|v| v.on).all(|v| v.len.is_some()));
        let off = ohmydaw_plugins::shm::NoteEvent::Off { frame: 0, key: 60, vel: 0 }.pack();
        let mut offs = 0;
        while let Ok((_, e)) = render.plug_rx.pop() {
            offs += (e == off) as usize;
        }
        assert_eq!(offs, 1, "één los per klinkende toets");
    }

    #[test]
    fn extern_instrument_door_de_midi_effecten() {
        use crate::midifx::{Kind, Spec, Stage};
        let (side, mut live, _render) = link(48000);
        let mut ext = side.ext_rx;
        // Een echo op een spoor met een extern instrument: de noot meteen, een kwart tel (0,125 s bij 120) later de echo.
        let mut echo = Spec { bpm: 120.0, n: 1, ..Default::default() };
        echo.stages[0] = Stage { kind: Kind::Echo, p: [0.25, 1.0, 0.5, 0.0] };
        let targets = LiveTargets { list: vec![LiveTarget { keys: crate::midiin::ALL_KEYS, track: 3, port: None, synth: None, fx: Some(echo), ext: true, sampler: None }], sounds: vec![] };
        // Een extern doel krijgt geen events voor plug-ins en ook niet de rekenthread.
        assert_eq!(targets.plugin_tracks().count(), 0);
        let heard = Heard { playing: false, record: false, rec: false, run: 0, pos: 0.0, lap: 0, delay: 0.0 };
        let t = Instant::now();
        side.tx.lock().unwrap().push(LiveMsg { port: 0, ch: 0, kind: MsgKind::Note { key: 60, vel: 100 }, at: t }).unwrap();
        let (mut l, mut r) = (vec![0f32; 512], vec![0f32; 512]);
        let mut got = vec![];
        for i in 0..60u32 {
            // Elke buffer begint 512 monsters later.
            let now = t + std::time::Duration::from_secs_f64(i as f64 * 512.0 / 48000.0);
            live.process(&targets, &heard, now, &G, &mut l, &mut r);
            while let Ok(e) = ext.pop() {
                got.push(e);
            }
        }
        assert!(l.iter().all(|x| *x == 0.0), "geen geluid van het eigen instrument");
        let ons: Vec<_> = got.iter().filter(|e| e.vel > 0).map(|e| (e.track, e.key, e.vel)).collect();
        assert_eq!(ons, vec![(3, 60, 100), (3, 60, 50)]);
        let echo_at = got.iter().filter(|e| e.vel > 0).nth(1).unwrap().at.duration_since(t).as_secs_f64();
        // De noot valt op het laatste monster van de eerste buffer (511), de echo 6000 monsters later.
        assert!((echo_at - (511.0 + 6000.0) / 48000.0).abs() < 1e-5, "{echo_at}");
        // Het spoor is geen doel meer: los, via dezelfde weg.
        live.process(&LiveTargets::default(), &heard, t, &G, &mut l, &mut r);
        let mut offs = 0;
        while let Ok(e) = ext.pop() {
            offs += (e.vel == 0 && e.key == 60) as usize;
        }
        assert!(offs >= 1);
    }

    #[test]
    fn opnemen_zet_de_plek_die_je_hoorde() {
        let (side, mut live, _render) = link(1000);
        let mut rec = side.rec_rx;
        let targets = LiveTargets::default();
        let t = Instant::now();
        // Buffer van 100 monsters op plek 5000; de noot kwam net binnen (hoort op monster 99),
        // vertraging buffer plus uitgang = 130.
        let heard = Heard { playing: true, record: true, rec: true, run: 7, pos: 5000.0, lap: 3, delay: 130.0 };
        side.tx.lock().unwrap().push(LiveMsg { port: 2, ch: 0, kind: MsgKind::Note { key: 67, vel: 101 }, at: t }).unwrap();
        let (mut l, mut r) = (vec![0f32; 100], vec![0f32; 100]);
        live.process(&targets, &heard, t, &G, &mut l, &mut r);
        assert_eq!(rec.pop().unwrap(), RecMsg { pos: 5000.0 + 99.0 - 130.0, lap: 3, port: 2, key: 67, vel: 101, rec: true, run: 7, ctl: 0, ch: 0 });
    }

    #[test]
    fn zonder_opnemen_alleen_voor_capture() {
        let (side, mut live, _render) = link(1000);
        let mut rec = side.rec_rx;
        let t = Instant::now();
        let heard = Heard { playing: true, record: true, rec: false, run: 4, pos: 0.0, lap: 0, delay: 0.0 };
        side.tx.lock().unwrap().push(LiveMsg { port: 0, ch: 0, kind: MsgKind::Note { key: 60, vel: 90 }, at: t }).unwrap();
        let (mut l, mut r) = (vec![0f32; 100], vec![0f32; 100]);
        live.process(&LiveTargets::default(), &heard, t, &G, &mut l, &mut r);
        let m = rec.pop().unwrap();
        assert!(!m.rec);
        assert_eq!(m.run, 4);
    }

    #[test]
    fn een_plug_in_doel_krijgt_events() {
        let (side, mut live, mut render) = link(1000);
        let targets = LiveTargets { list: vec![LiveTarget { keys: crate::midiin::ALL_KEYS, track: 4, port: Some(1), synth: None, fx: None, ext: false, sampler: None }], sounds: vec![] };
        let heard = Heard { playing: true, record: false, rec: false, run: 0, pos: 0.0, lap: 0, delay: 0.0 };
        let t = Instant::now();
        side.tx.lock().unwrap().push(LiveMsg { port: 1, ch: 0, kind: MsgKind::Note { key: 40, vel: 50 }, at: t }).unwrap();
        // Andere poort: niet voor dit spoor.
        side.tx.lock().unwrap().push(LiveMsg { port: 0, ch: 0, kind: MsgKind::Note { key: 41, vel: 50 }, at: t }).unwrap();
        let (mut l, mut r) = (vec![0f32; 64], vec![0f32; 64]);
        live.process(&targets, &heard, t, &G, &mut l, &mut r);
        let (track, e) = render.plug_rx.pop().unwrap();
        assert_eq!((track, ohmydaw_plugins::shm::NoteEvent::unpack(e)), (4, ohmydaw_plugins::shm::NoteEvent::On { frame: 0, key: 40, vel: 50 }));
        assert!(render.plug_rx.pop().is_err());
    }
}
