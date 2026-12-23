//! De draaiende motor: een uitgang (sporen, klik, meeluisteren) en een
//! ingang (meters, meeluisteren, opnemen).
//!
//! Regels voor de audiothreads (de twee callbacks):
//! - geen slot, geen allocatie, geen bestand; alleen atomics en ringbuffers;
//! - alles wat traag mag zijn (wav schrijven) gebeurt in een eigen thread.
//!
//! Meeluisteren gaat hier rechtstreeks van ingang naar uitgang binnen de
//! motor: de vertraging is dan alleen nog de buffer van je kaart, niet de
//! omweg via een browser.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use arc_swap::ArcSwap;

use crate::disk::Prefetcher;
use crate::recfile::{self, MonoWriter};
use crate::fx::{FxBuilder, FxMsg, FxUnit};
use cpal::traits::{DeviceTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample};
use serde::{Deserialize, Serialize};

use crate::align::{transport_frame_at, OutputClock};
use crate::arrange::{Arrangement, ArrangementSpec, Sample};
use crate::capture::{audition_fade, Audition, Capture, CaptureExport, CapturePeaks};
use crate::scrub::{ScrubBuf, ScrubHead};
use crate::midiin::{Gains, Heard, Live, LiveTargets, MidiInputs, MidiSide, PortInfo, RecMsg, RecNote};
use crate::monitor::{MonitorSpec, Monitors};
use crate::playback::{Controls, Player};

mod anticipate;
use anticipate::{Feed, Renderer};
pub(crate) use anticipate::block_for;
use crate::devices;
use crate::tempo::{Position, TempoMap};

const NONE: u64 = u64::MAX;
const MAX_CHANNELS: usize = 256;

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineConfig {
    pub input_device: Option<String>,
    pub output_device: Option<String>,
    pub sample_rate: Option<u32>,
    /// Gewenste buffer in monsters; kleiner is minder vertraging, meer kans op tikken.
    pub buffer_frames: Option<u32>,
    /// Zonder ingang: alleen afspelen.
    pub use_input: bool,
    /// Low Latency Mode: de kleinste buffer die de kaart aankan (zie
    /// `low_latency_buffers`) en meeluisteren met zo min mogelijk achterstand.
    /// Gaat voor `buffer_frames`; uit geeft weer die buffer.
    #[serde(default)]
    pub low_latency: bool,
}

/// Onder deze buffer tikt bijna elke computer; kleiner vragen we nooit.
pub const LOW_LATENCY_FLOOR: u32 = 32;
const LOW_LATENCY_STEPS: [u32; 4] = [32, 64, 128, 256];

/// De buffers die Low Latency Mode probeert, kleinste eerst. `min` en `max` zijn
/// wat de kaart opgeeft (in- en uitgang samen); onbekend is alles proberen.
/// Een kaart met een vreemd minimum (48, 96) krijgt dat minimum eerst.
pub fn low_latency_buffers(min: Option<u32>, max: Option<u32>) -> Vec<u32> {
    let lo = min.unwrap_or(0).max(LOW_LATENCY_FLOOR);
    let hi = max.unwrap_or(u32::MAX);
    let mut out = vec![];
    if min.is_some() && lo <= hi && lo <= 256 && !LOW_LATENCY_STEPS.contains(&lo) {
        out.push(lo);
    }
    out.extend(LOW_LATENCY_STEPS.iter().copied().filter(|&s| s >= lo && s <= hi));
    if out.is_empty() && lo <= hi {
        out.push(lo);
    }
    out
}

/// Hoeveel monsters (stereo, dus twee per frame) meeluisteren achter mag lopen
/// voordat de uitgang oude monsters weggooit. Gewoon twee buffers; in Low
/// Latency Mode één buffer plus een klein beetje speling (32 frames) tegen
/// het heen en weer van in- en uitgang.
pub fn monitor_backlog(frames: usize, low_latency: bool) -> usize {
    if low_latency {
        (frames + 32) * 2
    } else {
        frames * 4
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningInfo {
    pub sample_rate: u32,
    pub buffer_frames: Option<u32>,
    pub input_channels: u16,
    pub output_channels: u16,
    pub input_name: Option<String>,
    pub output_name: String,
    /// Low Latency Mode stond aan bij het starten.
    #[serde(default)]
    pub low_latency: bool,
    /// Low Latency Mode stond aan, maar de kaart nam geen kleine buffer aan.
    #[serde(default)]
    pub low_latency_refused: bool,
    /// De namen die de kaart zelf aan zijn kanalen geeft (vanaf app 0.239.0), even lang als het aantal kanalen;
    /// leeg = geen naam, dan toont het scherm het nummer (`chnames.rs`).
    pub input_names: Vec<String>,
    pub output_names: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub playing: bool,
    pub frame: u64,
    pub position: Position,
    pub recording: bool,
    /// Hoogste uitslag per ingangskanaal sinds de vorige keer, 0 tot 1.
    pub peaks: Vec<f32>,
    /// Per spoor van het arrangement (in die volgorde) links en rechts, na fader en pan.
    pub track_peaks: Vec<[f32; 2]>,
    /// De master, links en rechts.
    pub master_peaks: [f32; 2],
    /// Wat de driver opgeeft, in milliseconden.
    pub output_latency_ms: Option<f64>,
    pub input_latency_ms: Option<f64>,
    /// Keren dat er iets niet op tijd was (buffer te klein of computer te druk).
    pub dropouts: u64,
    /// De buffer die de uitgang echt kreeg bij de laatste callback (0 = nog geen).
    pub buffer_frames: u32,
    /// Hoe vaak een lus rond is gegaan sinds het afspelen begon.
    pub laps: u64,
    /// Afspelen van schijf: blokken die niet op tijd geladen waren (sinds het starten),
    /// en hoeveel MB er nu van schijf in het geheugen staat.
    pub disk_misses: u64,
    pub disk_mb: f64,
    /// Stap 7: hoe ver de motor vooruit rekent (monsters per blok; 0 = in de callback),
    /// of zijn rekenthread realtime-voorrang kreeg, en hoe vaak hij te laat was (een gat).
    pub render_block: u32,
    pub render_rt: bool,
    pub render_late: u64,
    /// Stap 5: werkthreads naast de rekenthread, en of ze in een audio-workgroup zitten.
    pub render_workers: u32,
    pub render_group: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    pub path: String,
    pub frames: u64,
    pub sample_rate: u32,
    pub channels: Vec<u16>,
    /// Monster op de tijdbalk waar de eerste opgenomen sample hoort. Kan een
    /// fractie zijn; het scherm rondt af bij het tekenen.
    pub start_frame: f64,
    /// Hoe dat begin bepaald is: "clock" (tijdstempels van de driver) of
    /// "position" (de positie van de afspeelkop, als de tijdstempels niet kloppen).
    pub aligned_by: String,
    /// Beide schattingen, om te zien hoe ver ze uiteen lagen.
    pub start_clock: Option<f64>,
    pub start_position: f64,
    /// Hoeveel monsters er hadden moeten binnenkomen (zolang de uitgang liep)
    /// en hoeveel er verloren gingen omdat de schrijver niet bijhield.
    pub frames_expected: u64,
    pub frames_lost: u64,
}

struct Shared {
    sample_rate: u32,
    playing: AtomicBool,
    /// Waar: de uitgang heeft de laatste start (plek, aftellen, klok) verwerkt.
    /// Tot dan weet de ingang niet waar een opname begint en neemt hij niets op.
    rolling: AtomicBool,
    click_on: AtomicBool,
    /// Waarnaar je meeluistert: elk spoor met fader, pan en master.
    monitors: Monitors,
    frame: AtomicU64,
    seek_to: AtomicU64,
    tempo: ArcSwap<TempoMap>,
    clock: OutputClock,
    peaks: Vec<AtomicU32>,
    /// Eén ingang voor het stemapparaat (tap.rs).
    tap: crate::tap::InputTap,
    recording: AtomicBool,
    record_start: AtomicU64, // f64 als bits, NONE = nog niet bepaald
    /// Hetzelfde begin, maar uit de positie van de afspeelkop (f64 als bits).
    record_start_pos: AtomicU64,
    /// Monsters die de uitgang speelde terwijl er opgenomen werd.
    rec_expected: AtomicU64,
    /// Monsters die niet in de ringbuffer pasten.
    rec_lost: AtomicU64,
    /// Nog af te tellen monsters, zoals de uitgang het laatst zag.
    counting_left: AtomicU64,
    /// Meters van het afspelen: per spoor links en rechts, en de master (f32 als bits).
    track_peaks: Vec<AtomicU32>,
    master_peaks: [AtomicU32; 2],
    extra_latency_frames: AtomicI64,
    out_latency_ns: AtomicU64,
    in_latency_ns: AtomicU64,
    out_frames: AtomicU32,
    dropouts: AtomicU64,
    /// Wat er klinkt. Wordt alleen vervangen, nooit gewijzigd.
    arrangement: ArcSwap<Arrangement>,
    /// Een lus van monster tot monster (NONE = geen lus).
    loop_start: AtomicU64,
    loop_end: AtomicU64,
    /// Waar het afspelen ophoudt zonder lus (NONE = doorspelen).
    end_frame: AtomicU64,
    /// Stoppen met een korte uitfade in de audiothread, tegen een tik.
    stop_request: AtomicBool,
    laps: AtomicU64,
    /// Af te tellen monsters bij de volgende start (0 = niet aftellen).
    count_in: AtomicU64,
    /// Versterking per ingangskanaal (f32 als bits), vóór meter, meeluisteren en opname.
    input_gain: Vec<AtomicU32>,
    /// Altijd meeopnemen aan: de ingang gaat ook naar de capture-ring.
    capture_on: AtomicBool,
    /// Terugluisteren uit de capture: het stuk (alleen vervangen) en waar het is (NONE = stil).
    audition: ArcSwap<Audition>,
    audition_pos: AtomicU64,
    audition_stop: AtomicBool,
    /// Scrubben (scrub.rs): het stuk mix, het doel van de leeskop (f64 als bits), aan of uit, en welke start.
    scrub: ArcSwap<ScrubBuf>,
    scrub_target: AtomicU64,
    scrub_active: AtomicBool,
    scrub_run: AtomicU64,
    /// Stap 7: elke start of sprong telt op; de rekenthread zet `served` als hij die
    /// start verwerkt heeft. Zolang ze verschillen is wat vooruit klaarstaat ongeldig.
    starts: AtomicU64,
    served: AtomicU64,
    /// De rekenthread was te laat (de uitgang vond de ring leeg midden in het afspelen).
    render_late: AtomicU64,
    render_rt: AtomicBool,
    render_block: AtomicU32,
    /// Meetlat: hoeveel blokken de rekenthread rekende, hoe lang samen en het zwaarste.
    render_blocks: AtomicU64,
    render_busy_ns: AtomicU64,
    render_max_ns: AtomicU64,
    /// Stap 5: zoveel werkthreads, en of ze in een audio-workgroup zitten.
    render_workers: AtomicU32,
    render_group: AtomicBool,
    /// MIDI-invoer (midiin.rs): welke sporen live noten krijgen (alleen vervangen), of
    /// MIDI-opnemen aanstaat, en de kant van de ringen voor de motor (tot `Engine::start`).
    live_targets: ArcSwap<LiveTargets>,
    /// Luidheid (loudness.rs): welke sporen gemeten worden (index + 1, 0 = geen), een teller
    /// om opnieuw te beginnen, en wat de meters zeggen (master, dan de sporen; per meter
    /// momentary, short-term, integrated en true peak als f32-bits).
    loud_watch: [AtomicU32; crate::arrange::MAX_WATCH],
    loud_reset: AtomicU64,
    loud: [AtomicU32; 4 * (1 + crate::arrange::MAX_WATCH)],
    midi_rec: AtomicBool,
    /// Capture MIDI: ook zonder opnemen bewaren wat je speelt zolang het transport loopt.
    midi_capture: AtomicBool,
    midi_in: AtomicU64,
    midi_side: Mutex<Option<MidiSide>>,
    /// Ableton Link (link.rs): de uitgang zet per buffer neer wanneer zijn eerste monster
    /// klinkt (klok van Link, µs), bij welke start (`tag`) en hoeveel monsters van die start
    /// er al klonken. Zonder slot: een teller ervoor en erna (oneven = bezig).
    link_seq: AtomicU64,
    link_tag: AtomicU64,
    link_played: AtomicU64,
    link_heard_us: AtomicI64,
    link_frames: AtomicU64,
    /// Telt elke `set_tempo_live`: de rekenthread houdt dan de plek in kwartnoten vast.
    tempo_gen: AtomicU64,
    /// Zoals `clock`, maar in de tijd van `midictl::base` (Instant): welk monster je op welk
    /// moment hoort. Voor de MIDI-uitgang (klok, MTC, externe instrumenten).
    wall: OutputClock,
}

impl Shared {
    /// De uitgang: het eerste monster van deze buffer (`frames` lang) klinkt op `heard_us`;
    /// van start `tag` klonken er al `played`.
    fn publish_heard(&self, tag: u64, played: u64, heard_us: i64, frames: usize) {
        self.link_seq.fetch_add(1, Ordering::AcqRel);
        self.link_tag.store(tag, Ordering::Relaxed);
        self.link_played.store(played, Ordering::Relaxed);
        self.link_heard_us.store(heard_us, Ordering::Relaxed);
        self.link_frames.store(frames as u64, Ordering::Relaxed);
        self.link_seq.fetch_add(1, Ordering::AcqRel);
    }

    /// Wanneer monster `k` van start `tag` klinkt (klok van Link, µs), of None als de
    /// uitgang nog niets neerzette. Heeft de uitgang deze start nog niet gezien, dan begint
    /// hij ermee bij zijn volgende buffer (direct na de vorige: de stroom loopt door).
    fn heard_at(&self, tag: u64, k: u64) -> Option<i64> {
        for _ in 0..4 {
            let a = self.link_seq.load(Ordering::Acquire);
            if a % 2 == 1 {
                std::hint::spin_loop();
                continue;
            }
            let t = self.link_tag.load(Ordering::Relaxed);
            let played = self.link_played.load(Ordering::Relaxed);
            let h = self.link_heard_us.load(Ordering::Relaxed);
            let n = self.link_frames.load(Ordering::Relaxed);
            if self.link_seq.load(Ordering::Acquire) != a {
                continue;
            }
            if a == 0 {
                return None;
            }
            let us = |frames: f64| (frames * 1e6 / self.sample_rate as f64).round() as i64;
            return Some(if t == tag { h + us(k as f64 - played as f64) } else { h + us((n + k) as f64) });
        }
        None
    }

    fn new(sample_rate: u32) -> Shared {
        Shared {
            sample_rate,
            playing: AtomicBool::new(false),
            rolling: AtomicBool::new(false),
            click_on: AtomicBool::new(true),
            monitors: Monitors::new(),
            frame: AtomicU64::new(0),
            seek_to: AtomicU64::new(NONE),
            tempo: ArcSwap::from_pointee(TempoMap::new(120.0, 4, 4)),
            clock: OutputClock::default(),
            peaks: (0..MAX_CHANNELS).map(|_| AtomicU32::new(0)).collect(),
            tap: crate::tap::InputTap::new(),
            recording: AtomicBool::new(false),
            record_start: AtomicU64::new(NONE),
            record_start_pos: AtomicU64::new(NONE),
            rec_expected: AtomicU64::new(0),
            rec_lost: AtomicU64::new(0),
            counting_left: AtomicU64::new(0),
            track_peaks: (0..crate::arrange::MAX_TRACKS * 2).map(|_| AtomicU32::new(0)).collect(),
            master_peaks: [AtomicU32::new(0), AtomicU32::new(0)],
            extra_latency_frames: AtomicI64::new(0),
            out_latency_ns: AtomicU64::new(0),
            in_latency_ns: AtomicU64::new(0),
            out_frames: AtomicU32::new(0),
            dropouts: AtomicU64::new(0),
            arrangement: ArcSwap::from_pointee(Arrangement::empty()),
            loop_start: AtomicU64::new(0),
            loop_end: AtomicU64::new(NONE),
            end_frame: AtomicU64::new(NONE),
            stop_request: AtomicBool::new(false),
            laps: AtomicU64::new(0),
            count_in: AtomicU64::new(0),
            input_gain: (0..MAX_CHANNELS).map(|_| AtomicU32::new(f32_bits(1.0))).collect(),
            capture_on: AtomicBool::new(false),
            audition: ArcSwap::from_pointee(Audition::empty()),
            audition_pos: AtomicU64::new(NONE),
            audition_stop: AtomicBool::new(false),
            scrub: ArcSwap::from_pointee(ScrubBuf::empty()),
            scrub_target: AtomicU64::new(0f64.to_bits()),
            scrub_active: AtomicBool::new(false),
            scrub_run: AtomicU64::new(0),
            starts: AtomicU64::new(0),
            served: AtomicU64::new(u64::MAX),
            render_late: AtomicU64::new(0),
            render_rt: AtomicBool::new(false),
            render_block: AtomicU32::new(0),
            render_blocks: AtomicU64::new(0),
            render_busy_ns: AtomicU64::new(0),
            render_max_ns: AtomicU64::new(0),
            render_workers: AtomicU32::new(0),
            render_group: AtomicBool::new(false),
            live_targets: ArcSwap::from_pointee(LiveTargets::default()),
            loud_watch: std::array::from_fn(|_| AtomicU32::new(0)),
            loud_reset: AtomicU64::new(0),
            loud: std::array::from_fn(|_| AtomicU32::new(crate::loudness::NONE.to_bits())),
            midi_rec: AtomicBool::new(false),
            midi_capture: AtomicBool::new(true),
            midi_in: AtomicU64::new(0),
            midi_side: Mutex::new(None),
            link_seq: AtomicU64::new(0),
            link_tag: AtomicU64::new(u64::MAX),
            link_played: AtomicU64::new(0),
            link_heard_us: AtomicI64::new(0),
            link_frames: AtomicU64::new(0),
            tempo_gen: AtomicU64::new(0),
            wall: OutputClock::default(),
        }
    }
}

/// De meetlat van stap 7 zonder geluidskaart: de rekenthread echt (met realtime-voorrang),
/// de callback van de kaart nagebootst door wie `callback` aanroept. Met `ahead` uit
/// rekent `callback` zelf, zoals de motor zonder vooruit rekenen.
pub struct Simulated {
    shared: Arc<Shared>,
    feed: Feed,
    renderer: Option<Renderer>,
    thread: Option<JoinHandle<()>>,
    stop: Arc<AtomicBool>,
    _fx: rtrb::Producer<FxMsg>,
    idle_rx: rtrb::Consumer<(f32, f32)>,
    /// Link: de nagebootste vertraging van de uitgang (µs).
    pub out_latency_us: i64,
}

/// Een realtime-rit van `Simulated::run`: rekentijd van de callback (deel van een buffer),
/// gaten, hoeveel buffers het duurde tot het eerste geluid, en wat de rekenthread deed.
#[derive(Debug, Clone, Copy)]
pub struct RunReport {
    pub buffers: usize,
    pub median: f64,
    pub p99: f64,
    pub max: f64,
    pub gaps: usize,
    pub waited: usize,
    pub realtime: bool,
    pub render: RenderStats,
}

impl std::fmt::Display for RunReport {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let st = &self.render;
        let mode = if st.block > 0 { format!("vooruit (blok {}, rekenthread realtime: {}, {} werkthreads{})", st.block, st.realtime, st.workers, if st.group { " in een workgroup" } else { "" }) } else { "in de callback".to_string() };
        write!(
            f,
            "{mode}: callback mediaan {:.1}%, 99% {:.1}%, zwaarste {:.0}%; {} gaten van {} buffers, eerste geluid na {} buffers",
            self.median * 100.0,
            self.p99 * 100.0,
            self.max * 100.0,
            self.gaps,
            self.buffers,
            self.waited
        )?;
        if st.block > 0 {
            write!(f, "\nrekenthread: {} blokken, gemiddeld {:.0}% van een blok, zwaarste {:.0}%; ring leeg {} keer", st.blocks, st.mean * 100.0, st.max * 100.0, st.late)?;
        }
        Ok(())
    }
}

/// Wat de rekenthread deed: blokken, gemiddelde en zwaarste rekentijd als deel van een blok,
/// en hoe vaak de uitgang de ring leeg vond (een gat).
#[derive(Debug, Clone, Copy)]
pub struct RenderStats {
    pub block: usize,
    pub blocks: u64,
    pub mean: f64,
    pub max: f64,
    pub late: u64,
    pub realtime: bool,
    pub workers: u32,
    pub group: bool,
}

impl Simulated {
    pub fn start(sample_rate: u32, arr: Arrangement, tempo: TempoMap, units: Vec<FxMsg>, ahead: bool) -> Simulated {
        let shared = Arc::new(Shared::new(sample_rate));
        shared.arrangement.store(Arc::new(arr));
        shared.tempo.store(Arc::new(tempo));
        shared.click_on.store(false, Ordering::Release);
        let (mut fx_tx, fx_rx) = rtrb::RingBuffer::<FxMsg>::new(FX_QUEUE.max(units.len() + 1));
        let (back_tx, _back_rx) = rtrb::RingBuffer::<Box<FxUnit>>::new(FX_QUEUE);
        for u in units {
            let _ = fx_tx.push(u);
        }
        let (mut renderer, feed) = anticipate::pair(sample_rate, (fx_rx, back_tx), if ahead { anticipate::block_for(sample_rate) } else { 0 });
        let (_plug_tx, idle_rx, live) = crate::midiin::idle_link();
        renderer.set_live(live);
        shared.render_block.store(if ahead { renderer.block() as u32 } else { 0 }, Ordering::Relaxed);
        let stop = Arc::new(AtomicBool::new(false));
        let (renderer, thread) = if ahead {
            (None, Some(anticipate::spawn(renderer, shared.clone(), stop.clone()).expect("rekenthread")))
        } else {
            (Some(renderer), None)
        };
        Simulated { shared, feed, renderer, thread, stop, _fx: fx_tx, idle_rx, out_latency_us: 0 }
    }

    /// Een ander tempo terwijl er gespeeld wordt, zoals `Engine::set_tempo_live`.
    pub fn set_tempo_live(&self, map: TempoMap) {
        self.shared.tempo.store(Arc::new(map));
        self.shared.tempo_gen.fetch_add(1, Ordering::AcqRel);
    }

    /// Klik aan of uit.
    pub fn set_click(&self, on: bool) {
        self.shared.click_on.store(on, Ordering::Release);
    }

    /// Waar de tijdbalk nu is (het laatst gehoorde monster).
    pub fn frame(&self) -> u64 {
        self.shared.frame.load(Ordering::Acquire)
    }

    pub fn play_from(&self, at: u64) {
        let s = &self.shared;
        s.seek_to.store(at, Ordering::Release);
        s.starts.fetch_add(1, Ordering::AcqRel);
        s.playing.store(true, Ordering::Release);
        if let Some(t) = &self.thread {
            t.thread().unpark();
        }
    }

    /// Eén buffer van de kaart: `l` en `r` worden gevuld. Geeft terug of er geluid uit de ring kwam.
    pub fn callback(&mut self, l: &mut [f32], r: &mut [f32]) -> bool {
        l.fill(0.0);
        r.fill(0.0);
        self.shared.out_frames.store(l.len() as u32, Ordering::Relaxed);
        self.feed.publish(&self.shared, crate::link::now_us().map(|t| t + self.out_latency_us), l.len());
        if let Some(rd) = self.renderer.as_mut() {
            rd.sync(&self.shared, l.len());
        }
        let got = self.feed.pull(&self.shared, l, r);
        if let Some(m) = got.last {
            self.shared.frame.store(m.next, Ordering::Release);
        }
        got.first.is_some()
    }

    /// Een buffer bij stilstand. In de app leegt midiin.rs (`Live::process`) de ring van live gespeelde
    /// en open plug-ins; hier komt dat geluid uit dezelfde ring.
    pub fn callback_idle(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.callback(l, r);
        for (a, b) in l.iter_mut().zip(r.iter_mut()) {
            let Ok((x, y)) = self.idle_rx.pop() else { break };
            *a += x;
            *b += y;
        }
    }

    /// Hoeveel monsters er vooruit klaarstaan.
    pub fn available(&self) -> usize {
        self.feed.available()
    }

    /// `seconds` in echte tijd afspelen met een nagebootste kaart van `buf` monsters: een
    /// thread met realtime-voorrang die elke buffer op de klok ophaalt. `sum` krijgt elke buffer.
    pub fn run(&mut self, buf: usize, seconds: f64, mut sum: impl FnMut(&[f32], &[f32])) -> RunReport {
        let sr = self.shared.sample_rate;
        let (mut l, mut r) = (vec![0f32; buf], vec![0f32; buf]);
        let n = (sr as f64 * seconds) as usize / buf;
        let period = Duration::from_secs_f64(buf as f64 / sr as f64);
        let realtime = crate::rt::promote(period, period / 2);
        let mut times = Vec::with_capacity(n);
        let (mut gaps, mut waited, mut heard) = (0usize, 0usize, false);
        self.play_from(0);
        let begin = Instant::now();
        for k in 0..n {
            let at = begin + period * k as u32;
            while Instant::now() < at {
                if at.saturating_duration_since(Instant::now()) > Duration::from_micros(300) {
                    std::thread::sleep(Duration::from_micros(100));
                } else {
                    std::hint::spin_loop();
                }
            }
            let t = Instant::now();
            let got = self.callback(&mut l, &mut r);
            let took = t.elapsed().as_secs_f64() / period.as_secs_f64();
            times.push(took);
            // Een gat: de callback te laat (in de callback rekenen) of de ring leeg (vooruit).
            // Voor het eerste geluid telt het apart: dan rekent het eerste blok nog.
            if took > 1.0 || (!got && heard) {
                gaps += 1;
            }
            if !got && !heard {
                waited += 1;
            }
            heard |= got;
            sum(&l, &r);
        }
        times.sort_by(|a, b| a.partial_cmp(b).unwrap());
        RunReport { buffers: n, median: times[n / 2], p99: times[n * 99 / 100], max: times[n - 1], gaps, waited, realtime, render: self.stats() }
    }

    pub fn stats(&self) -> RenderStats {
        let s = &self.shared;
        let block = s.render_block.load(Ordering::Relaxed) as usize;
        let blocks = s.render_blocks.load(Ordering::Relaxed);
        let dur = block.max(1) as f64 / s.sample_rate as f64 * 1e9;
        RenderStats {
            block,
            blocks,
            mean: if blocks > 0 { s.render_busy_ns.load(Ordering::Relaxed) as f64 / blocks as f64 / dur } else { 0.0 },
            max: s.render_max_ns.load(Ordering::Relaxed) as f64 / dur,
            late: s.render_late.load(Ordering::Relaxed),
            realtime: s.render_rt.load(Ordering::Relaxed),
            workers: s.render_workers.load(Ordering::Relaxed),
            group: s.render_group.load(Ordering::Relaxed),
        }
    }
}

impl Drop for Simulated {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(t) = self.thread.take() {
            t.thread().unpark();
            let _ = t.join();
        }
    }
}

