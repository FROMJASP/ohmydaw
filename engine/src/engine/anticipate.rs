//! Stap 7 van docs/zware-sessies.md: vooruit rekenen (zoals de anticipative FX van REAPER).
//!
//! Het afspelen van het arrangement (sporen, effecten, plug-ins, groepen, master, klik)
//! rekent niet meer in de callback van de geluidskaart, maar op een eigen thread met
//! realtime-voorrang, in blokken van ongeveer 8 ms, een paar blokken vooruit. Wat klaar
//! is gaat in een ring; de callback haalt er per buffer uit wat hij nodig heeft en mengt
//! er het meeluisteren (de enige live ingang, monitor.rs) en het terugluisteren bij.
//!
//! Waarom: een kleine buffer (Low Latency Mode, 32 monsters) hoeft dan alleen het
//! meeluisteren te halen, niet de hele mix; plug-in-hosts krijgen per blok één seintje
//! in plaats van per kleine buffer, en een host mag wachten tot de ring bijna leeg is in
//! plaats van 60% van één kleine buffer. Pas als ook dat niet lukt valt er iets weg.
//!
//! Elk monster in de ring draagt zijn plek op de tijdbalk mee (`Meta`), zodat de klok,
//! het aftellen, de lusrondes en de plek die het scherm en de opname zien die van wat je
//! hoort zijn, niet van wat al uitgerekend is. Een start of sprong (`starts`) maakt
//! wat vooruit klaarstond ongeldig; stoppen doet de callback zelf met een fade van 4 ms,
//! dus dat is meteen. Fader, solo, demp en inserts komen hooguit de vooruit-afstand later
//! door (3 blokken plus een buffer, rond 25 ms); automation hangt aan de tijdbalk en is
//! altijd precies.
//!
//! Met `OHMYDAW_NO_ANTICIPATE=1` rekent de callback zelf, één buffer tegelijk, zoals
//! vroeger, met dezelfde code (`Renderer::sync`).

use std::sync::atomic::Ordering;
use std::time::Duration;

use super::Shared;
use crate::arrange::MAX_CUES;
use crate::fx::{FxMsg, FxUnit};
use crate::midiin::{LiveRender, IDLE_RING, MAX_TARGETS};
use crate::playback::{Controls, Meta, Player, LAP, NONE, STOP};

/// Eén monster in de ring: links, rechts, zijn plek op de tijdbalk, en bij welke start hij hoort.
#[derive(Clone, Copy, Default)]
pub struct Frame {
    l: f32,
    r: f32,
    /// Cue-mixen (docs/cue.md): per vak links en rechts.
    cue: [f32; 2 * MAX_CUES],
    meta: Meta,
    tag: u32,
    /// Volgnummer voor de hardware-insert (hwinsert.rs): loopt altijd door.
    seq: u64,
}

/// Zo groot kan een blok of buffer worden.
pub const MAX_BLOCK: usize = 8192;
/// Hoeveel monsters de ring kan houden (ruim boven 3 blokken plus een buffer).
pub const RING: usize = 4 * MAX_BLOCK + MAX_BLOCK;
/// Hoe vaak de thread kijkt als er niets speelt.
const IDLE: Duration = Duration::from_millis(2);

/// Blokgrootte bij vooruit rekenen: ongeveer 8 ms, op een veelvoud van 64.
/// `OHMYDAW_ANTICIPATE_BLOCK=<n>` om te meten.
pub fn block_for(sample_rate: u32) -> usize {
    if let Some(n) = std::env::var("OHMYDAW_ANTICIPATE_BLOCK").ok().and_then(|v| v.parse::<usize>().ok()) {
        return n.clamp(32, MAX_BLOCK);
    }
    let n = (sample_rate as f64 * 0.008 / 64.0).ceil() as usize * 64;
    n.clamp(64, MAX_BLOCK)
}

/// Vooruit rekenen staat aan, tenzij `OHMYDAW_NO_ANTICIPATE=1`.
pub fn enabled() -> bool {
    std::env::var_os("OHMYDAW_NO_ANTICIPATE").is_none()
}

