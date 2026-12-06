//! Stap 5 van docs/zware-sessies.md: rekenen op alle kernen.
//!
//! Een vaste groep werkthreads met realtime-voorrang (op macOS in een eigen
//! audio-workgroup, `rt::Group`, met per blok een interval: zie `Pool::begin`). Per blok zet de
//! rekenthread de sporen die los van elkaar kunnen (geen plug-ins van anderen, geen groep, geen gedeeld effectvak)
//! klaar; de werkthreads en de rekenthread zelf pakken er om de beurt een, rekenen het
//! spoor tot na fader en pan in een eigen buffer per spoor, en de rekenthread telt daarna
//! alle sporen op in de vaste volgorde. Zo is de som bit voor bit die van één thread.
//!
//! Geen slot en geen allocatie per blok: de opdracht staat in vaste velden, een spoor
//! pakken is een compare-and-swap op `ticket` (de ronde in de bovenste 32 bits, het
//! volgende spoor in de onderste), klaar melden een optelling op `done`. Een werkthread
//! die te laat wakker wordt voor een ronde pakt niets van de volgende.

use std::cell::UnsafeCell;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

use crate::arrange::{fader_pan, fold_mono, Arrangement, MAX_TRACKS};
use crate::fx::{run_local, FxUnit};

/// Wat de werkthreads deze ronde moeten weten. Alleen de rekenthread schrijft het, en
/// alleen als er geen ronde loopt.
#[derive(Clone, Copy)]
pub(crate) struct Job {
    pub arr: *const Arrangement,
    pub rack: *mut Option<Box<FxUnit>>,
    pub rack_len: usize,
    pub from: u64,
    pub entry: u64,
    pub n: usize,
    /// De sporen van deze ronde (indexen), `count` stuks.
    pub list: *const u16,
    /// Per spoor: hoeveel monsters eerder het leest (PDC), en de uitkomst.
    pub ahead: *const u64,
    /// Per spoor `stride` monsters links, dan `stride` rechts.
    pub out: *mut f32,
    pub stride: usize,
    pub sounded: *mut bool,
    pub last: *mut [f32; 4],
    pub peaks: *mut [f32; 2],
}

impl Job {
    const EMPTY: Job = Job {
        arr: std::ptr::null(),
        rack: std::ptr::null_mut(),
        rack_len: 0,
        from: 0,
        entry: 0,
        n: 0,
        list: std::ptr::null(),
        ahead: std::ptr::null(),
        out: std::ptr::null_mut(),
        stride: 0,
        sounded: std::ptr::null_mut(),
        last: std::ptr::null_mut(),
        peaks: std::ptr::null_mut(),
    };
}

struct Shared {
    job: UnsafeCell<Job>,
    /// Ronde << 32 | volgende spoor.
    ticket: AtomicU64,
    count: AtomicU32,
    done: AtomicU32,
    quit: AtomicBool,
    /// Meetlat: hoeveel sporen de werkthreads (niet de rekenthread) deden.
    by_workers: AtomicU64,
}

// De ruwe wijzers in `Job` wijzen naar wat de rekenthread vasthoudt zolang een ronde
// loopt (hij wacht tot `done`); elk spoor raakt alleen zijn eigen vakken en buffers.
unsafe impl Sync for Shared {}
unsafe impl Send for Shared {}

/// Kladblokken van één thread.
pub(crate) struct Scratch {
    mono: Vec<f32>,
    left: Vec<f32>,
    right: Vec<f32>,
    ag: Vec<f32>,
    ap: Vec<f32>,
}

impl Scratch {
    pub fn new(frames: usize) -> Scratch {
        Scratch { mono: vec![0.0; frames], left: vec![0.0; frames], right: vec![0.0; frames], ag: vec![0.0; frames], ap: vec![0.0; frames] }
    }
}

pub struct Pool {
    // Eerst loslaten, dan de groep (zie Drop-volgorde van velden).
    member: Option<crate::rt::Member>,
    group: Option<crate::rt::Group>,
    shared: Arc<Shared>,
    workers: Vec<JoinHandle<()>>,
    round: u32,
    /// De kladblokken van de rekenthread zelf.
    scratch: Scratch,
    /// Zo groot mag een blok zijn (anders rekent de rekenthread alleen).
    pub frames: usize,
    /// Om de hoeveel tijd een blok komt (voor de deadline van de workgroup).
    period: Duration,
    pub realtime: bool,
}

