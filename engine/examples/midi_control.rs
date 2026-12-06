//! Proef van MIDI-bediening en -uitgang (docs/midi.md, "Bediening") met de echte motor en
//! virtuele MIDI-poorten (macOS en Linux).
//!
//! 1. Aansluiten tijdens het draaien: een nieuwe virtuele bron verschijnt als ingang, weg is
//!    weg, terug is terug met hetzelfde nummer.
//! 2. Bediening: CC, pitch bend, noten en MMC komen via `midi_poll` binnen met poort en bytes.
//! 3. Inslikken: een noot die aan een knop hangt speelt het instrument niet, een andere wel; een
//!    poort die alleen bedient speelt niets.
//! 4. Klok als ingang: tikken op 120 bpm geven 120.
//! 5. Uitgang: bytes sturen, MIDI-klok (start, 24 tikken per kwart, stop), MTC en de noten van
//!    een spoor met een extern instrument op de goede tijd.
//!
//! cargo run --release -p ohmydaw-engine --example midi_control

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use ohmydaw_engine::arrange::{ArrangementSpec, InstrumentSpec, TrackSpec};
use ohmydaw_engine::engine::MidiTarget;
use ohmydaw_engine::fx::host_from_args;
use ohmydaw_engine::midictl::{OutConfig, Swallow};
use ohmydaw_engine::synth::NoteSpec;
use ohmydaw_engine::{Engine, EngineConfig};

fn track(id: &str, instrument: InstrumentSpec, notes: Vec<NoteSpec>, db: f64) -> TrackSpec {
    TrackSpec { layer: None, out: None,
        notes,
        ccs: vec![],
        instrument: Some(instrument),
        sends: vec![],
        id: id.into(),
        volume_db: db,
        pan: 0.0,
        audible: true,
        invert: false,
        is_bus: false,
        bus: None,
        volume_auto: vec![],
        pan_auto: vec![],
        inserts: vec![],
        regions: vec![],
    }
}

fn spec(tracks: Vec<TrackSpec>) -> ArrangementSpec {
    ArrangementSpec { tracks, master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: -100.0, click_pan: 0.0, click_audible: false }
}