/// De rekenkant: de speler met zijn effecten, en de ring waar hij in schrijft.
pub struct Renderer {
    player: Player,
    fx_rx: rtrb::Consumer<FxMsg>,
    fx_back: rtrb::Producer<Box<FxUnit>>,
    ring: rtrb::Producer<Frame>,
    l: Vec<f32>,
    r: Vec<f32>,
    sr: f64,
    /// Bij welke `starts` het huidige afspelen hoort.
    served: u64,
    active: bool,
    /// Het eind van het bereik is uitgerekend: niets meer tot de volgende start.
    finished: bool,
    pos: u64,
    block: usize,
    /// Live spelen met een instrument-plug-in (midiin.rs): noten van de uitgang, en bij
    /// stilstand het geluid van alleen die ketens naar de uitgang.
    live: Option<LiveRender>,
    idle_on: bool,
    idle_tracks: Vec<usize>,
    idle_events: Vec<(u16, u32)>,
    /// Welke `loud_reset` de meters het laatst zagen.
    loud_reset: u64,
    /// Ableton Link (link.rs): de vooraf gemaakte sessiestand, hoeveel monsters er van deze
    /// start al in de ring gingen, nog te wachten stilte tot de maat van Link, welke
    /// `tempo_gen` gezien is, en waar het volgende blok begint in kwartnoten.
    link: crate::link::Follow,
    k: u64,
    wait: u64,
    /// Bij welke `k` het stuk echt begon (na het wachten).
    started_at: u64,
    gen: u64,
    q_next: f64,
    /// Het volgnummer van het volgende monster in de ring (hwinsert.rs).
    seq: u64,
}

impl Renderer {
    pub fn new(sample_rate: u32, (fx_rx, fx_back): (rtrb::Consumer<FxMsg>, rtrb::Producer<Box<FxUnit>>), ring: rtrb::Producer<Frame>, block: usize) -> Renderer {
        Renderer {
            player: Player::new(sample_rate, MAX_BLOCK),
            fx_rx,
            fx_back,
            ring,
            l: vec![0.0; MAX_BLOCK],
            r: vec![0.0; MAX_BLOCK],
            sr: sample_rate as f64,
            served: u64::MAX,
            active: false,
            finished: false,
            pos: 0,
            block: block.clamp(1, MAX_BLOCK),
            live: None,
            idle_on: false,
            idle_tracks: Vec::with_capacity(MAX_TARGETS),
            idle_events: Vec::with_capacity(1024),
            loud_reset: 0,
            link: crate::link::Follow::new(),
            k: 0,
            wait: 0,
            started_at: 0,
            gen: 0,
            q_next: f64::NAN,
            seq: crate::hwinsert::fresh_base(),
        }
    }

    /// Live spelen met instrument-plug-ins aanzetten (buiten de audiothread).
    pub fn set_live(&mut self, live: LiveRender) {
        self.live = Some(live);
    }

    /// De meters van de laatste rekenslag naar de gedeelde stand.
    fn peaks(&mut self, s: &Shared, tracks: usize) {
        // Meters: positieve floats sorteren als hun bits, dus fetch_max werkt.
        self.player.take_peaks(tracks, |i, pl, pr| {
            if i == usize::MAX {
                s.master_peaks[0].fetch_max(pl.to_bits(), Ordering::Relaxed);
                s.master_peaks[1].fetch_max(pr.to_bits(), Ordering::Relaxed);
            } else {
                s.track_peaks[i * 2].fetch_max(pl.to_bits(), Ordering::Relaxed);
                s.track_peaks[i * 2 + 1].fetch_max(pr.to_bits(), Ordering::Relaxed);
            }
        });
    }

    /// Stilstand: alleen de ketens van sporen met een instrument-plug-in die live noten
    /// krijgen of met een plug-in waarvan het venster open staat, in kleine blokken naar de uitgang. `fixed`: precies zoveel monsters (in de
    /// callback); anders zelf het tempo bepalen. Geeft terug hoe lang er niets te doen is.
    fn idle(&mut self, s: &Shared, fixed: Option<usize>) -> Option<Duration> {
        let Some(lv) = self.live.as_mut() else { return Some(IDLE) };
        let targets = s.live_targets.load();
        self.idle_tracks.clear();
        for t in targets.plugin_tracks().take(MAX_TARGETS) {
            self.idle_tracks.push(t);
        }
        let arr = s.arrangement.load();
        self.player.open_windows(&arr, &mut self.idle_tracks);
        if self.idle_tracks.is_empty() {
            while lv.plug_rx.pop().is_ok() {}
            self.idle_on = false;
            return Some(IDLE);
        }
        let h = match s.out_frames.load(Ordering::Relaxed) as usize {
            0 => 512,
            n => n.min(MAX_BLOCK),
        };
        let block = match fixed {
            Some(n) => n.min(MAX_BLOCK),
            None => self.block.min(MAX_BLOCK).max(32),
        };
        let fill = IDLE_RING - lv.idle_tx.slots();
        if fixed.is_none() && fill + block > block + h {
            let wait = (fill - h) as f64 / self.sr;
            return Some(Duration::from_secs_f64(wait).max(Duration::from_micros(100)));
        }
        if lv.idle_tx.slots() < block {
            return Some(IDLE);
        }
        self.idle_events.clear();
        while let Ok(e) = lv.plug_rx.pop() {
            if self.idle_events.len() < self.idle_events.capacity() {
                self.idle_events.push(e);
            }
        }
        let all_off = !self.idle_on;
        self.idle_on = true;
        let (l, r) = (&mut self.l[..block], &mut self.r[..block]);
        l.fill(0.0);
        r.fill(0.0);
        let pos = s.frame.load(Ordering::Acquire);
        let map = s.tempo.load();
        self.player.render_live(&arr, &map, &self.idle_tracks, &self.idle_events, all_off, pos, l, r);
        if let Ok(mut chunk) = lv.idle_tx.write_chunk_uninit(block) {
            let (a, b) = chunk.as_mut_slices();
            for (i, d) in a.iter_mut().chain(b.iter_mut()).enumerate() {
                d.write((l[i], r[i]));
            }
            unsafe { chunk.commit_all() };
        }
        let tracks = arr.tracks.len();
        drop(arr);
        self.peaks(s, tracks);
        None
    }

