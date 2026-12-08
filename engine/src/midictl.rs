//! MIDI voor bediening en naar buiten (docs/midi.md, "Bediening"): alles wat geen noot voor een
//! instrument is.
//!
//! - **Naar het scherm**: elk kanaalbericht van elke ingang (noten, CC, pitch bend, aftertouch,
//!   programma) gaat met poort en tijd in een rij die het scherm leegt (`poll`). MIDI learn,
//!   Mackie Control en HUI rekenen daar (src/lib/midiLearn.ts, src/lib/surface.ts).
//! - **Inslikken**: een noot of CC die aan een knop hangt, alle noten tijdens het leren, en alles
//!   van een poort die alleen bedient (een bedieningspaneel) speelt geen instrument.
//! - **Klok en MTC als ingang**: tikken (0xF8) worden een tempo per poort; start, stop en verder
//!   gaan naar het scherm; MTC-kwartframes worden een plek in seconden.
//! - **Uitgangen**: elke MIDI-uitgang open (ook later aangesloten, net als de ingangen), sturen
//!   vanaf het scherm (`send`), MIDI-doorvoer van een keyboard naar een spoor met een extern
//!   instrument, en de thread `ohmydaw-midi-out`: MIDI-klok, MTC en de noten van sporen met een
//!   extern instrument, op het moment dat je het geluid hoort (de klok van de uitgang).
//!
//! Niets hiervan draait in de audiothread: de callbacks van midir en eigen threads. De audiothread
//! schrijft alleen de klok (`OutputClock`) en leest niets van hier.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::midiin::MAX_PORTS;

/// Een vaste nultijd voor de hele motor: tijden als nanoseconden sinds dit moment.
pub fn base() -> Instant {
    static BASE: OnceLock<Instant> = OnceLock::new();
    *BASE.get_or_init(Instant::now)
}
pub fn nanos_at(t: Instant) -> u64 {
    t.saturating_duration_since(base()).as_nanos() as u64
}

/// Een bericht voor het scherm.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
pub struct CtlMsg {
    pub port: u8,
    pub bytes: [u8; 3],
    /// Milliseconden sinds `base`.
    pub ms: f64,
}

/// Zoveel berichten wachten hoogstens op het scherm (daarna gaan de oudste weg).
const QUEUE: usize = 8192;

/// Wat een poort doet met noten.
pub const ROLE_PLAY: u8 = 0;
/// Alleen bedienen (een bedieningspaneel, of een controller zonder toetsen): geen noten naar instrumenten.
pub const ROLE_CONTROL: u8 = 1;

/// Klok als ingang, per poort.
#[derive(Default)]
struct ClockIn {
    last_ns: AtomicU64,
    /// Gemiddelde tijd tussen twee tikken (ns), 0 = onbekend.
    avg_ns: AtomicU64,
    ticks: AtomicU64,
}

/// MTC als ingang, per poort: de acht stukjes en de plek die ze samen geven.
#[derive(Default, Clone, Copy)]
struct MtcIn {
    nibbles: [u8; 8],
    seen: u8,
}

#[derive(Clone, Debug)]
pub struct Thru {
    /// Van deze ingang (None: alle).
    pub from: Option<u8>,
    pub to: String,
    /// 0..15
    pub channel: u8,
    /// Ook noten. Niet als het spoor MIDI-effecten heeft: dan gaan de noten door de keten (midiin.rs) en via
    /// `ExtEv` naar de uitgaande thread; controllers gaan wel rechtstreeks.
    pub notes: bool,
}

pub struct Ctl {
    queue: Mutex<VecDeque<CtlMsg>>,
    dropped: AtomicU64,
    /// Noten die aan een knop hangen: per poort, kanaal en toets een bit.
    swallow_note: Vec<AtomicU64>,
    swallow_cc: Vec<AtomicU64>,
    role: [AtomicU8; MAX_PORTS],
    learning: AtomicBool,
    /// Berichten per poort, in en uit (voor de lampjes).
    pub act_in: [AtomicU64; MAX_PORTS],
    pub act_out: [AtomicU64; MAX_PORTS],
    clock: [ClockIn; MAX_PORTS],
    mtc: Mutex<[MtcIn; MAX_PORTS]>,
    /// De plek van MTC als ingang (seconden als f64-bits, u64::MAX = niets), per poort.
    mtc_pos: [AtomicU64; MAX_PORTS],
    thru: Mutex<Vec<Thru>>,
    outputs: OnceLock<Arc<MidiOutputs>>,
}

const BITS: usize = MAX_PORTS * 16 * 128 / 64;

fn bit(port: u8, ch: u8, n: u8) -> (usize, u64) {
    let i = ((port as usize).min(MAX_PORTS - 1) * 16 + (ch as usize & 15)) * 128 + (n as usize & 127);
    (i / 64, 1u64 << (i % 64))
}

impl Default for Ctl {
    fn default() -> Ctl {
        Ctl {
            queue: Mutex::new(VecDeque::with_capacity(QUEUE)),
            dropped: AtomicU64::new(0),
            swallow_note: (0..BITS).map(|_| AtomicU64::new(0)).collect(),
            swallow_cc: (0..BITS).map(|_| AtomicU64::new(0)).collect(),
            role: std::array::from_fn(|_| AtomicU8::new(ROLE_PLAY)),
            learning: AtomicBool::new(false),
            act_in: std::array::from_fn(|_| AtomicU64::new(0)),
            act_out: std::array::from_fn(|_| AtomicU64::new(0)),
            clock: std::array::from_fn(|_| ClockIn::default()),
            mtc: Mutex::new([MtcIn::default(); MAX_PORTS]),
            mtc_pos: std::array::from_fn(|_| AtomicU64::new(u64::MAX)),
            thru: Mutex::new(vec![]),
            outputs: OnceLock::new(),
        }
    }
}

