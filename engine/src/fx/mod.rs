//! De ingebouwde effecten in de motor: EQ, compressor, reverb, delay en
//! limiter, live per buffer, per spoor, per groep en op de master. Dezelfde
//! parameters als `EFFECTS` in src/lib/effects.ts en dezelfde klank als de
//! Web Audio-keten daar (`buildEffect`), zodat de export en de motor gelijk
//! blijven (`pnpm verify:parity`).
//!
//! Hoe het in elkaar zit:
//! - Het scherm stuurt per spoor de inserts (`FxSpec`) mee in het arrangement.
//! - `FxPass` maakt daar plannen van (`FxPlan`: welk vak, welke waarden en
//!   lijnen) en, buiten de audiothread, een nieuw effect (`FxUnit`) voor elk
//!   effect dat er nog niet was. Een effect houdt zijn vak zolang zijn id
//!   blijft; schuiven verzetten verandert alleen het plan.
//! - De audiothread bezit de effecten in een rek met vaste vakken (`Rack`).
//!   Nieuwe en weggehaalde effecten komen via een ringbuffer binnen; wat eruit
//!   gaat, gaat terug om buiten de audiothread opgeruimd te worden.

pub mod biquad;
pub mod compressor;
pub mod delay;
pub mod eq;
pub mod reverb;
pub mod voice;
pub mod tune;
pub mod modfx;
pub mod satfx;
pub mod mbfx;
pub mod ampfx;

use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use ohmydaw_plugins::bridge::{Bridge, LoadSpec, Loaded};

use serde::Deserialize;

use crate::arrange::Curve;
use biquad::{Biquad, Coefs, Shape};
use compressor::{Compressor, Settings};
use delay::DelayLine;
use reverb::Convolver;

/// Als dit proces als plug-in-host of scanner gestart is (`--plughost`,
/// `--plugscan`): dat doen en de exitcode geven. Elk programma dat de motor
/// gebruikt roept dit aan het begin van `main` aan, want de motor start zichzelf
/// als host (zodat er geen los programma mee hoeft).
pub fn host_from_args() -> Option<i32> {
    ohmydaw_plugins::run_from_args()
}

/// Plug-ins op deze computer zoeken, in een eigen proces; `known` slaat hij over.
pub fn scan_new_plugins(extra: &[String], known: &[String]) -> Result<ohmydaw_plugins::bridge::Scan, String> {
    let exe = std::env::var_os("OHMYDAW_PLUGHOST").map(PathBuf::from).map_or_else(|| std::env::current_exe().map_err(|e| e.to_string()), Ok)?;
    ohmydaw_plugins::bridge::scan_with(&exe, extra, known)
}

/// Alles zoeken (proeven en voorbeelden): gevonden en mislukt.
pub fn scan_plugins(extra: &[String]) -> (Vec<ohmydaw_plugins::proto::PluginInfo>, Vec<String>) {
    scan_new_plugins(extra, &[]).map(|s| (s.plugins, s.failed)).unwrap_or_default()
}

/// Hoe ver het zoeken naar plug-ins is: (klaar, totaal, bestand van nu).
pub fn scan_progress() -> (u32, u32, String) {
    ohmydaw_plugins::bridge::scan_progress()
}

/// Het zoeken naar plug-ins stoppen; wat al gevonden is, blijft.
pub fn scan_cancel() {
    ohmydaw_plugins::bridge::scan_cancel()
}

/// Zoveel effecten kan de motor tegelijk hebben (512 sporen met tien inserts, plus wat ruimte).
pub const MAX_FX_SLOTS: usize = 8192;

/// Zoveel plug-ins per hostproces voordat er een volgende bij komt (tot `max_hosts`).
/// Sinds stap 6c wordt elke host één keer per buffer gewekt en rekenen ze tegelijk, dus
/// spreiden loont: 32 was het snelst gemeten (docs/zware-sessies.md). Een keten blijft in
/// één host. `OHMYDAW_PER_HOST=<n>` om te meten.
fn per_host() -> usize {
    static V: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
    *V.get_or_init(|| std::env::var("OHMYDAW_PER_HOST").ok().and_then(|v| v.parse().ok()).unwrap_or(32).clamp(1, ohmydaw_plugins::shm::MAX_SLOTS))
}

/// Hoogstens zoveel hostprocessen: één per kern (min één voor de motor), tussen 2 en 16.
fn max_hosts() -> usize {
    std::thread::available_parallelism().map(|n| n.get().saturating_sub(1)).unwrap_or(4).clamp(2, 16)
}
/// De meeste parameters van één effect: de EQ met acht banden (eq.rs).
const MAX_PARAMS: usize = eq::PARAMS;

/// Een insert zoals het scherm hem stuurt.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FxSpec {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub bypass: bool,
    #[serde(default)]
    pub params: HashMap<String, f64>,
    /// Automation per parameter: (seconden, waarde), op volgorde.
    #[serde(default)]
    pub auto: HashMap<String, Vec<(f64, f64)>>,
    /// Bij `type: "plugin"`: welke plug-in van anderen (draait in het hostproces).
    #[serde(default)]
    pub plugin: Option<PluginRef>,
    /// Sidechain (compressor of plug-in): het spoor dat de sleutel geeft (docs/sidechain.md).
    #[serde(default)]
    pub key: Option<KeySpec>,
    /// Bij `type: "denoise"`: het ruisprofiel (`voice::BINS` waarden), uit een stuk stilte.
    #[serde(default)]
    pub profile: Option<Vec<f64>>,
}

/// Waar de sleutel van een sidechain vandaan komt: een spoor, na zijn inserts en fase
/// (`pre`) of na zijn fader en volumelijn, zonder pan.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KeySpec {
    pub from: String,
    #[serde(default)]
    pub pre: bool,
}

/// De sleutels van een keten deze buffer: per sleutelvak links en rechts (zie Mixdown).
#[derive(Clone, Copy)]
pub struct Keys<'a> {
    pub l: &'a [Vec<f32>],
    pub r: &'a [Vec<f32>],
}

impl<'a> Keys<'a> {
    pub const NONE: Keys<'static> = Keys { l: &[], r: &[] };

    fn of(&self, p: &FxPlan, n: usize) -> Option<(&'a [f32], &'a [f32])> {
        let k = p.key?;
        Some((self.l.get(k)?.get(..n)?, self.r.get(k)?.get(..n)?))
    }
}

/// Een plug-in van anderen zoals het project hem kent.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginRef {
    pub format: String,
    pub path: String,
    pub id: String,
    /// De toestand (base64) om mee te beginnen.
    #[serde(default)]
    pub state: Option<String>,
    /// ARA (docs/ara.md): het model van het spoor (bronpaden vult `ara::with_paths` in) en het archief.
    #[serde(default)]
    pub ara: Option<ohmydaw_plugins::proto::AraLoad>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash)]
pub enum Kind {
    Eq,
    Comp,
    Reverb,
    Delay,
    Limiter,
    /// Voor stem (voice.rs): de-esser, gate/expander en ruisonderdrukking.
    DeEss,
    Gate,
    Denoise,
    /// Toonhoogtecorrectie (tune.rs).
    Tune,
    /// Modulatie (modfx.rs): chorus, flanger, phaser.
    Chorus,
    Flanger,
    Phaser,
    /// Tremolo en een filter met LFO (modfx.rs).
    Tremolo,
    AutoFilter,
    /// Saturatie en distortie met oversampling (satfx.rs).
    Saturate,
    /// Multiband-compressor met Linkwitz-Riley-wissels (mbfx.rs).
    Multiband,
    /// Gitaarversterker met kast (ampfx.rs).
    Amp,
    /// Een plug-in van anderen (CLAP), in het hostproces.
    Plugin,
    /// Een apparaat buiten de computer via een uit- en ingang van de kaart (hwinsert.rs).
    HwInsert,
}

impl Kind {
    pub fn parse(s: &str) -> Option<Kind> {
        Some(match s {
            "eq" => Kind::Eq,
            "comp" => Kind::Comp,
            "reverb" => Kind::Reverb,
            "delay" => Kind::Delay,
            "limiter" => Kind::Limiter,
            "deesser" => Kind::DeEss,
            "gate" => Kind::Gate,
            "denoise" => Kind::Denoise,
            "tune" => Kind::Tune,
            "chorus" => Kind::Chorus,
            "flanger" => Kind::Flanger,
            "phaser" => Kind::Phaser,
            "tremolo" => Kind::Tremolo,
            "autofilter" => Kind::AutoFilter,
            "saturate" => Kind::Saturate,
            "multiband" => Kind::Multiband,
            "amp" => Kind::Amp,
            "plugin" => Kind::Plugin,
            "hwinsert" => Kind::HwInsert,
            _ => return None,
        })
    }

