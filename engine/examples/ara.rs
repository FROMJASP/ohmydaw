//! ARA door de motor (docs/ara.md stap 3): een spoor met de ARATestPlugIn als eerste insert en zijn regions als
//! ARA-model. De motor schrijft de take (in het geheugen) als wav voor het hostproces, geeft per buffer het transport,
//! en de plug-in maakt het geluid van de regions. Twee wegen, allebei tegen de bron gehouden: de export (BounceJob,
//! eigen host) en afspelen (FxBuilder en Player), en daarna een verplaatste region (het model wordt bijgewerkt).
//!
//! cargo run --release -p ohmydaw-engine --example ara [-- <pad naar ARATestPlugIn.clap>]

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use ohmydaw_engine::arrange::{Arrangement, ArrangementSpec, Sample, TrackSpec};
use ohmydaw_engine::fx::{host_from_args, FxBuilder, FxSpec, PluginRef};
use ohmydaw_engine::playback::{Controls, Player, NONE};
use ohmydaw_engine::tempo::TempoMap;
use ohmydaw_plugins::ara::{Model, RegionSpec, SourceSpec};
use ohmydaw_plugins::proto::AraLoad;

const SR: u32 = 48000;

fn l(i: usize) -> f32 {
    (i as f32 * 0.009).sin() * 0.5
}
fn r(i: usize) -> f32 {
    ((i * 37 % 1013) as f32 / 1013.0 - 0.5) * 0.3
}

fn expected(m: &Model, frame: usize, ch: usize) -> f32 {
    m.regions
        .iter()
        .filter_map(|x| {
            let s = (x.start * SR as f64).round() as i64;
            let e = ((x.start + x.duration) * SR as f64).round() as i64;
            ((frame as i64) >= s && (frame as i64) < e).then(|| {
                let p = (frame as i64 - s + (x.offset * SR as f64).round() as i64) as usize;
                if ch == 0 { l(p) } else { r(p) }
            })
        })
        .sum()
}

fn spec(path: &str, model: &Model) -> ArrangementSpec {
    let plug = FxSpec {
        id: "ara1".into(),
        kind: "plugin".into(),
        bypass: false,
        params: HashMap::new(),
        auto: HashMap::new(),
        plugin: Some(PluginRef { format: "clap".into(), path: path.into(), id: "org.ara-audio.examples.testplugin.clap".into(), state: None, ara: Some(AraLoad { model: model.clone(), archive: None }) }),
        key: None,
        profile: None,
    };
    let track = TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "v".into(), volume_db: 0.0, pan: 0.0, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![plug], regions: vec![] };
    ArrangementSpec { tracks: vec![track], master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false }
}

fn compare(name: &str, ll: &[f32], rr: &[f32], m: &Model) -> bool {
    let (mut worst, mut energy) = (0f32, 0f64);
    for i in 0..ll.len() {
        for (ch, v) in [(0, ll[i]), (1, rr[i])] {
            let e = expected(m, i, ch);
            energy += (e as f64).powi(2);
            worst = worst.max((v - e).abs());
        }
    }
    let ok = worst < 1e-5 && energy > 1.0;
    println!("{} {name}: grootste afwijking {worst:.2e}, signaal {energy:.0}", if ok { "OK  " } else { "FOUT" });
    ok
}

fn main() {
    if let Some(code) = host_from_args() {
        std::process::exit(code);
    }
    let path = std::env::args().nth(1).map(PathBuf::from).unwrap_or_else(|| {
        let t = std::env::var("CARGO_TARGET_DIR").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("target"));
        t.join("ara/ARA_SDK/build/bin/Release/ARATestPlugIn.clap")
    });
    if !path.exists() {
        println!("overgeslagen: {} bestaat niet (sh plugins/ci/ara-testplugin.sh)", path.display());
        return;
    }
    let path = path.to_string_lossy().into_owned();
    let n = SR as usize * 3;
    let take: Vec<Vec<f32>> = vec![(0..n).map(l).collect(), (0..n).map(r).collect()];
    // Een eigen id per run: de motor schrijft de take één keer als wav en hergebruikt dat bestand daarna.
    let id = format!("ara-proef-{}", std::process::id());
    let samples = HashMap::from([(id.clone(), Arc::new(Sample::mem(take)))]);
    let mut model = Model {
        name: "Vocal".into(),
        sources: vec![SourceSpec { id: id.clone(), name: "Take".into(), path: PathBuf::new() }],
        regions: vec![
            RegionSpec { id: "a".into(), source: id.clone(), name: "a".into(), start: 0.25, duration: 1.0, offset: 0.5 },
            RegionSpec { id: "b".into(), source: id.clone(), name: "b".into(), start: 1.5, duration: 0.5, offset: 2.0 },
        ],
        tempo: vec![(0.0, 0.0), (0.5, 1.0)],
        signatures: vec![(4, 4, 0.0)],
    };
    let mut fails = 0;

    // 1. Export via de motor.
    let s = spec(&path, &model);
    let out = ohmydaw_engine::engine::BounceJob::new(s, samples.clone(), SR, TempoMap::new(120.0, 4, 4), 0, n as u64, false).run();
    if !compare("export (BounceJob)", &out[..n], &out[n..2 * n], &model) {
        fails += 1;
    }

    // 2. Afspelen, en na een verplaatste region opnieuw (zelfde plug-in, het model wordt bijgewerkt).
    let mut b = FxBuilder::new(SR);
    b.realtime = false;
    let map = TempoMap::new(120.0, 4, 4);
    let ctl = Controls { click_on: false, loop_start: 0, loop_end: NONE, end: NONE, stopping: false };
    let mut pl = Player::new(SR, 256);
    for round in 0..2 {
        if round == 1 {
            model.regions[0].start = 0.5;
            model.regions[1].offset = 1.0;
        }
        let s = spec(&path, &model);
        let s = ohmydaw_engine::ara::with_paths(&s, &samples, SR);
        let mut pass = b.pass();
        let arr = Arrangement::build_fx(&s, &samples, SR, &mut pass);
        for (slot, u) in pass.finish() {
            pl.install(slot, u);
        }
        pl.restart(0);
        let (mut ll, mut rr) = (vec![0f32; n], vec![0f32; n]);
        for f in (0..n).step_by(256) {
            let e = (f + 256).min(n);
            pl.render(&arr, &map, ctl, f as u64, &mut ll[f..e], &mut rr[f..e]);
        }
        if !compare(if round == 0 { "afspelen" } else { "afspelen na verplaatsen" }, &ll, &rr, &model) {
            fails += 1;
        }
    }
    if fails > 0 {
        println!("\n{fails} FOUT");
        std::process::exit(1);
    }
    println!("\nalles OK");
}