/// Een opname die loopt: per ingang een eigen bestand in de map `dir` (recfile.rs).
struct RecJob {
    files: Vec<MonoWriter>,
    path: PathBuf,
    channels: Vec<u16>,
    frames: u64,
    sample_rate: u32,
}

struct Writer {
    job: Mutex<Option<RecJob>>,
    carry: Mutex<Vec<f32>>,
}

pub struct Engine {
    shared: Arc<Shared>,
    writer: Arc<Writer>,
    info: RunningInfo,
    stop_tx: Option<mpsc::Sender<()>>,
    thread: Option<JoinHandle<()>>,
    writer_thread: Option<JoinHandle<()>>,
    writer_stop: Arc<AtomicBool>,
    /// Afspelen van schijf: de leesthread en wat er geladen is.
    disk_thread: Option<JoinHandle<()>>,
    disk_stop: Arc<AtomicBool>,
    /// Stap 7: de thread die het afspelen vooruit rekent (None: de callback rekent zelf).
    render_thread: Option<JoinHandle<()>>,
    render_stop: Arc<AtomicBool>,
    prefetch: Arc<Mutex<Prefetcher>>,
    /// Altijd meeopnemen: segmenten op schijf en pieken voor het scherm.
    capture: Arc<Capture>,
    /// Het geluid van de takes, op de samplerate van de motor.
    samples: Mutex<HashMap<String, Arc<Sample>>>,
    /// Welke effecten in welk vak zitten, en de weg naar de audiothread.
    fx: Mutex<(FxBuilder, FxLink)>,
    /// Vervangen arrangementen blijven hier even bestaan, zodat de audiothread
    /// nooit degene is die ze opruimt (dat zou geheugen vrijgeven in de callback).
    retired: Mutex<Vec<(Instant, Arc<Arrangement>)>>,
    /// Hetzelfde voor vervangen stukken om terug te luisteren.
    retired_audition: Mutex<Vec<(Instant, Arc<Audition>)>>,
    /// Hetzelfde voor vervangen stukken om te scrubben.
    retired_scrub: Mutex<Vec<(Instant, Arc<ScrubBuf>)>>,
    /// MIDI-invoer: de ingangen, de opgenomen berichten, de sporen van het arrangement
    /// (id en instrument) en welke daarvan live noten willen.
    midi: Midi,
}

#[derive(Default)]
struct Midi {
    inputs: Option<Arc<MidiInputs>>,
    rec_rx: Mutex<Option<rtrb::Consumer<RecMsg>>>,
    rec: Mutex<Vec<RecMsg>>,
    tracks: Mutex<Vec<(String, Option<crate::arrange::InstrumentSpec>, Option<crate::arrange::LayerSpec>)>>,
    wants: Mutex<Vec<MidiTarget>>,
    retired: Mutex<Vec<(Instant, Arc<LiveTargets>)>>,
    thread: Option<JoinHandle<()>>,
    stop: Arc<AtomicBool>,
    /// Bediening en uitgang (midictl.rs).
    outputs: Option<Arc<crate::midictl::MidiOutputs>>,
    out: Arc<crate::midictl::OutShared>,
    out_thread: Option<JoinHandle<()>>,
}

/// Een spoor dat live noten wil (scherp of meeluisteren), en van welke ingang.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MidiTarget {
    pub track: String,
    /// Naam van de ingang; None: alle.
    #[serde(default)]
    pub port: Option<String>,
    /// De MIDI-effecten van het spoor (midifx.rs); wat je speelt gaat erdoor voor het instrument.
    #[serde(default)]
    pub fx: Option<crate::midifx::SpecJson>,
}

/// Bediening van de ingangen (midictl.rs).
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MidiPoll {
    pub events: Vec<crate::midictl::CtlMsg>,
    /// Zoveel berichten vielen weg omdat niemand ze ophaalde.
    pub dropped: u64,
    /// Ingangen waar MIDI-klok binnenkomt, met het tempo.
    pub clocks: Vec<(String, f64)>,
    /// Ingangen met MTC, en de plek in seconden.
    pub mtc: Vec<(String, f64)>,
}

/// Wat er sinds het aanzetten van MIDI-opnemen gespeeld is, als noten.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MidiTake {
    pub notes: Vec<RecNote>,
    /// Controllers, pitch bend, aftertouch en programmawissels (niet sustain: dat zijn al langere noten).
    pub ccs: Vec<crate::midiin::RecCc>,
    /// Naam per ingangsnummer (`RecNote::port`).
    pub ports: Vec<String>,
}

/// Fader, pan en master van een spoor voor het eigen instrument op het live pad.
struct ArrGains<'a> {
    arr: &'a Arrangement,
    shared: &'a Shared,
}