/// Hoeveel werkthreads: `OHMYDAW_WORKERS=<n>`, anders de helft van de kernen min één
/// (de rekenthread rekent zelf mee, en de plug-in-hosts en de rest van de computer
/// hebben ook kernen nodig), hooguit 7.
pub fn default_workers() -> usize {
    if let Some(n) = std::env::var("OHMYDAW_WORKERS").ok().and_then(|v| v.parse::<usize>().ok()) {
        return n.min(31);
    }
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2);
    (cores / 2).saturating_sub(1).clamp(0, 7)
}

impl Pool {
    /// `workers` werkthreads voor blokken tot `frames` monsters, die elke `period` terugkomen.
    pub fn new(workers: usize, frames: usize, period: Duration) -> Pool {
        let shared = Arc::new(Shared {
            job: UnsafeCell::new(Job::EMPTY),
            ticket: AtomicU64::new(0),
            count: AtomicU32::new(0),
            done: AtomicU32::new(0),
            quit: AtomicBool::new(false),
            by_workers: AtomicU64::new(0),
        });
        let group = crate::rt::Group::new();
        let ok = Arc::new(AtomicU32::new(0));
        let workers = (0..workers)
            .filter_map(|i| {
                let shared = shared.clone();
                let group = group.clone();
                let ok = ok.clone();
                std::thread::Builder::new()
                    .name(format!("ohmydaw-worker-{i}"))
                    .spawn(move || {
                        if crate::rt::promote(period, period / 2) {
                            ok.fetch_add(1, Ordering::Relaxed);
                        }
                        let _member = group.as_ref().and_then(|g| g.join());
                        let mut scratch = Scratch::new(frames);
                        work(&shared, &mut scratch);
                    })
                    .ok()
            })
            .collect::<Vec<_>>();
        // Even wachten tot ze hun voorrang hebben (alleen voor de melding).
        let until = std::time::Instant::now() + Duration::from_millis(20);
        while (ok.load(Ordering::Relaxed) as usize) < workers.len() && std::time::Instant::now() < until {
            std::thread::sleep(Duration::from_millis(1));
        }
        let realtime = ok.load(Ordering::Relaxed) as usize == workers.len();
        // De thread die de pool maakt (de rekenthread) hoort ook bij de groep.
        let member = group.as_ref().and_then(|g| g.join());
        Pool { member, group, shared, workers, round: 0, scratch: Scratch::new(frames), frames, period, realtime }
    }

    /// Of de threads in een audio-workgroup van het systeem zitten (macOS).
    pub fn in_group(&self) -> bool {
        self.member.is_some()
    }

    /// Een blok begint en mag hooguit `budget` duren (voor de workgroup).
    ///
    /// De deadline die het systeem krijgt is niet `budget` maar hooguit een half blok. De
    /// prestatieregeling van macOS (CLPC) kiest kernen en klok zo dat het werk net voor de
    /// deadline af is. Vooruit rekenen heeft drie blokken in de ring, dus `budget` is al
    /// gauw 20 ms; met die deadline zette het systeem de threads op een lage klok en kostte
    /// een blok 27% van zijn tijd in plaats van 6% (gemeten 3-12-2026, `orchestra` 150
    /// sporen, blok 384: deadline 8 ms 22%, 6 ms en minder 6%). Met een half blok blijft
    /// de ring vol en heeft een zwaar blok de ruimte die het zonder workgroup ook had.
    pub fn begin(&self, budget: Duration) {
        if let (Some(g), Some(_)) = (&self.group, &self.member) {
            g.start(budget.min(self.period / 2));
        }
    }

    pub fn end(&self) {
        if let (Some(g), Some(_)) = (&self.group, &self.member) {
            g.finish();
        }
    }

    pub fn workers(&self) -> usize {
        self.workers.len()
    }

    /// Hoeveel sporen de werkthreads in totaal deden (de rest deed de rekenthread).
    pub fn by_workers(&self) -> u64 {
        self.shared.by_workers.load(Ordering::Relaxed)
    }

    /// Eén ronde: alle sporen uit `job.list` rekenen, met de werkthreads en zelf.
    /// Komt pas terug als ze allemaal klaar zijn.
    ///
    /// # Safety
    /// De wijzers in `job` moeten geldig zijn tot deze functie terugkomt, en de sporen in
    /// de lijst mogen geen effectvak delen.
    pub(crate) unsafe fn run(&mut self, job: Job, count: usize) {
        let s = &*self.shared;
        self.round = self.round.wrapping_add(1);
        *s.job.get() = job;
        s.count.store(count as u32, Ordering::Relaxed);
        s.done.store(0, Ordering::Relaxed);
        // De nieuwe ronde openen: vanaf hier mogen werkthreads de opdracht lezen.
        s.ticket.store((self.round as u64) << 32, Ordering::Release);
        for w in &self.workers {
            w.thread().unpark();
        }
        while let Some(k) = claim(s, self.round) {
            track(&job, k, &mut self.scratch);
            s.done.fetch_add(1, Ordering::AcqRel);
        }
        // Wachten op de laatste sporen van de werkthreads.
        let mut spins = 0u32;
        while (s.done.load(Ordering::Acquire) as usize) < count {
            spins += 1;
            if spins < 2000 {
                std::hint::spin_loop();
            } else {
                std::thread::yield_now();
            }
        }
    }
}