/// Een gekoppeld bericht dat geen instrument mag spelen.
#[derive(Clone, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Swallow {
    pub port: u8,
    /// "note" of "cc".
    pub kind: String,
    pub channel: u8,
    pub number: u8,
}

impl Ctl {
    pub fn set_outputs(&self, o: Arc<MidiOutputs>) {
        let _ = self.outputs.set(o);
    }

    /// Een bericht van een ingang. Geeft true als het (ook) naar de instrumenten mag.
    pub fn feed(&self, port: u8, bytes: &[u8], at: Instant) -> bool {
        let Some(&status) = bytes.first() else { return false };
        let p = (port as usize).min(MAX_PORTS - 1);
        self.act_in[p].fetch_add(1, Ordering::Relaxed);
        let ns = nanos_at(at);
        match status {
            0xF8 => {
                let c = &self.clock[p];
                let last = c.last_ns.swap(ns, Ordering::AcqRel);
                if last != 0 && ns > last {
                    let dt = ns - last;
                    let avg = c.avg_ns.load(Ordering::Acquire);
                    // Een gat van meer dan 0,5 s is een nieuwe start: opnieuw meten.
                    let next = if avg == 0 || dt > 500_000_000 { dt } else { (avg * 23 + dt) / 24 };
                    c.avg_ns.store(next, Ordering::Release);
                }
                c.ticks.fetch_add(1, Ordering::Relaxed);
                return false;
            }
            0xFA | 0xFB | 0xFC => {
                if status == 0xFA {
                    self.clock[p].avg_ns.store(0, Ordering::Release);
                }
                self.push(CtlMsg { port, bytes: [status, 0, 0], ms: ns as f64 / 1e6 });
                return false;
            }
            0xF1 => {
                if let Some(&d) = bytes.get(1) {
                    let mut m = self.mtc.lock().unwrap();
                    let st = &mut m[p];
                    let piece = (d >> 4) as usize & 7;
                    st.nibbles[piece] = d & 0x0F;
                    st.seen |= 1 << piece;
                    if piece == 7 && st.seen == 0xFF {
                        if let Some(sec) = mtc_seconds(&st.nibbles) {
                            self.mtc_pos[p].store(sec.to_bits(), Ordering::Release);
                        }
                        st.seen = 0;
                    }
                }
                return false;
            }
            // MIDI Machine Control: F0 7F <apparaat> 06 <commando> F7, als [F0, 06, commando].
            0xF0 => {
                if bytes.len() >= 6 && bytes[1] == 0x7F && bytes[3] == 0x06 {
                    self.push(CtlMsg { port, bytes: [0xF0, 0x06, bytes[4] & 0x7F], ms: ns as f64 / 1e6 });
                }
                return false;
            }
            s if s >= 0xF0 => return false,
            _ => {}
        }
        let kind = status & 0xF0;
        let ch = status & 0x0F;
        let d1 = bytes.get(1).copied().unwrap_or(0) & 0x7F;
        let d2 = bytes.get(2).copied().unwrap_or(0) & 0x7F;
        self.push(CtlMsg { port, bytes: [status, d1, d2], ms: ns as f64 / 1e6 });
        if self.role[p].load(Ordering::Relaxed) == ROLE_CONTROL {
            return false;
        }
        match kind {
            0x80 | 0x90 => {
                if self.learning.load(Ordering::Relaxed) {
                    return false;
                }
                let (i, m) = bit(port, ch, d1);
                if self.swallow_note[i].load(Ordering::Relaxed) & m != 0 {
                    return false;
                }
                self.thru(port, kind, d1, d2);
                true
            }
            0xB0 => {
                let (i, m) = bit(port, ch, d1);
                if self.swallow_cc[i].load(Ordering::Relaxed) & m != 0 {
                    return false;
                }
                // Alle controllers gaan door naar een extern instrument en (als ze niet aan een knop hangen)
                // naar de instrumenten (midiin.rs).
                self.thru(port, kind, d1, d2);
                true
            }
            // Pitch bend, aftertouch (per kanaal en per toets) en programmawissel: door, en naar de instrumenten.
            0xE0 | 0xD0 | 0xC0 | 0xA0 => {
                self.thru(port, kind, d1, d2);
                !self.learning.load(Ordering::Relaxed)
            }
            _ => false,
        }
    }

    fn thru(&self, port: u8, kind: u8, d1: u8, d2: u8) {
        let Some(outs) = self.outputs.get() else { return };
        let list = self.thru.lock().unwrap();
        for t in list.iter().filter(|t| t.from.is_none_or(|f| f == port) && (t.notes || !matches!(kind, 0x80 | 0x90))) {
            let (b, n) = thru_bytes(kind, d1, d2, t.channel);
            outs.send(&t.to, &b[..n]);
        }
    }

    fn push(&self, m: CtlMsg) {
        let mut q = self.queue.lock().unwrap();
        if q.len() >= QUEUE {
            q.pop_front();
            self.dropped.fetch_add(1, Ordering::Relaxed);
        }
        q.push_back(m);
    }

    /// Alles wat er sinds de vorige keer binnenkwam.
    pub fn poll(&self) -> Vec<CtlMsg> {
        self.queue.lock().unwrap().drain(..).collect()
    }

    pub fn set_swallow(&self, list: &[Swallow]) {
        for a in self.swallow_note.iter().chain(self.swallow_cc.iter()) {
            a.store(0, Ordering::Relaxed);
        }
        for s in list {
            let (i, m) = bit(s.port, s.channel, s.number);
            let table = if s.kind == "cc" { &self.swallow_cc } else { &self.swallow_note };
            table[i].fetch_or(m, Ordering::Relaxed);
        }
    }

