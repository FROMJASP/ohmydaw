//! Proef van MIDI-invoer (stap 4 van docs/midi.md) met de echte motor en een virtuele
//! MIDI-poort (macOS en Linux; op Windows alleen `inject`). Zacht: het spoor staat op -50 dB.
//!
//! 1. Live spelen bij stilstand: een noot op de poort, de meter van het spoor moet bewegen,
//!    en na loslaten weer stil worden.
//! 2. Opnemen tijdens afspelen: vier noten op vaste tijden, `midi_take` moet ze op de goede
//!    plek terugzien (plus of min een buffer).
//! 3. Met `-- plugin [naam]`: hetzelfde met een instrument-plug-in (standaard Surge XT),
//!    bij stilstand via de rekenthread.
//!
//! cargo run --release -p ohmydaw-engine --example midi_live [-- plugin [naam]]

use std::time::{Duration, Instant};

use ohmydaw_engine::arrange::{ArrangementSpec, InstrumentSpec, TrackSpec};
use ohmydaw_engine::engine::MidiTarget;
use ohmydaw_engine::fx::{host_from_args, scan_plugins, PluginRef};
use ohmydaw_engine::{Engine, EngineConfig};

fn spec(instrument: InstrumentSpec) -> ArrangementSpec {
    ArrangementSpec {
        tracks: vec![TrackSpec { layer: None, out: None,
            notes: vec![],
            ccs: vec![],
            instrument: Some(instrument),
            sends: vec![],
            id: "keys".into(),
            volume_db: -50.0,
            pan: 0.0,
            audible: true,
            invert: false,
            is_bus: false,
            bus: None,
            volume_auto: vec![],
            pan_auto: vec![],
            inserts: vec![],
            regions: vec![],
        }],
        master_db: 0.0,
        master_auto: vec![],
        master_inserts: vec![],
        click_db: -100.0,
        click_pan: 0.0,
        click_audible: false,
    }
}

