//! Proef: een plug-in met een open venster rekent ook bij stilstand door (anders blijft het
//! voorluisteren in Splice Sounds eeuwig laden), en ziet het tempo van het project.
//!
//! cargo run --release -p ohmydaw-engine --example open_window [-- <naamdeel> [formaat]]

use std::collections::HashMap;
use std::time::{Duration, Instant};

use ohmydaw_engine::arrange::{Arrangement, ArrangementSpec, InstrumentSpec, TrackSpec};
use ohmydaw_engine::engine::Simulated;
use ohmydaw_engine::fx::{host_from_args, scan_plugins, FxBuilder, PluginRef};
use ohmydaw_engine::tempo::TempoMap;

fn main() {
    if let Some(code) = host_from_args() {
        std::process::exit(code);
    }
    let want = std::env::args().nth(1).unwrap_or_else(|| "surge xt".into()).to_lowercase();
    let format = std::env::args().nth(2).unwrap_or_else(|| "vst3".into());
    let (list, _) = scan_plugins(&[]);
    let p = list.iter().find(|p| p.format == format && p.name.to_lowercase() == want).expect("plug-in niet gevonden");
    let sr = 48000u32;
    let spec = ArrangementSpec {
        tracks: vec![TrackSpec {
            layer: None, out: None, notes: vec![], ccs: vec![],
            instrument: Some(InstrumentSpec::Plugin { plugin: PluginRef { format: p.format.clone(), path: p.path.clone(), id: p.id.clone(), state: None, ara: None }, auto: Default::default() }),
            sends: vec![], id: "a".into(), volume_db: 0.0, pan: 0.0, audible: true, invert: false, is_bus: false, bus: None,
            volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![],
        }],
        master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false,
    };
    let mut b = FxBuilder::new(sr);
    let mut pass = b.pass();
    let arr = Arrangement::build_fx(&spec, &HashMap::new(), sr, &mut pass);
    let units = pass.finish();
    assert!(b.errors.is_empty(), "laden: {:?}", b.errors);
    let (bridge, loaded) = b.plugin("inst:a").expect("geladen");
    let mut sim = Simulated::start(sr, arr, TempoMap::new(92.0, 4, 4), units, true);
    let mut rate = |what: &str, secs: f64| {
        let (mut l, mut r) = (vec![0f32; 512], vec![0f32; 512]);
        let (from, late) = (bridge.requests(), bridge.late.load(std::sync::atomic::Ordering::Relaxed));
        let t = Instant::now();
        let mut k = 0u32;
        while t.elapsed().as_secs_f64() < secs {
            sim.callback_idle(&mut l, &mut r);
            k += 1;
            let next = Duration::from_secs_f64(k as f64 * 512.0 / sr as f64);
            std::thread::sleep(next.saturating_sub(t.elapsed()));
        }
        let per = (bridge.requests() - from) as f64 / t.elapsed().as_secs_f64();
        let late = bridge.late.load(std::sync::atomic::Ordering::Relaxed) - late;
        println!("{what}: {per:.0} buffers per seconde, {late} te laat, transport {:?}", bridge.transport());
        per
    };
    let closed = rate("venster dicht", 1.0);
    bridge.open_editor(loaded.slot, "Proef").expect("venster");
    let open = rate("venster open", 3.0);
    let bpm = bridge.transport().map(|t| (t.bpm, t.playing));
    bridge.close_editor(loaded.slot);
    let after = rate("weer dicht", 1.0);
    let ok = closed == 0.0 && open > 80.0 && after < 5.0 && bpm == Some((92.0, false));
    println!("{}", if ok { "OK" } else { "FOUT" });
    std::process::exit(!ok as i32);
}
