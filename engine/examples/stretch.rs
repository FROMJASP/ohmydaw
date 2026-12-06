//! De meetlat voor elastische regions (docs/stretch.md): hoe snel het uitrekenen gaat en wat
//! afspelen daarna kost, zonder geluidskaart.
//!
//! cargo run --release -p ohmydaw-engine --example stretch [-- <sporen> <seconden>]
//!
//! 1. Eén stereo-region van een minuut, 0,9 keer het tempo en +2 halve tonen: hoeveel keer
//!    sneller dan realtime (stretchen plus resamplen), alleen stretchen en ritmisch.
//! 2. `prepare` voor alle sporen tegelijk (elk een elastische region van `<seconden>` op een eigen
//!    tempo), zoals de motor doet als het tempo verandert: hoe lang je wacht en hoeveel geheugen.
//! 3. Afspelen in buffers van 128 met en zonder elastische regions: de kosten per buffer
//!    (uitgerekend geluid speelt als gewone monsters, dus dat moet gelijk zijn).

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;

use ohmydaw_engine::arrange::{Arrangement, ArrangementSpec, Elastic, RegionSpec, Sample, TrackSpec};
use ohmydaw_engine::playback::{Controls, Player, NONE};
use ohmydaw_engine::stretch;
use ohmydaw_engine::tempo::TempoMap;

const SR: u32 = 48000;

/// Iets dat op muziek lijkt: een akkoord met boventonen en elke halve seconde een tik met ruis.
fn music(seconds: f64, seed: u32) -> Vec<Vec<f32>> {
    let n = (seconds * SR as f64) as usize;
    let mut x = seed.wrapping_mul(2654435761) | 1;
    let mut noise = move || {
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        (x as f32 / u32::MAX as f32) * 2.0 - 1.0
    };
    let (mut l, mut r) = (vec![0f32; n], vec![0f32; n]);
    for i in 0..n {
        let t = i as f32 / SR as f32;
        let mut v = 0.0;
        for (k, f) in [196.0f32, 246.9, 293.7].iter().enumerate() {
            v += (t * f * std::f32::consts::TAU).sin() * 0.12 + (t * f * 2.0 * std::f32::consts::TAU + k as f32).sin() * 0.04;
        }
        let beat = (t * 2.0).fract();
        let hit = (-beat * 60.0).exp() * noise() * 0.5;
        l[i] = v + hit;
        r[i] = v * 0.9 + hit * 0.8;
    }
    vec![l, r]
}

fn track(i: usize, elastic: Option<Elastic>, secs: f64) -> TrackSpec {
    TrackSpec { layer: None, out: None,
        notes: vec![],
        ccs: vec![],
        instrument: None,
        sends: vec![],
        id: format!("t{i}"),
        volume_db: -18.0,
        pan: 0.0,
        audible: true,
        invert: false,
        is_bus: false,
        bus: None,
        volume_auto: vec![],
        pan_auto: vec![],
        inserts: vec![],
        regions: vec![RegionSpec { take_id: format!("s{}", i % 8), start: 0.0, offset: 0.0, length: secs, fade_in: 0.01, fade_out: 0.01, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: None, elastic }],
    }
}

fn spec(tracks: Vec<TrackSpec>) -> ArrangementSpec {
    ArrangementSpec { tracks, master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false }
}