    pub fn set_role(&self, port: u8, role: u8) {
        self.role[(port as usize).min(MAX_PORTS - 1)].store(role, Ordering::Relaxed);
    }

    pub fn set_learning(&self, on: bool) {
        self.learning.store(on, Ordering::Relaxed);
    }

    pub fn set_thru(&self, list: Vec<Thru>) {
        *self.thru.lock().unwrap() = list;
    }

    /// Het tempo van de klok op een poort, als die de laatste halve seconde tikte.
    pub fn clock_bpm(&self, port: u8) -> Option<f64> {
        let c = &self.clock[(port as usize).min(MAX_PORTS - 1)];
        let last = c.last_ns.load(Ordering::Acquire);
        let avg = c.avg_ns.load(Ordering::Acquire);
        if last == 0 || avg == 0 || nanos_at(Instant::now()).saturating_sub(last) > 500_000_000 {
            return None;
        }
        Some(60e9 / (avg as f64 * 24.0))
    }

    pub fn mtc_seconds(&self, port: u8) -> Option<f64> {
        match self.mtc_pos[(port as usize).min(MAX_PORTS - 1)].load(Ordering::Acquire) {
            u64::MAX => None,
            b => Some(f64::from_bits(b)),
        }
    }

    pub fn dropped(&self) -> u64 {
        self.dropped.load(Ordering::Relaxed)
    }
}

/// Een bericht voor een extern instrument op zijn kanaal; programmawissel en aftertouch per kanaal hebben één databyte.
pub fn thru_bytes(kind: u8, d1: u8, d2: u8, channel: u8) -> ([u8; 3], usize) {
    ([kind | (channel & 15), d1, d2], if kind == 0xC0 || kind == 0xD0 { 2 } else { 3 })
}

// ---------------------------------------------------------------- MTC

/// Beelden per seconde van een MTC-soort (0: 24, 1: 25, 2: 29,97 drop, 3: 30).
pub fn mtc_rate(kind: u8) -> f64 {
    match kind & 3 {
        0 => 24.0,
        1 => 25.0,
        2 => 30000.0 / 1001.0,
        _ => 30.0,
    }
}

/// De plek uit acht kwartframes (stukje 0 tot 7). De tijd is die van stukje 0; de ontvanger
/// telt er twee beelden bij (zo lang duurt het sturen), zoals de norm zegt.
pub fn mtc_seconds(n: &[u8; 8]) -> Option<f64> {
    let frames = (n[0] | (n[1] << 4)) as f64;
    let secs = (n[2] | (n[3] << 4)) as f64;
    let mins = (n[4] | (n[5] << 4)) as f64;
    let hours = (n[6] | ((n[7] & 1) << 4)) as f64;
    let kind = (n[7] >> 1) & 3;
    let fps = mtc_rate(kind);
    let nominal = fps.round();
    if frames >= nominal || secs >= 60.0 || mins >= 60.0 {
        return None;
    }
    let mut f = ((hours * 60.0 + mins) * 60.0 + secs) * nominal + frames + 2.0;
    if kind == 2 {
        // Drop frame: elke minuut behalve elke tiende vallen beeld 0 en 1 weg.
        let total_mins = hours * 60.0 + mins;
        f -= 2.0 * (total_mins - (total_mins / 10.0).floor());
    }
    Some(f / fps)
}

/// Een tijd als uren, minuten, seconden en beelden (drop frame bij soort 2).
pub fn timecode(sec: f64, kind: u8) -> (u8, u8, u8, u8) {
    let fps = mtc_rate(kind);
    let nominal = fps.round() as i64;
    let mut f = (sec.max(0.0) * fps + 1e-6).floor() as i64;
    if kind & 3 == 2 {
        // Terug naar de nummering met gaten (SMPTE 12M).
        let per10 = 17982; // beelden in tien minuten
        let per1 = 1798;
        let d = f / per10;
        let m = f % per10;
        f += 18 * d + if m > 1 { 2 * ((m - 2) / per1) } else { 0 };
    }
    let fr = f % nominal;
    let s = (f / nominal) % 60;
    let m = (f / nominal / 60) % 60;
    let h = (f / nominal / 3600) % 24;
    (h as u8, m as u8, s as u8, fr as u8)
}

/// Kwartframe `piece` (0..7) voor de tijd van stukje 0.
pub fn quarter_frame(piece: u8, tc: (u8, u8, u8, u8), kind: u8) -> [u8; 2] {
    let (h, m, s, f) = tc;
    let v = match piece & 7 {
        0 => f & 0x0F,
        1 => (f >> 4) & 0x01,
        2 => s & 0x0F,
        3 => (s >> 4) & 0x03,
        4 => m & 0x0F,
        5 => (m >> 4) & 0x03,
        6 => h & 0x0F,
        _ => ((h >> 4) & 0x01) | ((kind & 3) << 1),
    };
    [0xF1, ((piece & 7) << 4) | v]
}

/// Een volledig MTC-bericht (bij een sprong).
pub fn full_frame(tc: (u8, u8, u8, u8), kind: u8) -> [u8; 10] {
    let (h, m, s, f) = tc;
    [0xF0, 0x7F, 0x7F, 0x01, 0x01, ((kind & 3) << 5) | (h & 0x1F), m, s, f, 0xF7]
}

// ---------------------------------------------------------------- uitgangen

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutInfo {
    pub name: String,
    pub open: bool,
    /// Berichten tot nu toe (het lampje).
    pub activity: u64,
}

const CLIENT: &str = "OhMyDAW";

/// De MIDI-uitgangen van deze computer. Een uitgang die verdwijnt gaat dicht; komt hij terug
/// (zelfde naam), dan gaat hij weer open en sturen koppelingen er vanzelf weer heen.
pub struct MidiOutputs {
    open: Mutex<Vec<(String, midir::MidiOutputConnection)>>,
    names: Mutex<Vec<String>>,
    ctl: Arc<Ctl>,
}

