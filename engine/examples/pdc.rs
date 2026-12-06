//! Proef voor de latentiecompensatie (PDC): tikken op een spoor zonder effecten
//! en dezelfde tikken op een spoor met een plug-in die vertraging opgeeft (in
//! een groep, met nog een op de master). Zegt waar de tikken uitkomen; met
//! compensatie zijn die plekken gelijk.
//!
//! cargo run --release -p ohmydaw-engine --example pdc [-- <naamdeel van een plug-in met vertraging>]

use std::collections::HashMap;
use std::sync::Arc;

use ohmydaw_engine::arrange::{Arrangement, ArrangementSpec, RegionSpec, Sample, SendSpec, TrackSpec};
use ohmydaw_engine::fx::{host_from_args, scan_plugins, FxBuilder, FxSpec, PluginRef};
use ohmydaw_engine::playback::{Controls, Player, NONE};
use ohmydaw_engine::tempo::TempoMap;

fn main() {
    if let Some(code) = host_from_args() {
        std::process::exit(code);
    }
    let want = std::env::args().nth(1).unwrap_or("AUDynamicsProcessor".into());
    let (list, _) = scan_plugins(&[]);
    let p = list.iter().find(|p| p.name.contains(&want)).expect("plug-in niet gevonden");
    let sr = 48000u32;
    // Een tik elke halve seconde.
    let mut clicks = vec![0f32; sr as usize * 3];
    for k in 0..6 {
        clicks[k * sr as usize / 2 + 1000] = 0.5;
    }
    let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![clicks])))]);
    let plug = |id: &str| FxSpec {
        id: id.into(),
        kind: "plugin".into(),
        bypass: false,
        params: HashMap::new(),
        auto: HashMap::new(),
        plugin: Some(PluginRef { format: p.format.clone(), path: p.path.clone(), id: p.id.clone(), state: None, ara: None }),
        key: None,
        profile: None,
    };
    let track = |id: &str, audible: bool, inserts: Vec<FxSpec>, bus: Option<&str>| TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
        id: id.into(),
        volume_db: 0.0,
        pan: 0.0,
        audible,
        invert: false,
        is_bus: false,
        bus: bus.map(String::from),
        volume_auto: vec![],
        pan_auto: vec![],
        inserts,
        regions: vec![RegionSpec { take_id: "t".into(), start: 0.0, offset: 0.0, length: 3.0, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: true, rate: None, elastic: None }],
    };
    let group = TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "g".into(), volume_db: 0.0, pan: 0.0, audible: true, invert: false, is_bus: true, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![plug("pg")], regions: vec![] };
    let render = |solo: &str, master: bool| -> Vec<usize> {
        let spec = ArrangementSpec {
            tracks: {
                // Sends (docs/sends.md): "c" stuurt pre fader naar aux "x" met een plug-in, met de
                // fader dicht ("c") of open ("d": ook direct, dus twee wegen die gelijk moeten aankomen).
                let mut c = track("c", solo == "c" || solo == "d", vec![], None);
                if solo == "c" {
                    c.volume_db = -100.0;
                }
                c.sends = vec![SendSpec { to: "x".into(), pre: true, ..Default::default() }];
                let mut x = track("x", true, vec![plug("px")], None);
                x.regions.clear();
                vec![track("a", solo == "a", vec![], None), track("b", solo == "b", vec![plug("pb")], Some("g")), group.clone(), c, x]
            },
            master_db: 0.0,
            master_auto: vec![],
            master_inserts: if master { vec![plug("pm")] } else { vec![] },
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: false,
        };
        let mut b = FxBuilder::new(sr);
        b.realtime = false;
        let mut pass = b.pass();
        let arr = Arrangement::build_fx(&spec, &samples, sr, &mut pass);
        let mut pl = Player::new(sr, 256);
        for (slot, u) in pass.finish() {
            pl.install(slot, u);
        }
        pl.restart(0);
        let ctl = Controls { click_on: false, loop_start: 0, loop_end: NONE, end: NONE, stopping: false };
        let map = TempoMap::new(120.0, 4, 4);
        let n = sr as usize * 3;
        let (mut l, mut r) = (vec![0f32; n], vec![0f32; n]);
        for f in (0..n).step_by(256) {
            let e = (f + 256).min(n);
            pl.render(&arr, &map, ctl, f as u64, &mut l[f..e], &mut r[f..e]);
        }
        // Waar elke tik het hardst is.
        (0..6)
            .map(|k| {
                let a = k * sr as usize / 2;
                let b = (a + sr as usize / 2).min(n);
                (a..b).max_by(|x, y| l[*x].abs().partial_cmp(&l[*y].abs()).unwrap()).unwrap()
            })
            .collect()
    };
    println!("plug-in: {} ({})", p.name, p.format);
    // De export via de motor (offline, eigen host) tegen afspelen: zelfde geluid.
    {
        let spec = ArrangementSpec {
            tracks: vec![track("a", true, vec![], None), track("b", true, vec![plug("pb")], Some("g")), group.clone()],
            master_db: 0.0,
            master_auto: vec![],
            master_inserts: vec![plug("pm")],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: false,
        };
        let n = sr as usize * 3;
        let out = ohmydaw_engine::engine::BounceJob::new(spec.clone(), samples.clone(), sr, TempoMap::new(120.0, 4, 4), 0, n as u64, false).run();
        let mut b = FxBuilder::new(sr);
        b.realtime = false;
        let mut pass = b.pass();
        let arr = Arrangement::build_fx(&spec, &samples, sr, &mut pass);
        let mut pl = Player::new(sr, 256);
        for (slot, u) in pass.finish() {
            pl.install(slot, u);
        }
        pl.restart(0);
        let ctl = Controls { click_on: false, loop_start: 0, loop_end: NONE, end: NONE, stopping: false };
        let (mut l, mut r) = (vec![0f32; n], vec![0f32; n]);
        for f in (0..n).step_by(256) {
            let e = (f + 256).min(n);
            pl.render(&arr, &TempoMap::new(120.0, 4, 4), ctl, f as u64, &mut l[f..e], &mut r[f..e]);
        }
        let (sig, err) = l.iter().zip(&out[..n]).fold((0f64, 0f64), |(s, e), (a, b)| (s + (*a as f64).powi(2), e + ((*a - *b) as f64).powi(2)));
        println!("export via de motor tegen afspelen: {:.1} dB verschil", 10.0 * (err / sig.max(1e-12)).log10());
    }
    for master in [false, true] {
        let a = render("a", master);
        let b = render("b", master);
        let diff: Vec<i64> = a.iter().zip(&b).map(|(x, y)| *y as i64 - *x as i64).collect();
        println!("master-insert {master}: zonder plug-ins {:?}, door twee plug-ins (spoor + groep) {:?}, verschil {:?}", &a[..3], &b[..3], diff);
        let c = render("c", master);
        let d = render("d", master);
        let dc: Vec<i64> = a.iter().zip(&c).map(|(x, y)| *y as i64 - *x as i64).collect();
        let dd: Vec<i64> = a.iter().zip(&d).map(|(x, y)| *y as i64 - *x as i64).collect();
        println!("  send naar een aux met plug-in: verschil {dc:?}; direct en via de aux samen: verschil {dd:?}");
    }
}