    /// De parameters op volgorde, met hun standaardwaarde (zoals `EFFECTS`).
    pub fn params(self) -> &'static [(&'static str, f64)] {
        match self {
            Kind::Eq => &eq::PARAM_LIST,
            Kind::Comp => &[("threshold", -18.0), ("ratio", 4.0), ("attack", 10.0), ("release", 200.0), ("makeup", 0.0)],
            Kind::Reverb => &[("size", 2.2), ("predelay", 20.0), ("tone", 6000.0), ("mix", 25.0), ("dry", 100.0)],
            Kind::Delay => &[("time", 375.0), ("feedback", 35.0), ("tone", 4000.0), ("mix", 25.0), ("dry", 100.0)],
            Kind::Limiter => &[("ceiling", -1.0), ("gain", 0.0)],
            Kind::DeEss => &[("freq", 5500.0), ("threshold", -28.0), ("range", 8.0)],
            Kind::Gate => &[("threshold", -45.0), ("range", 20.0), ("ratio", 3.0), ("attack", 2.0), ("release", 120.0)],
            Kind::Denoise => &[("reduce", 12.0)],
            Kind::Tune => &[("key", 0.0), ("scale", 0.0), ("speed", 20.0), ("amount", 100.0)],
            Kind::Chorus => &[("rate", 0.8), ("depth", 3.0), ("delay", 15.0), ("mix", 50.0)],
            Kind::Flanger => &[("rate", 0.25), ("depth", 2.0), ("delay", 1.0), ("feedback", 50.0), ("mix", 50.0)],
            Kind::Phaser => &[("rate", 0.4), ("depth", 70.0), ("freq", 800.0), ("feedback", 40.0), ("stages", 4.0), ("mix", 50.0)],
            Kind::Tremolo => &[("rate", 4.0), ("depth", 50.0), ("shape", 0.0), ("spread", 0.0)],
            Kind::AutoFilter => &[("type", 0.0), ("freq", 800.0), ("depth", 2.0), ("rate", 0.5), ("q", 2.0), ("spread", 0.0), ("mix", 100.0)],
            Kind::Saturate => &[("mode", 0.0), ("drive", 12.0), ("tone", 20000.0), ("output", 0.0), ("mix", 100.0)],
            Kind::Multiband => &mbfx::PARAM_LIST,
            Kind::Amp => &ampfx::PARAM_LIST,
            Kind::Plugin => &[],
            // Uitgang en ingang (eerste kanaal, vanaf 0), stereo, sturen en terug in dB, de gemeten rondgang in ms.
            Kind::HwInsert => &[("out", 2.0), ("in", 0.0), ("stereo", 1.0), ("send", 0.0), ("ret", 0.0), ("latency", 0.0)],
        }
    }
}

/// Wat de audiothread over één insert weet: welk vak, de waarden en de lijnen.
pub struct FxPlan {
    pub slot: usize,
    pub kind: Kind,
    vals: [f64; MAX_PARAMS],
    curves: [Option<Curve>; MAX_PARAMS],
    moving: bool,
    /// Sidechain zoals het scherm hem vroeg, en (als de graaf hem toelaat) het sleutelvak.
    pub sc: Option<KeySpec>,
    pub key: Option<usize>,
    /// Een plug-in van anderen: automation per parameter (id van de plug-in, lijn van 0 tot 1; docs/automation-modes.md).
    pcurves: Vec<(u32, Curve)>,
    /// Live afspelen: de hash van de insert-id voor de meters naar het scherm (fxmeter.rs), anders 0.
    pub meter: u64,
}

impl FxPlan {
    /// Parameter `i` op monster `at` van de tijdbalk, in de eenheid van het scherm.
    #[inline]
    pub fn at(&self, i: usize, at: u64) -> f64 {
        match &self.curves[i] {
            Some(c) => c.raw_at(at as f64),
            None => self.vals[i],
        }
    }

    /// Of er een lijn op een parameter staat.
    pub fn moving(&self) -> bool {
        self.moving
    }
}

// Hoe de webkant een waarde in een AudioParam zet (`lin` en `gainDb` in effects.ts).
#[inline]
fn lin(v: f64, a: f64, b: f64) -> f32 {
    (a * v + b) as f32
}
#[inline]
fn db_gain(db: f64) -> f32 {
    10f64.powf(db / 20.0) as f32
}

struct Dyn {
    c: Compressor,
    limiter: bool,
}

impl Dyn {
    fn process(&mut self, p: &FxPlan, from: u64, l: &mut [f32], r: &mut [f32], stereo: bool, key: Option<(&[f32], &[f32])>) {
        let n = l.len();
        // Limiter: een versterker ervoor (gain), plafond als drempel, vaste rest.
        if self.limiter {
            for i in 0..n {
                let g = db_gain(p.at(1, from + i as u64));
                l[i] *= g;
                if stereo {
                    r[i] *= g;
                }
            }
        }
        let limiter = self.limiter;
        let key = if limiter { None } else { key };
        self.c.process_keyed(from, l, r, stereo, key, |at| {
            if limiter {
                Settings { threshold: p.at(0, at) as f32, knee: 0.0, ratio: 20.0, attack: 0.001, release: 0.08 }
            } else {
                Settings {
                    threshold: p.at(0, at) as f32,
                    knee: 6.0,
                    ratio: p.at(1, at) as f32,
                    attack: lin(p.at(2, at), 1.0 / 1000.0, 0.0),
                    release: lin(p.at(3, at), 1.0 / 1000.0, 0.0),
                }
            }
        });
        if !self.limiter {
            for i in 0..n {
                let g = db_gain(p.at(4, from + i as u64));
                l[i] *= g;
                r[i] *= g;
            }
        }
    }
}

struct Rev {
    conv: Convolver,
    pre: [DelayLine; 2],
}

impl Rev {
    fn process(&mut self, p: &FxPlan, from: u64, l: &mut [f32], r: &mut [f32], stereo: bool) {
        for i in 0..l.len() {
            let at = from + i as u64;
            let mix = p.at(3, at);
            let (dry, wet) = (lin(mix, -0.5 / 100.0, 1.0), lin(mix, 1.0 / 100.0, 0.0));
            // Het droge signaal nog eens door de dry-schuif (een eigen GainNode in de browser).
            let dl = lin(p.at(4, at), 1.0 / 100.0, 0.0);
            let pd = lin(p.at(1, at), 1.0 / 1000.0, 0.0);
            let xl = l[i];
            let xr = if stereo { r[i] } else { xl };
            let pl = self.pre[0].tick(xl, pd);
            let pr = if stereo { self.pre[1].tick(xr, pd) } else { 0.0 };
            let (wl, wr) = self.conv.tick(pl, pr, stereo);
            l[i] = xl * dry * dl + wl * wet;
            r[i] = xr * dry * dl + wr * wet;
        }
    }
}

/// Hoeveel monsters de terugkoppeling van de delay later komt dan de vertraging:
/// in Chromium leest de terugkoppellus de toonregeling van het vorige blok van 128.
const FEEDBACK_LAG: usize = 128;

struct Echo {
    line: [DelayLine; 2],
    lp: [Biquad; 2],
    tone: f32,
    hist: [[f32; FEEDBACK_LAG]; 2],
    h: usize,
    sr: f64,
}

impl Echo {
    fn process(&mut self, p: &FxPlan, from: u64, l: &mut [f32], r: &mut [f32], stereo: bool) {
        let chans = if stereo { 2 } else { 1 };
        for i in 0..l.len() {
            let at = from + i as u64;
            let time = lin(p.at(0, at), 1.0 / 1000.0, 0.0);
            let fb = lin(p.at(1, at), 1.0 / 100.0, 0.0);
            let tone = lin(p.at(2, at), 1.0, 0.0);
            let mix = p.at(3, at);
            let (dry, wet) = (lin(mix, -0.5 / 100.0, 1.0), lin(mix, 1.0 / 100.0, 0.0));
            let dl = lin(p.at(4, at), 1.0 / 100.0, 0.0);
            if tone != self.tone {
                self.tone = tone;
                let c = Coefs::new(Shape::Lowpass, tone, 1.0, 0.0, self.sr);
                self.lp[0].c = c;
                self.lp[1].c = c;
            }
            for c in 0..chans {
                let x = if c == 0 { l[i] } else { r[i] };
                let back = fb * self.hist[c][self.h];
                let d = self.line[c].tick(x + back, time);
                let t = self.lp[c].tick(d);
                self.hist[c][self.h] = t;
                let y = x * dry * dl + t * wet;
                if c == 0 {
                    l[i] = y;
                } else {
                    r[i] = y;
                }
            }
            self.h = (self.h + 1) % FEEDBACK_LAG;
        }
        for b in self.lp.iter_mut() {
            b.flush();
        }
    }

    /// Hoe lang hij nog naklinkt: tot de echo's onder -100 dB zijn.
    fn tail(&self, p: &FxPlan, at: u64) -> u64 {
        let time = (p.at(0, at) / 1000.0).max(0.0) * self.sr + FEEDBACK_LAG as f64;
        let fb = (p.at(1, at) / 100.0).clamp(0.0, 0.99);
        let echoes = if fb <= 1e-6 { 1.0 } else { (1e-5f64).ln() / fb.ln() + 1.0 };
        (echoes * time + self.sr) as u64
    }
}

/// Een plug-in van anderen: het geluid gaat via de brug naar het hostproces.
struct Plug {
    bridge: Arc<Bridge>,
    slot: usize,
    sr: f64,
    /// Live: hooguit dit deel van de buffertijd wachten; offline (exporteren) ruim.
    realtime: bool,
}