impl MidiOutputs {
    pub fn new(ctl: Arc<Ctl>) -> MidiOutputs {
        MidiOutputs { open: Mutex::new(vec![]), names: Mutex::new(vec![]), ctl }
    }

    fn id(&self, name: &str) -> usize {
        let mut names = self.names.lock().unwrap();
        match names.iter().position(|n| n == name) {
            Some(i) => i.min(MAX_PORTS - 1),
            None => {
                names.push(name.to_string());
                (names.len() - 1).min(MAX_PORTS - 1)
            }
        }
    }

    pub fn refresh(&self) -> Vec<OutInfo> {
        let Ok(probe) = midir::MidiOutput::new(CLIENT) else { return vec![] };
        let now: Vec<(midir::MidiOutputPort, String)> = probe.ports().into_iter().filter_map(|p| probe.port_name(&p).ok().map(|n| (p, n))).collect();
        let mut open = self.open.lock().unwrap();
        open.retain(|(n, _)| now.iter().any(|(_, m)| m == n));
        let mut out = vec![];
        for (port, name) in &now {
            if !open.iter().any(|(n, _)| n == name) {
                if let Ok(o) = midir::MidiOutput::new(CLIENT) {
                    if let Ok(c) = o.connect(port, "ohmydaw-out") {
                        open.push((name.clone(), c));
                    }
                }
            }
            let activity = self.ctl.act_out[self.id(name)].load(Ordering::Relaxed);
            out.push(OutInfo { name: name.clone(), open: open.iter().any(|(n, _)| n == name), activity });
        }
        out
    }

    /// Sturen naar een uitgang; false als hij er (nu) niet is.
    pub fn send(&self, name: &str, bytes: &[u8]) -> bool {
        let id = self.id(name);
        let mut open = self.open.lock().unwrap();
        match open.iter_mut().find(|(n, _)| n == name) {
            Some((_, c)) => {
                let ok = c.send(bytes).is_ok();
                if ok {
                    self.ctl.act_out[id].fetch_add(1, Ordering::Relaxed);
                }
                ok
            }
            None => false,
        }
    }

    pub fn activity(&self, name: &str) -> u64 {
        let id = self.id(name);
        self.ctl.act_out[id].load(Ordering::Relaxed)
    }
}

// ---------------------------------------------------------------- de uitgaande thread

/// Wat de uitgaande thread stuurt.
#[derive(Clone, Debug, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutConfig {
    /// MIDI-klok (24 per kwartnoot, start, stop, songpositie) naar deze uitgangen.
    #[serde(default)]
    pub clock: Vec<String>,
    /// MTC naar deze uitgangen.
    #[serde(default)]
    pub mtc: Vec<String>,
    /// 0: 24, 1: 25, 2: 29,97 drop, 3: 30.
    #[serde(default)]
    pub mtc_kind: u8,
}

/// Een spoor met een extern instrument: zijn noten naar een uitgang.
#[derive(Clone, Debug, Default)]
pub struct OutTrack {
    pub port: String,
    pub channel: u8,
    /// (begin, eind in seconden, toets, velocity, kanaal erbij), op volgorde van begin. Het kanaal van een
    /// noot telt op bij dat van het spoor (MPE: het spoor op kanaal 1, de noten op 2 tot 16).
    pub notes: Vec<(f64, f64, u8, u8, u8)>,
    /// Controllers (seconde, soort, nummer, waarde) op volgorde, zoals `InstPlan::new` ze krijgt.
    pub ccs: Vec<(f64, u8, u8, u16)>,
}

/// Een controller als MIDI-bericht op kanaal `ch` (zie `NoteEvent::midi`); een kanaal in de soort
/// (`soort | kanaal << 4`, MPE) telt erbij op.
fn ctl_msg(ti: usize, ch: u8, kind: u8, num: u8, v: u16) -> Out {
    let ch = ch.wrapping_add(kind >> 4) & 15;
    match kind & 15 {
        0 => Out::Track(ti, [0xB0 | ch, num & 127, (v & 127) as u8]),
        1 => Out::Track(ti, [0xE0 | ch, (v & 127) as u8, (v >> 7 & 127) as u8]),
        2 => Out::Short(ti, [0xD0 | ch, (v & 127) as u8]),
        4 => Out::Track(ti, [0xA0 | ch, num & 127, (v & 127) as u8]),
        _ => Out::Short(ti, [0xC0 | ch, (v & 127) as u8]),
    }
}

/// Wat de thread per stap weet van het transport.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Transport {
    pub playing: bool,
    /// De plek die je nu hoort, in seconden.
    pub sec: f64,
}

/// De rekenkant van de uitgaande thread, zonder klok en zonder poorten: per stap krijgt hij het
/// transport en geeft hij berichten terug. Zo is hij na te rekenen (tests hieronder).
pub struct OutState {
    was: Option<f64>,
    q_last: f64,
    qf_last: i64,
    held: Vec<(usize, u8, u8)>,
}

impl Default for OutState {
    fn default() -> OutState {
        OutState { was: None, q_last: 0.0, qf_last: -1, held: vec![] }
    }
}

/// Een bericht naar een soort doel.
#[derive(Clone, Debug, PartialEq)]
pub enum Out {
    Clock(Vec<u8>),
    Mtc(Vec<u8>),
    /// Naar het spoor met deze plek in de lijst.
    Track(usize, [u8; 3]),
    /// Een bericht van twee bytes (program change, aftertouch) naar dat spoor.
    Short(usize, [u8; 2]),
}