    pub fn block(&self) -> usize {
        self.block
    }

    /// Nieuwe effecten in hun vak; wat eruit gaat terug naar de motor.
    fn install(&mut self) {
        while let Ok((slot, unit)) = self.fx_rx.pop() {
            if let Some(old) = self.player.install(slot, unit) {
                if let Err(rtrb::PushError::Full(v)) = self.fx_back.push(old) {
                    // Liever een lek dan geheugen vrijgeven in een realtime-thread.
                    std::mem::forget(v);
                }
            }
        }
    }

    /// De bediening lezen: starten, springen, stoppen. Waar als er iets te rekenen is.
    fn control(&mut self, s: &Shared) -> bool {
        self.install();
        let playing = s.playing.load(Ordering::Acquire);
        if !playing {
            self.active = false;
            // Springen terwijl hij stilstaat: alleen de plek.
            let seek = s.seek_to.swap(NONE, Ordering::AcqRel);
            if seek != NONE {
                s.frame.store(seek, Ordering::Release);
            }
            return false;
        }
        let starts = s.starts.load(Ordering::Acquire);
        if !self.active || starts != self.served {
            let seek = s.seek_to.swap(NONE, Ordering::AcqRel);
            let at = if seek != NONE {
                s.frame.store(seek, Ordering::Release);
                seek
            } else {
                s.frame.load(Ordering::Acquire)
            };
            self.player.restart(at);
            let c = s.count_in.swap(0, Ordering::AcqRel);
            if c > 0 {
                self.player.count_in(c);
            }
            self.pos = at;
            self.active = true;
            self.finished = false;
            self.served = starts;
            self.k = 0;
            self.wait = 0;
            self.started_at = 0;
            self.q_next = f64::NAN;
            self.gen = s.tempo_gen.load(Ordering::Acquire);
            // Link: in stilte wachten tot de maat van de sessie, zodat het begin (na het
            // aftellen) op dezelfde phase valt als bij de anderen.
            if crate::link::on() {
                if let Some(t) = s.heard_at(starts, 0) {
                    let map = s.tempo.load();
                    let sec = at as f64 / self.sr;
                    let (phase, quantum) = crate::link::bar_phase(&map, sec);
                    let (bpm, _, _) = map.tempo_at_seconds(sec);
                    let counted = c as f64 / self.sr * bpm / 60.0;
                    self.wait = self.link.wait_frames(t, phase - counted, quantum, self.sr);
                    self.started_at = self.wait;
                }
            }
            s.served.store(starts, Ordering::Release);
        }
        !self.finished
    }