impl Drop for Plug {
    fn drop(&mut self) {
        // Nooit in de audiothread: oude effecten gaan terug naar de motor.
        self.bridge.unload(self.slot);
    }
}

impl Plug {
    fn process(&mut self, l: &mut [f32], r: &mut [f32], stereo: bool, key: Option<(&[f32], &[f32])>) -> bool {
        let budget = if self.realtime { Duration::from_secs_f64(l.len() as f64 / self.sr * 0.6) } else { Duration::from_secs(10) };
        match key {
            Some(k) => self.bridge.process_keyed(self.slot, l, r, stereo, k, budget).unwrap_or(stereo),
            None => self.bridge.process(self.slot, l, r, stereo, budget).unwrap_or(stereo),
        }
    }
}

/// De stemeffecten (voice.rs): de browser rekent ze stereo, dus een mono ingang wordt eerst links en rechts.
enum Voice {
    DeEss(voice::DeEsser),
    Gate(voice::Gate),
    /// Zonder profiel: None, het geluid gaat erlangs.
    Denoise(Option<voice::Denoise>),
    Tune(tune::Tune),
    /// Chorus (zonder terugkoppeling) en flanger: dezelfde vertraging.
    Delay(modfx::ModDelay, bool),
    Phaser(modfx::ModPhaser),
    Sat(satfx::Saturate),
    Mb(mbfx::Multiband),
    Amp(ampfx::Amp),
    Trem(modfx::ModTrem),
    Filter(modfx::ModFilter),
}

impl Voice {
    fn reset(&mut self) {
        match self {
            Voice::DeEss(d) => d.reset(),
            Voice::Gate(g) => g.reset(),
            Voice::Denoise(Some(d)) => d.reset(),
            Voice::Denoise(None) => {}
            Voice::Tune(t) => t.reset(),
            Voice::Delay(d, _) => d.reset(),
            Voice::Phaser(ph) => ph.reset(),
            Voice::Sat(s) => s.reset(),
            Voice::Mb(m) => m.reset(),
            Voice::Amp(a) => a.reset(),
            Voice::Trem(t) => t.reset(),
            Voice::Filter(f) => f.reset(),
        }
    }

    fn process(&mut self, p: &FxPlan, from: u64, l: &mut [f32], r: &mut [f32], stereo: bool) {
        if !stereo {
            r.copy_from_slice(l);
        }
        match self {
            Voice::DeEss(d) => {
                for i in 0..l.len() {
                    let at = from + i as u64;
                    let (a, b) = d.tick(l[i] as f64, r[i] as f64, p.at(0, at), p.at(1, at), p.at(2, at));
                    l[i] = a as f32;
                    r[i] = b as f32;
                }
            }
            Voice::Gate(g) => {
                for i in 0..l.len() {
                    let at = from + i as u64;
                    let k = g.gain(l[i] as f64, r[i] as f64, p.at(0, at), p.at(1, at), p.at(2, at), p.at(3, at), p.at(4, at));
                    l[i] = (l[i] as f64 * k) as f32;
                    r[i] = (r[i] as f64 * k) as f32;
                }
            }
            Voice::Denoise(Some(d)) => {
                for i in 0..l.len() {
                    let (a, b) = d.tick(l[i] as f64, r[i] as f64, p.at(0, from + i as u64));
                    l[i] = a as f32;
                    r[i] = b as f32;
                }
            }
            Voice::Denoise(None) => {}
            Voice::Tune(t) => {
                for i in 0..l.len() {
                    let at = from + i as u64;
                    let (a, b) = t.tick(l[i] as f64, r[i] as f64, p.at(0, at), p.at(1, at), p.at(2, at), p.at(3, at));
                    l[i] = a as f32;
                    r[i] = b as f32;
                }
            }
            Voice::Delay(d, flanger) => {
                for i in 0..l.len() {
                    let at = from + i as u64;
                    // Chorus: rate, depth, delay, mix; flanger: rate, depth, delay, feedback, mix.
                    let (fb, mix) = if *flanger { (p.at(3, at), p.at(4, at)) } else { (0.0, p.at(3, at)) };
                    let (a, b) = d.tick(l[i] as f64, r[i] as f64, p.at(0, at), p.at(1, at), p.at(2, at), fb, mix);
                    l[i] = a as f32;
                    r[i] = b as f32;
                }
            }
            Voice::Phaser(ph) => {
                for i in 0..l.len() {
                    let at = from + i as u64;
                    let (a, b) = ph.tick(l[i] as f64, r[i] as f64, p.at(0, at), p.at(1, at), p.at(2, at), p.at(3, at), p.at(4, at), p.at(5, at));
                    l[i] = a as f32;
                    r[i] = b as f32;
                }
            }
            Voice::Sat(s) => {
                for i in 0..l.len() {
                    let at = from + i as u64;
                    let (a, b) = s.tick(l[i] as f64, r[i] as f64, p.at(0, at), p.at(1, at), p.at(2, at), p.at(3, at), p.at(4, at));
                    l[i] = a as f32;
                    r[i] = b as f32;
                }
            }
            Voice::Mb(m) => {
                let mut v = [0.0; mbfx::PARAMS];
                for i in 0..l.len() {
                    let at = from + i as u64;
                    for (k, vk) in v.iter_mut().enumerate() {
                        *vk = p.at(k, at);
                    }
                    let (a, b) = m.tick(l[i] as f64, r[i] as f64, &v);
                    l[i] = a as f32;
                    r[i] = b as f32;
                }
                if crate::fxmeter::wants(p.meter) {
                    crate::fxmeter::feed(p.meter, &m.gr);
                }
            }
            Voice::Amp(a) => {
                let mut v = [0.0; ampfx::PARAMS];
                for i in 0..l.len() {
                    let at = from + i as u64;
                    for (k, vk) in v.iter_mut().enumerate() {
                        *vk = p.at(k, at);
                    }
                    let (x, y) = a.tick(l[i] as f64, r[i] as f64, &v);
                    l[i] = x as f32;
                    r[i] = y as f32;
                }
            }
            Voice::Trem(t) => {
                for i in 0..l.len() {
                    let at = from + i as u64;
                    let (a, b) = t.tick(l[i] as f64, r[i] as f64, p.at(0, at), p.at(1, at), p.at(2, at), p.at(3, at));
                    l[i] = a as f32;
                    r[i] = b as f32;
                }
            }
            Voice::Filter(f) => {
                for i in 0..l.len() {
                    let at = from + i as u64;
                    let (a, b) = f.tick(l[i] as f64, r[i] as f64, p.at(0, at), p.at(1, at), p.at(2, at), p.at(3, at), p.at(4, at), p.at(5, at), p.at(6, at));
                    l[i] = a as f32;
                    r[i] = b as f32;
                }
            }
        }
    }
}

enum Body {
    Voice(Box<Voice>),
    Eq(Box<eq::Eq>),
    Dyn(Box<Dyn>),
    Rev(Box<Rev>),
    Echo(Box<Echo>),
    Plug(Box<Plug>),
    Hw(Box<Hw>),
}

/// Een hardware-insert (hwinsert.rs). Live: sturen op het volgnummer, `delay` later terug lezen. Offline (export,
/// freeze): het geluid ongemoeid, even ver vertraagd, zodat het op dezelfde plek blijft.
struct Hw {
    /// Het vak in de bank (live), of None (offline, of alle vakken bezet: dan ook ongemoeid).
    slot: Option<usize>,
    delay: u64,
    line: Vec<[f32; 2]>,
    at: usize,
}

impl Hw {
    fn new(params: &[f64; MAX_PARAMS], sample_rate: u32, realtime: bool) -> Hw {
        let rt = (params[5].max(0.0) * sample_rate as f64 / 1000.0).round() as u64;
        let bank = &crate::hwinsert::BANK;
        let delay = bank.delay_for(rt, crate::engine::block_for(sample_rate));
        let slot = if realtime { bank.acquire(params[0].max(0.0) as u32, params[1].max(0.0) as u32, params[2] >= 0.5, rt) } else { None };
        let line = if slot.is_none() { vec![[0.0; 2]; delay.max(1) as usize] } else { vec![] };
        Hw { slot, delay, line, at: 0 }
    }

    fn process(&mut self, p: &FxPlan, from: u64, l: &mut [f32], r: &mut [f32], stereo: bool) {
        let bank = &crate::hwinsert::BANK;
        match (self.slot, crate::hwinsert::seq()) {
            (Some(k), Some(s0)) => {
                for i in 0..l.len() {
                    let at = from + i as u64;
                    let (sg, rg) = (db_gain(p.at(3, at)), db_gain(p.at(4, at)));
                    let s = s0 + i as u64;
                    let (a, b) = (l[i], if stereo { r[i] } else { l[i] });
                    bank.send(k, s, a * sg, b * sg);
                    let (x, y) = s.checked_sub(self.delay).and_then(|q| bank.returned(k, q)).unwrap_or((0.0, 0.0));
                    l[i] = x * rg;
                    r[i] = y * rg;
                }
            }
            (Some(_), None) => {
                // Live maar zonder volgnummer (rekenen in de uitgang zelf): stil, zoals een apparaat dat niets terugstuurt.
                l.fill(0.0);
                r.fill(0.0);
            }
            (None, _) => {
                let n = self.line.len();
                for i in 0..l.len() {
                    let x = [l[i], if stereo { r[i] } else { l[i] }];
                    let y = std::mem::replace(&mut self.line[self.at], x);
                    self.at = (self.at + 1) % n;
                    l[i] = y[0];
                    r[i] = y[1];
                }
            }
        }
    }
}