impl OutState {
    /// Eén stap. `q_of_sec` rekent seconden om naar kwartnoten (de tempokaart).
    pub fn step(&mut self, t: Transport, cfg: &OutConfig, tracks: &[OutTrack], q_of_sec: impl Fn(f64) -> f64, out: &mut Vec<Out>) {
        let mtc_on = !cfg.mtc.is_empty();
        let clock_on = !cfg.clock.is_empty();
        let fps = mtc_rate(cfg.mtc_kind);
        if !t.playing {
            if self.was.is_some() {
                if clock_on {
                    out.push(Out::Clock(vec![0xFC]));
                }
                self.all_off(tracks, out);
                self.was = None;
            }
            return;
        }
        let jumped = match self.was {
            None => true,
            Some(w) => t.sec < w - 0.002 || t.sec > w + 0.5,
        };
        if jumped {
            self.all_off(tracks, out);
            let q = q_of_sec(t.sec).max(0.0);
            if clock_on {
                if self.was.is_some() {
                    out.push(Out::Clock(vec![0xFC]));
                }
                // Songpositie in zestiende noten, en de tikken lopen vanaf daar.
                let sixteenth = (q * 4.0).floor() as u32;
                out.push(Out::Clock(vec![0xF2, (sixteenth & 0x7F) as u8, ((sixteenth >> 7) & 0x7F) as u8]));
                out.push(Out::Clock(vec![if sixteenth == 0 { 0xFA } else { 0xFB }]));
                self.q_last = sixteenth as f64 / 4.0;
            } else {
                self.q_last = q;
            }
            if mtc_on {
                out.push(Out::Mtc(full_frame(timecode(t.sec, cfg.mtc_kind), cfg.mtc_kind).to_vec()));
                self.qf_last = (t.sec * fps * 4.0).floor() as i64;
            }
            // Noten die hier al klinken zouden pas bij hun begin moeten starten: niet halverwege aanslaan.
            // Controllers wel: elke controller van een spoor op de waarde die hier geldt.
            for (ti, tr) in tracks.iter().enumerate() {
                let mut seen: Vec<(u8, u8, Option<u16>)> = vec![];
                // Aftertouch per toets hoort bij een noot die hier niet opnieuw begint: niet zetten.
                for &(s, kind, num, v) in tr.ccs.iter().filter(|c| c.1 & 15 != 4) {
                    match seen.iter_mut().find(|x| x.0 == kind && x.1 == num) {
                        Some(x) => {
                            if s < t.sec {
                                x.2 = Some(v);
                            }
                        }
                        None => seen.push((kind, num, if s < t.sec { Some(v) } else { crate::instrument::default_of(kind, num) })),
                    }
                }
                for (kind, num, v) in seen {
                    if let Some(v) = v {
                        out.push(ctl_msg(ti, tr.channel, kind, num, v));
                    }
                }
            }
            self.was = Some(t.sec);
            return;
        }
        let prev = self.was.unwrap();
        if clock_on {
            let q = q_of_sec(t.sec);
            let from = (self.q_last * 24.0).floor() as i64;
            let to = (q * 24.0).floor() as i64;
            for _ in from..to.min(from + 96) {
                out.push(Out::Clock(vec![0xF8]));
            }
            self.q_last = q;
        }
        if mtc_on {
            let qf = (t.sec * fps * 4.0).floor() as i64;
            for i in (self.qf_last + 1)..=qf.min(self.qf_last + 16) {
                let piece = i.rem_euclid(8) as u8;
                // De tijd van stukje 0 van deze reeks (de reeks beslaat twee beelden).
                let start = (i - i.rem_euclid(8)) as f64 / (fps * 4.0);
                out.push(Out::Mtc(quarter_frame(piece, timecode(start, cfg.mtc_kind), cfg.mtc_kind).to_vec()));
            }
            self.qf_last = qf;
        }
        for (ti, tr) in tracks.iter().enumerate() {
            let ch = tr.channel & 15;
            // Controllers vóór de noten van dezelfde stap (een pedaal of program change eerst).
            let lo = tr.ccs.partition_point(|c| c.0 <= prev);
            for &(s, kind, num, v) in &tr.ccs[lo..] {
                if s > t.sec {
                    break;
                }
                out.push(ctl_msg(ti, ch, kind, num, v));
            }
            for &(s, e, key, vel, nch) in &tr.notes {
                let ch = ch.wrapping_add(nch) & 15;
                if s > t.sec {
                    // Op volgorde van begin: wat hierna komt begint later.
                    break;
                }
                if e > prev && e <= t.sec {
                    if let Some(i) = self.held.iter().position(|h| *h == (ti, key, ch)) {
                        self.held.remove(i);
                        out.push(Out::Track(ti, [0x80 | ch, key, 0]));
                    }
                }
                if s > prev && s <= t.sec && e > t.sec {
                    out.push(Out::Track(ti, [0x90 | ch, key, vel.max(1)]));
                    self.held.push((ti, key, ch));
                }
            }
        }
        self.was = Some(t.sec);
    }

    fn all_off(&mut self, tracks: &[OutTrack], out: &mut Vec<Out>) {
        for (ti, key, ch) in self.held.drain(..) {
            if tracks.get(ti).is_some() {
                out.push(Out::Track(ti, [0x80 | ch, key, 0]));
            }
        }
    }
}

/// De gedeelde stand van de uitgaande thread.
#[derive(Default)]
pub struct OutShared {
    pub config: Mutex<OutConfig>,
    pub tracks: Mutex<Arc<Vec<OutTrack>>>,
    /// Sporen met een extern instrument die live door hun MIDI-effecten spelen: (plek in het arrangement, uitgang,
    /// kanaal). De noten komen als `ExtEv` uit midiin.rs.
    pub live_ext: Mutex<Arc<Vec<(usize, String, u8)>>>,
    pub stop: AtomicBool,
}