impl Drop for Pool {
    fn drop(&mut self) {
        self.shared.quit.store(true, Ordering::Release);
        for w in self.workers.drain(..) {
            w.thread().unpark();
            let _ = w.join();
        }
    }
}

/// Een spoor van ronde `round` pakken (None: op, of al een volgende ronde).
fn claim(s: &Shared, round: u32) -> Option<usize> {
    let count = s.count.load(Ordering::Acquire) as u64;
    let mut t = s.ticket.load(Ordering::Acquire);
    loop {
        if (t >> 32) as u32 != round || (t & 0xffff_ffff) >= count {
            return None;
        }
        match s.ticket.compare_exchange_weak(t, t + 1, Ordering::AcqRel, Ordering::Acquire) {
            Ok(_) => return Some((t & 0xffff_ffff) as usize),
            Err(now) => t = now,
        }
    }
}

fn work(s: &Shared, scratch: &mut Scratch) {
    let mut seen = 0u32;
    loop {
        if s.quit.load(Ordering::Acquire) {
            return;
        }
        let round = (s.ticket.load(Ordering::Acquire) >> 32) as u32;
        if round == seen {
            std::thread::park_timeout(Duration::from_millis(50));
            continue;
        }
        seen = round;
        // De opdracht is geschreven voor `ticket` deze ronde kreeg (Release/Acquire).
        let job = unsafe { *s.job.get() };
        while let Some(k) = claim(s, round) {
            unsafe { track(&job, k, scratch) };
            s.by_workers.fetch_add(1, Ordering::Relaxed);
            s.done.fetch_add(1, Ordering::AcqRel);
        }
    }
}

/// Spoor `job.list[k]`: regions lezen, eigen effecten, fader en pan, in zijn eigen buffer.
unsafe fn track(job: &Job, k: usize, sc: &mut Scratch) {
    let arr = &*job.arr;
    let ti = *job.list.add(k) as usize;
    debug_assert!(ti < MAX_TRACKS);
    let t = &arr.tracks[ti];
    let n = job.n;
    let ahead = *job.ahead.add(ti);
    let (mono, left, right) = (&mut sc.mono[..n], &mut sc.left[..n], &mut sc.right[..n]);
    let (has_mono, has_stereo) = arr.render_track(ti, job.from + ahead, job.entry + ahead, mono, left, right);
    let sounded = &mut *job.sounded.add(ti);
    if t.fx.is_empty() {
        if !has_mono && !has_stereo {
            *sounded = false;
            return;
        }
    } else {
        // Door de inserts: ook in stilte, want een galm of echo klinkt na.
        fold_mono(t.stereo_src(), mono, left, right);
        if !run_local(&t.fx, job.rack, job.rack_len, job.from + ahead, left, right, t.stereo_src()) {
            mono.copy_from_slice(left);
            left.fill(0.0);
            right.fill(0.0);
        }
    }
    *sounded = true;
    let out_l = std::slice::from_raw_parts_mut(job.out.add(ti * 2 * job.stride), n);
    let out_r = std::slice::from_raw_parts_mut(job.out.add(ti * 2 * job.stride + job.stride), n);
    fader_pan(t, job.from, mono, left, right, out_l, out_r, true, &mut *job.last.add(ti), &mut *job.peaks.add(ti), &mut sc.ag[..n], &mut sc.ap[..n]);
}

#[cfg(test)]
mod tests {
    use crate::arrange::{Arrangement, ArrangementSpec, RegionSpec, Sample, TrackSpec};
    use crate::fx::{FxBuilder, FxSpec};
    use crate::playback::{Controls, Player, NONE};
    use crate::tempo::TempoMap;
    use std::collections::HashMap;
    use std::sync::Arc;
    use std::time::Duration;

    const SR: u32 = 48000;

    fn fx(id: String, kind: &str) -> FxSpec {
        FxSpec { id, kind: kind.into(), bypass: false, params: HashMap::new(), auto: HashMap::new(), plugin: None, key: None , profile: None }
    }