impl Drop for Hw {
    fn drop(&mut self) {
        if let Some(k) = self.slot {
            crate::hwinsert::BANK.release(k);
        }
    }
}

/// Eén effect met zijn toestand. Gemaakt buiten de audiothread.
pub struct FxUnit {
    pub kind: Kind,
    body: Body,
    /// Zoveel monsters stilte kwam er binnen; na de naklank rekent hij niet meer.
    idle: u64,
    tail: u64,
}

impl FxUnit {
    pub fn new(kind: Kind, params: &[f64; MAX_PARAMS], sample_rate: u32) -> FxUnit {
        Self::with_profile(kind, params, None, sample_rate)
    }

    /// Zoals `new`, met het ruisprofiel van een ruisonderdrukking.
    pub fn with_profile(kind: Kind, params: &[f64; MAX_PARAMS], profile: Option<&[f64]>, sample_rate: u32) -> FxUnit {
        let sr = sample_rate as f64;
        let (body, tail) = match kind {
            // Stemeffecten rekenen ook in stilte door (geen naklank om af te wachten): zo blijft
            // hun toestand gelijk aan die van de browser, die altijd doorrekent.
            Kind::DeEss => (Body::Voice(Box::new(Voice::DeEss(voice::DeEsser::new(sample_rate)))), u64::MAX),
            Kind::Gate => (Body::Voice(Box::new(Voice::Gate(voice::Gate::new(sample_rate)))), u64::MAX),
            Kind::Denoise => (Body::Voice(Box::new(Voice::Denoise(voice::Denoise::new(profile)))), u64::MAX),
            Kind::Tune => (Body::Voice(Box::new(Voice::Tune(tune::Tune::new(sample_rate)))), u64::MAX),
            // Modulatie: ook altijd doorrekenen, zodat de LFO gelijk loopt met die van de browser.
            Kind::Chorus => (Body::Voice(Box::new(Voice::Delay(modfx::ModDelay::new(sample_rate), false))), u64::MAX),
            Kind::Flanger => (Body::Voice(Box::new(Voice::Delay(modfx::ModDelay::new(sample_rate), true))), u64::MAX),
            Kind::Phaser => (Body::Voice(Box::new(Voice::Phaser(modfx::ModPhaser::new(sample_rate)))), u64::MAX),
            Kind::Tremolo => (Body::Voice(Box::new(Voice::Trem(modfx::ModTrem::new(sample_rate)))), u64::MAX),
            Kind::AutoFilter => (Body::Voice(Box::new(Voice::Filter(modfx::ModFilter::new(sample_rate)))), u64::MAX),
            Kind::Saturate => (Body::Voice(Box::new(Voice::Sat(satfx::Saturate::new(sample_rate)))), u64::MAX),
            Kind::Multiband => (Body::Voice(Box::new(Voice::Mb(mbfx::Multiband::new(sample_rate)))), u64::MAX),
            Kind::Amp => (Body::Voice(Box::new(Voice::Amp(ampfx::Amp::new(sample_rate)))), u64::MAX),
            Kind::Eq => (Body::Eq(Box::new(eq::Eq::new(sr))), sample_rate as u64),
            Kind::Comp | Kind::Limiter => {
                let c = Compressor::new(sample_rate);
                let tail = sample_rate as u64 + c.latency() as u64;
                (Body::Dyn(Box::new(Dyn { c, limiter: kind == Kind::Limiter })), tail)
            }
            Kind::Reverb => {
                let ir = reverb::impulse(params[0], params[2], sample_rate);
                let scale = reverb::normalization(&ir, sample_rate);
                let conv = Convolver::new(&ir, scale);
                let tail = (conv.frames() + 512) as u64 + (0.5 * sr) as u64;
                (Body::Rev(Box::new(Rev { conv, pre: [DelayLine::new(0.5, sample_rate), DelayLine::new(0.5, sample_rate)] })), tail)
            }
            Kind::Delay => (
                Body::Echo(Box::new(Echo {
                    line: [DelayLine::new(2.5, sample_rate), DelayLine::new(2.5, sample_rate)],
                    lp: Default::default(),
                    tone: f32::NAN,
                    hist: [[0.0; FEEDBACK_LAG]; 2],
                    h: 0,
                    sr,
                })),
                0,
            ),
            Kind::Plugin => unreachable!("plug-ins maakt FxPass met de brug"),
            Kind::HwInsert => (Body::Hw(Box::new(Hw::new(params, sample_rate, false))), u64::MAX),
        };
        FxUnit { kind, body, idle: 0, tail }
    }

    /// Terug naar stilte (bij het starten van afspelen of springen).
    pub fn reset(&mut self) {
        self.idle = 0;
        match &mut self.body {
            Body::Eq(e) => e.reset(),
            Body::Dyn(d) => d.c.reset(),
            Body::Voice(v) => v.reset(),
            Body::Rev(r) => {
                r.conv.reset();
                r.pre.iter_mut().for_each(|d| d.reset());
            }
            Body::Echo(e) => {
                e.line.iter_mut().for_each(|d| d.reset());
                e.lp.iter_mut().for_each(|b| b.reset());
                e.hist = [[0.0; FEEDBACK_LAG]; 2];
                e.h = 0;
            }
            Body::Plug(p) => p.bridge.reset(p.slot),
            Body::Hw(h) => {
                h.line.iter_mut().for_each(|v| *v = [0.0; 2]);
                h.at = 0;
            }
        }
    }

    /// Hoeveel monsters later het geluid uitkomt (alleen bij plug-ins van anderen; atomisch gelezen).
    pub fn latency(&self) -> u32 {
        match &self.body {
            Body::Plug(p) => p.bridge.latency(p.slot),
            Body::Hw(h) => h.delay as u32,
            _ => 0,
        }
    }

    /// Of de uitgang twee kanalen is als de ingang `stereo` is.
    fn widens(&self) -> bool {
        matches!(self.kind, Kind::Comp | Kind::Limiter | Kind::Reverb | Kind::DeEss | Kind::Gate | Kind::Denoise | Kind::Tune | Kind::Chorus | Kind::Flanger | Kind::Phaser | Kind::Tremolo | Kind::AutoFilter | Kind::Saturate | Kind::Multiband | Kind::Amp | Kind::HwInsert)
    }

    /// `l` (en `r` bij stereo) in plaats doorrekenen; monster i ligt op `from + i`.
    /// Geeft terug of het daarna stereo is.
    /// Bij een plug-in van anderen: zijn host, zijn vak, live of offline, en de samplerate.
    fn plug(&self) -> Option<(&Arc<Bridge>, usize, bool, f64)> {
        match &self.body {
            Body::Plug(p) => Some((&p.bridge, p.slot, p.realtime, p.sr)),
            _ => None,
        }
    }

    /// Of het een plug-in van anderen is met een open venster.
    pub fn window_open(&self) -> bool {
        self.plug().is_some_and(|(b, s, _, _)| b.window_open(s))
    }

    /// De host van een plug-in van anderen (voor het transport).
    pub fn bridge(&self) -> Option<&Arc<Bridge>> {
        self.plug().map(|p| p.0)
    }

    pub fn process(&mut self, p: &FxPlan, from: u64, l: &mut [f32], r: &mut [f32], stereo: bool) -> bool {
        self.process_keyed(p, from, l, r, stereo, None)
    }

    /// Zoals `process`, met de sleutel van een sidechain (alleen de compressor en plug-ins
    /// van anderen gebruiken hem).
    pub fn process_keyed(&mut self, p: &FxPlan, from: u64, l: &mut [f32], r: &mut [f32], stereo: bool, key: Option<(&[f32], &[f32])>) -> bool {
        if let Body::Plug(pl) = &mut self.body {
            // Van een plug-in weten we niet hoe lang hij naklinkt: altijd rekenen.
            return pl.process(l, r, stereo, key);
        }
        let n = l.len() as u64;
        let out_stereo = stereo || self.widens();
        // Met een sleutel die klinkt rekent hij door: de omhullende volgt de sleutel ook in stilte.
        let silent = l.iter().all(|v| *v == 0.0) && (!stereo || r.iter().all(|v| *v == 0.0)) && key.is_none_or(|(kl, kr)| kl.iter().chain(kr.iter()).all(|v| *v == 0.0));
        if silent {
            let tail = match &self.body {
                Body::Echo(e) => e.tail(p, from),
                _ => self.tail,
            };
            if self.idle >= tail {
                if out_stereo && !stereo {
                    r.fill(0.0);
                }
                return out_stereo;
            }
            self.idle += n;
        } else {
            self.idle = 0;
        }
        match &mut self.body {
            Body::Eq(e) => e.process(p, from, l, r, stereo),
            Body::Dyn(d) => d.process(p, from, l, r, stereo, key),
            Body::Voice(v) => v.process(p, from, l, r, stereo),
            Body::Rev(v) => v.process(p, from, l, r, stereo),
            Body::Echo(e) => e.process(p, from, l, r, stereo),
            Body::Hw(h) => h.process(p, from, l, r, stereo),
            Body::Plug(_) => {}
        }
        out_stereo
    }
}