    /// Eén blok rekenen en in de ring zetten (er moet plek zijn).
    fn render(&mut self, s: &Shared, frames: usize, budget: Option<Duration>) {
        // Link: wachten op de maat van de sessie, in stilte (telt als aftellen).
        if self.wait > 0 {
            let n = (self.wait.min(frames as u64)) as usize;
            let (pos, left, tag) = (self.pos, self.wait + self.player.counting_left(), self.served as u32);
            if let Ok(mut chunk) = self.ring.write_chunk_uninit(n) {
                let (a, b) = chunk.as_mut_slices();
                for (i, d) in a.iter_mut().chain(b.iter_mut()).enumerate() {
                    let count = (left - i as u64).min(u32::MAX as u64) as u32;
                    d.write(Frame { l: 0.0, r: 0.0, cue: [0.0; 2 * MAX_CUES], meta: Meta { pos, next: pos, count, flags: 0 }, tag, seq: self.seq + i as u64 });
                }
                unsafe { chunk.commit_all() };
            }
            self.seq += n as u64;
            self.wait -= n as u64;
            self.k += n as u64;
            return;
        }
        // Eerst de teller, dan de kaart: wie de nieuwe teller ziet, ziet ook de nieuwe kaart.
        let gen = s.tempo_gen.load(Ordering::Acquire);
        let map = s.tempo.load();
        {
            // Een nieuw tempo terwijl er gespeeld wordt (Link): dezelfde plek in kwartnoten.
            if gen != self.gen {
                self.gen = gen;
                if self.q_next.is_finite() {
                    self.pos = (map.sec_of_q(self.q_next) * self.sr).round().max(0.0) as u64;
                    self.player.retarget();
                }
            }
            // Link: de plek tegen de phase van de sessie op het moment dat dit blok klinkt.
            // Niet in het eerste blok: het wachten zette het begin al op de maat, en de klik
            // moet zijn eerste tik nog vinden.
            if crate::link::on() && self.player.counting_left() == 0 && self.k > self.started_at {
                if let Some(t) = s.heard_at(self.served, self.k) {
                    let (phase, quantum) = crate::link::bar_phase(&map, self.pos as f64 / self.sr);
                    if let crate::link::Step::Shift(n) = self.link.step(t, phase, quantum, self.sr) {
                        self.pos = (self.pos as i64 - n).max(0) as u64;
                        // Een sprong: de klik zoekt opnieuw (bijschuiven kan hij zelf aan).
                        if n.unsigned_abs() > crate::link::NUDGE_MAX as u64 {
                            self.player.retarget();
                        }
                    }
                }
            }
        }
        self.player.set_budget(budget);
        let ctl = Controls {
            click_on: s.click_on.load(Ordering::Acquire),
            loop_start: s.loop_start.load(Ordering::Acquire),
            loop_end: s.loop_end.load(Ordering::Acquire),
            end: s.end_frame.load(Ordering::Acquire),
            // Stoppen doet de uitgang (meteen, op wat je hoort), niet de speler.
            stopping: false,
        };
        let (l, r) = (&mut self.l[..frames], &mut self.r[..frames]);
        l.fill(0.0);
        r.fill(0.0);
        // Live noten voor instrument-plug-ins: in dit blok, op monster 0.
        if let Some(lv) = self.live.as_mut() {
            while let Ok((t, e)) = lv.plug_rx.pop() {
                self.player.push_live(t, e);
            }
        }
        self.idle_on = false;
        // Luidheid: welke sporen, en opnieuw beginnen als het scherm dat vroeg.
        let watch = std::array::from_fn(|k| match s.loud_watch[k].load(Ordering::Relaxed) {
            0 => usize::MAX,
            v => v as usize - 1,
        });
        self.player.watch_loudness(watch);
        self.player.scope_live();
        let reset = s.loud_reset.load(Ordering::Relaxed);
        if reset != self.loud_reset {
            self.loud_reset = reset;
            self.player.reset_loudness();
        }
        let arr = s.arrangement.load();
        self.player.hw_seq = Some(self.seq);
        let o = self.player.render(&arr, &map, ctl, self.pos, l, r);
        let tracks = arr.tracks.len();
        let tag = self.served as u32;
        let cues = 2 * arr.cues.len().min(MAX_CUES);
        if let Ok(mut chunk) = self.ring.write_chunk_uninit(frames) {
            let (a, b) = chunk.as_mut_slices();
            for (i, d) in a.iter_mut().chain(b.iter_mut()).enumerate() {
                let mut cue = [0.0; 2 * MAX_CUES];
                for (k, c) in cue.iter_mut().enumerate().take(cues) {
                    *c = self.player.cue[k][i];
                }
                d.write(Frame { l: l[i], r: r[i], cue, meta: self.player.meta[i], tag, seq: self.seq + i as u64 });
            }
            unsafe { chunk.commit_all() };
        }
        self.seq += frames as u64;
        self.peaks(s, tracks);
        let (master, tr) = self.player.loudness();
        for (m, v) in std::iter::once(master).chain(tr).enumerate() {
            for (i, x) in [v.momentary, v.short, v.integrated, v.true_peak].into_iter().enumerate() {
                s.loud[m * 4 + i].store(x.to_bits(), Ordering::Relaxed);
            }
        }
        self.pos = o.pos;
        self.k += frames as u64;
        self.q_next = map.q_of_sec(o.pos as f64 / self.sr);
        if o.stopped {
            self.finished = true;
        }
    }

    /// Niet vooruit: in de callback precies deze buffer rekenen, zoals vroeger.
    pub fn sync(&mut self, s: &Shared, frames: usize) {
        if self.control(s) {
            if self.ring.slots() >= frames {
                self.render(s, frames.min(MAX_BLOCK), None);
            }
        } else {
            self.idle(s, Some(frames));
        }
    }