    fn spec() -> ArrangementSpec {
        let mut tracks: Vec<TrackSpec> = (0..40)
            .map(|i| TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
                id: format!("t{i}"),
                volume_db: -12.0 + (i % 5) as f64,
                pan: (i as f64 / 20.0) - 1.0,
                audible: i != 7,
                invert: i % 9 == 0,
                is_bus: false,
                bus: if i % 3 == 0 { Some(format!("g{}", i % 2)) } else { None },
                volume_auto: if i % 4 == 0 { vec![(0.0, 0.0), (0.5, -10.0)] } else { vec![] },
                pan_auto: if i % 6 == 0 { vec![(0.0, -1.0), (0.4, 1.0)] } else { vec![] },
                inserts: match i % 4 {
                    0 => vec![],
                    1 => vec![fx(format!("eq{i}"), "eq")],
                    2 => vec![fx(format!("c{i}"), "comp"), fx(format!("d{i}"), "delay")],
                    _ => vec![fx(format!("r{i}"), "reverb")],
                },
                regions: vec![RegionSpec { take_id: if i % 2 == 0 { "m".into() } else { "s".into() }, start: (i % 3) as f64 * 0.05, offset: (i % 7) as f64 * 0.01, length: 0.4, fade_in: 0.01, fade_out: 0.02, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: if i == 11 { Some(1.3) } else { None }, elastic: None }],
            })
            .collect();
        tracks.extend((0..2).map(|k| TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
            id: format!("g{k}"),
            volume_db: -3.0,
            pan: 0.2,
            audible: true,
            invert: false,
            is_bus: true,
            bus: None,
            volume_auto: vec![],
            pan_auto: vec![],
            inserts: vec![fx(format!("geq{k}"), "eq")],
            regions: vec![],
        }));
        ArrangementSpec { tracks, master_db: -2.0, master_auto: vec![], master_inserts: vec![fx("ml".into(), "limiter")], click_db: 0.0, click_pan: 0.0, click_audible: false }
    }

    fn render(pool: bool, buf: usize, busy: bool) -> (Vec<f32>, Vec<f32>) {
        let mono: Vec<f32> = (0..SR as usize / 2).map(|i| ((i as f32) * 0.031).sin() * 0.5).collect();
        let samples = HashMap::from([
            ("m".to_string(), Arc::new(Sample::mem(vec![mono.clone()]))),
            ("s".to_string(), Arc::new(Sample::mem(vec![mono.clone(), mono.iter().map(|v| -v * 0.7).collect()]))),
        ]);
        let mut b = FxBuilder::new(SR);
        let mut pass = b.pass();
        let arr = Arrangement::build_fx(&spec(), &samples, SR, &mut pass);
        let mut p = Player::new(SR, buf);
        for (slot, u) in pass.finish() {
            p.install(slot, u);
        }
        if pool {
            p.set_pool(super::Pool::new(3, 1024, Duration::from_millis(8)));
            p.set_budget(Some(Duration::from_millis(8)));
        }
        p.restart(0);
        let ctl = Controls { click_on: false, loop_start: 0, loop_end: NONE, end: NONE, stopping: false };
        let total = SR as usize / 3;
        let (mut l, mut r) = (vec![0.0; total], vec![0.0; total]);
        let mut f = 0;
        while f < total {
            let n = buf.min(total - f);
            p.render(&arr, &TempoMap::new(120.0, 4, 4), ctl, f as u64, &mut l[f..f + n], &mut r[f..f + n]);
            f += n;
        }
        if busy {
            assert!(p.pool().unwrap().by_workers() > 0, "de werkthreads deden niets");
        }
        (l, r)
    }

    #[test]
    fn met_werkthreads_bit_voor_bit_als_een_thread() {
        let (sl, sr) = render(false, 384, false);
        assert!(sl.iter().any(|v| v.abs() > 0.01));
        let (pl, pr) = render(true, 384, true);
        assert_eq!(sl.iter().map(|v| v.to_bits()).collect::<Vec<_>>(), pl.iter().map(|v| v.to_bits()).collect::<Vec<_>>());
        assert_eq!(sr.iter().map(|v| v.to_bits()).collect::<Vec<_>>(), pr.iter().map(|v| v.to_bits()).collect::<Vec<_>>());
    }

    #[test]
    fn een_blok_groter_dan_de_pool_rekent_alleen() {
        let (sl, _) = render(false, 2000, false);
        let (pl, _) = render(true, 2000, false);
        assert_eq!(sl, pl);
    }
}