/// De effecten zoals de audiothread ze bezit: een vast aantal vakken.
pub type Rack = [Option<Box<FxUnit>>];

/// Hoeveel monsters een keten het geluid later geeft, voor de compensatie (PDC).
/// Alleen plug-ins van anderen tellen: de eigen compressor kijkt 6 ms vooruit,
/// maar de export (Web Audio) compenseert dat ook niet, en ze moeten gelijk klinken.
/// Het vak van een instrument-plug-in: het eerste plan van de keten, als dat een geladen
/// plug-in van anderen is (zie instrument.rs).
pub fn instrument_slot<'a>(chain: &[FxPlan], rack: &'a Rack) -> Option<(&'a Arc<Bridge>, usize)> {
    let p = chain.first().filter(|p| p.kind == Kind::Plugin)?;
    let u = rack.get(p.slot)?.as_ref().filter(|u| u.kind == p.kind)?;
    u.plug().map(|(b, s, _, _)| (b, s))
}

pub fn chain_latency(chain: &[FxPlan], rack: &Rack) -> u32 {
    let mut n = 0u32;
    for p in chain {
        if let Some(Some(u)) = rack.get(p.slot) {
            if u.kind == p.kind {
                n = n.saturating_add(u.latency());
            }
        }
    }
    n.min(MAX_COMPENSATION)
}

/// Meer compenseren we niet (twee seconden op 48 kHz): een plug-in die meer
/// opgeeft is stuk of bedoelt iets anders.
pub const MAX_COMPENSATION: u32 = 96_000;

/// Een rij plug-ins van anderen vanaf `chain[i]` die achter elkaar staan en in dezelfde
/// host zitten: de host, hun vakken en hoeveel, en of het live is (met de samplerate).
fn plug_run<'a>(chain: &[FxPlan], rack: &'a Rack, i: usize) -> Option<(&'a Arc<Bridge>, [usize; MAX_RUN], usize, bool, f64)> {
    let unit = |q: &FxPlan| rack.get(q.slot).and_then(|u| u.as_ref()).filter(|u| u.kind == q.kind).and_then(|u| u.plug());
    let (bridge, first, realtime, sr) = unit(chain.get(i)?)?;
    let mut slots = [0usize; MAX_RUN];
    slots[0] = first;
    let mut n = 1;
    // `OHMYDAW_NO_CHAIN=1`: elke plug-in een eigen verzoek (om te vergelijken). Een plug-in
    // met een sidechain krijgt altijd een eigen verzoek (met de sleutel erbij).
    while !no_chain() && n < MAX_RUN && i + n < chain.len() && chain[i].key.is_none() && chain[i + n].key.is_none() {
        match unit(&chain[i + n]) {
            Some((b, s, _, _)) if Arc::ptr_eq(b, bridge) => {
                slots[n] = s;
                n += 1;
            }
            _ => break,
        }
    }
    Some((bridge, slots, n, realtime, sr))
}

/// Automation van plug-ins van anderen: voor de rij `chain[i..i + n]` de waarden op monster `from` in het gedeelde
/// geheugen (de host neemt ze één keer). Mag in de audiothread: vaste ruimte, alleen atomics.
fn push_params(chain: &[FxPlan], rack: &Rack, i: usize, n: usize, from: u64) {
    use ohmydaw_plugins::shm::MAX_PARAMS;
    for q in chain.iter().skip(i).take(n) {
        if q.pcurves.is_empty() {
            continue;
        }
        let Some((bridge, slot, _, _)) = rack.get(q.slot).and_then(|u| u.as_ref()).filter(|u| u.kind == q.kind).and_then(|u| u.plug()) else { continue };
        let mut buf = [(0u32, 0f32); MAX_PARAMS];
        let mut k = 0;
        for (id, c) in &q.pcurves {
            if k == MAX_PARAMS {
                break;
            }
            buf[k] = (*id, c.raw_at(from as f64).clamp(0.0, 1.0) as f32);
            k += 1;
        }
        bridge.set_params(slot, &buf[..k]);
    }
}

/// Hoe lang een verzoek mag duren: tot de wachtgrens van de buffer als die er is
/// (stap 6c), anders live 60% van de buffertijd en offline ruim.
fn budget_for(deadline: Option<Instant>, realtime: bool, frames: usize, sr: f64) -> Duration {
    match deadline {
        Some(d) => d.saturating_duration_since(Instant::now()),
        None if realtime => Duration::from_secs_f64(frames as f64 / sr * 0.6),
        None => Duration::from_secs(10),
    }
}

/// De wachtgrens voor een hele buffer van `frames` monsters, als er een plug-in van
/// anderen in de keten staat: live 60% van de buffertijd, offline tien seconden.
pub fn chain_deadline(chain: &[FxPlan], rack: &Rack, start: Instant, frames: usize) -> Option<Instant> {
    (0..chain.len()).find_map(|i| plug_run(chain, rack, i)).map(|(_, _, _, realtime, sr)| start + budget_for(None, realtime, frames, sr))
}

/// Een keten door: elk plan met zijn effect uit het rek (ontbreekt het, of is
/// het van een andere soort, dan gaat het geluid er ongemoeid langs). Met een
/// `deadline` wacht de keten op plug-ins van anderen hooguit tot dan.
pub fn run_chain(chain: &[FxPlan], rack: &mut Rack, from: u64, l: &mut [f32], r: &mut [f32], stereo: bool, deadline: Option<Instant>) -> bool {
    run_chain_keyed(chain, rack, from, l, r, stereo, deadline, Keys::NONE)
}

/// Zoals `run_chain`, met de sleutels van sidechains in deze keten.
#[allow(clippy::too_many_arguments)]
pub fn run_chain_keyed(chain: &[FxPlan], rack: &mut Rack, from: u64, l: &mut [f32], r: &mut [f32], mut stereo: bool, deadline: Option<Instant>, keys: Keys) -> bool {
    let mut i = 0;
    while i < chain.len() {
        let p = &chain[i];
        let key = keys.of(p, l.len());
        // Plug-ins van anderen die achter elkaar staan en in dezelfde host zitten: in één
        // verzoek (stap 6b). Lukt dat niet, dan ongemoeid door.
        if let Some((bridge, slots, n, realtime, sr)) = plug_run(chain, rack, i) {
            push_params(chain, rack, i, n, from);
            let budget = budget_for(deadline, realtime, l.len(), sr);
            let out = match key {
                Some(k) => bridge.process_keyed(slots[0], l, r, stereo, k, budget),
                None if n > 1 => bridge.process_chain(&slots[..n], l, r, stereo, budget),
                None => bridge.process(slots[0], l, r, stereo, budget),
            };
            stereo = out.unwrap_or(stereo);
            i += n;
            continue;
        }
        if let Some(Some(u)) = rack.get_mut(p.slot) {
            if u.kind == p.kind {
                stereo = u.process_keyed(p, from, l, r, stereo, key);
            }
        }
        i += 1;
    }
    stereo
}

/// Stap 5: een keten zonder plug-ins van anderen vanaf een werkthread. Raakt alleen de
/// vakken van deze keten aan (via de wijzer, niet via het hele rek), zodat sporen met
/// eigen vakken tegelijk kunnen. Zelfde uitkomst als `run_chain` voor zo'n keten.
///
/// # Safety
/// `rack` wijst naar `len` vakken die geldig blijven, en geen andere thread raakt de
/// vakken van deze keten tegelijk aan.
pub(crate) unsafe fn run_local(chain: &[FxPlan], rack: *mut Option<Box<FxUnit>>, len: usize, from: u64, l: &mut [f32], r: &mut [f32], mut stereo: bool) -> bool {
    for p in chain {
        if p.slot >= len {
            continue;
        }
        if let Some(u) = (*rack.add(p.slot)).as_mut() {
            if u.kind == p.kind && u.plug().is_none() {
                stereo = u.process(p, from, l, r, stereo);
            }
        }
    }
    stereo
}

/// Een keten die in de bundel van deze buffer staat (stap 6c): tot `at` is gerekend,
/// de rij plug-ins `at..at + n` ligt bij de host.
#[derive(Clone, Copy, Debug)]
pub struct Pending {
    at: usize,
    n: usize,
    stereo: bool,
    batched: bool,
}

/// De hosts met een bundel in deze buffer. Vaste ruimte: vol is vol (dan rekent een
/// keten zoals vroeger), zodat de audiothread nooit geheugen vraagt.
pub struct Hosts(Vec<Arc<Bridge>>);

impl Default for Hosts {
    fn default() -> Hosts {
        Hosts(Vec::with_capacity(MAX_HOSTS))
    }
}

/// Zoveel hosts kunnen tegelijk een bundel hebben.
const MAX_HOSTS: usize = 128;