/// Start de thread. `transport` geeft wat je nu hoort, `q_of_sec` rekent met de tempokaart.
pub fn spawn_out(
    shared: Arc<OutShared>,
    outs: Arc<MidiOutputs>,
    mut ext_rx: rtrb::Consumer<crate::midiin::ExtEv>,
    transport: impl Fn() -> Transport + Send + 'static,
    q_of_sec: impl Fn(f64) -> f64 + Send + 'static,
) -> Option<std::thread::JoinHandle<()>> {
    std::thread::Builder::new()
        .name("ohmydaw-midi-out".into())
        .spawn(move || {
            let _ = ohmydaw_plugins::rt::promote(Duration::from_millis(1), Duration::from_micros(300));
            let mut st = OutState::default();
            let mut buf = vec![];
            let mut ext = LiveExt::default();
            while !shared.stop.load(Ordering::Acquire) {
                // Live door de MIDI-effecten naar een extern instrument: op hun tijd sturen.
                let dests = shared.live_ext.lock().unwrap().clone();
                ext.step(&mut ext_rx, &dests, Instant::now(), |port, b| void(outs.send(port, b)));
                let t = transport();
                let cfg = shared.config.lock().unwrap().clone();
                let tracks = shared.tracks.lock().unwrap().clone();
                buf.clear();
                st.step(t, &cfg, &tracks, &q_of_sec, &mut buf);
                for m in &buf {
                    match m {
                        Out::Clock(b) => cfg.clock.iter().for_each(|p| void(outs.send(p, b))),
                        Out::Mtc(b) => cfg.mtc.iter().for_each(|p| void(outs.send(p, b))),
                        Out::Track(i, b) => {
                            if let Some(tr) = tracks.get(*i) {
                                outs.send(&tr.port, b);
                            }
                        }
                        Out::Short(i, b) => {
                            if let Some(tr) = tracks.get(*i) {
                                outs.send(&tr.port, b);
                            }
                        }
                    }
                }
                std::thread::sleep(Duration::from_micros(if t.playing || !dests.is_empty() || ext.busy() { 500 } else { 5000 }));
            }
            ext.all_off(|port, b| void(outs.send(port, b)));
            // Bij het stoppen van de motor: niets laten hangen.
            buf.clear();
            let tracks = shared.tracks.lock().unwrap().clone();
            st.step(Transport { playing: false, sec: 0.0 }, &shared.config.lock().unwrap().clone(), &tracks, &q_of_sec, &mut buf);
            for m in &buf {
                if let Out::Track(i, b) = m {
                    if let Some(tr) = tracks.get(*i) {
                        outs.send(&tr.port, b);
                    }
                }
            }
        })
        .ok()
}

fn void(_: bool) {}

/// Noten van live spelen door de MIDI-effecten naar externe instrumenten: wachten tot hun tijd, en onthouden wat
/// klinkt, zodat een spoor dat geen doel meer is (of de motor die stopt) niets laat hangen.
#[derive(Default)]
pub struct LiveExt {
    pending: Vec<crate::midiin::ExtEv>,
    /// (uitgang, kanaal, toets) die nu klinken.
    held: Vec<(String, u8, u8)>,
}

impl LiveExt {
    pub fn busy(&self) -> bool {
        !self.pending.is_empty() || !self.held.is_empty()
    }

    pub fn step(&mut self, rx: &mut rtrb::Consumer<crate::midiin::ExtEv>, dests: &[(usize, String, u8)], now: Instant, mut send: impl FnMut(&str, &[u8])) {
        while let Ok(e) = rx.pop() {
            self.pending.push(e);
        }
        self.pending.sort_by_key(|e| e.at);
        let due = self.pending.iter().take_while(|e| e.at <= now).count();
        for e in self.pending.drain(..due) {
            let Some((_, port, ch)) = dests.iter().find(|d| d.0 == e.track as usize) else { continue };
            let ch = *ch & 15;
            let held = self.held.iter().position(|h| h.0 == *port && h.1 == ch && h.2 == e.key);
            if e.vel > 0 {
                if held.is_some() {
                    // Opnieuw aangeslagen: eerst los, anders telt het instrument hem twee keer.
                    send(port, &[0x80 | ch, e.key, 0]);
                } else {
                    self.held.push((port.clone(), ch, e.key));
                }
                send(port, &[0x90 | ch, e.key, e.vel]);
            } else if let Some(i) = held {
                self.held.swap_remove(i);
                send(port, &[0x80 | ch, e.key, 0]);
            }
        }
        // Een uitgang of kanaal dat geen doel meer is: wat daar nog klinkt gaat los.
        let mut i = 0;
        while i < self.held.len() {
            let (port, ch, key) = &self.held[i];
            if dests.iter().any(|d| d.1 == *port && d.2 & 15 == *ch) {
                i += 1;
            } else {
                send(port, &[0x80 | ch, *key, 0]);
                self.held.swap_remove(i);
            }
        }
    }

