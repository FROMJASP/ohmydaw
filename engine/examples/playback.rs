//! Proefrit van het afspelen, zonder geluid (master op stil, klik uit): een
//! take laden, een arrangement zetten, een lus spelen en een bereik tot het eind.
//!
//! cargo run -p ohmydaw-engine --example playback

use ohmydaw_engine::arrange::{ArrangementSpec, RegionSpec, TrackSpec};
use ohmydaw_engine::{Engine, EngineConfig};
use std::time::{Duration, Instant};

fn main() {
    let e = Engine::start(EngineConfig { buffer_frames: Some(128), ..Default::default() }).expect("start");
    let sr = e.info().sample_rate;
    e.set_click(false);
    // Twee seconden ruis-vrije sinus, stereo.
    let n = sr as usize * 2;
    let sine: Vec<f32> = (0..n).map(|i| (i as f32 * 440.0 * std::f32::consts::TAU / sr as f32).sin() * 0.5).collect();
    e.load_sample("t".into(), vec![sine.clone(), sine]).unwrap();
    assert_eq!(e.missing_samples(&["t".into(), "x".into()]), vec!["x".to_string()]);
    let spec = ArrangementSpec {
        tracks: vec![TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
            id: "a".into(),
            volume_db: 0.0,
            pan: 0.0,
            audible: true,
            invert: false,
            is_bus: false,
            bus: None,
            volume_auto: vec![],
            pan_auto: vec![],
            inserts: vec![],
            regions: vec![RegionSpec { take_id: "t".into(), start: 0.5, offset: 0.0, length: 2.0, fade_in: 0.1, fade_out: 0.1, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: None, elastic: None }],
        }],
        master_db: -100.0, master_auto: vec![], master_inserts: vec![], // stil
        click_db: 0.0,
        click_pan: 0.0,
        click_audible: false,
    };
    e.set_arrangement(&spec);

    // Een lus van 0,25 s: in 1,1 s hoort hij 4 keer rond te gaan.
    let (a, b) = (sr as u64, sr as u64 + sr as u64 / 4);
    e.play_range(a, None, Some((a, b)), 0);
    std::thread::sleep(Duration::from_millis(1100));
    let s = e.status();
    println!("lus: speelt {}, rondes {}, positie {} (tussen {a} en {b}), uitvallers {}", s.playing, s.laps, s.frame, s.dropouts);
    assert!(s.playing && (3..=5).contains(&s.laps) && s.frame >= a && s.frame < b);

    // Tijdens het spelen het arrangement vervangen (fader), meerdere keren.
    for i in 0..50 {
        let mut sp = spec.clone();
        sp.tracks[0].volume_db = -(i as f64);
        e.set_arrangement(&sp);
    }

    // Een bereik van 0,3 s: moet daarna vanzelf stoppen.
    let t = Instant::now();
    e.play_range(0, Some(sr as u64 * 3 / 10), None, 0);
    while e.status().playing && t.elapsed() < Duration::from_secs(2) {
        std::thread::sleep(Duration::from_millis(5));
    }
    let s = e.status();
    println!("bereik: gestopt na {:.0} ms op monster {} (verwacht {})", t.elapsed().as_secs_f64() * 1000.0, s.frame, sr as u64 * 3 / 10);
    assert!(!s.playing && s.frame == sr as u64 * 3 / 10);

    // Stoppen met uitfade.
    e.play_range(0, None, None, 0);
    std::thread::sleep(Duration::from_millis(200));
    let t = Instant::now();
    e.stop();
    println!("stop: {:.1} ms, speelt nog: {}", t.elapsed().as_secs_f64() * 1000.0, e.status().playing);
    assert!(!e.status().playing);
    println!("uitvallers totaal: {}", e.status().dropouts);
}