impl Hosts {
    fn has_room(&self, b: &Arc<Bridge>) -> bool {
        self.0.iter().any(|h| Arc::ptr_eq(h, b)) || self.0.len() < self.0.capacity()
    }
    fn add(&mut self, b: &Arc<Bridge>) {
        if !self.0.iter().any(|h| Arc::ptr_eq(h, b)) && self.0.len() < self.0.capacity() {
            self.0.push(b.clone());
        }
    }
    /// Elke host één seintje: ze rekenen nu allemaal tegelijk.
    pub fn kick(&mut self) {
        for h in &self.0 {
            h.kick();
        }
        // De klonen gaan weg, de hosts zelf niet (het rek houdt ze vast).
        self.0.clear();
    }
}

/// `OHMYDAW_NO_BATCH=1`: geen bundels, elke keten wacht zelf (om te vergelijken).
pub fn no_batch() -> bool {
    static V: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *V.get_or_init(|| std::env::var_os("OHMYDAW_NO_BATCH").is_some())
}

/// Stap 6c, eerste helft: de keten rekenen tot zijn eerste rij plug-ins van anderen en
/// die in de bundel van zijn host zetten. None als er geen plug-in van anderen in staat
/// (of er geen plek is): dan rekent de motor de keten in één keer met `run_chain`, en
/// is er hier nog niets gerekend.
pub fn begin_chain(chain: &[FxPlan], rack: &mut Rack, from: u64, l: &mut [f32], r: &mut [f32], stereo: bool, hosts: &mut Hosts) -> Option<Pending> {
    // Een keten met een sidechain rekent in één keer (de sleutel is er pas als de bron klaar is).
    if no_batch() || l.len() > ohmydaw_plugins::shm::MAX_FRAMES || chain.iter().any(|p| p.key.is_some()) {
        return None;
    }
    let at = (0..chain.len()).find(|&i| plug_run(chain, rack, i).is_some())?;
    if !hosts.has_room(plug_run(chain, rack, at)?.0) {
        return None;
    }
    let stereo = run_chain(&chain[..at], rack, from, l, r, stereo, None);
    let (bridge, slots, n, _, _) = plug_run(chain, rack, at)?;
    push_params(chain, rack, at, n, from);
    let batched = bridge.queue(&slots[..n], l, if stereo { &*r } else { &*l }, stereo);
    if batched {
        hosts.add(bridge);
    }
    Some(Pending { at, n, stereo, batched })
}

/// Stap 6c, tweede helft: de uitkomst van de host ophalen (hooguit tot `deadline`) en de
/// rest van de keten rekenen. Geeft terug of het daarna stereo is.
pub fn finish_chain(chain: &[FxPlan], rack: &mut Rack, from: u64, l: &mut [f32], r: &mut [f32], p: Pending, deadline: Instant) -> bool {
    let mut stereo = p.stereo;
    if let Some((bridge, slots, n, _, _)) = plug_run(chain, rack, p.at) {
        let slots = &slots[..n.min(p.n)];
        let got = bridge.collect(slots, l, r, stereo, p.batched.then_some(deadline));
        stereo = got.unwrap_or(stereo);
    }
    run_chain(&chain[p.at + p.n..], rack, from, l, r, stereo, Some(deadline))
}

/// Zoveel plug-ins hoogstens in één verzoek.
const MAX_RUN: usize = 16;

/// `OHMYDAW_NO_CHAIN=1`: plug-ins altijd één voor één (om te vergelijken).
fn no_chain() -> bool {
    static V: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *V.get_or_init(|| std::env::var_os("OHMYDAW_NO_CHAIN").is_some())
}

/// Wat een effect uniek maakt: alleen de galm wordt opnieuw gemaakt als zijn
/// grootte of klank verandert (dan is het een andere impuls).
#[derive(Clone, Copy, PartialEq, Debug)]
struct Sig {
    kind: Kind,
    a: u64,
    b: u64,
}

/// Houdt bij welk effect in welk vak zit. Leeft naast de motor, buiten de audiothread.
pub struct FxBuilder {
    sample_rate: u32,
    /// Het programma dat als plug-in-host start (`--plughost`); standaard dit programma zelf.
    pub plughost: Option<PathBuf>,
    /// Live (een geluidskaart wacht) of offline (exporteren: wachten mag).
    pub realtime: bool,
    /// De hostprocessen (docs/zware-sessies.md, stap 6): meer dan één, zodat er geen grens
    /// van 256 plug-ins is, een crash maar een deel raakt, en ze op meer kernen rekenen.
    bridges: Vec<Arc<Bridge>>,
    /// De host voor de keten die nu gebouwd wordt: een spoor houdt zijn plug-ins bij elkaar.
    chain_host: Option<Arc<Bridge>>,
    /// Per insert-id: in welk vak van de host zijn plug-in zit.
    plugins: HashMap<String, (Arc<Bridge>, Loaded)>,
    /// ARA: het laatste model per effect, om alleen bij een verschil bij te werken.
    ara_models: HashMap<String, ohmydaw_plugins::ara::Model>,
    /// Per insert-id: waarom zijn plug-in niet laadde.
    pub errors: HashMap<String, String>,
    live: HashMap<String, (usize, Sig)>,
    free: Vec<usize>,
    /// Vakken die net vrijkwamen: pas bij de volgende ronde weer uit te delen,
    /// zodat een oud arrangement nooit een nieuw effect in zijn vak vindt.
    cooling: Vec<usize>,
    next: usize,
}

/// Een bericht voor de audiothread: vak `slot` krijgt dit effect (of wordt leeg).
pub type FxMsg = (usize, Option<Box<FxUnit>>);

impl FxBuilder {
    pub fn new(sample_rate: u32) -> FxBuilder {
        FxBuilder {
            sample_rate,
            plughost: std::env::var_os("OHMYDAW_PLUGHOST").map(PathBuf::from),
            realtime: true,
            bridges: vec![],
            chain_host: None,
            plugins: HashMap::new(),
            ara_models: HashMap::new(),
            errors: HashMap::new(),
            live: HashMap::new(),
            free: vec![],
            cooling: vec![],
            next: 0,
        }
    }

    /// De host voor een nieuwe plug-in: die van de keten die nu gebouwd wordt, anders de
    /// minst drukke; zitten ze allemaal op `PER_HOST`, dan een nieuwe (tot `max_hosts`).
    fn bridge(&mut self) -> Result<Arc<Bridge>, String> {
        if let Some(b) = &self.chain_host {
            if b.count() < ohmydaw_plugins::shm::MAX_SLOTS {
                return Ok(b.clone());
            }
        }
        let least = self.bridges.iter().min_by_key(|b| b.count()).cloned();
        let b = match least {
            Some(b) if b.count() < per_host() || (self.bridges.len() >= max_hosts() && b.count() < ohmydaw_plugins::shm::MAX_SLOTS) => b,
            _ => {
                let exe = match &self.plughost {
                    Some(p) => p.clone(),
                    None => std::env::current_exe().map_err(|e| e.to_string())?,
                };
                let b = Bridge::start(&exe, self.sample_rate, ohmydaw_plugins::shm::MAX_FRAMES as u32).map_err(|e| e.to_string())?;
                self.bridges.push(b.clone());
                b
            }
        };
        self.chain_host = Some(b.clone());
        Ok(b)
    }

    /// De plug-in achter een insert en zijn vak in de host (om zijn toestand te vragen).
    pub fn plugin(&self, effect_id: &str) -> Option<(Arc<Bridge>, Loaded)> {
        self.plugins.get(effect_id).cloned()
    }

    /// Knoppen die de gebruiker in vensters van plug-ins aanraakte, per insert-id: (insert, parameter, waarde, GESTURE_*).
    pub fn plugin_touches(&self) -> Vec<(String, u32, f64, u8)> {
        let mut out = vec![];
        for b in &self.bridges {
            for (slot, id, v, phase) in b.take_touches() {
                if let Some((key, _)) = self.plugins.iter().find(|(_, (bb, l))| Arc::ptr_eq(bb, b) && l.slot == slot) {
                    out.push((key.clone(), id, v, phase));
                }
            }
        }
        out
    }

    /// Alle hosts die er nu zijn.
    pub fn bridges(&self) -> Vec<Arc<Bridge>> {
        self.bridges.clone()
    }

    /// Alle inserts met een geladen plug-in.
    pub fn plugin_ids(&self) -> Vec<String> {
        self.plugins.keys().cloned().collect()
    }

    /// Hoe vaak een host te laat was (dan klonk die buffer zonder zijn plug-ins), en hoeveel hosts er zijn.
    pub fn plugin_late(&self) -> (u64, usize) {
        (self.bridges.iter().map(|b| b.late.load(std::sync::atomic::Ordering::Relaxed)).sum(), self.bridges.len())
    }

    /// Wat de host uit zichzelf meldde (gecrasht, opnieuw, toestand veranderd).
    pub fn plugin_events(&self) -> Vec<ohmydaw_plugins::bridge::Event> {
        self.bridges.iter().flat_map(|b| b.take_events()).collect()
    }