fn meter(e: &Engine, ms: u64) -> f32 {
    e.status();
    let until = Instant::now() + Duration::from_millis(ms);
    let mut m = 0f32;
    while Instant::now() < until {
        if let Some(p) = e.status().track_peaks.first() {
            m = m.max(p[0]).max(p[1]);
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    m
}

fn wait(mut f: impl FnMut() -> bool, ms: u64) -> bool {
    let until = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < until {
        if f() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    f()
}

#[cfg(windows)]
fn main() {
    println!("virtuele poorten bestaan niet op Windows");
}

#[cfg(not(windows))]
fn main() {
    use midir::os::unix::{VirtualInput, VirtualOutput};
    if let Some(code) = host_from_args() {
        std::process::exit(code);
    }
    let mut fails = 0;
    let mut ok = |name: &str, good: bool, detail: String| {
        println!("{} {name}: {detail}", if good { "goed" } else { "FOUT" });
        if !good {
            fails += 1;
        }
    };

    let e = Engine::start(EngineConfig { use_input: false, ..Default::default() }).expect("motor");
    let sr = e.info().sample_rate as f64;
    println!("motor: {sr} Hz, buffer {:?}", e.info().buffer_frames);

    // 1. Aansluiten tijdens het draaien.
    const SRC: &str = "OhMyDAW bediening proef";
    const DST: &str = "OhMyDAW uitgang proef";
    let make_src = || midir::MidiOutput::new("proef").unwrap().create_virtual(SRC).expect("virtuele bron");
    let mut src = make_src();
    let seen = wait(|| e.midi_ports().iter().any(|p| p.name == SRC && p.open), 3000);
    let id0 = e.midi_ports().iter().find(|p| p.name == SRC).map(|p| p.id);
    ok("nieuwe ingang verschijnt", seen, format!("{:?}", e.midi_ports().iter().map(|p| &p.name).collect::<Vec<_>>()));
    drop(src);
    let gone = wait(|| !e.midi_ports().iter().any(|p| p.name == SRC), 3000);
    ok("losgekoppeld is weg", gone, String::new());
    src = make_src();
    let back = wait(|| e.midi_ports().iter().any(|p| p.name == SRC && p.open), 3000);
    let id1 = e.midi_ports().iter().find(|p| p.name == SRC).map(|p| p.id);
    ok("terug met hetzelfde nummer", back && id0 == id1, format!("{id0:?} -> {id1:?}"));
    let port = id1.unwrap_or(0);

    // 2. Bediening via midi_poll.
    e.midi_poll();
    for m in [&[0xB0u8, 7, 100][..], &[0xE2, 0, 64], &[0x91, 60, 90], &[0xF0, 0x7F, 0x7F, 0x06, 0x02, 0xF7]] {
        src.send(m).unwrap();
    }
    std::thread::sleep(Duration::from_millis(100));
    let got: Vec<_> = e.midi_poll().events.iter().filter(|m| m.port == port).map(|m| m.bytes).collect();
    ok("bediening komt binnen", got == vec![[0xB0, 7, 100], [0xE2, 0, 64], [0x91, 60, 90], [0xF0, 6, 2]], format!("{got:?}"));

    // 3. Inslikken.
    e.set_arrangement(&spec(vec![track("keys", InstrumentSpec::Synth { preset: "keys".into() }, vec![], -40.0)]));
    e.set_midi_targets(vec![MidiTarget { track: "keys".into(), port: None, fx: None }]);
    e.midi_control(&[Swallow { port, kind: "note".into(), channel: 0, number: 60 }], &[], false);
    std::thread::sleep(Duration::from_millis(200));
    src.send(&[0x90, 60, 110]).unwrap();
    let swallowed = meter(&e, 300);
    src.send(&[0x80, 60, 0]).unwrap();
    src.send(&[0x90, 62, 110]).unwrap();
    let played = meter(&e, 300);
    src.send(&[0x80, 62, 0]).unwrap();
    std::thread::sleep(Duration::from_millis(600));
    ok("gekoppelde noot speelt niet, een andere wel", swallowed == 0.0 && played > 1e-5, format!("{swallowed:.1e} / {played:.1e}"));
    e.midi_control(&[], &[SRC.to_string()], false);
    src.send(&[0x90, 64, 110]).unwrap();
    let control = meter(&e, 300);
    src.send(&[0x80, 64, 0]).unwrap();
    ok("poort die alleen bedient speelt niets", control == 0.0, format!("{control:.1e}"));
    e.midi_control(&[], &[], false);
    e.midi_poll();

    // 4. Klok als ingang: 120 bpm is 48 tikken per seconde.
    let t0 = Instant::now();
    for i in 0..48u32 {
        let at = t0 + Duration::from_micros(i as u64 * 1_000_000 / 48);
        while Instant::now() < at {
            std::thread::sleep(Duration::from_micros(200));
        }
        src.send(&[0xF8]).unwrap();
    }
    let clocks = e.midi_poll().clocks;
    let bpm = clocks.iter().find(|(n, _)| n == SRC).map(|c| c.1).unwrap_or(0.0);
    ok("klok als ingang", (bpm - 120.0).abs() < 2.0, format!("{bpm:.2} bpm"));

    // 5. Uitgang: een virtuele bestemming die alles opschrijft.
    let log: Arc<Mutex<Vec<(Instant, Vec<u8>)>>> = Arc::default();
    let l2 = log.clone();
    let _dst = midir::MidiInput::new("proef")
        .map(|mut i| {
            i.ignore(midir::Ignore::None);
            i
        })
        .unwrap()
        .create_virtual(DST, move |_, b, _| l2.lock().unwrap().push((Instant::now(), b.to_vec())), ())
        .expect("virtuele bestemming");
    let found = wait(|| e.midi_outputs().iter().any(|o| o.name == DST && o.open), 3000);
    ok("nieuwe uitgang verschijnt", found, String::new());
    let sent = e.midi_send(DST, &[0x90, 1, 2]);
    std::thread::sleep(Duration::from_millis(100));
    ok("sturen", sent && log.lock().unwrap().iter().any(|(_, b)| b == &[0x90, 1, 2]), String::new());

    // Klok en MTC (25 fps) tijdens een seconde afspelen, en een extern instrument op kanaal 2
    // met noten op 0,25 en 0,6 s.
    log.lock().unwrap().clear();
    e.midi_out_config(OutConfig { clock: vec![DST.into()], mtc: vec![DST.into()], mtc_kind: 1 });
    let notes = vec![NoteSpec { start: 0.25, length: 0.2, pitch: 60.0, vel: 100.0, rel: 0.0, ch: 0 }, NoteSpec { start: 0.6, length: 0.2, pitch: 64.0, vel: 90.0, rel: 0.0, ch: 0 }];
    e.set_arrangement(&spec(vec![track("ext", InstrumentSpec::External { port: DST.into(), channel: 1 }, notes, 0.0)]));
    std::thread::sleep(Duration::from_millis(100));
    e.play_range(0, None, None, 0);
    let started = Instant::now();
    std::thread::sleep(Duration::from_millis(1000));
    e.stop();
    std::thread::sleep(Duration::from_millis(100));
    let lat = e.status().output_latency_ms.unwrap_or(0.0);
    let log = log.lock().unwrap().clone();
    let first = log.first().map(|x| x.0).unwrap_or(started);
    let ticks = log.iter().filter(|(_, b)| b == &[0xF8]).count();
    let starts = log.iter().filter(|(_, b)| b == &[0xFA]).count();
    let stops = log.iter().filter(|(_, b)| b == &[0xFC]).count();
    let qf = log.iter().filter(|(_, b)| b[0] == 0xF1).count();
    let full = log.iter().filter(|(_, b)| b[0] == 0xF0 && b.get(1) == Some(&0x7F)).count();
    // Wat je hoort begint pas na buffer en uitgangsvertraging: iets minder dan een seconde.
    ok("klok: start, tikken, stop", starts == 1 && stops == 1 && (38..=49).contains(&ticks), format!("start {starts}, {ticks} tikken, stop {stops} (uitgang {lat:.1} ms)"));
    ok("MTC: volledig bericht en kwartframes", full == 1 && (80..=101).contains(&qf), format!("{full} volledig, {qf} kwartframes"));
    let on: Vec<_> = log.iter().filter(|(_, b)| b[0] == 0x91).map(|(t, b)| (t.duration_since(first).as_secs_f64() * 1000.0, b[1])).collect();
    let off = log.iter().filter(|(_, b)| b[0] == 0x81).count();
    let good = on.len() == 2 && off == 2 && on[0].1 == 60 && on[1].1 == 64 && ((on[1].0 - on[0].0) - 350.0).abs() < 8.0;
    ok("extern instrument: noten op hun tijd", good, format!("aan {on:?} (ms na de start), {off} los"));
    std::process::exit(fails);
}
