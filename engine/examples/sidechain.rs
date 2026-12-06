//! Sidechain door de hele motor: een spoor "bas" (toon) met een plug-in van anderen die zijn
//! sleutel neemt van spoor "kick" (ruis, fader dicht, pre fader), live zoals de motor speelt.
//! Vergelijkt met dezelfde plug-in zonder sleutel. Met STATE_IN=<bestand> begint de plug-in
//! met die toestand (bv. Surge XT Effects op de vocoder, zie plugins/examples/sidechain.rs).
//! Zonder plug-in-naam: de eigen compressor.
//!
//! cargo run --release -p ohmydaw-engine --example sidechain [-- <naamdeel>]

use std::collections::HashMap;
use std::sync::Arc;

use ohmydaw_engine::arrange::{Arrangement, ArrangementSpec, RegionSpec, Sample, TrackSpec};
use ohmydaw_engine::fx::{host_from_args, scan_plugins, FxBuilder, FxSpec, KeySpec, PluginRef};
use ohmydaw_engine::playback::{Controls, Player, NONE};
use ohmydaw_engine::tempo::TempoMap;

fn main() {
    if let Some(code) = host_from_args() {
        std::process::exit(code);
    }
    let want = std::env::args().nth(1);
    let sr = 48000u32;
    let secs = 3usize;
    let tone: Vec<f32> = (0..sr as usize * secs).map(|i| (i as f32 * 220.0 * 2.0 * std::f32::consts::PI / sr as f32).sin() * 0.3).collect();
    let mut seed = 7u32;
    let noise: Vec<f32> = (0..sr as usize * secs)
        .map(|_| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            ((seed >> 8) as f32 / (1 << 24) as f32 * 2.0 - 1.0) * 0.8
        })
        .collect();
    let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![tone]))), ("n".to_string(), Arc::new(Sample::mem(vec![noise])))]);
    let insert = |key: bool| -> FxSpec {
        let k = key.then(|| KeySpec { from: "kick".into(), pre: true });
        match &want {
            Some(w) => {
                let (list, _) = scan_plugins(&[]);
                let p = list.iter().find(|p| p.name.to_lowercase().contains(&w.to_lowercase()) && std::env::var("FORMAT").map(|f| f == p.format).unwrap_or(true)).expect("plug-in niet gevonden");
                let state = std::env::var("STATE_IN").ok().and_then(|f| std::fs::read(f).ok()).map(|b| ohmydaw_plugins::proto::b64::encode(&b));
                FxSpec { id: "p".into(), kind: "plugin".into(), bypass: false, params: HashMap::new(), auto: HashMap::new(), plugin: Some(PluginRef { format: p.format.clone(), path: p.path.clone(), id: p.id.clone(), state, ara: None }), key: k , profile: None }
            }
            None => FxSpec { id: "c".into(), kind: "comp".into(), bypass: false, params: HashMap::from([("threshold".into(), -30.0), ("ratio".into(), 12.0)]), auto: HashMap::new(), plugin: None, key: k , profile: None },
        }
    };
    let track = |id: &str, db: f64, inserts: Vec<FxSpec>, take: &str| TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
        id: id.into(), volume_db: db, pan: 0.0, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts,
        regions: vec![RegionSpec { take_id: take.into(), start: 0.0, offset: 0.0, length: secs as f64, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: true, rate: None, elastic: None }],
    };
    let run = |key: bool| -> f64 {
        let spec = ArrangementSpec {
            tracks: vec![track("bas", 0.0, vec![insert(key)], "t"), track("kick", -100.0, vec![], "n")],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false,
        };
        let mut b = FxBuilder::new(sr);
        let mut pass = b.pass();
        let arr = Arrangement::build_fx(&spec, &samples, sr, &mut pass);
        let mut player = Player::new(sr, 256);
        for (slot, unit) in pass.finish() {
            player.install(slot, unit);
        }
        if !b.errors.is_empty() {
            println!("fouten: {:?}", b.errors);
        }
        // De plug-in laadt in de host; even wachten tot hij klaar is.
        std::thread::sleep(std::time::Duration::from_millis(800));
        player.restart(0);
        let ctl = Controls { click_on: false, loop_start: 0, loop_end: NONE, end: NONE, stopping: false };
        let map = TempoMap::new(120.0, 4, 4);
        let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
        let mut energy = 0.0f64;
        for k in 0..sr as usize * secs / 256 {
            l.fill(0.0);
            r.fill(0.0);
            player.render(&arr, &map, ctl, (k * 256) as u64, &mut l, &mut r);
            if k > 100 {
                energy += l.iter().chain(r.iter()).map(|v| (*v as f64).powi(2)).sum::<f64>();
            }
        }
        energy
    };
    let (zonder, met, weer) = (run(false), run(true), run(false));
    println!("energie zonder sleutel {zonder:.4}, met sleutel {met:.4} ({:+.2} dB), weer zonder {weer:.4}", 10.0 * (met / zonder.max(1e-12)).log10());
}