impl Gains for ArrGains<'_> {
    fn gains(&self, track: usize) -> Option<(f32, f32)> {
        let t = self.arr.tracks.get(track)?;
        let (pl, pr) = crate::arrange::pan_mono(t.pan);
        // Een instrumentlaag speelt in zijn spoor: diens fader telt mee (zijn pan niet, de laag heeft een eigen pan).
        let parent = t.parent.and_then(|p| self.arr.tracks.get(p)).map_or(1.0, |p| p.gain);
        let g = t.gain * parent * self.arr.master;
        Some((pl * g, pr * g))
    }
    fn peak(&self, track: usize, l: f32, r: f32) {
        if track < crate::arrange::MAX_TRACKS {
            self.shared.track_peaks[track * 2].fetch_max(l.to_bits(), Ordering::Relaxed);
            self.shared.track_peaks[track * 2 + 1].fetch_max(r.to_bits(), Ordering::Relaxed);
        }
        self.shared.master_peaks[0].fetch_max(l.to_bits(), Ordering::Relaxed);
        self.shared.master_peaks[1].fetch_max(r.to_bits(), Ordering::Relaxed);
    }
}

/// Een export: het stuk offline door een eigen speler met eigen effecten (en
/// eigen plug-ins in een eigen host, in offline-stand: wachten mag, niets valt weg).
pub struct BounceJob {
    spec: ArrangementSpec,
    samples: HashMap<String, Arc<Sample>>,
    pub sample_rate: u32,
    tempo: Arc<TempoMap>,
    from: u64,
    frames: u64,
    click: bool,
}

impl BounceJob {
    /// Zonder draaiende motor (tests en voorbeelden).
    pub fn new(spec: ArrangementSpec, samples: HashMap<String, Arc<Sample>>, sample_rate: u32, tempo: TempoMap, from: u64, frames: u64, click: bool) -> BounceJob {
        BounceJob { spec, samples, sample_rate, tempo: Arc::new(tempo), from, frames, click }
    }

    /// Links en rechts achter elkaar (eerst alle monsters links, dan rechts).
    pub fn run(self) -> Vec<f32> {
        self.run_inner(None).0
    }

    /// Freeze en bounce in place: niet de mix, maar spoor `track` na zijn inserts (en
    /// instrument), vóór fader, pan en sends. Eén kanaal als het mono bleef, anders twee
    /// (zie `edit::tap_channels`). Zonder dat spoor: None.
    pub fn run_tap(self, track: &str) -> Option<Vec<Vec<f32>>> {
        let ti = self.spec.tracks.iter().position(|t| t.id == track)?;
        let (_, tap) = self.run_inner(Some(ti));
        let tap = tap?;
        Some(crate::edit::tap_channels(tap.mono, tap.left, tap.right))
    }

    fn run_inner(self, tap: Option<usize>) -> (Vec<f32>, Option<crate::arrange::TapRec>) {
        let mut fx = crate::fx::FxBuilder::new(self.sample_rate);
        fx.realtime = false;
        let mut pass = fx.pass();
        let _keep = crate::stretch::prepare(&self.spec, &self.samples, self.sample_rate);
        let spec = crate::ara::with_paths(&self.spec, &self.samples, self.sample_rate);
        let mut arr = Arrangement::build_fx(&spec, &self.samples, self.sample_rate, &mut pass);
        // Offline mag wachten: blokken van schijf meteen lezen.
        arr.sync_disk = true;
        let mut player = Player::new(self.sample_rate, 1024);
        for (slot, unit) in pass.finish() {
            player.install(slot, unit);
        }
        player.restart(self.from);
        let n = self.frames as usize;
        if let Some(track) = tap {
            *player.tap_mut() = Some(crate::arrange::TapRec { track, origin: self.from, mono: vec![0.0; n], left: vec![0.0; n], right: vec![0.0; n] });
        }
        let ctl = Controls { click_on: self.click, loop_start: 0, loop_end: NONE, end: NONE, stopping: false };
        let mut out = vec![0f32; n * 2];
        let (l, r) = out.split_at_mut(n);
        let mut at = 0;
        while at < n {
            let k = (n - at).min(1024);
            player.render(&arr, &self.tempo, ctl, self.from + at as u64, &mut l[at..at + k], &mut r[at..at + k]);
            at += k;
        }
        let rec = player.tap_mut().take();
        (out, rec)
    }
}