    pub fn all_off(&mut self, mut send: impl FnMut(&str, &[u8])) {
        for (port, ch, key) in self.held.drain(..) {
            send(&port, &[0x80 | ch, key, 0]);
        }
        self.pending.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mtc_heen_en_terug() {
        for kind in 0..4u8 {
            for &sec in &[0.0, 1.5, 59.96, 61.0, 3599.0, 4000.25] {
                let fps = mtc_rate(kind);
                let at = (sec * fps).floor() / fps;
                let tc = timecode(at, kind);
                let mut n = [0u8; 8];
                for p in 0..8 {
                    n[p as usize] = quarter_frame(p, tc, kind)[1] & 0x0F;
                }
                // De ontvanger telt twee beelden bij.
                let back = mtc_seconds(&n).unwrap() - 2.0 / fps;
                assert!((back - at).abs() < 1e-6, "soort {kind}: {sec} -> {tc:?} -> {back}");
            }
        }
        // Drop frame: na 1 minuut komt 00:01:00;02.
        assert_eq!(timecode(60.0 * 1.001 + 2.0 / 29.97, 2).3, 4);
        assert_eq!(timecode(59.9933, 2), (0, 0, 59, 28));
    }

    #[test]
    fn live_door_effecten_naar_extern_op_tijd() {
        use crate::midiin::ExtEv;
        let (mut tx, mut rx) = rtrb::RingBuffer::<ExtEv>::new(16);
        let t = Instant::now();
        let ms = |n| t + Duration::from_millis(n);
        let dests = vec![(2usize, "Synth".to_string(), 3u8)];
        tx.push(ExtEv { track: 2, key: 60, vel: 100, at: ms(0) }).unwrap();
        tx.push(ExtEv { track: 2, key: 64, vel: 90, at: ms(10) }).unwrap();
        // Een spoor dat geen doel is: niets.
        tx.push(ExtEv { track: 7, key: 50, vel: 90, at: ms(0) }).unwrap();
        let mut ext = LiveExt::default();
        let mut sent: Vec<(String, Vec<u8>)> = vec![];
        ext.step(&mut rx, &dests, ms(1), |p, b| sent.push((p.to_string(), b.to_vec())));
        assert_eq!(sent, vec![("Synth".to_string(), vec![0x93, 60, 100])]);
        sent.clear();
        // Op tijd de tweede; dezelfde toets opnieuw: eerst los.
        tx.push(ExtEv { track: 2, key: 60, vel: 80, at: ms(12) }).unwrap();
        ext.step(&mut rx, &dests, ms(12), |p, b| sent.push((p.to_string(), b.to_vec())));
        assert_eq!(sent.iter().map(|s| s.1.clone()).collect::<Vec<_>>(), vec![vec![0x93, 64, 90], vec![0x83, 60, 0], vec![0x93, 60, 80]]);
        sent.clear();
        // Geen doel meer: wat klinkt gaat los.
        ext.step(&mut rx, &[], ms(20), |p, b| sent.push((p.to_string(), b.to_vec())));
        let mut offs: Vec<_> = sent.iter().map(|s| s.1.clone()).collect();
        offs.sort();
        assert_eq!(offs, vec![vec![0x83, 60, 0], vec![0x83, 64, 0]]);
        assert!(!ext.busy());
    }

    #[test]
    fn klok_in_geeft_tempo() {
        let c = Ctl::default();
        let t0 = Instant::now();
        // 120 bpm: 24 tikken per halve seconde.
        for i in 0..48 {
            c.feed(1, &[0xF8], t0 + Duration::from_micros(i * 500_000 / 24));
        }
        let avg = c.clock[1].avg_ns.load(Ordering::Acquire) as f64;
        let bpm = 60e9 / (avg * 24.0);
        assert!((bpm - 120.0).abs() < 0.1, "{bpm}");
    }

    #[test]
    fn inslikken_en_rollen() {
        let c = Ctl::default();
        let t = Instant::now();
        assert!(c.feed(0, &[0x90, 60, 100], t));
        c.set_swallow(&[Swallow { port: 0, kind: "note".into(), channel: 0, number: 60 }]);
        assert!(!c.feed(0, &[0x90, 60, 100], t));
        assert!(c.feed(0, &[0x91, 60, 100], t), "ander kanaal");
        assert!(c.feed(1, &[0x90, 60, 100], t), "andere poort");
        c.set_learning(true);
        assert!(!c.feed(1, &[0x90, 61, 100], t));
        c.set_learning(false);
        c.set_role(2, ROLE_CONTROL);
        assert!(!c.feed(2, &[0x90, 61, 100], t));
        // Alles gaat wel naar het scherm, ook ingeslikte berichten.
        let got = c.poll();
        assert_eq!(got.len(), 6);
        assert_eq!(got[0].bytes, [0x90, 60, 100]);
        assert!(c.poll().is_empty());
        // MMC wel, als [F0, 06, commando].
        c.feed(0, &[0xF0, 0x7F, 0x7F, 0x06, 0x02, 0xF7], t);
        assert_eq!(c.poll()[0].bytes, [0xF0, 0x06, 0x02]);
        // Klok en kwartframes niet.
        c.feed(0, &[0xF8], t);
        c.feed(0, &[0xF1, 0x00], t);
        assert!(c.poll().is_empty());
        c.feed(0, &[0xFA], t);
        assert_eq!(c.poll()[0].bytes, [0xFA, 0, 0]);
    }

    #[test]
    fn uitgaand_klok_mtc_en_noten() {
        let cfg = OutConfig { clock: vec!["x".into()], mtc: vec!["y".into()], mtc_kind: 1 };
        let tracks = vec![OutTrack { port: "z".into(), channel: 2, notes: vec![(0.25, 0.75, 60, 100, 0), (0.5, 1.5, 64, 90, 0)], ccs: vec![] }];
        // 120 bpm: een kwartnoot is 0,5 s.
        let q = |s: f64| s * 2.0;
        let mut st = OutState::default();
        let mut all = vec![];
        let mut sec = 0.0;
        while sec < 1.0 {
            st.step(Transport { playing: true, sec }, &cfg, &tracks, q, &mut all);
            sec += 0.001;
        }
        st.step(Transport { playing: false, sec }, &cfg, &tracks, q, &mut all);
        let clock: Vec<_> = all.iter().filter_map(|m| if let Out::Clock(b) = m { Some(b.clone()) } else { None }).collect();
        assert_eq!(clock[0], vec![0xF2, 0, 0]);
        assert_eq!(clock[1], vec![0xFA]);
        // Een seconde is twee kwartnoten: 48 tikken (de laatste valt precies op 1,0).
        let ticks = clock.iter().filter(|b| b[0] == 0xF8).count();
        assert!((47..=48).contains(&ticks), "{ticks}");
        assert_eq!(clock.last().unwrap(), &vec![0xFC]);
        // MTC 25 fps: volledig bericht, dan 4 kwartframes per beeld.
        let mtc: Vec<_> = all.iter().filter_map(|m| if let Out::Mtc(b) = m { Some(b.clone()) } else { None }).collect();
        assert_eq!(mtc[0][0], 0xF0);
        assert!((98..=100).contains(&(mtc.len() - 1)), "{}", mtc.len());
        let notes: Vec<_> = all.iter().filter_map(|m| if let Out::Track(_, b) = m { Some(*b) } else { None }).collect();
        // 60 aan, 64 aan, 60 los, en bij stoppen 64 los.
        assert_eq!(notes, vec![[0x92, 60, 100], [0x92, 64, 90], [0x82, 60, 0], [0x82, 64, 0]]);
    }

    #[test]
    fn sprong_zet_songpositie_en_laat_noten_los() {
        let cfg = OutConfig { clock: vec!["x".into()], mtc: vec![], mtc_kind: 0 };
        let tracks = vec![OutTrack { port: "z".into(), channel: 0, notes: vec![(0.1, 5.0, 60, 100, 0)], ccs: vec![] }];
        let q = |s: f64| s * 2.0;
        let mut st = OutState::default();
        let mut out = vec![];
        st.step(Transport { playing: true, sec: 0.0 }, &cfg, &tracks, q, &mut out);
        st.step(Transport { playing: true, sec: 0.2 }, &cfg, &tracks, q, &mut out);
        out.clear();
        // Lus terug naar 3 s: noot los, stop, positie 3 s = 6 kwart = 24 zestienden, verder.
        st.step(Transport { playing: true, sec: 3.0 }, &cfg, &tracks, q, &mut out);
        assert_eq!(out, vec![Out::Track(0, [0x80, 60, 0]), Out::Clock(vec![0xFC]), Out::Clock(vec![0xF2, 24, 0]), Out::Clock(vec![0xFB])]);
    }

    #[test]
    fn controllers_bend_en_aftertouch_gaan_door() {
        let c = Ctl::default();
        let t = Instant::now();
        // Naar de instrumenten: elke CC, bend, aftertouch per kanaal en per toets, programma.
        assert!(c.feed(0, &[0xB0, 1, 64], t) && c.feed(0, &[0xB0, 74, 3], t));
        assert!(c.feed(0, &[0xE0, 0, 96], t) && c.feed(0, &[0xD0, 90], t) && c.feed(0, &[0xC0, 5], t));
        assert!(c.feed(0, &[0xA0, 60, 90], t));
        assert_eq!(thru_bytes(0xA0, 60, 90, 3), ([0xA3, 60, 90], 3));
        // Een CC aan een knop niet.
        c.set_swallow(&[Swallow { port: 0, channel: 0, kind: "cc".into(), number: 1 }]);
        assert!(!c.feed(0, &[0xB0, 1, 64], t));
        // Naar een extern instrument op kanaal 3.
        assert_eq!(thru_bytes(0xE0, 0, 96, 3), ([0xE3, 0, 96], 3));
        assert_eq!(thru_bytes(0xD0, 90, 0, 3), ([0xD3, 90, 0], 2));
        assert_eq!(thru_bytes(0xB0, 74, 3, 15), ([0xBF, 74, 3], 3));
    }

    #[test]
    fn uitgaand_controllers() {
        let cfg = OutConfig::default();
        // Program 7 op 0,1, sustain aan op 0,3, bend op 0,5 (een kwart omhoog), aftertouch op 0,6, druk op toets 60 op 0,7.
        let tracks = vec![OutTrack { port: "z".into(), channel: 1, notes: vec![(0.5, 0.8, 60, 100, 0)], ccs: vec![(0.1, 3, 0, 7), (0.3, 0, 64, 127), (0.5, 1, 0, 12288), (0.6, 2, 0, 40), (0.7, 4, 60, 77)] }];
        let q = |s: f64| s * 2.0;
        let mut st = OutState::default();
        let mut all = vec![];
        let mut sec = 0.0;
        while sec < 1.0 {
            st.step(Transport { playing: true, sec }, &cfg, &tracks, q, &mut all);
            sec += 0.001;
        }
        let bytes: Vec<Vec<u8>> = all
            .iter()
            .filter_map(|m| match m {
                Out::Track(_, b) => Some(b.to_vec()),
                Out::Short(_, b) => Some(b.to_vec()),
                _ => None,
            })
            .collect();
        // Begin bij 0: alles op zijn beginwaarde (program niet), dan op tijd, de bend vóór de noot.
        assert_eq!(
            bytes,
            vec![
                vec![0xB1, 64, 0],
                vec![0xE1, 0, 64],
                vec![0xD1, 0],
                vec![0xC1, 7],
                vec![0xB1, 64, 127],
                vec![0xE1, 0, 96],
                vec![0x91, 60, 100],
                vec![0xD1, 40],
                vec![0xA1, 60, 77],
                vec![0x81, 60, 0],
            ]
        );
        // Springen naar 0,4: de waarden die daar gelden.
        let mut st = OutState::default();
        let mut got = vec![];
        st.step(Transport { playing: true, sec: 0.4 }, &cfg, &tracks, q, &mut got);
        assert_eq!(got, vec![Out::Short(0, [0xC1, 7]), Out::Track(0, [0xB1, 64, 127]), Out::Track(0, [0xE1, 0, 64]), Out::Short(0, [0xD1, 0])]);
    }
}