fn play_cost(arr: &Arrangement) -> (f64, f64) {
    let buf = 128;
    let mut player = Player::new(SR, buf);
    player.restart(0);
    let ctl = Controls { click_on: false, loop_start: 0, loop_end: NONE, end: NONE, stopping: false };
    let map = TempoMap::new(120.0, 4, 4);
    let (mut l, mut r) = (vec![0f32; buf], vec![0f32; buf]);
    let budget = buf as f64 / SR as f64;
    let n = SR as usize * 3 / buf;
    let mut times = vec![];
    for k in 0..n {
        l.fill(0.0);
        r.fill(0.0);
        let t = Instant::now();
        player.render(arr, &map, ctl, (k * buf) as u64, &mut l, &mut r);
        times.push(t.elapsed().as_secs_f64() / budget * 100.0);
    }
    times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    (times[n / 2], times[n * 99 / 100])
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let tracks: usize = args.get(1).and_then(|v| v.parse().ok()).unwrap_or(32);
    let secs: f64 = args.get(2).and_then(|v| v.parse().ok()).unwrap_or(30.0);

    // 1. Eén minuut stereo.
    let one = Arc::new(Sample::mem(music(66.0, 1)));
    let job = stretch::Job::of(
        &RegionSpec { take_id: "x".into(), start: 0.0, offset: 0.0, length: 60.0, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: None, elastic: Some(Elastic { warp: vec![(0.0, 0.0), (60.0 / 0.9, 60.0)], pitch: 2.0, ..Default::default() }) },
        SR as f64,
    )
    .unwrap();
    let t = Instant::now();
    let out = stretch::render(&one, &job, SR);
    let took = t.elapsed().as_secs_f64();
    println!("1 minuut stereo, 0,9 x tempo en +2: {:.2} s ({:.0} x realtime), {} monsters", took, (60.0 / 0.9) / took, out[0].len());
    let job = stretch::Job::of(
        &RegionSpec { take_id: "x".into(), start: 0.0, offset: 0.0, length: 60.0, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: None, elastic: Some(Elastic { warp: vec![(0.0, 0.0), (60.0 / 0.9, 60.0)], pitch: 0.0, ..Default::default() }) },
        SR as f64,
    )
    .unwrap();
    let t = Instant::now();
    stretch::render(&one, &job, SR);
    let took = t.elapsed().as_secs_f64();
    println!("1 minuut stereo, alleen stretch: {:.2} s ({:.0} x realtime)", took, (60.0 / 0.9) / took);
    let job = stretch::Job::of(
        &RegionSpec { take_id: "x".into(), start: 0.0, offset: 0.0, length: 60.0, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: None, elastic: Some(Elastic { warp: vec![(0.0, 0.0), (60.0 / 0.9, 60.0)], pitch: 0.0, mode: Some("rhythmic".into()) }) },
        SR as f64,
    )
    .unwrap();
    let t = Instant::now();
    stretch::render(&one, &job, SR);
    let took = t.elapsed().as_secs_f64();
    println!("1 minuut stereo, ritmisch: {:.3} s ({:.0} x realtime)", took, (60.0 / 0.9) / took);

    // 2. Alle sporen tegelijk, elk een eigen tempo (100 tot 140 bpm tegen 120).
    let samples: HashMap<String, Arc<Sample>> = (0..8).map(|k| (format!("s{k}"), Arc::new(Sample::mem(music(secs * 1.5 + 2.0, k as u32 + 2))))).collect();
    let elastic: Vec<TrackSpec> = (0..tracks)
        .map(|i| {
            let ratio = 120.0 / (100.0 + (i % 41) as f64);
            let len = secs / ratio;
            track(i, Some(Elastic { warp: vec![(0.0, 0.0), (len, secs)], pitch: if i % 3 == 0 { (i % 7) as f64 - 3.0 } else { 0.0 }, ..Default::default() }), secs)
        })
        .collect();
    let es = spec(elastic);
    let before = stretch::RENDERS.load(std::sync::atomic::Ordering::Relaxed);
    let t = Instant::now();
    let keep = stretch::prepare(&es, &samples, SR);
    let took = t.elapsed().as_secs_f64();
    let mb: f64 = keep.iter().map(|s| s.channels.iter().map(|c| c.len() * 4).sum::<usize>() as f64).sum::<f64>() / 1e6;
    println!(
        "{tracks} sporen van {secs} s elastisch: {:.2} s wachten op {} kernen, {:.0} MB",
        took,
        std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1),
        mb
    );
    let arr = Arrangement::build(&es, &samples, SR);
    let after = stretch::RENDERS.load(std::sync::atomic::Ordering::Relaxed);
    assert_eq!(after - before, keep.len() as u64, "build_fx rekende opnieuw in plaats van de cache te nemen");
    // Nog een keer (een fader verschuiven): niets opnieuw.
    let t = Instant::now();
    let again = stretch::prepare(&es, &samples, SR);
    println!("opnieuw (zelfde regions): {:.1} ms, {} keer gerekend", t.elapsed().as_secs_f64() * 1e3, stretch::RENDERS.load(std::sync::atomic::Ordering::Relaxed) - after);
    drop(again);

    // 3. Afspelen.
    let plain = Arrangement::build(&spec((0..tracks).map(|i| track(i, None, secs)).collect()), &samples, SR);
    let (pm, p99) = play_cost(&plain);
    let (em, e99) = play_cost(&arr);
    println!("afspelen, buffer 128: gewoon mediaan {pm:.1}% (99% {p99:.1}%), elastisch mediaan {em:.1}% (99% {e99:.1}%) van de beschikbare tijd");
    drop(keep);
}