/// Hoe een plug-in-insert ervoor staat (voor het scherm).
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginLoad {
    pub id: String,
    pub name: Option<String>,
    pub latency: u32,
    pub error: Option<String>,
    /// Kanalen van de sidechain-ingang (0: geen), vanaf 0.48.0.
    pub sidechain: u32,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
/// Een knop in het venster van een plug-in (GESTURE_* in plugins/src/proto.rs: 0 bewegen, 1 begin, 2 eind).
pub struct PluginTouch {
    pub id: String,
    pub param: u32,
    pub value: f64,
    pub phase: u8,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginStatus {
    pub plugins: Vec<PluginLoad>,
    /// Inserts waarvan de plug-in meldde dat zijn toestand veranderde.
    pub dirty: Vec<String>,
    /// De host crashte (en kwam terug) sinds de vorige keer vragen.
    pub crashed: bool,
    pub restarted: bool,
}

fn f32_bits(v: f32) -> u32 {
    v.to_bits()
}

impl Engine {
    pub fn start(cfg: EngineConfig) -> Result<Engine, String> {
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(RunningInfo, Arc<Shared>, rtrb::Consumer<f32>, rtrb::Consumer<f32>, FxLink, Option<Renderer>), String>>();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();

        // cpal-streams zijn niet op elk platform tussen threads te verplaatsen.
        // Daarom leven ze in een eigen thread die wacht tot hij moet stoppen.
        let thread = std::thread::Builder::new()
            .name("makemusic-audio".into())
            .spawn(move || {
                match open_streams(&cfg) {
                    Ok((streams, info, shared, consumer, cap, fx, renderer)) => {
                        for s in &streams {
                            if let Err(e) = s.play() {
                                let _ = ready_tx.send(Err(format!("could not start: {e}")));
                                return;
                            }
                        }
                        let _ = ready_tx.send(Ok((info, shared, consumer, cap, fx, renderer)));
                        let _ = stop_rx.recv();
                        drop(streams);
                    }
                    Err(e) => {
                        let _ = ready_tx.send(Err(e));
                    }
                }
            })
            .map_err(|e| e.to_string())?;

        let (info, shared, mut consumer, mut cap_rx, fx_link, renderer) = ready_rx
            .recv_timeout(Duration::from_secs(10))
            .map_err(|_| "de geluidskaart reageert niet".to_string())??;

        let sample_rate = info.sample_rate;
        let writer = Arc::new(Writer { job: Mutex::new(None), carry: Mutex::new(vec![]) });
        let writer_stop = Arc::new(AtomicBool::new(false));
        let in_ch = info.input_channels as usize;
        let capture = Arc::new(Capture::new(info.sample_rate));
        let writer_thread = {
            let writer = writer.clone();
            let capture = capture.clone();
            let stop = writer_stop.clone();
            std::thread::Builder::new()
                .name("makemusic-writer".into())
                .spawn(move || {
                    let mut chunk = vec![0f32; 1 << 14];
                    let mut cap_chunk = vec![0f32; 1 << 14];
                    while !stop.load(Ordering::Acquire) {
                        let n = drain(&mut consumer, &mut chunk);
                        if n > 0 {
                            writer.write(&chunk[..n], in_ch);
                        }
                        let m = drain(&mut cap_rx, &mut cap_chunk);
                        if m > 0 {
                            capture.write(&cap_chunk[..m], in_ch);
                        }
                        if n == 0 && m == 0 {
                            std::thread::sleep(Duration::from_millis(4));
                        }
                    }
                })
                .map_err(|e| e.to_string())?
        };

        // Afspelen van schijf: steeds de komende seconden klaarzetten (disk.rs).
        let prefetch = Arc::new(Mutex::new(Prefetcher::default()));
        let disk_stop = Arc::new(AtomicBool::new(false));
        let disk_thread = {
            let shared = shared.clone();
            let prefetch = prefetch.clone();
            let stop = disk_stop.clone();
            std::thread::Builder::new()
                .name("ohmydaw-disk".into())
                .spawn(move || {
                    while !stop.load(Ordering::Acquire) {
                        let windows = disk_windows(&shared, None);
                        let arr = shared.arrangement.load_full();
                        let more = prefetch.lock().unwrap().step(&arr, &windows, 64, true);
                        if !more {
                            std::thread::sleep(Duration::from_millis(15));
                        }
                    }
                })
                .map_err(|e| e.to_string())?
        };

        // Stap 7: het afspelen vooruit rekenen op een eigen realtime-thread.
        let render_stop = Arc::new(AtomicBool::new(false));
        let render_thread = match renderer {
            Some(r) => Some(anticipate::spawn(r, shared.clone(), render_stop.clone()).map_err(|e| e.to_string())?),
            None => None,
        };

        // MIDI: alle in- en uitgangen open, en elke seconde kijken wat er bij kwam of weg ging
        // (aansluiten en loskoppelen tijdens het draaien). De uitgaande thread stuurt klok, MTC
        // en de noten van externe instrumenten (midictl.rs).
        let mut midi = Midi::default();
        if let Some(side) = shared.midi_side.lock().unwrap().take() {
            let inputs = Arc::new(MidiInputs::new(side.tx.clone()));
            let outputs = Arc::new(crate::midictl::MidiOutputs::new(inputs.ctl.clone()));
            inputs.ctl.set_outputs(outputs.clone());
            inputs.refresh();
            outputs.refresh();
            *midi.rec_rx.lock().unwrap() = Some(side.rec_rx);
            let stop = midi.stop.clone();
            let (ins, outs) = (inputs.clone(), outputs.clone());
            midi.thread = std::thread::Builder::new()
                .name("ohmydaw-midi".into())
                .spawn(move || {
                    let mut n = 0;
                    while !stop.load(Ordering::Acquire) {
                        std::thread::sleep(Duration::from_millis(100));
                        n += 1;
                        if n % 10 == 0 {
                            ins.refresh();
                            outs.refresh();
                        }
                    }
                })
                .ok();
            let (sh, sh2) = (shared.clone(), shared.clone());
            midi.out_thread = crate::midictl::spawn_out(
                midi.out.clone(),
                outputs.clone(),
                side.ext_rx,
                move || {
                    let off = crate::midictl::Transport { playing: false, sec: 0.0 };
                    if !sh.playing.load(Ordering::Acquire) || !sh.rolling.load(Ordering::Acquire) {
                        return off;
                    }
                    let Some((wn, wf)) = sh.wall.read() else { return off };
                    let now = crate::midictl::nanos_at(Instant::now());
                    let f = transport_frame_at(now, wn, wf, sh.sample_rate);
                    if f < 0.0 {
                        return off;
                    }
                    crate::midictl::Transport { playing: true, sec: f / sh.sample_rate as f64 }
                },
                move |t| sh2.tempo.load().q_of_sec(t),
            );
            midi.inputs = Some(inputs);
            midi.outputs = Some(outputs);
        }

        Ok(Engine {
            midi,
            render_thread,
            render_stop,
            shared,
            writer,
            info,
            stop_tx: Some(stop_tx),
            thread: Some(thread),
            writer_thread: Some(writer_thread),
            writer_stop,
            disk_thread: Some(disk_thread),
            disk_stop,
            prefetch,
            capture,
            samples: Mutex::new(HashMap::new()),
            fx: Mutex::new((FxBuilder::new(sample_rate), fx_link)),
            retired: Mutex::new(vec![]),
            retired_audition: Mutex::new(vec![]),
            retired_scrub: Mutex::new(vec![]),
        })
    }

    pub fn info(&self) -> &RunningInfo {
        &self.info
    }

    pub fn play(&self) {
        self.shared.stop_request.store(false, Ordering::Release);
        self.shared.starts.fetch_add(1, Ordering::AcqRel);
        self.shared.playing.store(true, Ordering::Release);
        self.wake();
    }

    /// De rekenthread meteen laten kijken (start of sprong).
    fn wake(&self) {
        if let Some(t) = &self.render_thread {
            t.thread().unpark();
        }
    }

    /// Afspelen vanaf `start`, tot `end` of in een lus. Alles in monsters op de tijdbalk.
    pub fn play_range(&self, start: u64, end: Option<u64>, looped: Option<(u64, u64)>, count_in: u64) {
        // Eerst het begin van schijf klaarzetten, zodat de eerste tellen er meteen zijn.
        self.prefetch_at(start, looped.filter(|(a, b)| b > a));
        let s = &self.shared;
        s.stop_request.store(false, Ordering::Release);
        // Niet eerst stoppen: dan springt hij tijdens het spelen zonder gat, en
        // ziet het scherm nooit even "speelt niet" (dat zou het eind betekenen).
        match looped {
            Some((a, b)) if b > a => {
                s.loop_start.store(a, Ordering::Release);
                s.loop_end.store(b, Ordering::Release);
            }
            _ => {
                s.loop_end.store(NONE, Ordering::Release);
            }
        }
        s.end_frame.store(end.unwrap_or(NONE), Ordering::Release);
        s.laps.store(0, Ordering::Release);
        s.count_in.store(count_in, Ordering::Release);
        // Eerst niet "rollend": de ingang wacht tot de uitgang deze start heeft gezien.
        s.rolling.store(false, Ordering::Release);
        s.seek_to.store(start, Ordering::Release);
        s.starts.fetch_add(1, Ordering::AcqRel);
        s.playing.store(true, Ordering::Release);
        self.wake();
        // Wat alleen voor Capture MIDI bewaard werd en niet van de opname is: weg bij een nieuwe ronde.
        self.drain_midi();
        let run = s.starts.load(Ordering::Acquire);
        self.midi.rec.lock().unwrap().retain(|m| m.rec || m.run >= run);
    }

    /// Stopt het afspelen, met een uitfade van een paar milliseconden. Loopt er
    /// een opname, dan wordt die ook afgemaakt; anders blijft de recorder draaien
    /// en verdwijnt je spel.
    pub fn stop(&self) -> Option<Recording> {
        // Link met start/stop delen: de anderen stoppen ook.
        crate::link::set_playing(false);
        if self.shared.playing.load(Ordering::Acquire) {
            self.shared.stop_request.store(true, Ordering::Release);
            // De uitfade duurt 4 ms plus hoogstens een buffer.
            let until = Instant::now() + Duration::from_millis(250);
            while self.shared.playing.load(Ordering::Acquire) && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(2));
            }
            self.shared.playing.store(false, Ordering::Release);
        }
        self.record_stop().ok().flatten()
    }

    /// Het geluid van een take, al op de samplerate van de motor, per kanaal.
    pub fn load_sample(&self, id: String, channels: Vec<Vec<f32>>) -> Result<(), String> {
        if channels.is_empty() || channels.iter().any(|c| c.len() != channels[0].len()) {
            return Err("channels of different length".into());
        }
        self.samples.lock().unwrap().insert(id, Arc::new(Sample::mem(channels)));
        Ok(())
    }

    /// Welke van deze takes de motor nog niet heeft.
    pub fn missing_samples(&self, ids: &[String]) -> Vec<String> {
        let have = self.samples.lock().unwrap();
        ids.iter().filter(|id| !have.contains_key(*id)).cloned().collect()
    }

    /// Takes die het project niet meer gebruikt uit het geheugen halen.
    pub fn keep_samples(&self, ids: &[String]) {
        self.samples.lock().unwrap().retain(|k, _| ids.contains(k));
    }

    /// Een nieuw arrangement: wat er klinkt en hoe het gemengd wordt. Mag
    /// tijdens het afspelen; de fader glijdt naar zijn nieuwe stand.
    pub fn set_arrangement(&self, spec: &ArrangementSpec) {
        // Elastische regions eerst uitrekenen (stretch.rs), over alle kernen en zonder de
        // sloten vast te houden; daarna vindt `build_fx` ze in de cache.
        let _keep = if spec.tracks.iter().any(|t| t.regions.iter().any(|r| r.elastic.is_some())) {
            let samples = self.samples.lock().unwrap().clone();
            crate::stretch::prepare(spec, &samples, self.info.sample_rate)
        } else {
            vec![]
        };
        // ARA: elke bron een bestand dat het hostproces leest (docs/ara.md).
        let resolved;
        let spec: &ArrangementSpec = if crate::ara::uses_ara(spec) {
            resolved = crate::ara::with_paths(spec, &self.samples.lock().unwrap(), self.info.sample_rate).into_owned();
            &resolved
        } else {
            spec
        };
        let mut fx = self.fx.lock().unwrap();
        let (builder, link) = &mut *fx;
        // Wat de audiothread teruggaf hier opruimen.
        while link.back.pop().is_ok() {}
        let mut pass = builder.pass();
        let arr = {
            let samples = self.samples.lock().unwrap();
            Arc::new(Arrangement::build_fx(spec, &samples, self.info.sample_rate, &mut pass))
        };
        // Eerst de effecten erheen, dan pas het arrangement dat ze gebruikt.
        for msg in pass.finish() {
            let _ = link.tx.push(msg);
        }
        let old = self.shared.arrangement.swap(arr);
        let mut retired = self.retired.lock().unwrap();
        let now = Instant::now();
        retired.retain(|(at, _)| now.duration_since(*at) < Duration::from_secs(2));
        retired.push((now, old));
        drop(retired);
        drop(fx);
        *self.midi.tracks.lock().unwrap() = spec.tracks.iter().map(|t| (t.id.clone(), t.instrument.clone(), t.layer.clone())).collect();
        // Sporen met een extern instrument: hun noten naar de uitgaande thread.
        let ext = spec
            .tracks
            .iter()
            .filter_map(|t| match &t.instrument {
                Some(crate::arrange::InstrumentSpec::External { port, channel }) if t.audible => {
                    let mut notes: Vec<(f64, f64, u8, u8, u8)> = t
                        .notes
                        .iter()
                        .filter(|n| n.length > 0.0)
                        .map(|n| (n.start, n.start + n.length, n.pitch.round().clamp(0.0, 127.0) as u8, n.vel.round().clamp(1.0, 127.0) as u8, n.ch & 15))
                        .collect();
                    notes.sort_by(|a, b| a.0.total_cmp(&b.0));
                    let mut ccs: Vec<(f64, u8, u8, u16)> = t.ccs.iter().copied().filter(|c| c.0.is_finite() && c.1 & 15 <= 3).collect();
                    ccs.sort_by(|a, b| a.0.total_cmp(&b.0));
                    Some(crate::midictl::OutTrack { port: port.clone(), channel: *channel, notes, ccs })
                }
                _ => None,
            })
            .collect::<Vec<_>>();
        *self.midi.out.tracks.lock().unwrap() = Arc::new(ext);
        self.rebuild_targets();
    }

    // ------------------------------------------------------------ MIDI-invoer (midiin.rs)

    /// De MIDI-ingangen van nu (nieuwe gaan meteen open).
    pub fn midi_ports(&self) -> Vec<PortInfo> {
        self.midi.inputs.as_ref().map(|i| i.refresh()).unwrap_or_default()
    }

    /// Welke sporen live noten krijgen: scherp of meeluisteren, met een instrument.
    pub fn set_midi_targets(&self, wants: Vec<MidiTarget>) {
        *self.midi.wants.lock().unwrap() = wants;
        self.rebuild_targets();
    }

    fn rebuild_targets(&self) {
        use crate::arrange::InstrumentSpec;
        let tracks = self.midi.tracks.lock().unwrap();
        let wants = self.midi.wants.lock().unwrap();
        let mut list = vec![];
        let mut sounds: Vec<Arc<crate::sampler::SamplerSound>> = vec![];
        let arr = self.shared.arrangement.load_full();
        let mut thru = vec![];
        let mut ext = vec![];
        // Een spoor met instrumentlagen (docs/layers.md): elke laag is een eigen doel, met zijn bereik.
        let aimed = wants.iter().flat_map(|w| {
            tracks.iter().enumerate().filter(move |(_, (id, _, lay))| *id == w.track || lay.as_ref().is_some_and(|l| l.of == w.track)).map(move |(ti, (_, inst, lay))| (w, ti, inst, lay.as_ref().map_or(crate::arrange::ALL_KEYS, |l| l.keys)))
        });
        for (w, ti, inst, keys) in aimed {
            let mut sampler = None;
            let synth = match inst {
                Some(InstrumentSpec::Synth { preset }) => Some(crate::synth::preset(preset)),
                Some(InstrumentSpec::Plugin { .. }) => None,
                // De sampler: zijn geluid uit het arrangement (live klinkt hetzelfde geluid als afspelen).
                Some(InstrumentSpec::Sampler(_)) => {
                    let Some(s) = arr.sampler_sound(ti) else { continue };
                    if sounds.len() >= u8::MAX as usize {
                        continue;
                    }
                    sampler = Some(sounds.len() as u8);
                    sounds.push(s);
                    None
                }
                Some(InstrumentSpec::External { port, channel }) => {
                    // Doorvoer: wat je speelt gaat meteen naar het externe instrument.
                    let from = w.port.as_deref().and_then(|p| self.midi.inputs.as_ref().map(|i| i.port_id(p)));
                    let fx = w.fx.as_ref().and_then(crate::midifx::Spec::from_json);
                    thru.push(crate::midictl::Thru { from, to: port.clone(), channel: *channel, notes: fx.is_none() });
                    // Met MIDI-effecten gaan de noten door de keten in de uitgang (midiin.rs) en dan naar de
                    // uitgaande thread; controllers blijven de doorvoer.
                    if fx.is_some() && list.len() < crate::midiin::MAX_TARGETS {
                        list.push(crate::midiin::LiveTarget { keys, track: ti, port: from, synth: None, fx, ext: true, sampler: None });
                        ext.push((ti, port.clone(), *channel));
                    }
                    continue;
                }
                None => continue,
            };
            let port = w.port.as_deref().and_then(|p| self.midi.inputs.as_ref().map(|i| i.port_id(p)));
            if list.len() < crate::midiin::MAX_TARGETS {
                let fx = w.fx.as_ref().and_then(crate::midifx::Spec::from_json);
                list.push(crate::midiin::LiveTarget { keys, track: ti, port, synth, fx, ext: false, sampler });
            }
        }
        if let Some(i) = self.midi.inputs.as_ref() {
            i.ctl.set_thru(thru);
        }
        *self.midi.out.live_ext.lock().unwrap() = Arc::new(ext);
        let old = self.shared.live_targets.swap(Arc::new(LiveTargets { list, sounds }));
        let mut retired = self.midi.retired.lock().unwrap();
        let now = Instant::now();
        retired.retain(|(at, _)| now.duration_since(*at) < Duration::from_secs(2));
        retired.push((now, old));
        self.wake();
    }

    /// MIDI-opnemen aan (wist wat er lag) of uit.
    pub fn midi_record(&self, on: bool) {
        if on {
            self.drain_midi();
            self.midi.rec.lock().unwrap().clear();
        }
        self.shared.midi_rec.store(on, Ordering::Release);
    }

    fn drain_midi(&self) {
        let mut rx = self.midi.rec_rx.lock().unwrap();
        let Some(rx) = rx.as_mut() else { return };
        let mut rec = self.midi.rec.lock().unwrap();
        while let Ok(m) = rx.pop() {
            rec.push(m);
        }
    }

    /// Wat er opgenomen is, als noten (in monsters op de tijdbalk, met de lusronde). Wat nog
    /// vastgehouden wordt houdt op bij de plek van nu.
    pub fn midi_take(&self) -> MidiTake {
        self.drain_midi();
        let s = &self.shared;
        let looped = match s.loop_end.load(Ordering::Acquire) {
            NONE => None,
            b => Some((s.loop_start.load(Ordering::Acquire) as f64, b as f64)),
        };
        let end = (s.frame.load(Ordering::Acquire) as f64, s.laps.load(Ordering::Acquire));
        let rec: Vec<RecMsg> = self.midi.rec.lock().unwrap().iter().filter(|m| m.rec).copied().collect();
        let notes = crate::midiin::assemble(&rec, looped, Some(end));
        MidiTake { notes, ccs: crate::midiin::assemble_ccs(&rec, looped), ports: self.rec_port_names() }
    }

    fn rec_port_names(&self) -> Vec<String> {
        (0..crate::midiin::MAX_PORTS as u8).map_while(|i| self.midi.inputs.as_ref().and_then(|x| x.port_name(i))).collect()
    }

    /// Capture MIDI aan of uit (standaard aan).
    pub fn set_midi_capture(&self, on: bool) {
        self.shared.midi_capture.store(on, Ordering::Release);
    }

    /// Capture MIDI: wat je speelde in de laatste afspeelronde (sinds de laatste start of sprong), ook zonder
    /// opnemen, als noten zoals `midi_take`. Leeg als er niets gespeeld is.
    pub fn midi_capture(&self) -> MidiTake {
        self.drain_midi();
        let s = &self.shared;
        let all = self.midi.rec.lock().unwrap();
        let Some(run) = all.iter().map(|m| m.run).max() else { return MidiTake { notes: vec![], ccs: vec![], ports: self.rec_port_names() } };
        let msgs: Vec<RecMsg> = all.iter().filter(|m| m.run == run).copied().collect();
        drop(all);
        let looped = match s.loop_end.load(Ordering::Acquire) {
            NONE => None,
            b => Some((s.loop_start.load(Ordering::Acquire) as f64, b as f64)),
        };
        // Nog vastgehouden: houdt op bij de plek van nu als die ronde nog loopt, anders na de laatste plek.
        let live = s.playing.load(Ordering::Acquire) && s.starts.load(Ordering::Acquire) == run;
        let end = if live {
            (s.frame.load(Ordering::Acquire) as f64, s.laps.load(Ordering::Acquire))
        } else {
            let last = msgs.iter().max_by(|a, b| a.lap.cmp(&b.lap).then(a.pos.total_cmp(&b.pos))).unwrap();
            (last.pos, last.lap)
        };
        let notes = crate::midiin::assemble(&msgs, looped, Some(end));
        MidiTake { notes, ccs: crate::midiin::assemble_ccs(&msgs, looped), ports: self.rec_port_names() }
    }

    /// Een MIDI-bericht alsof het van ingang `port` kwam (proeven zonder keyboard).
    pub fn midi_inject(&self, port: Option<&str>, bytes: &[u8]) -> bool {
        self.midi.inputs.as_ref().is_some_and(|i| i.inject(port, bytes))
    }

    /// Hoeveel MIDI-berichten de uitgang tot nu toe las (voor een lampje).
    pub fn midi_activity(&self) -> u64 {
        self.shared.midi_in.load(Ordering::Relaxed)
    }

    // ------------------------------------------------------------ bediening en uitgang (midictl.rs)

    /// Wat er sinds de vorige keer binnenkwam voor bediening, plus klok en MTC per ingang.
    pub fn midi_poll(&self) -> MidiPoll {
        let Some(i) = self.midi.inputs.as_ref() else { return MidiPoll::default() };
        let events = i.ctl.poll();
        let mut clocks = vec![];
        let mut mtc = vec![];
        for p in 0..crate::midiin::MAX_PORTS as u8 {
            let Some(name) = i.port_name(p) else { break };
            if let Some(bpm) = i.ctl.clock_bpm(p) {
                clocks.push((name.clone(), bpm));
            }
            if let Some(sec) = i.ctl.mtc_seconds(p) {
                mtc.push((name, sec));
            }
        }
        MidiPoll { events, dropped: i.ctl.dropped(), clocks, mtc }
    }

    /// De naam van een ingang bij zijn nummer (zoals in `midi_poll`).
    pub fn midi_port_name(&self, id: u8) -> Option<String> {
        self.midi.inputs.as_ref().and_then(|i| i.port_name(id))
    }

    pub fn midi_outputs(&self) -> Vec<crate::midictl::OutInfo> {
        self.midi.outputs.as_ref().map(|o| o.refresh()).unwrap_or_default()
    }

    /// Bytes naar een uitgang (een bedieningspaneel terugmelden, een paniek, een test).
    pub fn midi_send(&self, port: &str, bytes: &[u8]) -> bool {
        self.midi.outputs.as_ref().is_some_and(|o| o.send(port, bytes))
    }

    pub fn midi_out_activity(&self, port: &str) -> u64 {
        self.midi.outputs.as_ref().map(|o| o.activity(port)).unwrap_or(0)
    }

    /// Wat aan een knop hangt en dus geen instrument speelt; welke ingangen alleen bedienen; leren.
    pub fn midi_control(&self, swallow: &[crate::midictl::Swallow], control_ports: &[String], learning: bool) {
        let Some(i) = self.midi.inputs.as_ref() else { return };
        i.ctl.set_swallow(swallow);
        for p in 0..crate::midiin::MAX_PORTS as u8 {
            i.ctl.set_role(p, crate::midictl::ROLE_PLAY);
        }
        for name in control_ports {
            i.ctl.set_role(i.port_id(name), crate::midictl::ROLE_CONTROL);
        }
        i.ctl.set_learning(learning);
    }

    pub fn midi_out_config(&self, cfg: crate::midictl::OutConfig) {
        *self.midi.out.config.lock().unwrap() = cfg;
    }

    /// Een export klaarzetten: alles wat nodig is om het stuk offline te rekenen,
    /// zonder de motor vast te houden (zie `BounceJob::run`).
    pub fn bounce_job(&self, spec: ArrangementSpec, from: u64, frames: u64, click: bool) -> BounceJob {
        BounceJob {
            spec,
            samples: self.samples.lock().unwrap().clone(),
            sample_rate: self.info.sample_rate,
            tempo: self.shared.tempo.load_full(),
            from,
            frames,
            click,
        }
    }

    /// De plug-in achter een insert, los van de motor: wie hem iets vraagt (dat kan seconden duren als hij
    /// niet antwoordt) hoeft het slot op de motor dan niet vast te houden.
    pub fn plugin_ref(&self, effect_id: &str) -> Option<PluginRef> {
        self.fx.lock().unwrap().0.plugin(effect_id).map(|(bridge, loaded)| PluginRef { bridge, slot: loaded.slot, ara: loaded.ara })
    }

    /// De toestand van de plug-in achter een insert (base64), om in het project te bewaren.
    pub fn plugin_state(&self, effect_id: &str) -> Option<String> {
        self.plugin_ref(effect_id)?.state()
    }

    /// Het eigen venster van de plug-in achter een insert openen of sluiten.
    pub fn plugin_editor(&self, effect_id: &str, open: bool, title: &str) -> Result<(), String> {
        self.plugin_ref(effect_id).ok_or("this plug-in is not loaded")?.editor(open, title)
    }

    /// Het gekoppelde rack (docs/rack.md): de vensters van deze inserts naast (of onder) elkaar. Inserts in
    /// verschillende hosts krijgen elk een eigen rack (de plug-ins van één spoor zitten in één host).
    /// Een lege lijst laat de racks los.
    pub fn plugin_rack(&self, list: &[(String, String)], vertical: bool) -> Result<(), String> {
        let fx = self.fx.lock().unwrap();
        let mut by: Vec<(Arc<ohmydaw_plugins::bridge::Bridge>, Vec<(usize, String)>)> = vec![];
        for (id, title) in list {
            let Some((b, l)) = fx.0.plugin(id) else { continue };
            match by.iter_mut().find(|(x, _)| Arc::ptr_eq(x, &b)) {
                Some((_, v)) => v.push((l.slot, title.clone())),
                None => by.push((b, vec![(l.slot, title.clone())])),
            }
        }
        let all = fx.0.bridges();
        drop(fx);
        let mut err = None;
        for b in all {
            let mine = by.iter().find(|(x, _)| Arc::ptr_eq(x, &b)).map(|(_, v)| v.clone()).unwrap_or_default();
            if let Err(e) = b.rack(&mine, vertical) {
                err = Some(e);
            }
        }
        match err {
            Some(e) if !list.is_empty() => Err(e),
            _ => Ok(()),
        }
    }

    /// Een toestand terugzetten (undo, preset).
    pub fn plugin_set_state(&self, effect_id: &str, state: &str) -> bool {
        self.plugin_ref(effect_id).is_some_and(|p| p.set_state(state))
    }

    /// De parameters van de plug-in achter een insert die automation kunnen hebben (docs/automation-modes.md).
    pub fn plugin_params(&self, effect_id: &str) -> Result<Vec<ohmydaw_plugins::proto::ParamInfo>, String> {
        self.plugin_ref(effect_id).ok_or("this plug-in is not loaded")?.params()
    }

    /// Wat de gebruiker sinds de vorige keer in vensters van plug-ins aanraakte (voor automation opnemen).
    pub fn plugin_touches(&self) -> Vec<PluginTouch> {
        self.fx.lock().unwrap().0.plugin_touches().into_iter().map(|(id, param, value, phase)| PluginTouch { id, param, value, phase }).collect()
    }

    /// Hoe het met de plug-ins gaat: per insert-id geladen (naam, vertraging) of de fout,
    /// en wat de host meldde (gecrasht, opnieuw gestart, toestand veranderd).
    pub fn plugin_status(&self) -> PluginStatus {
        let fx = self.fx.lock().unwrap();
        let b = &fx.0;
        let mut loaded = vec![];
        let mut dirty = vec![];
        let events = b.plugin_events();
        for (id, e) in &b.errors {
            loaded.push(PluginLoad { id: id.clone(), name: None, latency: 0, error: Some(e.clone()), sidechain: 0 });
        }
        let mut crashed = false;
        let mut restarted = false;
        for ev in &events {
            match ev {
                ohmydaw_plugins::bridge::Event::Crashed => crashed = true,
                ohmydaw_plugins::bridge::Event::Restarted => restarted = true,
                // Venster dicht: dan ook de toestand ophalen (niet elke plug-in meldt elke wijziging).
                ohmydaw_plugins::bridge::Event::Dirty(slot) | ohmydaw_plugins::bridge::Event::EditorClosed(slot) => dirty.push(*slot),
                _ => {}
            }
        }
        let mut dirty_ids = vec![];
        for id in b.plugin_ids() {
            if let Some((bridge, l)) = b.plugin(&id) {
                if dirty.contains(&l.slot) {
                    dirty_ids.push(id.clone());
                }
                loaded.push(PluginLoad { id, name: Some(l.name.clone()), latency: bridge.latency(l.slot), error: None, sidechain: l.sidechain });
            }
        }
        PluginStatus { plugins: loaded, dirty: dirty_ids, crashed, restarted }
    }

    pub fn seek(&self, frame: u64) {
        self.prefetch_at(frame, None);
        self.shared.seek_to.store(frame, Ordering::Release);
        if self.shared.playing.load(Ordering::Acquire) {
            self.shared.starts.fetch_add(1, Ordering::AcqRel);
        } else if self.render_thread.is_some() {
            // Stilstaand: de plek meteen, de rekenthread ruimt seek_to op.
            self.shared.frame.store(frame, Ordering::Release);
        }
        self.wake();
    }

    /// De eerste seconde vanaf `at` (en het begin van een lus) nu meteen van schijf laden.
    fn prefetch_at(&self, at: u64, looped: Option<(u64, u64)>) {
        let mut w = disk_windows(&self.shared, Some((at, looped)));
        let second = self.info.sample_rate as i64;
        for x in &mut w {
            x.1 = x.1.min(x.0 + crate::disk::BLOCK as i64 + second);
        }
        let arr = self.shared.arrangement.load_full();
        self.prefetch.lock().unwrap().step(&arr, &w, usize::MAX, false);
    }

    /// Het geluid van een take zoals de motor het heeft (voor de golfvorm).
    pub fn sample(&self, id: &str) -> Option<Arc<Sample>> {
        self.samples.lock().unwrap().get(id).cloned()
    }

    /// Een take op schijf, met de peaktabel die al uit het geheugen gerekend is (verse opname).
    pub fn load_disk_with_peaks(&self, id: String, path: &std::path::Path, data: &[Vec<f32>]) -> Result<(), String> {
        let src = crate::disk::DiskSource::open(path, self.info.sample_rate)?;
        src.set_peaks(data.iter().take(2).map(|c| c.chunks(crate::disk::PEAK_HOP).map(|h| h.iter().fold(0f32, |m, v| m.max(v.abs()))).collect()).collect());
        self.samples.lock().unwrap().insert(id, Arc::new(Sample::from_disk(src)));
        Ok(())
    }

    /// Een take op schijf: de motor leest hem tijdens het afspelen stukje voor stukje.
    pub fn load_disk(&self, id: String, path: &std::path::Path) -> Result<(), String> {
        let src = crate::disk::DiskSource::open(path, self.info.sample_rate)?;
        self.samples.lock().unwrap().insert(id, Arc::new(Sample::from_disk(src)));
        Ok(())
    }

    /// Een ander tempo terwijl er gespeeld wordt (Ableton Link): de plek blijft dezelfde in
    /// kwartnoten, eind en lus komen in monsters van het nieuwe tempo mee.
    pub fn set_tempo_live(&self, map: TempoMap, end: Option<u64>, looped: Option<(u64, u64)>) -> Result<(), String> {
        map.validate()?;
        let s = &self.shared;
        s.tempo.store(Arc::new(map));
        if let Some((a, b)) = looped.filter(|(a, b)| b > a) {
            s.loop_start.store(a, Ordering::Release);
            s.loop_end.store(b, Ordering::Release);
        }
        if s.end_frame.load(Ordering::Acquire) != NONE {
            s.end_frame.store(end.unwrap_or(NONE), Ordering::Release);
        }
        s.tempo_gen.fetch_add(1, Ordering::AcqRel);
        Ok(())
    }

    pub fn set_tempo(&self, map: TempoMap) -> Result<(), String> {
        map.validate()?;
        self.shared.tempo.store(Arc::new(map));
        Ok(())
    }

    pub fn set_click(&self, on: bool) {
        self.shared.click_on.store(on, Ordering::Release);
    }

    /// Meeluisteren naar één ingangskanaal (vanaf nul), of uit met None.
    pub fn set_monitor(&self, channel: Option<u16>, gain: f32) {
        self.set_monitor_pair(channel, None, gain);
    }

    /// Meeluisteren naar een kanaal, of een paar voor links en rechts.
    pub fn set_monitor_pair(&self, channel: Option<u16>, right: Option<u16>, gain: f32) {
        let list: Vec<MonitorSpec> = channel
            .map(|c| MonitorSpec {
                channel: c,
                right,
                volume_db: 20.0 * (gain.max(1e-6) as f64).log10(),
                pan: 0.0,
                audible: gain > 0.0,
                invert: false,
                main: true,
                cues: vec![],
                auto: false,
            })
            .into_iter()
            .collect();
        self.shared.monitors.set(&list, 0.0);
    }

    /// Meeluisteren naar alle sporen in de lijst tegelijk, elk met fader en pan,
    /// en de master erover. Een lege lijst zet het uit.
    pub fn set_monitors(&self, list: &[MonitorSpec], master_db: f64) {
        self.shared.monitors.set(list, master_db);
    }

    /// Het punch-venster voor auto input (docs/punch.md): [from, to) in monsters van de tijdbalk, `GATE_NONE` voor geen
    /// grens; `from` GATE_NONE houdt de ingang dicht tijdens het opnemen (quick punch voor het punch-in).
    pub fn set_monitor_gate(&self, from: u64, to: u64) {
        self.shared.monitors.set_gate(from, to);
    }

    /// Versterking van een ingangskanaal in decibel; geldt voor meter, meeluisteren en opname.
    pub fn set_input_gain(&self, channel: u16, db: f32) {
        if let Some(g) = self.shared.input_gain.get(channel as usize) {
            g.store(f32_bits(10f32.powf(db.clamp(-60.0, 24.0) / 20.0)), Ordering::Release);
        }
    }

    /// Wat er bovenop de opgegeven vertraging gemeten is, in monsters.
    pub fn set_extra_latency(&self, frames: i64) {
        self.shared.extra_latency_frames.store(frames, Ordering::Release);
    }

    pub fn record_start(&self, path: PathBuf, channels: Vec<u16>) -> Result<(), String> {
        if self.info.input_channels == 0 {
            return Err("no input is open".into());
        }
        if channels.is_empty() || channels.iter().any(|&c| c >= self.info.input_channels) {
            return Err("those input channels don't exist".into());
        }
        *self.writer.job.lock().unwrap() = Some(RecJob::open(path, channels, self.info.sample_rate)?);
        self.writer.carry.lock().unwrap().clear();
        self.shared.record_start.store(NONE, Ordering::Release);
        self.shared.record_start_pos.store(NONE, Ordering::Release);
        self.shared.rec_expected.store(0, Ordering::Release);
        self.shared.rec_lost.store(0, Ordering::Release);
        self.shared.recording.store(true, Ordering::Release);
        Ok(())
    }

    pub fn record_stop(&self) -> Result<Option<Recording>, String> {
        if !self.shared.recording.swap(false, Ordering::AcqRel) {
            return Ok(None);
        }
        // Even wachten tot de schrijver de ring leeg heeft.
        std::thread::sleep(Duration::from_millis(60));
        let Some(job) = self.writer.job.lock().unwrap().take() else { return Ok(None) };
        let start = self.shared.record_start.load(Ordering::Acquire);
        let pos = self.shared.record_start_pos.load(Ordering::Acquire);
        let start_position = if pos == NONE { 0.0 } else { f64::from_bits(pos) };
        let start_clock = if start == NONE { None } else { Some(f64::from_bits(start)) };
        // De tijdstempels van de driver zijn het nauwkeurigst, maar niet elke
        // driver geeft ze goed. Liggen ze meer dan een kwart seconde van de
        // positie af, dan klopt er iets niet en geldt de positie.
        let (start_frame, aligned_by) = match start_clock {
            Some(c) if (c - start_position).abs() < self.info.sample_rate as f64 * 0.25 => (c, "clock"),
            _ => (start_position, "position"),
        };
        let rec = Recording {
            path: job.path.to_string_lossy().into_owned(),
            frames: job.frames,
            sample_rate: self.info.sample_rate,
            channels: job.channels.clone(),
            start_frame,
            aligned_by: aligned_by.into(),
            start_clock,
            start_position,
            frames_expected: self.shared.rec_expected.load(Ordering::Acquire),
            frames_lost: self.shared.rec_lost.load(Ordering::Acquire) / self.info.input_channels.max(1) as u64,
        };
        let sr = job.sample_rate;
        for f in job.files {
            f.finish(sr).map_err(|e| e.to_string())?;
        }
        Ok(Some(rec))
    }

    /// Altijd meeopnemen: deze ingangskanalen, zoveel seconden terug, segmenten in
    /// `dir`. Nul seconden of geen kanalen zet het uit en gooit alles weg.
    pub fn capture_set(&self, dir: &std::path::Path, channels: Vec<u16>, seconds: u32) -> Result<bool, String> {
        let channels: Vec<u16> = channels.into_iter().filter(|&c| c < self.info.input_channels).collect();
        // Eerst de ring dicht, dan opruimen: anders schrijft de thread nog oude monsters weg.
        if seconds == 0 || channels.is_empty() {
            self.shared.capture_on.store(false, Ordering::Release);
        }
        let on = self.capture.set(dir, channels, seconds)?;
        self.shared.capture_on.store(on, Ordering::Release);
        Ok(on)
    }

    /// Stemapparaat (tap.rs): tak ingang `channel` af (`None`: uit) en geef de laatste `frames`
    /// monsters ervan. Leeg als die ingang er niet is.
    pub fn input_tap(&self, channel: Option<usize>, frames: usize) -> Vec<f32> {
        let ch = channel.filter(|&c| c < self.info.input_channels as usize);
        self.shared.tap.set(ch);
        if ch.is_none() {
            return Vec::new();
        }
        self.shared.tap.last(frames)
    }

    /// Luidheid (loudness.rs): zet welke sporen (index in het arrangement) gemeten worden,
    /// begin met `reset` opnieuw, en geef wat de meters zeggen: eerst de master, dan per
    /// gevraagd spoor. Wat de rekenthread het laatst uitrekende (een blok vooruit).
    pub fn loudness(&self, tracks: &[usize], reset: bool) -> Vec<crate::loudness::Reading> {
        let s = &self.shared;
        for k in 0..crate::arrange::MAX_WATCH {
            let v = tracks.get(k).map_or(0, |t| (*t as u32).saturating_add(1));
            s.loud_watch[k].store(v, Ordering::Relaxed);
        }
        if reset {
            s.loud_reset.fetch_add(1, Ordering::Relaxed);
        }
        let get = |m: usize| {
            let f = |i: usize| f32::from_bits(s.loud[m * 4 + i].load(Ordering::Relaxed));
            crate::loudness::Reading { momentary: f(0), short: f(1), integrated: f(2), true_peak: f(3) }
        };
        (0..=tracks.len().min(crate::arrange::MAX_WATCH)).map(get).collect()
    }

    pub fn capture_peaks(&self, since: u64) -> CapturePeaks {
        let mut p = self.capture.peaks(since);
        let pos = self.shared.audition_pos.load(Ordering::Acquire);
        if pos != NONE {
            p.audition = Some(self.shared.audition.load().from + pos);
        }
        p
    }

    /// Een stuk uit de capture laten klinken, bovenop alles (los van het project).
    /// Hoogstens vijf minuten. Geeft waar het echt begint en hoe lang het is.
    pub fn capture_audition(&self, from: u64, to: u64, channels: &[u16]) -> Result<CaptureExport, String> {
        let max = self.info.sample_rate as u64 * 300;
        let (a, data) = self.capture.read(from, to.min(from + max), channels)?;
        let frames = data.first().map(|c| c.len() as u64).unwrap_or(0);
        self.capture_audition_stop();
        let old = self.shared.audition.swap(Arc::new(Audition::from_channels(a, data)));
        {
            let mut retired = self.retired_audition.lock().unwrap();
            let now = Instant::now();
            retired.retain(|(at, _)| now.duration_since(*at) < Duration::from_secs(2));
            retired.push((now, old));
        }
        self.shared.audition_stop.store(false, Ordering::Release);
        self.shared.audition_pos.store(0, Ordering::Release);
        Ok(CaptureExport { path: String::new(), from: a, frames })
    }

    /// Scrubben (scrub.rs): een stuk mix (links dan rechts, zoals BounceJob::run) vanaf monster `from` klaarzetten.
    pub fn scrub_load(&self, from: u64, lr: Vec<f32>) {
        let old = self.shared.scrub.swap(Arc::new(ScrubBuf::from_bounce(from, lr)));
        let mut retired = self.retired_scrub.lock().unwrap();
        let now = Instant::now();
        retired.retain(|(at, _)| now.duration_since(*at) < Duration::from_secs(2));
        retired.push((now, old));
    }

    /// Scrubben: de leeskop loopt naar monster `frame` (achteruit als het ervoor ligt); `active` uit faadt uit.
    /// Van uit naar aan is een nieuwe start: dan begint hij op `frame` zelf.
    pub fn scrub_set(&self, frame: f64, active: bool) {
        self.shared.scrub_target.store(frame.max(0.0).to_bits(), Ordering::Release);
        if active && !self.shared.scrub_active.load(Ordering::Acquire) {
            self.shared.scrub_run.fetch_add(1, Ordering::AcqRel);
        }
        self.shared.scrub_active.store(active, Ordering::Release);
    }

    /// Terugluisteren stoppen, met een korte uitfade.
    pub fn capture_audition_stop(&self) {
        if self.shared.audition_pos.load(Ordering::Acquire) == NONE {
            return;
        }
        self.shared.audition_stop.store(true, Ordering::Release);
        let until = Instant::now() + Duration::from_millis(150);
        while self.shared.audition_pos.load(Ordering::Acquire) != NONE && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(2));
        }
        self.shared.audition_pos.store(NONE, Ordering::Release);
        self.shared.audition_stop.store(false, Ordering::Release);
    }

    pub fn capture_export(&self, from: u64, to: u64, channels: &[u16], path: &std::path::Path) -> Result<CaptureExport, String> {
        self.capture.export(from, to, channels, path)
    }

    /// Waar een monster op de tijdbalk valt, volgens de huidige tempokaart.
    pub fn position_of(&self, frame: f64) -> Position {
        self.shared.tempo.load().position_at(frame / self.shared.sample_rate as f64)
    }

    pub fn status(&self) -> Status {
        if self.shared.midi_rec.load(Ordering::Acquire) {
            self.drain_midi();
        }
        let s = &self.shared;
        let frame = s.frame.load(Ordering::Acquire);
        let peaks = s
            .peaks
            .iter()
            .take(self.info.input_channels as usize)
            .map(|p| f32::from_bits(p.swap(0, Ordering::AcqRel)))
            .collect();
        let n = self.shared.arrangement.load().tracks.len();
        let take = |a: &AtomicU32| f32::from_bits(a.swap(0, Ordering::AcqRel));
        let track_peaks = (0..n).map(|i| [take(&s.track_peaks[i * 2]), take(&s.track_peaks[i * 2 + 1])]).collect();
        let master_peaks = [take(&s.master_peaks[0]), take(&s.master_peaks[1])];
        let ns = |a: &AtomicU64| match a.load(Ordering::Acquire) {
            0 => None,
            v => Some(v as f64 / 1e6),
        };
        Status {
            playing: s.playing.load(Ordering::Acquire),
            frame,
            position: s.tempo.load().position_at(frame as f64 / s.sample_rate as f64),
            recording: s.recording.load(Ordering::Acquire),
            peaks,
            track_peaks,
            master_peaks,
            output_latency_ms: ns(&s.out_latency_ns),
            input_latency_ms: ns(&s.in_latency_ns),
            buffer_frames: s.out_frames.load(Ordering::Relaxed),
            dropouts: s.dropouts.load(Ordering::Acquire),
            laps: s.laps.load(Ordering::Acquire),
            disk_misses: crate::disk::MISSES.load(Ordering::Relaxed),
            disk_mb: crate::disk::LOADED_BYTES.load(Ordering::Relaxed) as f64 / 1e6,
            render_block: s.render_block.load(Ordering::Relaxed),
            render_rt: s.render_rt.load(Ordering::Relaxed),
            render_late: s.render_late.load(Ordering::Relaxed),
            render_workers: s.render_workers.load(Ordering::Relaxed),
            render_group: s.render_group.load(Ordering::Relaxed),
        }
    }
}

