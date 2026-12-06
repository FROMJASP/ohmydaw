//! De meetlat voor zware sessies (docs/zware-sessies.md, stap 0), zonder geluidskaart.
//!
//! 1. Opnemen: 128 ingangen door dezelfde schrijver als de motor (per kanaal een
//!    bestand), zo snel als het kan. Zegt hoeveel keer sneller dan realtime.
//! 2. Knippen: van elke ingang een take uit de opname, zoals na het stoppen.
//! 3. Afspelen: 150 sporen met EQ en compressor en 16 groepen, offline in buffers
//!    van 128. Zegt hoeveel procent van één kern dat kost en de zwaarste buffer.
//!
//! cargo run --release -p ohmydaw-engine --example orchestra [-- <seconden opnemen> <sporen>]
//!
//! `ELASTIC=1`: alle sporen elastisch (docs/stretch.md), elk op een eigen tempo en een derde
//! getransponeerd; zegt hoe lang het uitrekenen vooraf duurt. Afspelen kost daarna hetzelfde.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;

use ohmydaw_engine::arrange::{Arrangement, ArrangementSpec, Elastic, RegionSpec, Sample, TrackSpec};
use ohmydaw_engine::engine::{extract, OfflineRecorder};
use ohmydaw_engine::fx::{FxBuilder, FxSpec};
use ohmydaw_engine::playback::{Controls, Player, NONE};
use ohmydaw_engine::tempo::TempoMap;

const SR: u32 = 48000;