    fn make_plugin(&mut self, key: &str, r: &PluginRef) -> Option<FxUnit> {
        let made = self.bridge().and_then(|b| {
            let loaded = b.load(LoadSpec { format: r.format.clone(), path: r.path.clone(), id: r.id.clone(), state: r.state.clone(), ara: r.ara.clone() })?;
            Ok((b, loaded))
        });
        match made {
            Ok((bridge, loaded)) => {
                self.errors.remove(key);
                match &r.ara {
                    Some(a) if loaded.ara => {
                        self.ara_models.insert(key.to_string(), a.model.clone());
                    }
                    _ => {
                        self.ara_models.remove(key);
                    }
                }
                self.plugins.insert(key.to_string(), (bridge.clone(), loaded.clone()));
                let body = Body::Plug(Box::new(Plug { bridge, slot: loaded.slot, sr: self.sample_rate as f64, realtime: self.realtime }));
                Some(FxUnit { kind: Kind::Plugin, body, idle: 0, tail: u64::MAX })
            }
            Err(e) => {
                self.errors.insert(key.to_string(), e);
                None
            }
        }
    }

    /// ARA: het model van een geladen plug-in bijwerken als het veranderde (niet op de audiothread).
    fn ara_update(&mut self, key: &str, model: &ohmydaw_plugins::ara::Model) {
        if self.ara_models.get(key) == Some(model) {
            return;
        }
        let Some((bridge, loaded)) = self.plugins.get(key) else { return };
        if !loaded.ara {
            return;
        }
        match bridge.ara_update(loaded.slot, model) {
            Ok(()) => {
                self.errors.remove(key);
                self.ara_models.insert(key.to_string(), model.clone());
            }
            Err(e) => {
                self.errors.insert(key.to_string(), e);
            }
        }
    }

    /// Een ronde: alle inserts van een nieuw arrangement langs.
    pub fn pass(&mut self) -> FxPass<'_> {
        let free = std::mem::take(&mut self.cooling);
        self.free.extend(free);
        FxPass { b: self, seen: HashMap::new(), used: HashSet::new(), msgs: vec![] }
    }
}

pub struct FxPass<'a> {
    b: &'a mut FxBuilder,
    seen: HashMap<String, usize>,
    used: HashSet<String>,
    msgs: Vec<FxMsg>,
}