/// Zie `Engine::plugin_ref`.
pub struct PluginRef {
    bridge: Arc<ohmydaw_plugins::bridge::Bridge>,
    slot: usize,
    ara: bool,
}

impl PluginRef {
    pub fn state(&self) -> Option<String> {
        self.bridge.get_state(self.slot)
    }
    pub fn set_state(&self, state: &str) -> bool {
        self.bridge.set_state(self.slot, state)
    }
    pub fn params(&self) -> Result<Vec<ohmydaw_plugins::proto::ParamInfo>, String> {
        self.bridge.params(self.slot)
    }
    pub fn editor(&self, open: bool, title: &str) -> Result<(), String> {
        if open {
            self.bridge.open_editor(self.slot, title)
        } else {
            self.bridge.close_editor(self.slot);
            Ok(())
        }
    }
    /// ARA (docs/ara.md): de bewerkingen van de plug-in (base64), om in het project te bewaren.
    pub fn ara_archive(&self) -> Option<String> {
        if self.ara { self.bridge.ara_store(self.slot) } else { None }
    }
    /// ARA: een region tonen in het venster van de plug-in.
    pub fn ara_select(&self, region: &str) {
        if self.ara {
            self.bridge.ara_select(self.slot, region);
        }
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.midi.stop.store(true, Ordering::Release);
        if let Some(t) = self.midi.thread.take() {
            let _ = t.join();
        }
        self.midi.out.stop.store(true, Ordering::Release);
        if let Some(t) = self.midi.out_thread.take() {
            let _ = t.join();
        }
        let _ = self.record_stop();
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
        self.render_stop.store(true, Ordering::Release);
        if let Some(t) = self.render_thread.take() {
            t.thread().unpark();
            let _ = t.join();
        }
        self.writer_stop.store(true, Ordering::Release);
        if let Some(t) = self.writer_thread.take() {
            let _ = t.join();
        }
        self.disk_stop.store(true, Ordering::Release);
        if let Some(t) = self.disk_thread.take() {
            let _ = t.join();
        }
    }
}