fn noise(seed: u64) -> impl FnMut() -> f32 {
    let mut x = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
    move || {
        x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        ((x >> 40) as f32 / (1u64 << 24) as f32 - 0.5) * 0.4
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let secs: usize = args.get(1).and_then(|v| v.parse().ok()).unwrap_or(60);
    let n_tracks: usize = args.get(2).and_then(|v| v.parse().ok()).unwrap_or(150);
    let inputs = 128usize;

    // ---------------------------------------------------------------- 1. opnemen
    let dir = std::env::temp_dir().join(format!("ohmydaw-orchestra-{}", std::process::id())).join("take-1");
    let _ = std::fs::remove_dir_all(dir.parent().unwrap());
    let rec = OfflineRecorder::start(dir.clone(), (0..inputs as u16).collect(), inputs, SR).unwrap();
    let block = 256usize;
    let mut buf = vec![0f32; block * inputs];
    let mut gen = noise(1);
    let frames = secs * SR as usize;
    let t = Instant::now();
    let mut gen_time = 0f64;
    for _ in 0..frames / block {
        let g = Instant::now();
        for v in buf.iter_mut() {
            *v = gen();
        }
        gen_time += g.elapsed().as_secs_f64();
        rec.write(&buf);
    }
    let got = rec.finish().unwrap();
    let write = t.elapsed().as_secs_f64() - gen_time;
    let bytes = got as f64 * inputs as f64 * 4.0;
    println!("Opnemen: {inputs} ingangen x {secs} s ({:.1} GB) in {:.2} s: {:.0}x realtime, {:.0} MB/s", bytes / 1e9, write, secs as f64 / write, bytes / 1e6 / write);

    // ---------------------------------------------------------------- 2. knippen
    let t = Instant::now();
    let mut total = 0usize;
    for k in 0..inputs {
        let take = extract(&dir, &[k], 0, got as i64).unwrap();
        total += take[0].len();
    }
    let cut = t.elapsed().as_secs_f64();
    println!("Knippen: {inputs} takes van {secs} s in {cut:.2} s ({:.0} ms per take, {} monsters)", cut * 1000.0 / inputs as f64, total);

    // ---------------------------------------------------------------- 4. van schijf afspelen
    // De 128 opgenomen kanalen als takes op schijf, in echte tijd afgespeeld met een
    // leesthread ernaast, zoals in de motor. Telt missers en het geheugen.
    disk_playback(&dir, inputs, got as usize);
    let _ = std::fs::remove_dir_all(dir.parent().unwrap());

    // ---------------------------------------------------------------- 3. afspelen
    // Eén gedeelde take van 20 s in het geheugen (zoals nu: alles in RAM), elk spoor zijn eigen region.
    let len = 20usize;
    let mut g = noise(2);
    let sample: Vec<f32> = (0..SR as usize * len).map(|_| g()).collect();
    let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![sample])))]);
    let fx = |id: String, kind: &str, params: &[(&str, f64)]| FxSpec {
        id,
        kind: kind.into(),
        bypass: false,
        params: params.iter().map(|(k, v)| (k.to_string(), *v)).collect(),
        auto: HashMap::new(),
        plugin: None,
        key: None,
        profile: None,
    };
    let groups = 16usize;
    // ELASTIC=1: elk spoor een eigen tempo (0,8 tot 1,2 keer) en een derde getransponeerd.
    let elastic = |i: usize, secs: f64| {
        std::env::var_os("ELASTIC").map(|_| {
            let ratio = 0.8 + (i % 21) as f64 * 0.02;
            let o = (i % 7) as f64 * 0.1;
            Elastic { warp: vec![(0.0, o), ((secs - o) / ratio, secs)], pitch: if i % 3 == 0 { (i % 5) as f64 - 2.0 } else { 0.0 }, ..Default::default() }
        })
    };
    let mut tracks: Vec<TrackSpec> = (0..n_tracks)
        .map(|i| TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
            id: format!("s{i}"),
            volume_db: -12.0,
            pan: (i as f64 / n_tracks as f64) * 2.0 - 1.0,
            audible: true,
            invert: false,
            is_bus: false,
            bus: Some(format!("g{}", i % groups)),
            volume_auto: vec![],
            pan_auto: vec![],
            inserts: vec![fx(format!("eq{i}"), "eq", &[("low", 2.0), ("high", -1.5)]), fx(format!("c{i}"), "comp", &[])],
            regions: vec![RegionSpec { take_id: "t".into(), start: 0.0, offset: (i % 7) as f64 * 0.1, length: len as f64 - 1.0, fade_in: 0.01, fade_out: 0.01, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: None, elastic: elastic(i, len as f64 - 1.0) }],
        })
        .collect();
    tracks.extend((0..groups).map(|k| TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
        id: format!("g{k}"),
        volume_db: 0.0,
        pan: 0.0,
        audible: true,
        invert: false,
        is_bus: true,
        bus: None,
        volume_auto: vec![],
        pan_auto: vec![],
        inserts: vec![fx(format!("geq{k}"), "eq", &[("mid", 1.0)])],
        regions: vec![],
    }));
    let spec = ArrangementSpec {
        tracks,
        master_db: -6.0,
        master_auto: vec![],
        master_inserts: vec![fx("ml".into(), "limiter", &[])],
        click_db: 0.0,
        click_pan: 0.0,
        click_audible: false,
    };
    let mut b = FxBuilder::new(SR);
    b.realtime = false;
    let t = Instant::now();
    let _keep = ohmydaw_engine::stretch::prepare(&spec, &samples, SR);
    if !_keep.is_empty() {
        println!("Elastisch: {} regions vooraf uitgerekend in {:.2} s", _keep.len(), t.elapsed().as_secs_f64());
    }
    let mut pass = b.pass();
    let arr = Arrangement::build_fx(&spec, &samples, SR, &mut pass);
    let buffer = 128usize;
    let units = pass.finish();
    // SIM=ahead of SIM=sync (stap 7): in echte tijd met een nagebootste kaart (BUF, standaard
    // 128; Low Latency 32), vooruit rekenen of in de callback.
    if let Ok(mode) = std::env::var("SIM") {
        let buf: usize = std::env::var("BUF").ok().and_then(|v| v.parse().ok()).unwrap_or(128);
        let mut b2 = FxBuilder::new(SR);
        let mut pass2 = b2.pass();
        let arr2 = Arrangement::build_fx(&spec, &samples, SR, &mut pass2);
        let mut sim = ohmydaw_engine::engine::Simulated::start(SR, arr2, TempoMap::new(120.0, 4, 4), pass2.finish(), mode == "ahead");
        // In de app draait de rekenthread al lang voor Play: eerst zijn werkthreads (en de
        // workgroup, ~20 ms) laten opstarten, anders telt dat mee als een late start.
        std::thread::sleep(std::time::Duration::from_millis(100));
        let rep = sim.run(buf, 10.0, |_, _| {});
        println!("Afspelen in echte tijd, {n_tracks} sporen, {groups} groepen, buffer {buf}: {rep}");
        drop(sim);
    }
    // POOL=<n>: de meting hieronder met n werkthreads (stap 5) en blokken van BLOCK (standaard 384).
    let buffer: usize = std::env::var("BLOCK").ok().and_then(|v| v.parse().ok()).unwrap_or(buffer);
    let mut pl = Player::new(SR, buffer);
    for (slot, u) in units {
        pl.install(slot, u);
    }
    if let Some(w) = std::env::var("POOL").ok().and_then(|v| v.parse::<usize>().ok()) {
        let period = std::time::Duration::from_secs_f64(buffer as f64 / SR as f64);
        ohmydaw_engine::rt::promote(period, period / 2);
        let pool = ohmydaw_engine::pool::Pool::new(w, buffer.max(1024), period);
        println!("pool: {} werkthreads, realtime {}, workgroup {}", pool.workers(), pool.realtime, pool.in_group());
        pl.set_pool(pool);
        pl.set_budget(Some(period));
    }
    pl.restart(0);
    let ctl = Controls { click_on: false, loop_start: 0, loop_end: NONE, end: NONE, stopping: false };
    let map = TempoMap::new(120.0, 4, 4);
    let play = 10usize;
    let n = SR as usize * play;
    let (mut l, mut r) = (vec![0f32; buffer], vec![0f32; buffer]);
    let mut times = Vec::with_capacity(n / buffer);
    let t = Instant::now();
    for f in (0..n).step_by(buffer) {
        let b0 = Instant::now();
        pl.render(&arr, &map, ctl, f as u64, &mut l, &mut r);
        times.push(b0.elapsed().as_secs_f64());
    }
    let used = t.elapsed().as_secs_f64() / play as f64 * 100.0;
    let budget = buffer as f64 / SR as f64;
    times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let pct = |q: f64| times[((times.len() - 1) as f64 * q) as usize] / budget * 100.0;
    println!(
        "Afspelen: {n_tracks} sporen met EQ en compressor, {groups} groepen, buffer {buffer}: {used:.0}% van één kern; buffer mediaan {:.0}%, 99% {:.0}%, zwaarste {:.0}% van de beschikbare tijd",
        pct(0.5),
        pct(0.99),
        pct(1.0)
    );
    // Geheugen zoals nu (elke take helemaal als 32-bit float in RAM).
    let per_hour = SR as f64 * 3600.0 * 4.0 / 1e9;
    println!("Geheugen nu: {:.2} GB per mic per uur; 128 mics x 2 uur = {:.0} GB", per_hour, per_hour * 128.0 * 2.0);
}

