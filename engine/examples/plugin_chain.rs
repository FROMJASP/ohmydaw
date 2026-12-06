//! Rooktest: een spoor met een eigen EQ, een plug-in van anderen (de eerste
//! effect-plug-in op deze computer) en een eigen galm, live zoals de motor
//! speelt (buffers van 256, met wachtgrens), en de master. Zegt hoe lang een
//! buffer duurde en of er iets uitkomt.
//!
//! cargo run --release -p ohmydaw-engine --example plugin_chain [-- <naamdeel>]

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use ohmydaw_engine::arrange::{Arrangement, ArrangementSpec, RegionSpec, Sample, TrackSpec};
use ohmydaw_engine::fx::{host_from_args, scan_plugins, FxBuilder, FxSpec, PluginRef};
use ohmydaw_engine::playback::{Controls, Player, NONE};
use ohmydaw_engine::tempo::TempoMap;

fn main() {
    if let Some(code) = host_from_args() {
        std::process::exit(code);
    }
    let (list, _) = scan_plugins(&[]);
    let want = std::env::args().nth(1);
    let p = list
        .iter()
        .find(|p| match &want {
            Some(w) => p.name.to_lowercase().contains(&w.to_lowercase()),
            None => p.features.iter().any(|f| f == "audio-effect"),
        })
        .expect("geen effect-plug-in gevonden");
    println!("plug-in: {} ({})", p.name, p.vendor);
    let sr = 48000u32;
    let tone: Vec<f32> = (0..sr as usize * 4).map(|i| (i as f32 * 220.0 * 2.0 * std::f32::consts::PI / sr as f32).sin() * 0.3).collect();
    let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![tone])))]);
    let fx = |id: &str, kind: &str| FxSpec { id: id.into(), kind: kind.into(), bypass: false, params: HashMap::new(), auto: HashMap::new(), plugin: None, key: None , profile: None };
    let mut plug = fx("p", "plugin");
    plug.plugin = Some(PluginRef { format: p.format.clone(), path: p.path.clone(), id: p.id.clone(), state: None, ara: None });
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
            inserts: vec![fx("e", "eq"), plug, fx("r", "reverb")],
            regions: vec![RegionSpec { take_id: "t".into(), start: 0.0, offset: 0.0, length: 4.0, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: None, elastic: None }],
        }],
        master_db: 0.0,
        master_auto: vec![],
        master_inserts: vec![fx("l", "limiter")],
        click_db: 0.0,
        click_pan: 0.0,
        click_audible: false,
    };
    let mut b = FxBuilder::new(sr);
    let t = Instant::now();
    let mut pass = b.pass();
    let arr = Arrangement::build_fx(&spec, &samples, sr, &mut pass);
    let mut player = Player::new(sr, 256);
    for (slot, unit) in pass.finish() {
        player.install(slot, unit);
    }
    println!("klaar om te spelen in {:?}, fouten: {:?}", t.elapsed(), b.errors);
    player.restart(0);
    let ctl = Controls { click_on: false, loop_start: 0, loop_end: NONE, end: NONE, stopping: false };
    let map = TempoMap::new(120.0, 4, 4);
    let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
    let mut worst = Duration::ZERO;
    let mut energy = 0.0f64;
    let n = sr as usize * 4 / 256;
    for k in 0..n {
        l.fill(0.0);
        r.fill(0.0);
        let t = Instant::now();
        player.render(&arr, &map, ctl, (k * 256) as u64, &mut l, &mut r);
        worst = worst.max(t.elapsed());
        energy += l.iter().chain(r.iter()).map(|v| (*v as f64).powi(2)).sum::<f64>();
    }
    let st = b.plugin("p").and_then(|(br, ld)| br.get_state(ld.slot));
    println!("{n} buffers van 256: zwaarste {:?} (een buffer duurt 5,3 ms), energie {:.1}, toestand {} tekens", worst, energy, st.map(|s| s.len()).unwrap_or(0));
}