/// Wat de leesthread klaarzet: vanaf de afspeelkop (of waar hij heen springt) een
/// paar seconden vooruit, en bij een lus ook het begin van de lus.
fn disk_windows(s: &Shared, start: Option<(u64, Option<(u64, u64)>)>) -> Vec<(i64, i64)> {
    let ahead = (crate::disk::AHEAD_SECONDS * s.sample_rate as f64) as i64;
    let (pos, looped) = match start {
        Some((at, l)) => (at as i64, l),
        None => {
            let seek = s.seek_to.load(Ordering::Acquire);
            let at = if seek != NONE { seek } else { s.frame.load(Ordering::Acquire) };
            let (a, b) = (s.loop_start.load(Ordering::Acquire), s.loop_end.load(Ordering::Acquire));
            (at as i64, (b != NONE && b > a).then_some((a, b)))
        }
    };
    let mut w = vec![(pos - crate::disk::BLOCK as i64, pos + ahead)];
    if let Some((a, b)) = looped {
        w.push((a as i64, (a as i64 + ahead).min(b as i64)));
    }
    w
}

impl RecJob {
    /// Een map met per ingang een mono-bestand, en de volgorde zoals het scherm hem kent.
    fn open(path: PathBuf, channels: Vec<u16>, sr: u32) -> Result<RecJob, String> {
        if channels.iter().enumerate().any(|(i, c)| channels[..i].contains(c)) {
            return Err("an input is listed twice".into());
        }
        std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
        raise_file_limit(channels.len() * 2 + 64);
        let order: Vec<String> = channels.iter().map(|c| c.to_string()).collect();
        std::fs::write(path.join("order"), order.join(",")).map_err(|e| e.to_string())?;
        let files = channels
            .iter()
            .map(|&c| MonoWriter::create(&path.join(recfile::channel_name(c)), sr))
            .collect::<std::io::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        Ok(RecJob { files, path, channels, frames: 0, sample_rate: sr })
    }
}

/// Opnemen zonder geluidskaart, met dezelfde schrijver als de motor: voor de
/// meetlat (`examples/orchestra.rs`) en de tests.
pub struct OfflineRecorder {
    writer: Writer,
    in_ch: usize,
}

impl OfflineRecorder {
    pub fn start(dir: PathBuf, channels: Vec<u16>, input_channels: usize, sample_rate: u32) -> Result<OfflineRecorder, String> {
        let job = RecJob::open(dir, channels, sample_rate)?;
        Ok(OfflineRecorder { writer: Writer { job: Mutex::new(Some(job)), carry: Mutex::new(vec![]) }, in_ch: input_channels })
    }

    /// Interleaved monsters van alle ingangen, zoals de ingangsthread ze aanlevert.
    pub fn write(&self, data: &[f32]) {
        self.writer.write(data, self.in_ch);
    }

    /// Afsluiten; geeft het aantal monsters per kanaal.
    pub fn finish(self) -> Result<u64, String> {
        let Some(job) = self.writer.job.lock().unwrap().take() else { return Ok(0) };
        let sr = job.sample_rate;
        for f in job.files {
            f.finish(sr).map_err(|e| e.to_string())?;
        }
        Ok(job.frames)
    }
}

impl Writer {
    /// Schrijft interleaved monsters van alle ingangskanalen; houdt alleen de
    /// gekozen kanalen. Een halve frame aan het eind wacht op de volgende keer.
    fn write(&self, data: &[f32], in_ch: usize) {
        let mut guard = self.job.lock().unwrap();
        let Some(job) = guard.as_mut() else { return };
        let mut carry = self.carry.lock().unwrap();
        carry.extend_from_slice(data);
        let whole = carry.len() / in_ch * in_ch;
        for frame in carry[..whole].chunks_exact(in_ch) {
            for (w, &c) in job.files.iter_mut().zip(&job.channels) {
                let _ = w.push(frame[c as usize]);
            }
            job.frames += 1;
        }
        carry.drain(..whole);
        let sr = job.sample_rate;
        for w in &mut job.files {
            let _ = w.maybe_sync(sr);
        }
    }
}

fn drain(c: &mut rtrb::Consumer<f32>, into: &mut [f32]) -> usize {
    let n = c.slots().min(into.len());
    if n == 0 {
        return 0;
    }
    if let Ok(chunk) = c.read_chunk(n) {
        let (a, b) = chunk.as_slices();
        into[..a.len()].copy_from_slice(a);
        into[a.len()..a.len() + b.len()].copy_from_slice(b);
        chunk.commit_all();
        return n;
    }
    0
}

type Opened = (Vec<cpal::Stream>, RunningInfo, Arc<Shared>, rtrb::Consumer<f32>, rtrb::Consumer<f32>, FxLink, Option<Renderer>);

/// De weg naar de effecten in de audiothread: nieuwe en lege vakken erheen,
/// oude effecten terug (opruimen gebeurt nooit in de callback).
struct FxLink {
    tx: rtrb::Producer<FxMsg>,
    back: rtrb::Consumer<Box<FxUnit>>,
}

/// Ruimte voor zoveel berichten tegelijk (een project met honderden inserts openen).
const FX_QUEUE: usize = 16384;

/// In- en uitgang openen. Windows (WASAPI) neemt in de gewone stand alleen het
/// eigen formaat van een apparaat aan: zijn samplerate en zijn aantal kanalen.
/// Daarom proberen we: eerst de samplerate van de uitgang, dan die van de
/// ingang; en per samplerate eerst het eigen formaat van de ingang, dan de rest.
fn open_streams(cfg: &EngineConfig) -> Result<Opened, String> {
    // Een bewaarde kaart die er nu niet is (niet aangesloten): dan de standaard van het systeem,
    // niet weigeren. Het scherm ziet in RunningInfo welke het werd.
    let out_dev = devices::find(cfg.output_device.as_deref(), false)
        .or_else(|| devices::find(None, false))
        .ok_or("no audio output found")?;
    let out_default = out_dev.default_output_config().map_err(|e| e.to_string())?;
    let in_dev = if cfg.use_input {
        Some(devices::find(cfg.input_device.as_deref(), true).or_else(|| devices::find(None, true)).ok_or("no audio input found")?)
    } else {
        None
    };
    let in_default = in_dev.as_ref().and_then(|d| d.default_input_config().ok());
    let mut rates = vec![cfg.sample_rate.unwrap_or(out_default.sample_rate())];
    if cfg.sample_rate.is_none() {
        if let Some(r) = in_default.as_ref().map(|c| c.sample_rate()) {
            if !rates.contains(&r) {
                rates.push(r);
            }
        }
    }
    let mut last = String::new();
    for &rate in &rates {
        if cfg.low_latency {
            let (min, max) = buffer_range(&out_dev, in_dev.as_ref());
            for n in low_latency_buffers(min, max) {
                if let Ok(mut o) = open_at(cfg, &out_dev, &out_default, in_dev.as_ref(), in_default.as_ref(), rate, Some(n)) {
                    o.1.low_latency = true;
                    return Ok(o);
                }
            }
        }
        match open_at(cfg, &out_dev, &out_default, in_dev.as_ref(), in_default.as_ref(), rate, cfg.buffer_frames) {
            Ok(mut o) => {
                // Geen kleine buffer gelukt: draait met de gewone, en zegt dat.
                o.1.low_latency_refused = cfg.low_latency;
                return Ok(o);
            }
            Err(e) => last = e,
        }
    }
    match (in_default.as_ref().map(|c| c.sample_rate()), out_default.sample_rate()) {
        (Some(i), o) if i != o => Err(format!(
            "The input runs at {i} Hz and the output at {o} Hz. Set both to the same sample rate in your sound settings, or use one interface for both. ({last})"
        )),
        _ => Err(last),
    }
}

/// Welke buffers in- en uitgang samen aankunnen: het grootste minimum en het
/// kleinste maximum. Een kaart die niets zegt geeft (None, None).
fn buffer_range(out_dev: &cpal::Device, in_dev: Option<&cpal::Device>) -> (Option<u32>, Option<u32>) {
    let mut min: Option<u32> = None;
    let mut max: Option<u32> = None;
    let mut take = |b: &cpal::SupportedBufferSize| {
        if let cpal::SupportedBufferSize::Range { min: lo, max: hi } = b {
            min = Some(min.map_or(*lo, |m| m.max(*lo)));
            max = Some(max.map_or(*hi, |m| m.min(*hi)));
        }
    };
    if let Ok(c) = out_dev.default_output_config() {
        take(c.buffer_size());
    }
    if let Some(d) = in_dev {
        if let Ok(c) = d.default_input_config() {
            take(c.buffer_size());
        }
    }
    (min, max)
}