    /// Op de eigen thread: zo nodig een blok rekenen. Geeft terug hoe lang er niets te
    /// doen is (None: meteen weer kijken).
    pub fn ahead(&mut self, s: &Shared) -> Option<Duration> {
        if !self.control(s) {
            return self.idle(s, None);
        }
        let h = match s.out_frames.load(Ordering::Relaxed) as usize {
            0 => 512,
            n => n.min(MAX_BLOCK),
        };
        let block = self.block.max(h).min(MAX_BLOCK);
        let fill = RING - self.ring.slots();
        let target = 3 * block + h;
        if fill + block > target {
            // Vol genoeg: wachten tot er een blok uit is (de uitgang leest sr monsters per seconde).
            let wait = (fill + block - target) as f64 / self.sr;
            return Some(Duration::from_secs_f64(wait).max(Duration::from_micros(100)));
        }
        // Zo lang mag dit blok duren: tot de uitgang bij het laatste klaargezette monster is,
        // min een buffer marge. Bij een start (lege ring) vier blokken: dan klinkt er nog
        // niets, en hosts die net wakker worden zijn het eerste blok trager; een iets latere
        // start is beter dan een eerste blok zonder plug-ins.
        let room = fill.saturating_sub(h) as f64 / self.sr * 0.8;
        let floor = if fill == 0 { 4.0 } else { 0.5 };
        let budget = room.max(floor * block as f64 / self.sr);
        let t = std::time::Instant::now();
        self.render(s, block, Some(Duration::from_secs_f64(budget)));
        let ns = t.elapsed().as_nanos() as u64;
        s.render_blocks.fetch_add(1, Ordering::Relaxed);
        s.render_busy_ns.fetch_add(ns, Ordering::Relaxed);
        s.render_max_ns.fetch_max(ns, Ordering::Relaxed);
        None
    }
}

/// De uitgangskant: haalt per buffer de klaargezette monsters op.
pub struct Feed {
    ring: rtrb::Consumer<Frame>,
    /// Er is al geluid van deze start gehoord (pas dan mag de ingang opnemen).
    pub started: bool,
    fade: f32,
    fade_step: f32,
    /// Link: bij welke start de getelde monsters horen, en hoeveel daarvan er klonken.
    cur: u64,
    played: u64,
    /// Per monster van de laatste buffer zijn volgnummer (hwinsert.rs), NO_SEQ als er niets speelde.
    pub seqs: Vec<u64>,
}

/// Wat een buffer uit de ring kreeg.
#[derive(Default, Debug)]
pub struct Pulled {
    /// Het eerste en het laatste monster (None: niets, de ring was leeg of het speelt niet).
    pub first: Option<Meta>,
    pub last: Option<Meta>,
    pub laps: u64,
    /// Het afspelen is klaar (eind bereikt of uitgefade na stoppen).
    pub ended: bool,
}

impl Feed {
    pub fn new(ring: rtrb::Consumer<Frame>, sample_rate: u32) -> Feed {
        // 4 ms, net als de speler.
        Feed { ring, started: false, fade: 1.0, fade_step: 1.0 / (0.004 * sample_rate as f32), cur: u64::MAX, played: 0, seqs: vec![crate::hwinsert::NO_SEQ; MAX_BLOCK] }
    }

    /// Link: het eerste monster van deze buffer (`frames` lang) klinkt op `heard_us` (klok
    /// van Link). Vóór `pull` aanroepen.
    pub fn publish(&mut self, s: &Shared, heard_us: Option<i64>, frames: usize) {
        let Some(h) = heard_us else { return };
        let served = s.served.load(Ordering::Acquire);
        if served != self.cur {
            self.cur = served;
            self.played = 0;
        }
        s.publish_heard(served, self.played, h, frames);
    }

    /// Hoeveel monsters er klaarstaan.
    pub fn available(&self) -> usize {
        self.ring.slots()
    }

    fn drain(&mut self) {
        let n = self.ring.slots();
        if let Ok(c) = self.ring.read_chunk(n) {
            c.commit_all();
        }
    }

    /// Telt de monsters van de lopende start op bij `l` en `r` (vanaf het begin).
    pub fn pull(&mut self, s: &Shared, l: &mut [f32], r: &mut [f32]) -> Pulled {
        self.pull_cues(s, l, r, None)
    }