/// De hoogste meter van het spoor over `ms` milliseconden.
fn meter(e: &Engine, ms: u64) -> f32 {
    // Wat er nog van daarvoor in de meters stond weg.
    e.status();
    let until = Instant::now() + Duration::from_millis(ms);
    let mut m = 0f32;
    while Instant::now() < until {
        let s = e.status();
        if let Some(p) = s.track_peaks.first() {
            m = m.max(p[0]).max(p[1]);
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    m
}

fn main() {
    if let Some(code) = host_from_args() {
        std::process::exit(code);
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    let instrument = if args.first().map(|a| a == "plugin").unwrap_or(false) {
        let want = args.get(1).cloned().unwrap_or_else(|| "surge xt".into()).to_lowercase();
        let (list, _) = scan_plugins(&[]);
        let Some(p) = list.iter().find(|p| p.format == "clap" && p.features.iter().any(|f| f == "instrument") && p.name.to_lowercase().contains(&want)) else {
            println!("geen CLAP-instrument \"{want}\"");
            std::process::exit(1);
        };
        println!("instrument: {} ({})", p.name, p.format);
        InstrumentSpec::Plugin { plugin: PluginRef { format: p.format.clone(), path: p.path.clone(), id: p.id.clone(), state: None, ara: None }, auto: Default::default() }
    } else {
        InstrumentSpec::Synth { preset: "keys".into() }
    };
    let plugin = matches!(instrument, InstrumentSpec::Plugin { .. });

    let e = Engine::start(EngineConfig { use_input: false, ..Default::default() }).expect("motor");
    let sr = e.info().sample_rate as f64;
    println!("motor: {} Hz, buffer {:?}", sr, e.info().buffer_frames);
    e.set_arrangement(&spec(instrument));
    e.set_midi_targets(vec![MidiTarget { track: "keys".into(), port: None, fx: None }]);
    if plugin {
        // De plug-in laadt in zijn host.
        std::thread::sleep(Duration::from_millis(2500));
    }

    // Een virtuele poort: de motor ziet hem als ingang.
    #[cfg(not(windows))]
    let mut out = {
        use midir::os::unix::VirtualOutput;
        let o = midir::MidiOutput::new("OhMyDAW proef").expect("midi");
        let c = o.create_virtual("OhMyDAW proef").expect("virtuele poort");
        std::thread::sleep(Duration::from_millis(300));
        let ports = e.midi_ports();
        println!("ingangen: {:?}", ports.iter().map(|p| format!("{}{}", p.name, if p.open { "" } else { " (dicht)" })).collect::<Vec<_>>());
        c
    };
    let mut send = |b: &[u8]| {
        #[cfg(not(windows))]
        {
            let _ = out.send(b);
        }
        #[cfg(windows)]
        {
            e.midi_inject(None, b);
        }
    };
    let mut fails = 0;

    // 1. Live bij stilstand.
    let quiet = meter(&e, 300);
    send(&[0x90, 60, 110]);
    let loud = meter(&e, 400);
    send(&[0x80, 60, 0]);
    if std::env::var_os("DEBUG").is_some() {
        for _ in 0..10 {
            println!("  {:.2e}", meter(&e, 100));
        }
    }
    std::thread::sleep(Duration::from_millis(if plugin { 1500 } else { 600 }));
    let after = meter(&e, 300);
    let ok1 = quiet == 0.0 && loud > 1e-5 && after < loud * 0.05;
    println!("live bij stilstand: voor {quiet:.2e}, noot {loud:.2e}, na {after:.2e} {}", if ok1 { "goed" } else { "FOUT" });
    fails += !ok1 as i32;

    // 2. Opnemen: afspelen vanaf 0, noten op 0,5 / 1,0 / 1,5 / 2,0 s, elk 0,2 s.
    e.midi_record(true);
    e.play_range(0, None, None, 0);
    let t0 = Instant::now();
    // Wachten tot de uitgang echt speelt.
    while e.status().frame == 0 && t0.elapsed() < Duration::from_secs(2) {
        std::thread::sleep(Duration::from_millis(1));
    }
    let started = Instant::now();
    let mut play_peak = 0f32;
    let st = e.status();
    // Wat je op dat moment hoort ligt een buffer plus de uitgangsvertraging terug.
    let f0 = st.frame as f64 - st.buffer_frames as f64 - st.output_latency_ms.unwrap_or(0.0) * sr / 1000.0;
    for (i, key) in [60u8, 62, 64, 65].iter().enumerate() {
        let at = started + Duration::from_millis(500 * (i as u64 + 1));
        while Instant::now() < at {
            std::thread::sleep(Duration::from_micros(200));
        }
        send(&[0x90, *key, 100]);
        play_peak = play_peak.max(meter(&e, 200));
        send(&[0x80, *key, 0]);
    }
    std::thread::sleep(Duration::from_millis(300));
    let take = e.midi_take();
    e.midi_record(false);
    e.stop();
    println!("opgenomen: {} noten (ingangen {:?})", take.notes.len(), take.ports);
    let buf = st.buffer_frames as f64;
    let mut ok2 = take.notes.len() == 4;
    for (i, n) in take.notes.iter().enumerate() {
        let want = f0 + sr * 0.5 * (i as f64 + 1.0);
        let off = (n.start - want) / sr * 1000.0;
        let len = n.length / sr * 1000.0;
        println!("  toets {} vel {}: begin {:+.1} ms, lengte {:.1} ms", n.pitch, n.vel, off, len);
        // Plus of min een buffer (het moment van uitlezen van de plek) en wat speling.
        if off.abs() > buf / sr * 1000.0 + 3.0 || (len - 200.0).abs() > 15.0 {
            ok2 = false;
        }
    }
    println!("opnemen: {}", if ok2 { "goed" } else { "FOUT" });
    let ok3 = play_peak > 1e-5;
    println!("live tijdens afspelen: {play_peak:.2e} {}", if ok3 { "goed" } else { "FOUT" });
    fails += !ok3 as i32;
    fails += !ok2 as i32;
    std::process::exit(fails);
}