fn open_at(
    cfg: &EngineConfig,
    out_dev: &cpal::Device,
    out_default: &cpal::SupportedStreamConfig,
    in_dev: Option<&cpal::Device>,
    in_default: Option<&cpal::SupportedStreamConfig>,
    sample_rate: u32,
    buffer_frames: Option<u32>,
) -> Result<Opened, String> {
    let out_channels = out_default.channels();
    let buffer = match buffer_frames {
        Some(n) => cpal::BufferSize::Fixed(n),
        None => cpal::BufferSize::Default,
    };
    // Kandidaten voor de ingang bij deze samplerate: het eigen formaat eerst, dan
    // wat hij verder opgeeft, met de meeste kanalen voorop.
    let mut in_cfgs: Vec<cpal::SupportedStreamConfig> = vec![];
    if let Some(d) = in_dev {
        if let Some(c) = in_default.filter(|c| c.sample_rate() == sample_rate) {
            in_cfgs.push(c.clone());
        }
        let mut more: Vec<_> = d
            .supported_input_configs()
            .map_err(|e| e.to_string())?
            .filter(|c| c.min_sample_rate() <= sample_rate && sample_rate <= c.max_sample_rate())
            .map(|c| c.with_sample_rate(sample_rate))
            .collect();
        more.sort_by_key(|c| std::cmp::Reverse(c.channels()));
        for c in more {
            if !in_cfgs.iter().any(|x| x.channels() == c.channels() && x.sample_format() == c.sample_format()) {
                in_cfgs.push(c);
            }
        }
        if in_cfgs.is_empty() {
            return Err(format!("the input can't run at {sample_rate} Hz"));
        }
    }

    let shared = Arc::new(Shared::new(sample_rate));

    let mut streams = vec![];
    let err_shared = shared.clone();
    let on_err = move |_e: cpal::Error| {
        err_shared.dropouts.fetch_add(1, Ordering::Relaxed);
    };

    // Eerst de ingang: elke poging krijgt eigen ringbuffers, want een mislukte
    // poging neemt ze mee. Opnemen: ruim vier seconden marge voor de schrijver.
    let mut chosen: Option<(u16, rtrb::Consumer<f32>, rtrb::Consumer<f32>, rtrb::Consumer<f32>)> = None;
    let mut in_err = String::new();
    for c in &in_cfgs {
        // Per frame `monitor::STRIDE` getallen (master en cue-mixen), een kwart seconde.
        let (mon_tx, mon_rx) = rtrb::RingBuffer::<f32>::new(sample_rate as usize * crate::monitor::STRIDE / 4);
        let (rec_tx, rec_rx) = rtrb::RingBuffer::<f32>::new((sample_rate as usize * c.channels().max(1) as usize * 4).max(1));
        let (cap_tx, cap_rx) = rtrb::RingBuffer::<f32>::new((sample_rate as usize * c.channels().max(1) as usize * 4).max(1));
        let in_config = cpal::StreamConfig { channels: c.channels(), sample_rate, buffer_size: buffer };
        let dev = in_dev.expect("kandidaten alleen met ingang");
        let built = match c.sample_format() {
            SampleFormat::F32 => build_input::<f32>(dev, &in_config, shared.clone(), mon_tx, rec_tx, cap_tx, on_err.clone()),
            SampleFormat::I16 => build_input::<i16>(dev, &in_config, shared.clone(), mon_tx, rec_tx, cap_tx, on_err.clone()),
            SampleFormat::I32 => build_input::<i32>(dev, &in_config, shared.clone(), mon_tx, rec_tx, cap_tx, on_err.clone()),
            SampleFormat::F64 => build_input::<f64>(dev, &in_config, shared.clone(), mon_tx, rec_tx, cap_tx, on_err.clone()),
            f => Err(format!("input format {f:?} is not supported yet")),
        };
        match built {
            Ok(st) => {
                streams.push(st);
                chosen = Some((c.channels(), mon_rx, rec_rx, cap_rx));
                break;
            }
            Err(e) => in_err = e,
        }
    }
    if in_dev.is_some() && chosen.is_none() {
        return Err(in_err);
    }
    let in_channels = chosen.as_ref().map(|c| c.0).unwrap_or(0);
    let (mon_rx, rec_rx, cap_rx) = match chosen {
        Some((_, m, r, c)) => (m, r, c),
        None => {
            let (_, m) = rtrb::RingBuffer::<f32>::new(2);
            let (_, r) = rtrb::RingBuffer::<f32>::new(1);
            let (_, c) = rtrb::RingBuffer::<f32>::new(1);
            (m, r, c)
        }
    };

    let out_config = cpal::StreamConfig { channels: out_channels, sample_rate, buffer_size: buffer };
    let low = cfg.low_latency && buffer_frames.is_some();
    let (fx_tx, fx_rx) = rtrb::RingBuffer::<FxMsg>::new(FX_QUEUE);
    let (back_tx, back_rx) = rtrb::RingBuffer::<Box<FxUnit>>::new(FX_QUEUE);
    // Stap 7: vooruit rekenen op een eigen thread, of (OHMYDAW_NO_ANTICIPATE=1) in de callback.
    let ahead = anticipate::enabled();
    let (mut renderer, feed) = anticipate::pair(sample_rate, (fx_rx, back_tx), if ahead { anticipate::block_for(sample_rate) } else { 0 });
    // MIDI-invoer: de uitgang leest, de rekenthread speelt plug-ins, de motor krijgt de opname.
    let (side, live, live_render) = crate::midiin::link(sample_rate);
    renderer.set_live(live_render);
    *shared.midi_side.lock().unwrap() = Some(side);
    shared.render_block.store(if ahead { renderer.block() as u32 } else { 0 }, Ordering::Relaxed);
    let (in_cb, renderer) = if ahead { (None, Some(renderer)) } else { (Some(renderer), None) };
    let fx = (feed, in_cb, live);
    let out_stream = match out_default.sample_format() {
        SampleFormat::F32 => build_output::<f32>(out_dev, &out_config, shared.clone(), mon_rx, fx, low, on_err.clone()),
        SampleFormat::I16 => build_output::<i16>(out_dev, &out_config, shared.clone(), mon_rx, fx, low, on_err.clone()),
        SampleFormat::I32 => build_output::<i32>(out_dev, &out_config, shared.clone(), mon_rx, fx, low, on_err.clone()),
        SampleFormat::F64 => build_output::<f64>(out_dev, &out_config, shared.clone(), mon_rx, fx, low, on_err.clone()),
        f => Err(format!("output format {f:?} is not supported yet")),
    }?;
    streams.push(out_stream);

    let info = RunningInfo {
        sample_rate,
        buffer_frames,
        input_channels: in_channels,
        output_channels: out_channels,
        input_name: in_dev.and_then(|d| d.description().ok()).map(|d| d.name().to_string()),
        output_name: out_dev.description().map(|d| d.name().to_string()).unwrap_or_default(),
        low_latency: false,
        low_latency_refused: false,
        input_names: in_dev
            .and_then(|d| d.id().ok())
            .map(|id| crate::chnames::channel_names(&id.to_string(), true, in_channels))
            .unwrap_or_else(|| vec![String::new(); in_channels as usize]),
        output_names: out_dev
            .id()
            .map(|id| crate::chnames::channel_names(&id.to_string(), false, out_channels))
            .unwrap_or_else(|_| vec![String::new(); out_channels as usize]),
    };
    Ok((streams, info, shared, rec_rx, cap_rx, FxLink { tx: fx_tx, back: back_rx }, renderer))
}

fn build_output<T>(
    dev: &cpal::Device,
    config: &cpal::StreamConfig,
    shared: Arc<Shared>,
    mut monitor: rtrb::Consumer<f32>,
    (mut feed, mut renderer, mut live): (Feed, Option<Renderer>, Live),
    low_latency: bool,
    on_err: impl FnMut(cpal::Error) + Send + 'static,
) -> Result<cpal::Stream, String>
where
    T: SizedSample + FromSample<f32>,
{
    let channels = config.channels as usize;
    let sample_rate = config.sample_rate;
    let mut mix: Vec<f32> = vec![0.0; 8192 * channels];
    crate::hwinsert::BANK.set_device(sample_rate, 0);
    let mut left: Vec<f32> = vec![0.0; 8192];
    let mut right: Vec<f32> = vec![0.0; 8192];
    // Cue-mixen (docs/cue.md): per vak links en rechts, en een frame van het meeluisteren.
    let mut cue: Vec<Vec<f32>> = vec![vec![0.0; 8192]; 2 * crate::arrange::MAX_CUES];
    let mut mon = [0f32; crate::monitor::STRIDE];
    let mut scrub_head = ScrubHead::new();
    dev.build_output_stream::<T, _, _>(
        *config,
        move |data: &mut [T], info: &cpal::OutputCallbackInfo| {
            let now = Instant::now();
            let frames = data.len() / channels;
            shared.out_frames.store(frames as u32, Ordering::Relaxed);
            if mix.len() < data.len() {
                // Alleen als de kaart ineens een grotere buffer vraagt.
                mix.resize(data.len(), 0.0);
            }
            if left.len() < frames {
                left.resize(frames, 0.0);
                right.resize(frames, 0.0);
            }
            let buf = &mut mix[..data.len()];
            buf.fill(0.0);
            let (l, r) = (&mut left[..frames], &mut right[..frames]);
            l.fill(0.0);
            r.fill(0.0);
            for c in cue.iter_mut() {
                if c.len() < frames {
                    c.resize(frames, 0.0);
                }
                c[..frames].fill(0.0);
            }

            let ts = info.timestamp();
            if let Some(lat) = ts.playback.checked_duration_since(ts.callback) {
                shared.out_latency_ns.store(lat.as_nanos() as u64, Ordering::Relaxed);
            }

            // Link: wanneer het eerste monster van deze buffer klinkt (nu plus de uitgang).
            let lat_us = (shared.out_latency_ns.load(Ordering::Relaxed) / 1000) as i64;
            feed.publish(&shared, crate::link::now_us().map(|t| t + lat_us), frames);
            // Zonder rekenthread (OHMYDAW_NO_ANTICIPATE=1): hier deze buffer rekenen, zoals vroeger.
            if let Some(rd) = renderer.as_mut() {
                rd.sync(&shared, frames);
            }
            // Wat er klaarstaat ophalen (stap 7): met per monster zijn plek op de tijdbalk.
            let got = feed.pull_cues(&shared, l, r, Some(&mut cue[..]));
            let playing = shared.playing.load(Ordering::Acquire);
            let (start, counting) = match got.first {
                Some(m) => (m.pos, m.count as u64),
                None => (shared.frame.load(Ordering::Acquire), 0),
            };
            // De klok: het eerste monster van de tijdbalk klinkt pas na wat er nog af te tellen is.
            shared.counting_left.store(counting, Ordering::Release);
            if playing && shared.recording.load(Ordering::Acquire) {
                shared.rec_expected.fetch_add(frames as u64, Ordering::AcqRel);
            }
            let wait_ns = counting as f64 * 1e9 / sample_rate as f64;
            shared.clock.write(ts.playback.as_nanos() as u64 + wait_ns as u64, start);
            let lat_ns = ts.playback.checked_duration_since(ts.callback).map(|d| d.as_nanos() as u64).unwrap_or(0);
            shared.wall.write(crate::midictl::nanos_at(now) + lat_ns + wait_ns as u64, start);
            if let Some(m) = got.last {
                shared.frame.store(m.next, Ordering::Release);
            }
            let lap0 = shared.laps.load(Ordering::Acquire);
            if got.laps > 0 {
                shared.laps.fetch_add(got.laps, Ordering::AcqRel);
            }
            // Plek, aftellen en klok kloppen nu voor deze start: de ingang mag opnemen.
            shared.rolling.store(playing && feed.started, Ordering::Release);
            if got.ended {
                shared.playing.store(false, Ordering::Release);
                shared.stop_request.store(false, Ordering::Release);
                shared.rolling.store(false, Ordering::Release);
            }

            // Terugluisteren uit de capture, bovenop wat er speelt.
            let apos = shared.audition_pos.load(Ordering::Acquire);
            if apos != NONE {
                let a = shared.audition.load();
                let stopping = shared.audition_stop.load(Ordering::Acquire);
                let next = a.render(apos, stopping, audition_fade(sample_rate), l, r);
                // Alleen bijwerken als niemand intussen een nieuw stuk zette.
                let _ = shared.audition_pos.compare_exchange(apos, next.unwrap_or(NONE), Ordering::AcqRel, Ordering::Acquire);
            }

            // Scrubben: de leeskop volgt de muis, bovenop alles (stil zolang hij niet aan staat).
            {
                let sb = shared.scrub.load();
                let target = f64::from_bits(shared.scrub_target.load(Ordering::Acquire));
                let run = shared.scrub_run.load(Ordering::Acquire);
                scrub_head.render(&sb, target, shared.scrub_active.load(Ordering::Acquire), run, sample_rate, l, r);
            }

            // MIDI-invoer: live noten op het eigen instrument (hier) of naar de rekenthread
            // (plug-ins), en opnemen op de plek die je hoorde (midiin.rs).
            {
                let rolling = shared.rolling.load(Ordering::Acquire);
                let out_lat = shared.out_latency_ns.load(Ordering::Relaxed) as f64 * sample_rate as f64 / 1e9;
                let heard = Heard {
                    playing,
                    record: playing && rolling && (shared.midi_rec.load(Ordering::Acquire) || shared.midi_capture.load(Ordering::Acquire)),
                    rec: shared.midi_rec.load(Ordering::Acquire),
                    run: shared.starts.load(Ordering::Acquire),
                    pos: got.first.map(|m| m.pos as f64 - m.count as f64).unwrap_or(start as f64),
                    lap: lap0,
                    delay: frames as f64 + out_lat,
                };
                let targets = shared.live_targets.load();
                let arr = shared.arrangement.load();
                let n = live.process(&targets, &heard, now, &ArrGains { arr: &arr, shared: &shared }, l, r);
                if n > 0 {
                    shared.midi_in.fetch_add(n as u64, Ordering::Relaxed);
                }
            }

            for i in 0..frames {
                if channels == 1 {
                    buf[i] = (l[i] + r[i]) * 0.5;
                } else {
                    buf[i * channels] = l[i];
                    buf[i * channels + 1] = r[i];
                }
            }
            // Cue-mixen naar hun uitgangspaar (een paar dat de kaart niet heeft valt weg).
            {
                let arr = shared.arrangement.load();
                for (c, &ch) in arr.cues.iter().enumerate().take(crate::arrange::MAX_CUES) {
                    let ch = ch as usize;
                    if ch + 1 >= channels {
                        continue;
                    }
                    let (cl, cr) = (&cue[2 * c][..frames], &cue[2 * c + 1][..frames]);
                    for i in 0..frames {
                        buf[i * channels + ch] += cl[i];
                        buf[i * channels + ch + 1] += cr[i];
                    }
                }
            }

            // Meeluisteren: wat er ligt, maar nooit meer dan twee buffers achter
            // (Low Latency Mode: één buffer, zie `monitor_backlog`). Per frame STRIDE getallen.
            const ST: usize = crate::monitor::STRIDE;
            let mut avail = monitor.slots() / ST;
            let backlog = monitor_backlog(frames, low_latency) / 2;
            if avail > backlog {
                if let Ok(c) = monitor.read_chunk((avail - backlog) * ST) {
                    c.commit_all();
                }
                avail = backlog;
            }
            if shared.monitors.active() {
                let cues: [Option<usize>; crate::arrange::MAX_CUES] = std::array::from_fn(|i| shared.monitors.cue_channel(i).filter(|ch| ch + 1 < channels));
                for i in 0..frames.min(avail) {
                    for v in mon.iter_mut() {
                        *v = monitor.pop().unwrap_or(0.0);
                    }
                    if channels == 1 {
                        buf[i] += (mon[0] + mon[1]) * 0.5;
                    } else {
                        buf[i * channels] += mon[0];
                        buf[i * channels + 1] += mon[1];
                        for (ci, ch) in cues.iter().enumerate() {
                            if let Some(ch) = ch {
                                buf[i * channels + ch] += mon[2 + 2 * ci];
                                buf[i * channels + ch + 1] += mon[3 + 2 * ci];
                            }
                        }
                    }
                }
            }

            // Hardware-inserts (hwinsert.rs): wat ze sturen op hun uitgang, en de tik van een meting.
            let n = frames.min(feed.seqs.len());
            crate::hwinsert::BANK.output(&feed.seqs[..n], &mut buf[..n * channels], channels, Some(ts.playback.as_nanos() as u64));
            for (d, s) in data.iter_mut().zip(buf.iter()) {
                *d = T::from_sample(s.clamp(-1.0, 1.0));
            }
        },
        on_err,
        None,
    )
    .map_err(|e| format!("could not open the output: {e}"))
}