    /// Zoals `pull`, en de cue-mixen bij `cue` (per vak links en rechts, `2 * MAX_CUES` buffers).
    pub fn pull_cues(&mut self, s: &Shared, l: &mut [f32], r: &mut [f32], mut cue: Option<&mut [Vec<f32>]>) -> Pulled {
        let mut out = Pulled::default();
        let n = l.len().min(self.seqs.len());
        self.seqs[..n].fill(crate::hwinsert::NO_SEQ);
        let playing = s.playing.load(Ordering::Acquire);
        let served = s.served.load(Ordering::Acquire);
        // Een start of sprong die de rekenthread nog niet zag: wat er ligt is van vroeger.
        if !playing || s.starts.load(Ordering::Acquire) != served {
            self.drain();
            self.started = false;
            self.fade = 1.0;
            return out;
        }
        let tag = served as u32;
        if served != self.cur {
            self.cur = served;
            self.played = 0;
        }
        let stopping = s.stop_request.load(Ordering::Acquire);
        let mut dry = false;
        for i in 0..l.len() {
            if stopping {
                self.fade = (self.fade - self.fade_step).max(0.0);
                if self.fade <= 0.0 {
                    out.ended = true;
                    break;
                }
            }
            let f = loop {
                match self.ring.pop() {
                    Ok(f) if f.tag == tag => break Some(f),
                    // Van een vorige start: weg.
                    Ok(_) => continue,
                    Err(_) => break None,
                }
            };
            let Some(f) = f else {
                dry = true;
                break;
            };
            l[i] += f.l * self.fade;
            r[i] += f.r * self.fade;
            if let Some(q) = self.seqs.get_mut(i) {
                *q = f.seq;
            }
            if let Some(c) = cue.as_deref_mut() {
                for (k, v) in f.cue.iter().enumerate() {
                    c[k][i] += v * self.fade;
                }
            }
            self.played += 1;
            if out.first.is_none() {
                out.first = Some(f.meta);
            }
            out.last = Some(f.meta);
            self.started = true;
            if f.meta.flags & LAP != 0 {
                out.laps += 1;
            }
            if f.meta.flags & STOP != 0 {
                out.ended = true;
                break;
            }
        }
        // Midden in het afspelen niets klaar: de rekenthread was te laat (een gat).
        if dry && self.started && !stopping && !out.ended {
            s.render_late.fetch_add(1, Ordering::Relaxed);
        }
        if out.ended {
            self.drain();
            self.started = false;
            self.fade = 1.0;
        }
        out
    }
}

/// Ring, rekenkant en uitgangskant bij elkaar.
pub fn pair(sample_rate: u32, fx: (rtrb::Consumer<FxMsg>, rtrb::Producer<Box<FxUnit>>), block: usize) -> (Renderer, Feed) {
    let (tx, rx) = rtrb::RingBuffer::<Frame>::new(RING);
    (Renderer::new(sample_rate, fx, tx, block), Feed::new(rx, sample_rate))
}