fn disk_playback(dir: &std::path::Path, inputs: usize, frames: usize) {
    use ohmydaw_engine::disk::{DiskSource, Prefetcher, LOADED_BYTES, MISSES};
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    let mut samples = HashMap::new();
    for k in 0..inputs {
        let p = dir.join(format!("in{:03}.wav", k + 1));
        // MEM=1: ter vergelijking alles in het geheugen (zoals vóór stap 3).
        let s = if std::env::var("MEM").is_ok() {
            Sample::mem(vec![ohmydaw_engine::recfile::read_range(&p, 0, frames as i64).unwrap()])
        } else {
            Sample::from_disk(DiskSource::open(&p, SR).unwrap())
        };
        samples.insert(format!("in{k}"), Arc::new(s));
    }
    let secs = frames as f64 / SR as f64;
    let tracks = (0..inputs)
        .map(|k| TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
            id: format!("t{k}"),
            volume_db: -18.0,
            pan: 0.0,
            audible: true,
            invert: false,
            is_bus: false,
            bus: None,
            volume_auto: vec![],
            pan_auto: vec![],
            inserts: vec![],
            regions: vec![RegionSpec { take_id: format!("in{k}"), start: 0.0, offset: 0.0, length: secs, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: None, elastic: None }],
        })
        .collect();
    let spec = ArrangementSpec { tracks, master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false };
    let mut b = FxBuilder::new(SR);
    let mut pass = b.pass();
    let arr = Arc::new(Arrangement::build_fx(&spec, &samples, SR, &mut pass));
    let pos = Arc::new(AtomicU64::new(0));
    let stop = Arc::new(AtomicBool::new(false));
    let ahead = (ohmydaw_engine::disk::AHEAD_SECONDS * SR as f64) as i64;
    let mut pre = Prefetcher::default();
    // Zoals bij Play: de eerste seconde vooraf.
    let t0 = Instant::now();
    pre.step(&arr, &[(0, SR as i64 + ohmydaw_engine::disk::BLOCK as i64)], usize::MAX, false);
    let start_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let reader = {
        let (arr, pos, stop) = (arr.clone(), pos.clone(), stop.clone());
        std::thread::spawn(move || {
            while !stop.load(Ordering::Acquire) {
                let at = pos.load(Ordering::Acquire) as i64;
                if !pre.step(&arr, &[(at - ohmydaw_engine::disk::BLOCK as i64, at + ahead)], 64, true) {
                    std::thread::sleep(std::time::Duration::from_millis(15));
                }
            }
        })
    };
    let mut pl = Player::new(SR, 128);
    pl.restart(0);
    let ctl = Controls { click_on: false, loop_start: 0, loop_end: NONE, end: NONE, stopping: false };
    let map = TempoMap::new(120.0, 4, 4);
    let play = (secs as usize).min(20);
    let n = SR as usize * play;
    let (mut l, mut r) = (vec![0f32; 128], vec![0f32; 128]);
    let misses0 = MISSES.load(Ordering::Relaxed);
    let mut peak_mb = 0f64;
    let mut worst = 0f64;
    let mut busy = 0f64;
    let mut each = Vec::with_capacity(n / 128);
    let begin = Instant::now();
    for f in (0..n).step_by(128) {
        // In echte tijd: wachten tot deze buffer aan de beurt is.
        let due = f as f64 / SR as f64;
        let now = begin.elapsed().as_secs_f64();
        if due > now {
            std::thread::sleep(std::time::Duration::from_secs_f64(due - now));
        }
        pos.store(f as u64, Ordering::Release);
        let b0 = Instant::now();
        pl.render(&arr, &map, ctl, f as u64, &mut l, &mut r);
        let e = b0.elapsed().as_secs_f64();
        busy += e;
        worst = worst.max(e);
        each.push((e, f / 128));
        peak_mb = peak_mb.max(LOADED_BYTES.load(Ordering::Relaxed) as f64 / 1e6);
    }
    stop.store(true, Ordering::Release);
    reader.join().unwrap();
    let misses = MISSES.load(Ordering::Relaxed) - misses0;
    let budget = 128.0 / SR as f64;
    each.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
    let p99 = each[each.len() / 100].0 / budget * 100.0;
    let slow: Vec<String> = each.iter().take(5).map(|(e, i)| format!("#{i} {:.0}%", e / budget * 100.0)).collect();
    println!("Van schijf: 99% van de buffers onder {p99:.0}%; zwaarste: {}", slow.join(", "));
    println!(
        "Van schijf: {inputs} sporen x {secs:.0} s, {play} s in echte tijd: start {start_ms:.0} ms, {misses} missers, geheugen hoogstens {peak_mb:.0} MB ({:.1} MB per spoor, alles in RAM zou {:.0} MB zijn), {:.0}% van één kern, zwaarste buffer {:.0}%",
        peak_mb / inputs as f64,
        frames as f64 * 4.0 * inputs as f64 / 1e6,
        busy / play as f64 * 100.0,
        worst / budget * 100.0
    );
}