fn build_input<T>(
    dev: &cpal::Device,
    config: &cpal::StreamConfig,
    shared: Arc<Shared>,
    mut monitor: rtrb::Producer<f32>,
    mut record: rtrb::Producer<f32>,
    mut capture: rtrb::Producer<f32>,
    on_err: impl FnMut(cpal::Error) + Send + 'static,
) -> Result<cpal::Stream, String>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let channels = config.channels as usize;
    let sample_rate = config.sample_rate;
    let mut conv: Vec<f32> = vec![0.0; 8192 * channels];
    dev.build_input_stream::<T, _, _>(
        *config,
        move |data: &[T], info: &cpal::InputCallbackInfo| {
            if conv.len() < data.len() {
                conv.resize(data.len(), 0.0);
            }
            let buf = &mut conv[..data.len()];
            for (i, (d, s)) in buf.iter_mut().zip(data.iter()).enumerate() {
                let ch = i % channels;
                let g = if ch < MAX_CHANNELS { f32::from_bits(shared.input_gain[ch].load(Ordering::Relaxed)) } else { 1.0 };
                *d = s.to_sample::<f32>() * g;
            }
            let ts = info.timestamp();
            if let Some(lat) = ts.callback.checked_duration_since(ts.capture) {
                shared.in_latency_ns.store(lat.as_nanos() as u64, Ordering::Relaxed);
            }
            // Hardware-inserts (hwinsert.rs): wat terugkwam, en de meting.
            crate::hwinsert::BANK.input(buf, channels, Some(ts.capture.as_nanos() as u64));

            // Meters: hoogste uitslag per kanaal. Positieve floats sorteren als hun bits.
            for ch in 0..channels.min(MAX_CHANNELS) {
                let mut peak = 0f32;
                for frame in buf.chunks_exact(channels) {
                    peak = peak.max(frame[ch].abs());
                }
                shared.peaks[ch].fetch_max(peak.to_bits(), Ordering::Relaxed);
            }
            shared.tap.feed(buf, channels);

            if shared.monitors.active() {
                // Auto input (docs/punch.md): per buffer open of dicht naar wat de tijdbalk nu laat horen.
                let (gf, gt) = shared.monitors.gate();
                let open = crate::monitor::gate_open(
                    shared.playing.load(Ordering::Acquire),
                    shared.recording.load(Ordering::Acquire),
                    shared.frame.load(Ordering::Acquire),
                    gf,
                    gt,
                );
                shared.monitors.begin_buffer(open, buf.len() / channels.max(1));
                let mut out = [0f32; crate::monitor::STRIDE];
                for frame in buf.chunks_exact(channels) {
                    if monitor.slots() < crate::monitor::STRIDE {
                        break;
                    }
                    shared.monitors.mix_all(frame, &mut out);
                    for v in out {
                        let _ = monitor.push(v);
                    }
                }
            }

            // Pas opnemen als de uitgang de start verwerkt heeft; daarvoor zijn plek en
            // aftellen nog die van de vorige keer (een take kwam zo seconden te laat).
            if shared.recording.load(Ordering::Acquire) && shared.playing.load(Ordering::Acquire) && shared.rolling.load(Ordering::Acquire) {
                if shared.record_start_pos.load(Ordering::Acquire) == NONE {
                    let extra = shared.extra_latency_frames.load(Ordering::Acquire) as f64;
                    // Uit de positie: waar de uitgang nu rekent, min wat er nog af te
                    // tellen is, min de vertraging van uitgang en ingang. Grover dan de
                    // tijdstempels, maar altijd in de goede orde van grootte.
                    let out_lat = shared.out_latency_ns.load(Ordering::Relaxed) as f64 * sample_rate as f64 / 1e9;
                    let in_lat = shared.in_latency_ns.load(Ordering::Relaxed) as f64 * sample_rate as f64 / 1e9;
                    let now = shared.frame.load(Ordering::Acquire) as f64 - shared.counting_left.load(Ordering::Acquire) as f64;
                    let at = now - out_lat - in_lat - extra;
                    shared.record_start_pos.store(at.to_bits(), Ordering::Release);
                    if let Some((pns, pframe)) = shared.clock.read() {
                        let at = transport_frame_at(ts.capture.as_nanos() as u64, pns, pframe, sample_rate) - extra;
                        shared.record_start.store(at.to_bits(), Ordering::Release);
                    }
                }
                if let Ok(mut chunk) = record.write_chunk_uninit(buf.len()) {
                    let (a, b) = chunk.as_mut_slices();
                    for (d, s) in a.iter_mut().chain(b.iter_mut()).zip(buf.iter()) {
                        d.write(*s);
                    }
                    unsafe { chunk.commit_all() };
                } else {
                    shared.dropouts.fetch_add(1, Ordering::Relaxed);
                    shared.rec_lost.fetch_add(buf.len() as u64, Ordering::Relaxed);
                }
            }

            // Altijd meeopnemen: alles naar de eigen ring; de schrijfthread kiest de kanalen.
            // Past het niet (schijf te traag), dan valt dat stukje weg in plaats van te wachten.
            if shared.capture_on.load(Ordering::Relaxed) {
                if let Ok(mut chunk) = capture.write_chunk_uninit(buf.len()) {
                    let (a, b) = chunk.as_mut_slices();
                    for (d, s) in a.iter_mut().chain(b.iter_mut()).zip(buf.iter()) {
                        d.write(*s);
                    }
                    unsafe { chunk.commit_all() };
                }
            }
        },
        on_err,
        None,
    )
    .map_err(|e| format!("could not open the input: {e}"))
}

/// Een stuk uit een opgenomen wav: de gekozen kanalen van het bestand (vanaf
/// nul), van monster `from` tot `to`. Vóór het begin van het bestand of na het
/// eind is het stil, zodat een take altijd precies op zijn maatgrens begint.
pub fn extract(path: &std::path::Path, file_channels: &[usize], from: i64, to: i64) -> Result<Vec<Vec<f32>>, String> {
    if to <= from {
        return Err("empty range".into());
    }
    // Een opname van nu: een map met per ingang een bestand. Alleen die kanalen lezen.
    if path.is_dir() {
        let files = recfile::channel_files(path)?;
        return file_channels
            .iter()
            .map(|&c| files.get(c).ok_or_else(|| "dat kanaal staat niet in de opname".to_string()).and_then(|p| recfile::read_range(p, from, to)))
            .collect();
    }
    // Opnames van vóór 0.29.0: alle kanalen samen in één wav.
    let mut reader = hound::WavReader::open(path).map_err(|e| e.to_string())?;
    let spec = reader.spec();
    let n = spec.channels as usize;
    if file_channels.iter().any(|&c| c >= n) {
        return Err("that channel is not in the recording".into());
    }
    let len = (to - from) as usize;
    let mut out = vec![vec![0f32; len]; file_channels.len()];
    let total = reader.duration() as i64;
    let a = from.max(0);
    let b = to.min(total);
    if a < b {
        reader.seek(a as u32).map_err(|e| e.to_string())?;
        let mut samples = reader.samples::<f32>();
        for f in a..b {
            let mut frame = [0f32; MAX_CHANNELS];
            for v in frame.iter_mut().take(n) {
                *v = samples.next().ok_or("the recording is shorter than expected")?.map_err(|e| e.to_string())?;
            }
            for (k, &c) in file_channels.iter().enumerate() {
                out[k][(f - from) as usize] = frame[c];
            }
        }
    }
    Ok(out)
}

/// Een wav van schijf als kanalen (hoogstens twee, zoals het scherm doet), alleen
/// als hij al op `sample_rate` staat: omrekenen laten we aan het scherm, dat
/// klinkt dan precies als de export. Gehele getallen worden gedeeld door 2^(bits-1),
/// net als een browser een wav uitpakt.
pub fn read_wav(path: &std::path::Path, sample_rate: u32) -> Result<Vec<Vec<f32>>, String> {
    let mut reader = hound::WavReader::open(path).map_err(|e| e.to_string())?;
    let spec = reader.spec();
    if spec.sample_rate != sample_rate {
        return Err(format!("different sample rate ({} instead of {sample_rate})", spec.sample_rate));
    }
    let n = spec.channels as usize;
    if n == 0 {
        return Err("no channels".into());
    }
    let keep = n.min(2);
    let frames = reader.duration() as usize;
    let mut out = vec![Vec::with_capacity(frames); keep];
    match spec.sample_format {
        hound::SampleFormat::Float => {
            for (i, v) in reader.samples::<f32>().enumerate() {
                let c = i % n;
                if c < keep {
                    out[c].push(v.map_err(|e| e.to_string())?);
                }
            }
        }
        hound::SampleFormat::Int => {
            let scale = 1.0 / (1u64 << (spec.bits_per_sample - 1)) as f64;
            for (i, v) in reader.samples::<i32>().enumerate() {
                let c = i % n;
                if c < keep {
                    out[c].push((v.map_err(|e| e.to_string())? as f64 * scale) as f32);
                }
            }
        }
    }
    let len = out[0].len();
    for c in &mut out {
        c.truncate(len);
    }
    Ok(out)
}

/// Kanalen als wav-bestand in het geheugen, 24 bit, om aan het scherm te geven.
pub fn wav_bytes(channels: &[Vec<f32>], sample_rate: u32) -> Result<Vec<u8>, String> {
    let spec = hound::WavSpec { channels: channels.len() as u16, sample_rate, bits_per_sample: 24, sample_format: hound::SampleFormat::Int };
    let mut cursor = std::io::Cursor::new(Vec::new());
    {
        let mut w = hound::WavWriter::new(&mut cursor, spec).map_err(|e| e.to_string())?;
        let frames = channels.first().map(|c| c.len()).unwrap_or(0);
        for i in 0..frames {
            for c in channels {
                let v = (c[i].clamp(-1.0, 1.0) * 8_388_607.0).round() as i32;
                w.write_sample(v).map_err(|e| e.to_string())?;
            }
        }
        w.finalize().map_err(|e| e.to_string())?;
    }
    Ok(cursor.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opnemen_per_kanaal_en_knippen() {
        // Vier ingangen op de kaart, opnemen van ingang 3 en 1 (in die volgorde, zoals het scherm ze kent).
        let dir = std::env::temp_dir().join(format!("ohmydaw-rec-{}", std::process::id())).join("take-1");
        let _ = std::fs::remove_dir_all(&dir);
        let rec = OfflineRecorder::start(dir.clone(), vec![3, 1], 4, 48000).unwrap();
        // Monster i van ingang c is c * 1000 + i; aangeleverd in stukken die midden in een frame breken.
        let data: Vec<f32> = (0..100).flat_map(|i| (0..4).map(move |c| (c * 1000 + i) as f32)).collect();
        for part in data.chunks(7) {
            rec.write(part);
        }
        assert_eq!(rec.finish().unwrap(), 100);
        assert_eq!(std::fs::read_to_string(dir.join("order")).unwrap(), "3,1");
        assert!(dir.join("in004.wav").is_file() && dir.join("in002.wav").is_file() && dir.join("in004.peaks").is_file());
        // Kanaal 0 van de opname is ingang 3, kanaal 1 is ingang 1; van 98 tot 102 (voorbij het eind stil).
        let got = extract(&dir, &[1, 0], 98, 102).unwrap();
        assert_eq!(got, vec![vec![1098.0, 1099.0, 0.0, 0.0], vec![3098.0, 3099.0, 0.0, 0.0]]);
        // Voor het begin ook stil.
        assert_eq!(extract(&dir, &[0], -1, 1).unwrap(), vec![vec![0.0, 3000.0]]);
        assert!(extract(&dir, &[2], 0, 1).is_err());
        // Dezelfde ingang twee keer weigert hij.
        assert!(OfflineRecorder::start(dir.with_file_name("take-2"), vec![1, 1], 4, 48000).is_err());
    }

    #[test]
    fn low_latency_kiest_de_kleinste_buffer_eerst() {
        // Met de hand: ASIO-kaart van 32 tot 2048.
        assert_eq!(low_latency_buffers(Some(32), Some(2048)), vec![32, 64, 128, 256]);
        // CoreAudio zegt vaak 14 tot 4096: nooit onder 32.
        assert_eq!(low_latency_buffers(Some(14), Some(4096)), vec![32, 64, 128, 256]);
        // Een kaart die pas bij 48 begint krijgt 48 eerst.
        assert_eq!(low_latency_buffers(Some(48), Some(1024)), vec![48, 64, 128, 256]);
        // Maximum 96: alleen wat erin past.
        assert_eq!(low_latency_buffers(Some(16), Some(96)), vec![32, 64]);
        // Onbekend (WASAPI zonder opgave): alles proberen.
        assert_eq!(low_latency_buffers(None, None), vec![32, 64, 128, 256]);
        // Minimum 512: alleen 512 zelf.
        assert_eq!(low_latency_buffers(Some(512), Some(4096)), vec![512]);
        // Kapotte opgave (min boven max): niets, dan valt hij terug op de gewone buffer.
        assert!(low_latency_buffers(Some(256), Some(64)).is_empty());
    }

    #[test]
    fn meeluisteren_loopt_in_low_latency_hooguit_een_buffer_achter() {
        // 128 frames stereo: gewoon 2 buffers = 512 monsters, low latency (128+32)*2 = 320.
        assert_eq!(monitor_backlog(128, false), 512);
        assert_eq!(monitor_backlog(128, true), 320);
        // Bij een kleine buffer is de speling relatief groter, nooit minder dan een buffer.
        for f in [32, 64, 256, 1024] {
            assert!(monitor_backlog(f, true) >= f * 2);
            assert!(monitor_backlog(f, true) <= monitor_backlog(f, false));
        }
    }

    #[test]
    fn low_latency_staat_uit_als_je_niets_zegt() {
        let c: EngineConfig = serde_json::from_str(r#"{"useInput":true}"#).unwrap();
        assert!(!c.low_latency);
        let c: EngineConfig = serde_json::from_str(r#"{"useInput":true,"lowLatency":true}"#).unwrap();
        assert!(c.low_latency);
    }

    #[test]
    fn wav_van_schijf_zoals_een_browser_hem_uitpakt() {
        let dir = std::env::temp_dir().join(format!("ohmydaw-readwav-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // 24 bit stereo via wav_bytes: terug binnen een stap van 2^-23.
        let l: Vec<f32> = (0..480).map(|i| (i as f32 / 480.0) - 0.5).collect();
        let r: Vec<f32> = l.iter().map(|v| -v).collect();
        let p24 = dir.join("a.wav");
        std::fs::write(&p24, wav_bytes(&[l.clone(), r.clone()], 48_000).unwrap()).unwrap();
        let got = read_wav(&p24, 48_000).unwrap();
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].len(), 480);
        for i in 0..480 {
            assert!((got[0][i] - l[i]).abs() < 2.0 / 8_388_608.0);
            assert!((got[1][i] - r[i]).abs() < 2.0 / 8_388_608.0);
        }
        // Precies de deling van een browser: 2^22 is 0,5.
        let p16 = dir.join("b.wav");
        let spec = hound::WavSpec { channels: 3, sample_rate: 44_100, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
        let mut w = hound::WavWriter::create(&p16, spec).unwrap();
        for v in [16_384i16, -32_768, 1, 0, 0, 0] {
            w.write_sample(v).unwrap();
        }
        w.finalize().unwrap();
        let got = read_wav(&p16, 44_100).unwrap();
        assert_eq!(got.len(), 2, "hoogstens twee kanalen");
        assert_eq!(got[0], vec![0.5, 0.0]);
        assert_eq!(got[1], vec![-1.0, 0.0]);
        // Andere samplerate: weigeren, het scherm rekent om.
        assert!(read_wav(&p16, 48_000).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn stuk_uit_een_opname_met_stilte_ervoor_en_erna() {
        let dir = std::env::temp_dir().join(format!("ohmydaw-extract-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("rec.wav");
        let spec = hound::WavSpec { channels: 3, sample_rate: 1000, bits_per_sample: 32, sample_format: hound::SampleFormat::Float };
        let mut w = hound::WavWriter::create(&path, spec).unwrap();
        // Kanaal 0 telt op, kanaal 1 telt af, kanaal 2 is een vaste waarde.
        for i in 0..100 {
            w.write_sample(i as f32).unwrap();
            w.write_sample(-(i as f32)).unwrap();
            w.write_sample(0.5f32).unwrap();
        }
        w.finalize().unwrap();
        // Van -5 tot 105, kanalen 1 en 0 (in die volgorde).
        let out = extract(&path, &[1, 0], -5, 105).unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].len(), 110);
        assert_eq!(&out[0][..6], &[0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
        assert_eq!(out[1][5], 0.0);
        assert_eq!(out[1][6], 1.0);
        assert_eq!(out[0][15], -10.0);
        assert_eq!(out[1][104], 99.0);
        assert_eq!(out[1][105], 0.0);
        // Midden uit het bestand.
        let mid = extract(&path, &[2], 40, 42).unwrap();
        assert_eq!(mid, vec![vec![0.5, 0.5]]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn wav_in_het_geheugen_leest_terug() {
        let bytes = wav_bytes(&[vec![0.0, 0.5, -1.0], vec![1.0, -0.5, 0.25]], 48_000).unwrap();
        let r = hound::WavReader::new(std::io::Cursor::new(bytes)).unwrap();
        assert_eq!(r.spec().channels, 2);
        assert_eq!(r.spec().sample_rate, 48_000);
        let v: Vec<i32> = r.into_samples::<i32>().map(|x| x.unwrap()).collect();
        // Met de hand: 0,5 is 4194304 (afgerond), -1 is -8388607, 0,25 is 2097152.
        assert_eq!(v, vec![0, 8_388_607, 4_194_304, -4_194_304, -8_388_607, 2_097_152]);
    }
}

/// Zoveel open bestanden tegelijk toestaan (macOS begint bij 256): een opname met
/// 128 ingangen heeft per ingang een wav en een peakbestand open.
#[cfg(unix)]
fn raise_file_limit(want: usize) {
    unsafe {
        let mut l = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
        if libc::getrlimit(libc::RLIMIT_NOFILE, &mut l) != 0 {
            return;
        }
        let want = (want as libc::rlim_t).max(4096).min(l.rlim_max);
        if l.rlim_cur < want {
            l.rlim_cur = want;
            libc::setrlimit(libc::RLIMIT_NOFILE, &l);
        }
    }
}
#[cfg(not(unix))]
fn raise_file_limit(_want: usize) {}