impl FxPass<'_> {
    /// De plannen voor een keten inserts. Uitgezette (bypass) en onbekende
    /// effecten tellen niet mee, net als in `connectChain`.
    pub fn chain(&mut self, specs: &[FxSpec]) -> Vec<FxPlan> {
        let sr = self.b.sample_rate;
        // Een nieuwe keten: zijn plug-ins komen samen in één host (zie FxBuilder::bridge).
        self.b.chain_host = None;
        let mut out = vec![];
        for s in specs {
            if s.bypass {
                continue;
            }
            let Some(kind) = Kind::parse(&s.kind) else { continue };
            // Hetzelfde id twee keer (zou niet mogen): elk een eigen effect.
            let n = self.seen.entry(s.id.clone()).or_insert(0);
            *n += 1;
            let key = if *n == 1 { s.id.clone() } else { format!("{}#{}", s.id, n) };
            self.used.insert(key.clone());
            let names = kind.params();
            let mut vals = [0f64; MAX_PARAMS];
            for (i, (name, def)) in names.iter().enumerate() {
                vals[i] = s.params.get(*name).copied().filter(|v| v.is_finite()).unwrap_or(*def);
            }
            let curves: [Option<Curve>; MAX_PARAMS] =
                std::array::from_fn(|i| names.get(i).and_then(|(name, _)| s.auto.get(*name)).and_then(|pts| Curve::new(pts, sr, false)));
            let sig = match (kind, &s.plugin) {
                (Kind::Reverb, _) => Sig { kind, a: vals[0].to_bits(), b: vals[2].to_bits() },
                (Kind::Plugin, Some(r)) => {
                    let mut h = std::collections::hash_map::DefaultHasher::new();
                    (&r.format, &r.path, &r.id).hash(&mut h);
                    Sig { kind, a: h.finish(), b: 0 }
                }
                (Kind::Plugin, None) => continue,
                // Andere kanalen of een andere rondgang: een nieuwe insert (de vertraging verandert mee).
                (Kind::HwInsert, _) => {
                    let mut h = std::collections::hash_map::DefaultHasher::new();
                    (vals[0].to_bits(), vals[1].to_bits(), vals[2].to_bits(), vals[5].to_bits()).hash(&mut h);
                    Sig { kind, a: h.finish(), b: self.b.realtime as u64 }
                }
                // Een ander ruisprofiel is een nieuw effect.
                (Kind::Denoise, _) => {
                    let mut h = std::collections::hash_map::DefaultHasher::new();
                    for v in s.profile.iter().flatten() {
                        v.to_bits().hash(&mut h);
                    }
                    Sig { kind, a: h.finish(), b: s.profile.as_ref().map_or(0, |p| p.len() as u64) }
                }
                _ => Sig { kind, a: 0, b: 0 },
            };
            let live = self.b.live.get(&key).cloned();
            let slot = match live.as_ref() {
                Some((slot, old)) if *old == sig => {
                    // ARA: zelfde plug-in, ander model (regions verplaatst, takes erbij): de host werkt het bij.
                    if let Some(a) = s.plugin.as_ref().and_then(|p| p.ara.as_ref()) {
                        self.b.ara_update(&key, &a.model);
                    }
                    Some(*slot)
                }
                found => {
                    if let Some((slot, _)) = found {
                        // Zelfde effect, andere impuls: het oude vak gaat leeg.
                        let slot = *slot;
                        self.msgs.push((slot, None));
                        self.b.cooling.push(slot);
                        self.b.live.remove(&key);
                    }
                    let slot = self.b.free.pop().or_else(|| {
                        (self.b.next < MAX_FX_SLOTS).then(|| {
                            self.b.next += 1;
                            self.b.next - 1
                        })
                    });
                    let unit = match (kind, &s.plugin) {
                        (Kind::Plugin, Some(r)) => self.b.make_plugin(&key, r),
                        (Kind::HwInsert, _) => Some(FxUnit { kind, body: Body::Hw(Box::new(Hw::new(&vals, sr, self.b.realtime))), idle: 0, tail: u64::MAX }),
                        _ => Some(FxUnit::with_profile(kind, &vals, s.profile.as_deref(), sr)),
                    };
                    match (slot, unit) {
                        (Some(slot), Some(unit)) => {
                            self.msgs.push((slot, Some(Box::new(unit))));
                            self.b.live.insert(key.clone(), (slot, sig));
                            Some(slot)
                        }
                        (Some(slot), None) => {
                            // Laadde niet: het vak blijft vrij, het geluid gaat erlangs.
                            self.b.free.push(slot);
                            None
                        }
                        _ => None,
                    }
                }
            };
            if let Some(slot) = slot {
                let moving = curves.iter().any(|c| c.is_some());
                let sc = if matches!(kind, Kind::Comp | Kind::Plugin) { s.key.clone() } else { None };
                // Een plug-in van anderen: de lijnen per parameter-id (de sleutel is het getal), hooguit MAX_PARAMS.
                let pcurves = if kind == Kind::Plugin {
                    let mut v: Vec<(u32, Curve)> = s.auto.iter().filter_map(|(k, pts)| Some((k.parse::<u32>().ok()?, Curve::new(pts, sr, false)?))).collect();
                    v.sort_by_key(|x| x.0);
                    v.truncate(ohmydaw_plugins::shm::MAX_PARAMS);
                    v
                } else {
                    vec![]
                };
                let meter = if self.b.realtime && kind == Kind::Multiband { crate::fxmeter::id_hash(&s.id) } else { crate::fxmeter::OFF };
                out.push(FxPlan { slot, kind, vals, curves, moving, sc, key: None, pcurves, meter });
            }
        }
        out
    }

    /// Klaar: effecten die niet meer voorkwamen gaan uit hun vak. Geeft de
    /// berichten voor de audiothread, in volgorde.
    pub fn finish(mut self) -> Vec<FxMsg> {
        let gone: Vec<String> = self.b.live.keys().filter(|k| !self.used.contains(*k)).cloned().collect();
        for k in gone {
            if let Some((slot, _)) = self.b.live.remove(&k) {
                self.msgs.push((slot, None));
                self.b.cooling.push(slot);
            }
            self.b.plugins.remove(&k);
        }
        self.msgs
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(id: &str, kind: &str, params: &[(&str, f64)]) -> FxSpec {
        FxSpec { id: id.into(), kind: kind.into(), bypass: false, params: params.iter().map(|(k, v)| (k.to_string(), *v)).collect(), auto: HashMap::new(), plugin: None, key: None , profile: None }
    }

    #[test]
    fn een_effect_houdt_zijn_vak_zolang_het_bestaat() {
        let mut b = FxBuilder::new(48000);
        let mut p = b.pass();
        let plans = p.chain(&[spec("a", "eq", &[]), spec("b", "delay", &[])]);
        let msgs = p.finish();
        assert_eq!(plans.iter().map(|p| p.slot).collect::<Vec<_>>(), vec![0, 1]);
        assert_eq!(msgs.len(), 2);
        // Schuif verzet: zelfde vak, geen nieuw effect.
        let mut p = b.pass();
        let plans = p.chain(&[spec("a", "eq", &[("b1on", 1.0)]), spec("b", "delay", &[])]);
        assert!(p.finish().is_empty());
        assert_eq!(plans[0].slot, 0);
        assert_eq!(plans[0].at(0, 0), 1.0);
        // "a" weg: zijn vak gaat leeg en wordt pas een ronde later weer gebruikt.
        let mut p = b.pass();
        p.chain(&[spec("b", "delay", &[]), spec("c", "comp", &[])]);
        let msgs = p.finish();
        assert!(msgs.iter().any(|(s, u)| *s == 0 && u.is_none()));
        assert!(msgs.iter().any(|(s, u)| *s == 2 && u.is_some()));
        let mut p = b.pass();
        let plans = p.chain(&[spec("b", "delay", &[]), spec("c", "comp", &[]), spec("d", "eq", &[])]);
        p.finish();
        assert_eq!(plans[2].slot, 0);
    }

    #[test]
    fn een_andere_galm_is_een_nieuw_effect() {
        let mut b = FxBuilder::new(48000);
        let mut p = b.pass();
        p.chain(&[spec("r", "reverb", &[("size", 1.0)])]);
        p.finish();
        let mut p = b.pass();
        // Alleen mix: zelfde effect.
        p.chain(&[spec("r", "reverb", &[("size", 1.0), ("mix", 50.0)])]);
        assert!(p.finish().is_empty());
        // Grootte: nieuw vak, oude leeg.
        let mut p = b.pass();
        let plans = p.chain(&[spec("r", "reverb", &[("size", 2.0)])]);
        let msgs = p.finish();
        assert_eq!(plans[0].slot, 1);
        assert!(msgs.iter().any(|(s, u)| *s == 0 && u.is_none()));
    }

    #[test]
    fn uitgezet_effect_doet_niet_mee() {
        let mut b = FxBuilder::new(48000);
        let mut p = b.pass();
        let mut s = spec("a", "eq", &[]);
        s.bypass = true;
        assert!(p.chain(&[s, spec("x", "onbekend", &[])]).is_empty());
    }

    #[test]
    fn eq_met_alles_op_nul_laat_het_volume_gelijk() {
        // Lage snee op 20 Hz met Q 1 (+1 dB daar), planken en piek op 0 dB:
        // een toon van 1 kHz komt er (na het inschakelen) vrijwel gelijk uit.
        let mut b = FxBuilder::new(48000);
        let mut p = b.pass();
        let plans = p.chain(&[spec("a", "eq", &[])]);
        let msgs = p.finish();
        let mut rack: Vec<Option<Box<FxUnit>>> = (0..4).map(|_| None).collect();
        for (s, u) in msgs {
            rack[s] = u;
        }
        let n = 48000;
        let x: Vec<f32> = (0..n).map(|i| (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / 48000.0).sin() * 0.5).collect();
        let (mut l, mut r) = (x.clone(), vec![0.0; n]);
        assert!(!run_chain(&plans, &mut rack, 0, &mut l, &mut r, false, None));
        // Even hard (de lage snee schuift de fase op 1 kHz een beetje, niet het volume).
        let rms = |v: &[f32]| (v.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / v.len() as f64).sqrt();
        let ratio = rms(&l[n / 2..]) / rms(&x[n / 2..]);
        assert!((ratio - 1.0).abs() < 0.001, "{ratio}");
    }

    #[test]
    fn multiband_meldt_zijn_indrukking_alleen_live() {
        use crate::fxmeter;
        // Band 1 met drempel -20 en ratio 4 op een constante van 0,5: 10,515 dB eraf (zie mbfx.rs).
        let params: &[(&str, f64)] = &[("b1ratio", 4.0)];
        let id = "mb-meter-proef";
        let run = |realtime: bool| {
            let mut b = FxBuilder::new(48000);
            b.realtime = realtime;
            let mut p = b.pass();
            let plans = p.chain(&[spec(id, "multiband", params)]);
            let mut rack: Vec<Option<Box<FxUnit>>> = (0..4).map(|_| None).collect();
            for (slot, u) in p.finish() {
                rack[slot] = u;
            }
            for _ in 0..40 {
                let mut l = vec![0.5f32; 2400];
                let mut r = vec![0.5f32; 2400];
                run_chain(&plans, &mut rack, 0, &mut l, &mut r, true, None);
            }
        };
        fxmeter::set(7, fxmeter::id_hash(id));
        let (g0, _) = fxmeter::read(7);
        run(false);
        assert_eq!(fxmeter::read(7).0, g0, "een export schrijft geen meter");
        run(true);
        let (g1, v) = fxmeter::read(7);
        assert!(g1 > g0);
        assert!((v[0] as f64 - 10.515).abs() < 0.1, "{v:?}");
        assert!(v[1].abs() < 0.01 && v[3] == 0.0, "{v:?}");
        fxmeter::set(7, fxmeter::OFF);
    }

    #[test]
    fn hardware_insert_live_en_offline() {
        use crate::hwinsert::{seq, set_seq, BANK, NO_SEQ};
        // Uitgang 6 (kanaal 7), ingang 5, mono, -6 dB sturen, rondgang 2 ms = 96 monsters op 48 kHz.
        let params: &[(&str, f64)] = &[("out", 6.0), ("in", 5.0), ("stereo", 0.0), ("send", -6.0), ("latency", 2.0)];
        // Offline: ongemoeid, `delay` monsters later, en de vertraging telt voor de compensatie.
        let mut b = FxBuilder::new(48000);
        b.realtime = false;
        let mut p = b.pass();
        let plans = p.chain(&[spec("hw", "hwinsert", params)]);
        let mut rack: Vec<Option<Box<FxUnit>>> = (0..4).map(|_| None).collect();
        for (slot, u) in p.finish() {
            rack[slot] = u;
        }
        let d = chain_latency(&plans, &rack) as usize;
        assert_eq!(d as u64, BANK.delay_for(96, crate::engine::block_for(48000)));
        let mut l: Vec<f32> = (0..4000).map(|i| (i as f32 * 0.01).sin()).collect();
        let src = l.clone();
        let mut r = vec![0f32; 4000];
        let st = run_chain(&plans, &mut rack, 0, &mut l, &mut r, false, None);
        assert!(st);
        assert!(l[..d].iter().all(|v| *v == 0.0) && (d..4000).all(|i| l[i] == src[i - d] && r[i] == src[i - d]));

        // Live: wat de insert stuurt staat op de uitgang op het moment dat zijn volgnummer klinkt; komt het via de
        // ingang terug (hier: 96 monsters later, zoals gemeten), dan leest de insert het `delay` nummers later terug.
        let mut b = FxBuilder::new(48000);
        let mut p = b.pass();
        let plans = p.chain(&[spec("hw", "hwinsert", params)]);
        let mut rack: Vec<Option<Box<FxUnit>>> = (0..4).map(|_| None).collect();
        for (slot, u) in p.finish() {
            rack[slot] = u;
        }
        let ch = 8;
        let base = crate::hwinsert::fresh_base();
        let mut wire: Vec<f32> = vec![];
        let mut out_all: Vec<f32> = vec![];
        let (mut rendered, mut played) = (0u64, 0u64);
        let sig = |s: u64| ((s as f32) * 0.013).sin() * 0.5;
        for _ in 0..60 {
            // De rekenthread is twee buffers vooruit.
            while rendered < played + 3 * 256 {
                let mut l: Vec<f32> = (0..128).map(|i| sig(rendered + i)).collect();
                let mut r = l.clone();
                set_seq(Some(base + rendered));
                run_chain(&plans, &mut rack, rendered, &mut l, &mut r, false, None);
                set_seq(None);
                out_all.extend_from_slice(&l);
                rendered += 128;
            }
            let seqs: Vec<u64> = (played..played + 256).map(|s| base + s).collect();
            let mut buf = vec![0f32; 256 * ch];
            BANK.output(&seqs, &mut buf, ch, None);
            for f in buf.chunks(ch) {
                wire.push(f[6]);
            }
            // Het apparaat: 96 monsters vertraging op ingang 5.
            let mut inp = vec![0f32; 256 * ch];
            for i in 0..256 {
                let at = (played + i as u64) as i64 - 96;
                if at >= 0 {
                    inp[i * ch + 5] = wire[at as usize];
                }
            }
            BANK.input(&inp, ch, None);
            played += 256;
        }
        assert_eq!(seq(), None);
        let half = 10f32.powf(-6.0 / 20.0);
        // Vanaf `delay`: het signaal van `delay` monsters eerder, met de -6 dB van het sturen.
        let mut n = 0;
        for (i, v) in out_all.iter().enumerate().skip(d + 1024) {
            let want = sig(i as u64 - d as u64) * half;
            assert!((v - want).abs() < 1e-5, "monster {i}: {v} tegen {want}");
            n += 1;
        }
        assert!(n > 5000);
        assert_eq!(BANK.ping_result(), None);
        let _ = NO_SEQ;
    }
}