/// De rekenthread: met realtime-voorrang, tot `stop`.
pub fn spawn(mut r: Renderer, s: std::sync::Arc<Shared>, stop: std::sync::Arc<std::sync::atomic::AtomicBool>) -> std::io::Result<std::thread::JoinHandle<()>> {
    std::thread::Builder::new().name("ohmydaw-render".into()).spawn(move || {
        let period = Duration::from_secs_f64(r.block() as f64 / r.sr);
        let promoted = crate::rt::promote(period, period / 2);
        s.render_rt.store(promoted, Ordering::Release);
        // Stap 5: werkthreads voor de sporen (hier gemaakt, zodat deze thread bij hun
        // workgroup hoort). Blokken tot 1024 monsters, of het blok als dat groter is.
        let workers = crate::pool::default_workers();
        if workers > 0 {
            let pool = crate::pool::Pool::new(workers, r.block().max(1024), period);
            s.render_workers.store(pool.workers() as u32, Ordering::Release);
            s.render_group.store(pool.in_group(), Ordering::Release);
            r.player.set_pool(pool);
        }
        while !stop.load(Ordering::Acquire) {
            if let Some(wait) = r.ahead(&s) {
                std::thread::park_timeout(wait);
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::arrange::{Arrangement, ArrangementSpec, RegionSpec, Sample, TrackSpec};
    use crate::tempo::TempoMap;
    use std::collections::HashMap;
    use std::sync::Arc;

    const SR: u32 = 1000;

    fn arrangement() -> Arrangement {
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![(0..20_000).map(|i| (i as f32 * 0.37).sin()).collect()])))]);
        let spec = ArrangementSpec {
            tracks: vec![TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "a".into(), volume_db: -3.0, pan: -0.3, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![(1.0, 0.0), (6.0, -12.0)], pan_auto: vec![], inserts: vec![], regions: vec![RegionSpec { take_id: "t".into(), start: 0.2, offset: 0.1, length: 15.0, fade_in: 0.05, fade_out: 0.1, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: None, elastic: None }] }],
            master_db: -1.0,
            master_auto: vec![],
            master_inserts: vec![],
            click_db: -6.0,
            click_pan: 0.0,
            click_audible: true,
        };
        Arrangement::build(&spec, &samples, SR)
    }

    fn rig(block: usize) -> (Arc<Shared>, Renderer, Feed) {
        let s = Arc::new(Shared::new(SR));
        s.arrangement.store(Arc::new(arrangement()));
        s.tempo.store(Arc::new(TempoMap::new(97.0, 4, 4)));
        let (_tx, rx) = rtrb::RingBuffer::<FxMsg>::new(4);
        let (back, _brx) = rtrb::RingBuffer::<Box<FxUnit>>::new(4);
        let (r, f) = pair(SR, (rx, back), block);
        (s, r, f)
    }

    fn start(s: &Shared, at: u64) {
        s.seek_to.store(at, Ordering::Release);
        s.starts.fetch_add(1, Ordering::AcqRel);
        s.playing.store(true, Ordering::Release);
    }

    /// Eén callback van `h` monsters: eerst de rekenthread laten bijwerken (zoals hij
    /// in het echt intussen doet), dan ophalen.
    fn callback(s: &Shared, r: &mut Renderer, f: &mut Feed, h: usize, l: &mut Vec<f32>, rr: &mut Vec<f32>) -> Pulled {
        s.out_frames.store(h as u32, Ordering::Relaxed);
        while r.ahead(s).is_none() {}
        let (mut a, mut b) = (vec![0.0; h], vec![0.0; h]);
        let p = f.pull(s, &mut a, &mut b);
        l.extend_from_slice(&a);
        rr.extend_from_slice(&b);
        if p.ended {
            s.playing.store(false, Ordering::Release);
            s.stop_request.store(false, Ordering::Release);
        }
        p
    }

    /// Hetzelfde stuk rechtstreeks door een speler, in één keer.
    fn direct(total: usize, from: u64, ctl: Controls) -> (Vec<f32>, Vec<f32>) {
        let mut p = Player::new(SR, total);
        p.restart(from);
        let (mut l, mut r) = (vec![0.0; total], vec![0.0; total]);
        p.render(&arrangement(), &TempoMap::new(97.0, 4, 4), ctl, from, &mut l, &mut r);
        (l, r)
    }

    fn ctl() -> Controls {
        Controls { click_on: true, loop_start: 0, loop_end: NONE, end: NONE, stopping: false }
    }

    #[test]
    fn vooruit_gerekend_klinkt_precies_als_direct() {
        for (block, h) in [(384, 32), (384, 128), (96, 97), (512, 512), (64, 1000)] {
            let (s, mut r, mut f) = rig(block);
            s.click_on.store(true, Ordering::Release);
            start(&s, 700);
            let (mut l, mut rr) = (vec![], vec![]);
            while l.len() < 6000 {
                callback(&s, &mut r, &mut f, h, &mut l, &mut rr);
            }
            let (wl, wr) = direct(l.len(), 700, ctl());
            assert_eq!(l, wl, "links, blok {block}, buffer {h}");
            assert_eq!(rr, wr, "rechts, blok {block}, buffer {h}");
            assert_eq!(s.render_late.load(Ordering::Relaxed), 0);
        }
    }

    #[test]
    fn de_plek_is_die_van_wat_je_hoort_niet_van_wat_al_klaar_is() {
        let (s, mut r, mut f) = rig(384);
        start(&s, 1000);
        let (mut l, mut rr) = (vec![], vec![]);
        let p = callback(&s, &mut r, &mut f, 128, &mut l, &mut rr);
        assert_eq!(p.first.unwrap().pos, 1000);
        assert_eq!(p.last.unwrap().next, 1128);
        // De rekenthread is al 3 blokken verder, maar de uitgang meldt 1128.
        assert!(r.pos >= 1000 + 3 * 384);
        let p = callback(&s, &mut r, &mut f, 128, &mut l, &mut rr);
        assert_eq!(p.first.unwrap().pos, 1128);
    }

    #[test]
    fn lusrondes_tellen_als_je_ze_hoort() {
        let (s, mut r, mut f) = rig(384);
        s.loop_start.store(1000, Ordering::Release);
        s.loop_end.store(1300, Ordering::Release);
        start(&s, 1000);
        let (mut l, mut rr) = (vec![], vec![]);
        let mut laps = 0;
        // 10 buffers van 100: 1000 monsters, de lus is 300 lang: na 300, 600 en 900 rond.
        for _ in 0..10 {
            laps += callback(&s, &mut r, &mut f, 100, &mut l, &mut rr).laps;
        }
        assert_eq!(laps, 3);
        let (wl, _) = direct(1000, 1000, Controls { loop_start: 1000, loop_end: 1300, ..ctl() });
        assert_eq!(l, wl);
    }

    #[test]
    fn aftellen_meldt_wat_er_nog_af_te_tellen_is() {
        let (s, mut r, mut f) = rig(384);
        s.count_in.store(250, Ordering::Release);
        start(&s, 500);
        let (mut l, mut rr) = (vec![], vec![]);
        let p = callback(&s, &mut r, &mut f, 100, &mut l, &mut rr);
        // Met de hand: 250 af te tellen, de tijdbalk begint straks op 500.
        assert_eq!(p.first.unwrap(), Meta { pos: 500, next: 500, count: 250, flags: 0 });
        let p = callback(&s, &mut r, &mut f, 100, &mut l, &mut rr);
        assert_eq!(p.first.unwrap().count, 150);
        let p = callback(&s, &mut r, &mut f, 100, &mut l, &mut rr);
        assert_eq!(p.first.unwrap().count, 50);
        // Na 50 monsters aftellen begint de tijdbalk: monster 50 van deze buffer is 500.
        assert_eq!(p.last.unwrap().next, 550);
    }

    #[test]
    fn stoppen_is_meteen_ook_met_een_volle_ring() {
        let (s, mut r, mut f) = rig(384);
        start(&s, 2000);
        let (mut l, mut rr) = (vec![], vec![]);
        callback(&s, &mut r, &mut f, 128, &mut l, &mut rr);
        s.stop_request.store(true, Ordering::Release);
        let p = callback(&s, &mut r, &mut f, 128, &mut l, &mut rr);
        // 4 ms bij 1000 Hz: na 3 monsters met geluid is hij uitgefade.
        assert!(p.ended);
        assert_eq!(p.last.unwrap().pos, 2130);
        assert!(!s.playing.load(Ordering::Acquire));
        assert!(l[128 + 3..].iter().all(|v| *v == 0.0));
    }

    #[test]
    fn springen_gooit_weg_wat_vooruit_klaarstond() {
        let (s, mut r, mut f) = rig(384);
        start(&s, 2000);
        let (mut l, mut rr) = (vec![], vec![]);
        callback(&s, &mut r, &mut f, 128, &mut l, &mut rr);
        // Springen zonder dat de rekenthread het al zag: de uitgang speelt niets ouds meer.
        s.seek_to.store(9000, Ordering::Release);
        s.starts.fetch_add(1, Ordering::AcqRel);
        let (mut a, mut b) = (vec![0.0; 128], vec![0.0; 128]);
        let p = f.pull(&s, &mut a, &mut b);
        assert!(p.first.is_none() && a.iter().all(|v| *v == 0.0));
        let p = callback(&s, &mut r, &mut f, 128, &mut l, &mut rr);
        assert_eq!(p.first.unwrap().pos, 9000);
    }

    #[test]
    fn aan_het_eind_stopt_het_als_je_het_eind_hoort() {
        let (s, mut r, mut f) = rig(384);
        s.end_frame.store(1250, Ordering::Release);
        start(&s, 1000);
        let (mut l, mut rr) = (vec![], vec![]);
        let p = callback(&s, &mut r, &mut f, 100, &mut l, &mut rr);
        assert!(!p.ended && s.playing.load(Ordering::Acquire));
        callback(&s, &mut r, &mut f, 100, &mut l, &mut rr);
        let mut ended = false;
        for _ in 0..8 {
            ended |= callback(&s, &mut r, &mut f, 100, &mut l, &mut rr).ended;
        }
        assert!(ended && !s.playing.load(Ordering::Acquire));
        assert_eq!(s.render_late.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn link_weet_wanneer_een_monster_klinkt() {
        let (s, mut r, mut f) = rig(384);
        // Nog niets neergezet: onbekend.
        assert_eq!(s.heard_at(0, 0), None);
        start(&s, 0);
        let (mut l, mut rr) = (vec![], vec![]);
        // Twee buffers van 100 gespeeld (SR 1000: een monster is 1 ms).
        callback(&s, &mut r, &mut f, 100, &mut l, &mut rr);
        callback(&s, &mut r, &mut f, 100, &mut l, &mut rr);
        let tag = s.served.load(Ordering::Acquire);
        // De volgende buffer klinkt op 5 s: monster 200 van deze start dan, 700 een halve seconde later.
        f.publish(&s, Some(5_000_000), 100);
        assert_eq!(s.heard_at(tag, 200), Some(5_000_000));
        assert_eq!(s.heard_at(tag, 700), Some(5_500_000));
        // Een start die de uitgang nog niet zag: na deze buffer van 100.
        assert_eq!(s.heard_at(tag + 1, 0), Some(5_100_000));
    }

    #[test]
    fn in_de_callback_zoals_vroeger() {
        let (s, mut r, mut f) = rig(0);
        start(&s, 700);
        let (mut l, mut rr) = (vec![], vec![]);
        while l.len() < 3000 {
            s.out_frames.store(128, Ordering::Relaxed);
            r.sync(&s, 128);
            let (mut a, mut b) = (vec![0.0; 128], vec![0.0; 128]);
            f.pull(&s, &mut a, &mut b);
            l.extend_from_slice(&a);
            rr.extend_from_slice(&b);
        }
        let (wl, wr) = direct(l.len(), 700, ctl());
        assert_eq!(l, wl);
        assert_eq!(rr, wr);
    }
}
