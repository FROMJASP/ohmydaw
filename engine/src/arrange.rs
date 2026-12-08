//! Het arrangement: welke stukken geluid (regions) op welk spoor waar klinken,
//! en het mengpaneel erachter (fader, pan, dempen en solo, master).
//!
//! Dezelfde rekenregels als de webkant (`scheduleRegion` in src/lib/comp.ts en
//! de mixer in src/lib/mixer.ts), zodat een stuk in de app en in de browser
//! hetzelfde klinkt:
//! - een region: rechte fades in en uit, zijn eigen volume in dB, en een paar
//!   milliseconden afronding aan de randen tegen tikken;
//! - een spoor: fader in dB, dan pan met de wet van een StereoPannerNode
//!   (mono: gelijk vermogen; stereo: de andere kant schuift erbij);
//! - gedempt is een fader op niets.
//!
//! Wat hier draait in de audiothread alloceert niets: het arrangement is vooraf
//! gebouwd, en elke buffer wordt in vaste kladblokken gerekend.

use std::collections::HashMap;
use std::sync::Arc;

use serde::Deserialize;

use crate::fx::{begin_chain, chain_deadline, chain_latency, finish_chain, run_chain, run_chain_keyed, FxPass, FxPlan, FxSpec, Hosts, Keys, Pending, Rack};
use crate::disk::{DiskSource, Tap, BLOCK};
use crate::varispeed::Kernel;

/// Een take op de samplerate van de motor: uitgepakt in het geheugen (per kanaal
/// een rij), of op schijf (`disk`, zie disk.rs), dan blijft `channels` leeg.
pub struct Sample {
    pub channels: Vec<Vec<f32>>,
    pub disk: Option<Arc<DiskSource>>,
}

impl Sample {
    pub fn mem(channels: Vec<Vec<f32>>) -> Sample {
        Sample { channels, disk: None }
    }
    pub fn from_disk(src: DiskSource) -> Sample {
        Sample { channels: vec![], disk: Some(Arc::new(src)) }
    }
    pub fn frames(&self) -> usize {
        match &self.disk {
            Some(d) => d.frames(),
            None => self.channels.first().map(|c| c.len()).unwrap_or(0),
        }
    }
    pub fn channel_count(&self) -> usize {
        match &self.disk {
            Some(d) => d.channels(),
            None => self.channels.len(),
        }
    }
    /// De golfvorm van monster `from` tot `to` in `buckets` stapjes (zie disk::peak_range).
    /// Niet op de audiothread: kan van schijf lezen.
    pub fn peak_range(&self, from: i64, to: i64, buckets: usize) -> Vec<Vec<f32>> {
        let pk = self.disk.as_ref().map(|d| d.peaks());
        crate::disk::peak_range(&mut self.tap(true), pk.as_deref(), from, to, buckets)
    }

    /// Om monsters te lezen; `sync` leest een ontbrekend blok meteen (alleen offline).
    pub fn tap(&self, sync: bool) -> Tap<'_> {
        Tap::new(&self.channels, self.disk.as_deref(), sync)
    }
}

/// Zoals het scherm een region doorgeeft: alles in seconden.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionSpec {
    pub take_id: String,
    /// Waar hij begint op de tijdbalk.
    pub start: f64,
    /// Vanaf waar in het bestand.
    pub offset: f64,
    pub length: f64,
    pub fade_in: f64,
    pub fade_out: f64,
    /// Vorm van de fades (src/lib/fadeShape.ts); zonder is recht.
    #[serde(default)]
    pub fade_in_shape: Option<FadeShape>,
    #[serde(default)]
    pub fade_out_shape: Option<FadeShape>,
    #[serde(default)]
    pub gain_db: f64,
    /// Clip gain (src/lib/clipGain.ts `gainKnots`): (seconde vanaf `offset` in het bestand, versterking),
    /// recht ertussen, vlak erbuiten. Leeg: geen lijn.
    #[serde(default)]
    pub gain_line: Vec<(f64, f64)>,
    /// Al uitgerekend geluid (een stem): niet afronden aan de randen, anders
    /// verliest de eerste klap van een drumspoor zijn aanslag.
    #[serde(default)]
    pub raw: bool,
    /// Tape-stand: afspeelsnelheid (2 is twee keer zo snel en een octaaf hoger).
    /// `length` en de fades blijven seconden in het bestand; op de tijdbalk duurt
    /// de region `length / rate`. Zonder (of 1): zoals altijd.
    #[serde(default)]
    pub rate: Option<f64>,
    /// Elastisch (time-stretch en transponeren, docs/stretch.md): de toon blijft, de lengte
    /// volgt `warp`. Wordt vooraf uitgerekend (stretch.rs); `rate` geldt dan niet.
    #[serde(default)]
    pub elastic: Option<Elastic>,
}

/// In zoveel rechte stukjes klinkt een gebogen fade, net als `FADE_STEPS` in fadeShape.ts.
pub const FADE_STEPS: usize = 32;

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FadeKind {
    Curve,
    S,
    Eqp,
}

/// Een fadevorm, precies als `shapeGain` in src/lib/fadeShape.ts.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct FadeShape {
    pub kind: FadeKind,
    #[serde(default)]
    pub bend: f64,
}

fn fade_curve(k: f64, x: f64) -> f64 {
    if k.abs() < 1e-9 { x } else { ((k * x).exp() - 1.0) / (k.exp() - 1.0) }
}

impl FadeShape {
    pub fn linear(s: &Option<FadeShape>) -> bool {
        match s {
            None => true,
            Some(s) => s.kind == FadeKind::Curve && s.bend.abs() < 1e-9,
        }
    }
    /// Van 0 (stil) naar 1 (vol).
    pub fn gain(s: &Option<FadeShape>, x: f64) -> f64 {
        let v = x.clamp(0.0, 1.0);
        let Some(s) = s else { return v };
        let k = 6.0 * s.bend;
        match s.kind {
            FadeKind::Eqp => (std::f64::consts::PI / 2.0 * v).sin(),
            FadeKind::S => if v < 0.5 { 0.5 * fade_curve(k, 2.0 * v) } else { 1.0 - 0.5 * fade_curve(k, 2.0 - 2.0 * v) },
            FadeKind::Curve => fade_curve(k, v),
        }
    }
    fn steps(s: &Option<FadeShape>) -> usize {
        if Self::linear(s) { 1 } else { FADE_STEPS }
    }
}

/// Een elastische region.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Elastic {
    /// Oplopende punten (seconden op de tijdbalk vanaf het begin van de region, seconde in
    /// het bestand); de region duurt tot het laatste punt. Leeg: `offset` en `length` op
    /// eigen snelheid (alleen transponeren).
    #[serde(default)]
    pub warp: Vec<(f64, f64)>,
    /// Transponeren in halve tonen (cents als breuk), -24 tot 24.
    #[serde(default)]
    pub pitch: f64,
    /// Hoe: leeg is polyfoon (phase vocoder), "rhythmic" knipt op de aanslagen (drums).
    #[serde(default)]
    pub mode: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackSpec {
    pub id: String,
    pub volume_db: f64,
    pub pan: f64,
    /// Niet gedempt, of gesoloed als er iets gesoloed is.
    pub audible: bool,
    /// Fase omgedraaid (Ø): het signaal maal min een, na de fader.
    #[serde(default)]
    pub invert: bool,
    /// Een groepsspoor: geen eigen regions, maar de som van zijn leden door
    /// zijn fader en pan (een bus). Leden wijzen ernaar met `bus`.
    #[serde(default)]
    pub is_bus: bool,
    /// Het id van de groep (bus) waar dit spoor in speelt, in plaats van de master.
    #[serde(default)]
    pub bus: Option<String>,
    /// Automation van het volume: (seconden, dB), op volgorde. Leeg: de fader.
    #[serde(default)]
    pub volume_auto: Vec<(f64, f64)>,
    /// Automation van de pan: (seconden, -1..1). Leeg: de knop.
    #[serde(default)]
    pub pan_auto: Vec<(f64, f64)>,
    /// De inserts, van boven naar beneden (de ingebouwde effecten, zie fx/).
    #[serde(default)]
    pub inserts: Vec<FxSpec>,
    pub regions: Vec<RegionSpec>,
    /// Een MIDI-spoor: de noten in seconden, gespeeld door `instrument`.
    #[serde(default)]
    pub notes: Vec<crate::synth::NoteSpec>,
    /// Controllers bij de noten (src/lib/midiCc.ts `ccInSeconds`): (seconde, soort 0 cc / 1 pitch bend /
    /// 2 aftertouch / 3 program, cc-nummer, waarde). Voor plug-ins en extern; het eigen instrument niet.
    #[serde(default)]
    pub ccs: Vec<(f64, u8, u8, u16)>,
    #[serde(default)]
    pub instrument: Option<InstrumentSpec>,
    /// De sends (zie docs/sends.md): naar de ingang van een ander spoor, dat daarmee een bus wordt, of
    /// (`to` = "out:<kanaal>") naar een uitgangspaar van de kaart (cue-mix, docs/cue.md).
    #[serde(default)]
    pub sends: Vec<SendSpec>,
    /// Cue-mix (docs/cue.md): het spoor speelt niet in de master maar in het uitgangspaar vanaf dit kanaal
    /// (vanaf nul, minstens 2). Een lid van een groep speelt in zijn groep.
    #[serde(default)]
    pub out: Option<u16>,
    /// Een instrumentlaag (docs/layers.md): dit spoor is een laag van een ander spoor. Zijn instrument speelt
    /// dezelfde noten (al gefilterd op het bereik), zijn fader en pan zijn die van de laag, en het speelt in de
    /// ingang van dat spoor, dus vóór diens inserts.
    #[serde(default)]
    pub layer: Option<LayerSpec>,
}

/// Toetsen en aanslagen van een laag: (laagste, hoogste toets, laagste, hoogste aanslag).
pub const ALL_KEYS: [u8; 4] = [0, 127, 0, 127];
fn all_keys() -> [u8; 4] {
    ALL_KEYS
}

/// Waar een laag bij hoort (`TrackSpec::layer`).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerSpec {
    /// Het spoor waar de laag in speelt.
    pub of: String,
    /// De naam van een instrument-plug-in in de motor; zonder: "inst:<id van dit spoor>". De eerste laag heet zo
    /// "inst:<spoor>", net als zonder lagen (vensters, toestand en lijnen blijven dezelfde).
    #[serde(default)]
    pub inst_id: Option<String>,
    /// Live spelen (midiin.rs): alleen deze toetsen en aanslagen. Bij afspelen komen de noten al gefilterd.
    #[serde(default = "all_keys")]
    pub keys: [u8; 4],
}

/// Waar een spoor in speelt: een laag in zijn spoor, een lid in zijn groep.
fn bus_of(t: &TrackSpec) -> Option<&str> {
    t.layer.as_ref().map(|l| l.of.as_str()).or(t.bus.as_deref())
}

/// Zoveel uitgangsparen (naast de master) kunnen tegelijk een cue-mix krijgen.
pub const MAX_CUES: usize = 4;

/// Het eerste kanaal van een cue-doel "out:<kanaal>" (minstens 2: 1-2 is de master).
pub fn cue_channel(to: &str) -> Option<u16> {
    to.strip_prefix("out:")?.parse::<u16>().ok().filter(|c| *c >= 2)
}

/// Een send: het signaal van een spoor (pre of post fader) met een eigen niveau en pan
/// naar de ingang van een ander spoor.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendSpec {
    pub to: String,
    #[serde(default)]
    pub db: f64,
    #[serde(default)]
    pub pan: f64,
    /// Na de inserts en de fase, vóór fader en volumelijn.
    #[serde(default)]
    pub pre: bool,
    /// Automation van het niveau: (seconden, dB). Leeg: `db`.
    #[serde(default)]
    pub auto: Vec<(f64, f64)>,
}

/// Een send zoals de audiothread hem leest.
pub struct SendPlan {
    /// De busbuffer van het doel (met `cue`: het cue-vak).
    pub to: usize,
    pub cue: bool,
    gain: f32,
    pan: f32,
    pre: bool,
    curve: Option<Curve>,
}

/// Wat de noten van een MIDI-spoor speelt.
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum InstrumentSpec {
    /// Het eigen instrument (synth.rs) met een preset.
    Synth { preset: String },
    /// Een instrument-plug-in van anderen (in het hostproces). `auto`: lijnen per parameter-id (0..1, seconden), zoals
    /// bij een plug-in-insert (docs/automation-modes.md, app 0.191.0).
    Plugin {
        plugin: crate::fx::PluginRef,
        #[serde(default)]
        auto: std::collections::HashMap<String, Vec<(f64, f64)>>,
    },
    /// De sampler (sampler.rs): een take als instrument.
    Sampler(crate::sampler::SamplerSpec),
    /// Hardware buiten de computer: de noten gaan naar een MIDI-uitgang (midictl.rs), het
    /// spoor zelf klinkt niet (het geluid komt terug via een ingang).
    External { port: String, #[serde(default)] channel: u8 },
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArrangementSpec {
    pub tracks: Vec<TrackSpec>,
    pub master_db: f64,
    /// Automation van het mastervolume: (seconden, dB). Leeg: de masterfader.
    #[serde(default)]
    pub master_auto: Vec<(f64, f64)>,
    /// De inserts van de master.
    #[serde(default)]
    pub master_inserts: Vec<FxSpec>,
    pub click_db: f64,
    pub click_pan: f64,
    pub click_audible: bool,
}

pub struct RegionPlan {
    sample: Arc<Sample>,
    /// In monsters op de tijdbalk.
    start: i64,
    /// In monsters in het bestand.
    offset: i64,
    /// Op de tijdbalk, in monsters (met tape-stand dus niet die van het bestand).
    length: i64,
    /// Tape-stand: de resampler, en waar in het bestand de region begint (een breuk mag).
    tape: Option<(Kernel, f64)>,
    fade_in: f64,
    fade_out: f64,
    shape_in: Option<FadeShape>,
    shape_out: Option<FadeShape>,
    gain: f32,
    raw: bool,
    /// Clip gain: (monster op de tijdbalk vanaf het begin, versterking). Leeg: geen lijn.
    line: Vec<(f64, f64)>,
    /// Met een lijn: alle knikpunten (fades en lijn), oplopend, zoals de punten van scheduleRegion.
    knots: Vec<f64>,
}

pub struct TrackPlan {
    pub gain: f32,
    pub pan: f32,
    /// Met een volumelijn: 0 (stil), 1 of -1 (fase); de lijn geeft de versterking.
    sign: f32,
    vol: Option<Curve>,
    pan_curve: Option<Curve>,
    regions: Vec<RegionPlan>,
    /// Bij een groep of een spoor dat sends ontvangt: welke busbuffer (0 tot MAX_BUSES).
    pub bus_slot: Option<usize>,
    /// Bij een lid: de busbuffer van zijn groep.
    pub to_bus: Option<usize>,
    /// Cue-mix: het cue-vak waar het spoor in plaats van de master in speelt.
    pub to_cue: Option<usize>,
    /// Een instrumentlaag: het spoor waar hij in speelt (live spelen telt diens fader mee).
    pub parent: Option<usize>,
    /// De inserts (leeg: geen).
    pub fx: Vec<FxPlan>,
    /// Een MIDI-spoor met het eigen instrument: de noten.
    synth: Option<crate::synth::SynthPlan>,
    /// Een spoor met de sampler: zijn geluid en de noten.
    sampler: Option<crate::sampler::SamplerPlan>,
    /// Een spoor met een instrument-plug-in (het eerste vak van `fx`): de noten als events.
    pub inst: Option<crate::instrument::InstPlan>,
    /// Er staat een stereo-region op: de inserts rekenen dan altijd in stereo
    /// (een mono-region klinkt links en rechts), anders mono tot een effect breder maakt.
    stereo_src: bool,
    /// Stap 5: kan op een werkthread (geen bus, geen sends, geen plug-in van anderen, geen
    /// effectvak dat ook bij een ander spoor staat).
    pub parallel: bool,
    /// De sends die klinken (kringen en verdwenen doelen zijn eruit).
    pub sends: Vec<SendPlan>,
    /// De sidechains waar dit spoor de sleutel van is (docs/sidechain.md).
    pub keys: Vec<KeyPlan>,
}

/// Een sleutel die dit spoor levert: zijn signaal (pre of post fader, zonder pan) naar
/// sleutelvak `slot`, voor een compressor of plug-in op het spoor met busbuffer `to`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct KeyPlan {
    pub slot: usize,
    pub pre: bool,
    pub to: usize,
}

/// Zoveel sidechain-sleutels kan een arrangement hebben.
pub const MAX_KEYS: usize = 32;

impl TrackPlan {
    pub(crate) fn stereo_src(&self) -> bool {
        self.stereo_src
    }
}

/// Het arrangement zoals de audiothread het leest. Wordt nooit gewijzigd, alleen vervangen.
pub struct Arrangement {
    pub tracks: Vec<TrackPlan>,
    pub master: f32,
    /// Automation van het mastervolume (in plaats van `master`).
    pub master_curve: Option<Curve>,
    /// De inserts van de master.
    pub master_fx: Vec<FxPlan>,
    pub click_gain: f32,
    pub click_pan: f32,
    /// Hoeveel monsters de afronding aan de randen van een region duurt.
    edge: f64,
    /// Offline (export): een blok van schijf dat er nog niet is meteen lezen.
    pub sync_disk: bool,
    /// De busporen (groepen en wat sends ontvangt) in de volgorde van rekenen, met hun laag:
    /// een spoor pas als alles wat erin speelt klaar is (src/lib/sends.ts, `routeOrder`).
    pub bus_order: Vec<(usize, u16)>,
    /// Cue-mixen: per vak het eerste kanaal van zijn uitgangspaar (docs/cue.md).
    pub cues: Vec<u16>,
}

/// Decibel naar versterking; -100 en lager is stil, zoals in de mixer van de webkant.
pub fn db_to_gain(db: f64) -> f32 {
    if !db.is_finite() || db <= -100.0 {
        0.0
    } else {
        10f64.powf(db / 20.0) as f32
    }
}

/// Een mono-signaal over links en rechts verdelen (StereoPannerNode, gelijk vermogen).
pub fn pan_mono(pan: f32) -> (f32, f32) {
    let x = (pan.clamp(-1.0, 1.0) + 1.0) / 2.0;
    let a = x * std::f32::consts::FRAC_PI_2;
    (a.cos(), a.sin())
}

/// Een stereo-signaal pannen zoals een StereoPannerNode: naar rechts schuift
/// een deel van links bij rechts, en omgekeerd. Geeft (l, r) terug.
pub fn pan_stereo(pan: f32, l: f32, r: f32) -> (f32, f32) {
    let p = pan.clamp(-1.0, 1.0);
    if p <= 0.0 {
        let a = (p + 1.0) * std::f32::consts::FRAC_PI_2;
        (l + r * a.cos(), r * a.sin())
    } else {
        let a = p * std::f32::consts::FRAC_PI_2;
        (l * a.cos(), r + l * a.sin())
    }
}

/// Een automationlijn: rechte lijnen tussen punten, op monsters van de tijdbalk.
/// Voor het eerste punt geldt het eerste, na het laatste het laatste, net als
/// `valueAt` in src/lib/automation.ts. Een volumelijn rekent in dB en geeft een
/// versterking (een rechte lijn in dB, zoals exponentialRampToValueAtTime).
pub struct Curve {
    /// (monster, waarde), op volgorde; nooit leeg.
    pts: Vec<(f64, f64)>,
    db: bool,
}

/// Zo zacht kan automation (src/lib/automation.ts, AUTO_MIN_DB); geen harde nul.
const AUTO_MIN_DB: f64 = -100.0;
const AUTO_MAX_DB: f64 = 12.0;

impl Curve {
    /// Uit (seconden, waarde). None zonder punten.
    pub fn new(points: &[(f64, f64)], sample_rate: u32, db: bool) -> Option<Curve> {
        if points.is_empty() {
            return None;
        }
        let sr = sample_rate as f64;
        let mut pts: Vec<(f64, f64)> = points.iter().map(|&(t, v)| (t * sr, v)).collect();
        // Stabiel: gelijke plekken houden hun volgorde (een sprong).
        pts.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        Some(Curve { pts, db })
    }

    fn out(&self, v: f64) -> f32 {
        if self.db {
            10f64.powf(v.clamp(AUTO_MIN_DB, AUTO_MAX_DB) / 20.0) as f32
        } else {
            v as f32
        }
    }

    /// De waarde op monster `at` (in dB of -1..1, nog niet omgerekend).
    pub fn raw_at(&self, at: f64) -> f64 {
        let p = &self.pts;
        let n = p.len();
        if at <= p[0].0 {
            return p[0].1;
        }
        if at >= p[n - 1].0 {
            return p[n - 1].1;
        }
        // Het laatste punt op of voor `at`.
        let i = p.partition_point(|q| q.0 <= at) - 1;
        let (a, b) = (p[i], p[i + 1]);
        if b.0 > a.0 {
            a.1 + (b.1 - a.1) * (at - a.0) / (b.0 - a.0)
        } else {
            b.1
        }
    }

    /// De waarde (versterking bij volume) op monster `at`.
    pub fn at(&self, at: u64) -> f32 {
        self.out(self.raw_at(at as f64))
    }

    /// `out[i]` wordt de waarde op monster `from + i`. Zoekt één keer, loopt dan
    /// door de punten mee; alloceert niets.
    pub fn fill(&self, from: u64, out: &mut [f32]) {
        let p = &self.pts;
        let n = p.len();
        let start = from as f64;
        let mut i = p.partition_point(|q| q.0 <= start);
        for (k, o) in out.iter_mut().enumerate() {
            let t = start + k as f64;
            while i < n && p[i].0 <= t {
                i += 1;
            }
            let v = if i == 0 {
                p[0].1
            } else if i == n {
                p[n - 1].1
            } else {
                let (a, b) = (p[i - 1], p[i]);
                if b.0 > a.0 { a.1 + (b.1 - a.1) * (t - a.0) / (b.0 - a.0) } else { b.1 }
            };
            *o = self.out(v);
        }
    }
}

impl RegionPlan {
    /// Zet de clip gain-lijn (punten van de spec, omgerekend met `to_t` naar monsters op de tijdbalk)
    /// en de knikpunten erbij.
    fn with_line(mut self, line: &[(f64, f64)], to_t: impl Fn(f64) -> f64) -> RegionPlan {
        if line.is_empty() || self.raw {
            return self;
        }
        self.line = line.iter().map(|&(x, g)| (to_t(x), g)).collect();
        let len = self.length as f64;
        let n_in = FadeShape::steps(&self.shape_in);
        let n_out = FadeShape::steps(&self.shape_out);
        let mut k: Vec<f64> = (1..=n_in).map(|i| self.fade_in * i as f64 / n_in as f64).collect();
        k.extend((1..=n_out).map(|j| len - self.fade_out * j as f64 / n_out as f64));
        k.extend(self.line.iter().map(|p| p.0));
        k.sort_by(f64::total_cmp);
        self.knots = k;
        self
    }

    /// De clip gain op `t` monsters na het begin: `knotGainAt` van clipGain.ts.
    fn line_gain(&self, t: f64) -> f64 {
        let p = &self.line;
        let n = p.len();
        if n == 0 {
            return 1.0;
        }
        if t <= p[0].0 {
            return p[0].1;
        }
        if t >= p[n - 1].0 {
            return p[n - 1].1;
        }
        let i = p.partition_point(|q| q.0 < t).max(1);
        let (a, b) = (p[i - 1], p[i]);
        if b.0 > a.0 { a.1 + (b.1 - a.1) * (t - a.0) / (b.0 - a.0) } else { b.1 }
    }

    /// Met een clip gain-lijn: rechte lijnen door alle knikpunten (`knots`), zoals scheduleRegion. `a` < `z`.
    fn envelope_knots(&self, t: f64, t0: f64, a: f64, z: f64) -> f64 {
        let len = self.length as f64;
        if t <= a {
            return if a > t0 { self.env(t0) * (t - t0) / (a - t0) } else { self.env(t0) };
        }
        if t >= z {
            let y = self.env(z);
            return if len > z { y * (1.0 - (t - z) / (len - z)) } else { 0.0 };
        }
        let k = &self.knots;
        // Het laatste knikpunt binnen (a, z) op of voor t, en het eerste op of na t.
        let i = k.partition_point(|&p| p <= t);
        let (px, py) = match k[..i].iter().rev().find(|&&p| p > a) {
            Some(&p) => (p, self.env(p)),
            None => (a, self.env(t0)),
        };
        let j = k.partition_point(|&p| p < t);
        let (nx, ny) = match k[j..].iter().find(|&&p| p < z) {
            Some(&p) => (p, self.env(p)),
            None => (z, self.env(z)),
        };
        if nx > px { py + (ny - py) * (t - px) / (nx - px) } else { ny }
    }

    /// Het volume door de fades (en de clip gain) heen, zonder afronding: `env` van scheduleRegion.
    fn env(&self, t: f64) -> f64 {
        let len = self.length as f64;
        let mut v = 1.0f64;
        if self.fade_in > 0.0 && t < self.fade_in {
            v = v.min(FadeShape::gain(&self.shape_in, t / self.fade_in));
        }
        if self.fade_out > 0.0 && t > len - self.fade_out {
            v = v.min(FadeShape::gain(&self.shape_out, ((len - t) / self.fade_out).max(0.0)));
        }
        if self.line.is_empty() { v } else { v * self.line_gain(t) }
    }

    /// Met gebogen fades: dezelfde rechte lijnen als scheduleRegion (`fadeKnots`), maar zonder
    /// lijst; per monster de buren uit de punten van beide fades. `a` < `z` (zie `envelope`).
    fn envelope_curved(&self, t: f64, t0: f64, edge: f64, a: f64, z: f64) -> f64 {
        let len = self.length as f64;
        if t <= a {
            return if a > t0 { self.env(t0) * (t - t0) / (a - t0) } else { self.env(t0) };
        }
        if t >= z {
            let y = self.env(z);
            return if len > z { y * (1.0 - (t - z) / (len - z)) } else { 0.0 };
        }
        let _ = edge;
        let (mut px, mut nx) = (a, z);
        let mut py = self.env(t0);
        let mut ny = self.env(z);
        let mut see = |p: f64| {
            if p <= a || p >= z {
                return;
            }
            if p <= t && p > px {
                px = p;
            }
            if p >= t && p < nx {
                nx = p;
            }
        };
        if self.fade_in > 0.0 {
            let n = FadeShape::steps(&self.shape_in);
            let i = ((t * n as f64 / self.fade_in).floor() as i64).clamp(1, n as i64);
            for k in (i - 1)..=(i + 2) {
                if k >= 1 && k <= n as i64 {
                    see(self.fade_in * k as f64 / n as f64);
                }
            }
        }
        if self.fade_out > 0.0 {
            let n = FadeShape::steps(&self.shape_out);
            let j = (((len - t) * n as f64 / self.fade_out).floor() as i64).clamp(1, n as i64);
            for k in (j - 1)..=(j + 2) {
                if k >= 1 && k <= n as i64 {
                    see(len - self.fade_out * k as f64 / n as f64);
                }
            }
        }
        if px > a {
            py = self.env(px);
        }
        if nx < z {
            ny = self.env(nx);
        }
        if nx > px { py + (ny - py) * (t - px) / (nx - px) } else { ny }
    }

    /// De versterking `t` monsters na het begin van de region, als het afspelen
    /// `t0` monsters na het begin instapte (0 als hij vanaf zijn begin klinkt).
    /// Precies zoals scheduleRegion in de browser: rechte lijnen door vaste
    /// punten. Van nul naar het volume in `edge` monsters, de knikken van de
    /// fades, en in `edge` monsters terug naar nul aan het eind.
    fn envelope(&self, t: f64, t0: f64, edge: f64) -> f32 {
        let len = self.length as f64;
        if t < t0 || t >= len {
            return 0.0;
        }
        if self.raw {
            return self.gain;
        }
        if !self.line.is_empty() && t0 + edge < len - edge {
            return self.envelope_knots(t, t0, t0 + edge, len - edge) as f32 * self.gain;
        }
        if !(FadeShape::linear(&self.shape_in) && FadeShape::linear(&self.shape_out)) && t0 + edge < len - edge {
            return self.envelope_curved(t, t0, edge, t0 + edge, len - edge) as f32 * self.gain;
        }
        let mut pts = [(0f64, 0f64); 6];
        let mut n = 0;
        let mut push = |x: f64, y: f64| {
            pts[n] = (x, y);
            n += 1;
        };
        push(t0, 0.0);
        push(t0 + edge, self.env(t0));
        let (a, b) = (self.fade_in, len - self.fade_out);
        for p in [a.min(b), a.max(b)] {
            if p > t0 + edge && p < len - edge {
                push(p, self.env(p));
            }
        }
        push(len - edge, self.env(len - edge));
        push(len, 0.0);
        let pts = &pts[..n];
        let mut v = 0.0;
        for w in pts.windows(2) {
            let ((x0, y0), (x1, y1)) = (w[0], w[1]);
            if t >= x0 && t <= x1 {
                v = if x1 > x0 { y0 + (y1 - y0) * (t - x0) / (x1 - x0) } else { y1 };
                break;
            }
        }
        v as f32 * self.gain
    }
}

/// Zoveel sends per spoor (het Mix-venster heeft tien vakken).
pub const MAX_SENDS: usize = 10;

/// De graaf van een arrangement, zoals `routedSends` en `routeOrder` in src/lib/sends.ts:
/// leden naar hun groep, sends naar hun doel. Een send die een kring zou sluiten telt niet
/// (wie eerst komt wint). Busporen zijn groepen en alles wat iets ontvangt.
pub struct Routing {
    /// De busporen in de volgorde van rekenen, met hun laag (1 en hoger).
    pub order: Vec<(usize, u16)>,
    /// (spoor, send) die gelden.
    pub sends_ok: std::collections::HashSet<(usize, usize)>,
    /// Sporen waarvan de groep geldt.
    pub member_ok: std::collections::HashSet<usize>,
    /// (spoor, sleutelspoor) van sidechains die gelden.
    pub keys_ok: std::collections::HashSet<(usize, usize)>,
}

impl Routing {
    pub fn new(spec: &ArrangementSpec) -> Routing {
        let tracks = &spec.tracks;
        let idx: HashMap<&str, usize> = tracks.iter().enumerate().map(|(i, t)| (t.id.as_str(), i)).collect();
        let mut out: Vec<Vec<usize>> = vec![vec![]; tracks.len()];
        let mut ins: Vec<Vec<usize>> = vec![vec![]; tracks.len()];
        let mut member_ok = std::collections::HashSet::new();
        for (ti, t) in tracks.iter().enumerate() {
            if t.is_bus {
                continue;
            }
            if let Some(&g) = bus_of(t).and_then(|b| idx.get(b)) {
                // Een laag speelt in een gewoon spoor (dat daarmee een bus wordt), een lid alleen in een groep.
                if (tracks[g].is_bus || t.layer.is_some()) && g != ti {
                    out[ti].push(g);
                    ins[g].push(ti);
                    member_ok.insert(ti);
                }
            }
        }
        let reaches = |out: &Vec<Vec<usize>>, from: usize, to: usize| {
            let mut seen = vec![false; out.len()];
            let mut stack = vec![from];
            while let Some(x) = stack.pop() {
                if x == to {
                    return true;
                }
                if std::mem::replace(&mut seen[x], true) {
                    continue;
                }
                stack.extend(out[x].iter().copied());
            }
            false
        };
        // Sidechains (vóór de sends, zoals `routing` in sends.ts): de sleutel speelt in het spoor
        // met de compressor, dus dat spoor rekent pas als de sleutel klaar is. Geen kring.
        let mut keys_ok = std::collections::HashSet::new();
        for (ti, t) in tracks.iter().enumerate() {
            for x in &t.inserts {
                if x.bypass || !matches!(x.kind.as_str(), "comp" | "plugin") {
                    continue;
                }
                let Some(&src) = x.key.as_ref().and_then(|k| idx.get(k.from.as_str())) else { continue };
                if keys_ok.contains(&(ti, src)) {
                    continue;
                }
                if src == ti || reaches(&out, ti, src) {
                    continue;
                }
                out[src].push(ti);
                ins[ti].push(src);
                keys_ok.insert((ti, src));
            }
        }
        let mut sends_ok = std::collections::HashSet::new();
        for (ti, t) in tracks.iter().enumerate() {
            for (si, x) in t.sends.iter().enumerate() {
                let Some(&to) = idx.get(x.to.as_str()) else { continue };
                if to == ti || reaches(&out, to, ti) {
                    continue;
                }
                out[ti].push(to);
                ins[to].push(ti);
                sends_ok.insert((ti, si));
            }
        }
        // Lagen: 0 voor wat niets ontvangt, anders 1 plus de hoogste laag van de ingangen.
        let mut level: Vec<Option<u16>> = vec![None; tracks.len()];
        fn level_of(i: usize, ins: &[Vec<usize>], tracks: &[TrackSpec], level: &mut [Option<u16>], depth: usize) -> u16 {
            if let Some(l) = level[i] {
                return l;
            }
            let l = if ins[i].is_empty() {
                u16::from(tracks[i].is_bus)
            } else if depth > tracks.len() {
                1
            } else {
                1 + ins[i].iter().map(|&j| level_of(j, ins, tracks, level, depth + 1)).max().unwrap_or(0)
            };
            level[i] = Some(l);
            l
        }
        let mut order: Vec<(usize, u16)> = (0..tracks.len()).map(|i| (i, level_of(i, &ins, tracks, &mut level, 0))).filter(|(_, l)| *l > 0).collect();
        order.sort_by_key(|&(i, l)| (l, i));
        Routing { order, sends_ok, member_ok, keys_ok }
    }
}

impl Arrangement {
    pub fn empty() -> Arrangement {
        Arrangement { tracks: vec![], master: 1.0, master_curve: None, master_fx: vec![], click_gain: 1.0, click_pan: 0.0, edge: 0.0, sync_disk: false, bus_order: vec![], cues: vec![] }
    }

    /// Zonder effecten in het rek (tests, en wie de inserts niet nodig heeft):
    /// de plannen wijzen naar vakken die leeg blijven, dus het geluid gaat erlangs.
    pub fn build(spec: &ArrangementSpec, samples: &HashMap<String, Arc<Sample>>, sample_rate: u32) -> Arrangement {
        let mut b = crate::fx::FxBuilder::new(sample_rate);
        let mut pass = b.pass();
        Arrangement::build_fx(spec, samples, sample_rate, &mut pass)
    }

    /// Bouwen buiten de audiothread. Een region waarvan het geluid er (nog)
    /// niet is, wordt overgeslagen.
    pub fn build_fx(spec: &ArrangementSpec, samples: &HashMap<String, Arc<Sample>>, sample_rate: u32, fx: &mut FxPass) -> Arrangement {
        let sr = sample_rate as f64;
        // De graaf: leden naar hun groep, sends naar hun doel. Kringen gaan eruit.
        let routing = Routing::new(spec);
        // Elke bus (groep, of een spoor dat sends ontvangt) een eigen busbuffer.
        let mut slots: HashMap<&str, usize> = HashMap::new();
        for &(ti, _) in &routing.order {
            if slots.len() < MAX_BUSES {
                let n = slots.len();
                slots.insert(spec.tracks[ti].id.as_str(), n);
            }
        }
        // Cue-mixen: elk uitgangspaar waar een spoor of send naartoe gaat een vak (hooguit MAX_CUES).
        let mut cues: Vec<u16> = vec![];
        for t in &spec.tracks {
            for c in t.out.filter(|c| *c >= 2).into_iter().chain(t.sends.iter().filter_map(|x| cue_channel(&x.to))) {
                if !cues.contains(&c) && cues.len() < MAX_CUES {
                    cues.push(c);
                }
            }
        }
        let cue_of = |c: u16| cues.iter().position(|x| *x == c);
        let tracks = spec
            .tracks
            .iter()
            .enumerate()
            .map(|(ti, t)| TrackPlan {
                sends: t
                    .sends
                    .iter()
                    .enumerate()
                    .filter_map(|(si, x)| {
                        let (to, cue) = match cue_channel(&x.to) {
                            Some(c) => (cue_of(c)?, true),
                            None if routing.sends_ok.contains(&(ti, si)) => (*slots.get(x.to.as_str())?, false),
                            None => return None,
                        };
                        Some(SendPlan {
                            to,
                            cue,
                            gain: db_to_gain(x.db),
                            pan: x.pan.clamp(-1.0, 1.0) as f32,
                            pre: x.pre,
                            curve: Curve::new(&x.auto, sample_rate, true),
                        })
                    })
                    .take(MAX_SENDS)
                    .collect(),
                synth: match &t.instrument {
                    Some(InstrumentSpec::Synth { preset }) if !t.notes.is_empty() => Some(crate::synth::SynthPlan::new(crate::synth::preset(preset), &t.notes, sample_rate)),
                    _ => None,
                },
                sampler: match &t.instrument {
                    Some(InstrumentSpec::Sampler(sp)) => crate::sampler::sound_for(sp, samples, sample_rate).map(|s| crate::sampler::SamplerPlan::with_ccs(s, &t.notes, &t.ccs)),
                    _ => None,
                },
                inst: match &t.instrument {
                    Some(InstrumentSpec::Plugin { .. }) => Some(crate::instrument::InstPlan::new(&t.notes, &t.ccs, sample_rate)),
                    _ => None,
                },
                parallel: false,
                keys: vec![],
                // Een instrument-plug-in staat vooraan in de keten: dan gaan bundels, PDC en exporteren vanzelf mee.
                fx: match &t.instrument {
                    Some(InstrumentSpec::Plugin { plugin, auto }) => {
                        let id = t.layer.as_ref().and_then(|l| l.inst_id.clone()).unwrap_or_else(|| format!("inst:{}", t.id));
                        let head = FxSpec { id, kind: "plugin".into(), bypass: false, params: Default::default(), auto: auto.clone(), plugin: Some(plugin.clone()), key: None , profile: None };
                        fx.chain(&std::iter::once(head).chain(t.inserts.iter().cloned()).collect::<Vec<_>>())
                    }
                    _ => fx.chain(&t.inserts),
                },
                stereo_src: matches!(t.instrument, Some(InstrumentSpec::Plugin { .. })) || t.regions.iter().any(|r| samples.get(&r.take_id).is_some_and(|s| s.channel_count() >= 2)),
                bus_slot: slots.get(t.id.as_str()).copied(),
                to_bus: if t.is_bus || !routing.member_ok.contains(&ti) { None } else { bus_of(t).and_then(|b| slots.get(b).copied()) },
                parent: t.layer.as_ref().and_then(|l| spec.tracks.iter().position(|x| x.id == l.of)),
                to_cue: t.out.filter(|c| *c >= 2).and_then(cue_of),
                gain: if !t.audible { 0.0 } else if t.invert { -db_to_gain(t.volume_db) } else { db_to_gain(t.volume_db) },
                pan: t.pan as f32,
                sign: if !t.audible { 0.0 } else if t.invert { -1.0 } else { 1.0 },
                vol: Curve::new(&t.volume_auto, sample_rate, true),
                pan_curve: Curve::new(&t.pan_auto, sample_rate, false),
                regions: t
                    .regions
                    .iter()
                    .filter_map(|r| {
                        let sample = samples.get(&r.take_id)?.clone();
                        if let Some(job) = crate::stretch::Job::of(r, sr) {
                            // Elastisch: vooraf uitgerekend (meestal al in de cache, zie
                            // `stretch::prepare`), daarna gewone monsters vanaf 0. Fades staan
                            // in seconden van het bestand; de warp zegt waar dat op de tijdbalk is.
                            let o = r.offset.max(0.0) * sr;
                            let t0 = job.timeline_of(o);
                            let fade_in = if r.fade_in > 0.0 { (job.timeline_of(o + r.fade_in * sr) - t0).max(0.0) } else { 0.0 };
                            let fade_out = if r.fade_out > 0.0 { (job.len as f64 - (job.timeline_of(o + (r.length - r.fade_out) * sr) - t0)).max(0.0) } else { 0.0 };
                            return Some(RegionPlan {
                                sample: crate::stretch::get(&r.take_id, &sample, &job, sample_rate),
                                start: (r.start * sr).round() as i64,
                                offset: 0,
                                length: job.len as i64,
                                tape: None,
                                fade_in,
                                fade_out,
                                shape_in: r.fade_in_shape,
                                shape_out: r.fade_out_shape,
                                gain: db_to_gain(r.gain_db),
                                raw: r.raw,
                                line: vec![],
                                knots: vec![],
                            }
                            .with_line(&r.gain_line, |x| job.timeline_of(o + x * sr) - t0));
                        }
                        let rate = r.rate.filter(|v| v.is_finite() && *v > 0.0 && (v - 1.0).abs() > 1e-9);
                        if let Some(rate) = rate {
                            // Tape-stand: alles op de tijdbalk is `rate` keer korter.
                            let kernel = Kernel::new(rate);
                            let rate = kernel.rate;
                            let pos = r.offset.max(0.0) * sr;
                            let room = ((sample.frames() as f64 - pos) / rate).floor() as i64;
                            let length = ((r.length / rate * sr).round() as i64).min(room);
                            if length <= 0 {
                                return None;
                            }
                            return Some(RegionPlan {
                                sample,
                                start: (r.start * sr).round() as i64,
                                offset: pos.floor() as i64,
                                length,
                                tape: Some((kernel, pos)),
                                fade_in: r.fade_in.max(0.0) / rate * sr,
                                fade_out: r.fade_out.max(0.0) / rate * sr,
                                shape_in: r.fade_in_shape,
                                shape_out: r.fade_out_shape,
                                gain: db_to_gain(r.gain_db),
                                raw: r.raw,
                                line: vec![],
                                knots: vec![],
                            }
                            .with_line(&r.gain_line, |x| x / rate * sr));
                        }
                        let offset = (r.offset.max(0.0) * sr).round() as i64;
                        // Niet langer dan wat er in het bestand staat.
                        let room = sample.frames() as i64 - offset;
                        let length = ((r.length * sr).round() as i64).min(room);
                        if length <= 0 {
                            return None;
                        }
                        Some(RegionPlan {
                            sample,
                            start: (r.start * sr).round() as i64,
                            offset,
                            length,
                            tape: None,
                            fade_in: r.fade_in.max(0.0) * sr,
                            fade_out: r.fade_out.max(0.0) * sr,
                            shape_in: r.fade_in_shape,
                            shape_out: r.fade_out_shape,
                            gain: db_to_gain(r.gain_db),
                            raw: r.raw,
                            line: vec![],
                            knots: vec![],
                        }
                        .with_line(&r.gain_line, |x| x * sr))
                    })
                    .collect(),
            })
            .collect();
        let mut tracks: Vec<TrackPlan> = tracks;
        // Een lid van een groep speelt in zijn groep, niet in een cue.
        for t in &mut tracks {
            if t.to_bus.is_some() {
                t.to_cue = None;
            }
        }
        // Sidechains: elk (spoor, sleutelspoor, pre) een sleutelvak; de compressor of plug-in
        // leest dat vak, het sleutelspoor schrijft erin (in `route`).
        let idx: HashMap<&str, usize> = spec.tracks.iter().enumerate().map(|(i, t)| (t.id.as_str(), i)).collect();
        let mut key_slots: Vec<(usize, usize, bool)> = vec![];
        for ti in 0..tracks.len() {
            let Some(to) = tracks[ti].bus_slot else { continue };
            for pi in 0..tracks[ti].fx.len() {
                let Some(k) = tracks[ti].fx[pi].sc.clone() else { continue };
                let Some(&src) = idx.get(k.from.as_str()) else { continue };
                if !routing.keys_ok.contains(&(ti, src)) {
                    continue;
                }
                let want = (ti, src, k.pre);
                let slot = match key_slots.iter().position(|x| *x == want) {
                    Some(i) => i,
                    None if key_slots.len() < MAX_KEYS => {
                        key_slots.push(want);
                        tracks[src].keys.push(KeyPlan { slot: key_slots.len() - 1, pre: k.pre, to });
                        key_slots.len() - 1
                    }
                    None => continue,
                };
                tracks[ti].fx[pi].key = Some(slot);
            }
        }
        // Welke sporen los van elkaar kunnen (stap 5).
        let mut uses: HashMap<usize, usize> = HashMap::new();
        for t in &tracks {
            for p in &t.fx {
                *uses.entry(p.slot).or_default() += 1;
            }
        }
        for t in &mut tracks {
            t.parallel = t.bus_slot.is_none() && t.to_cue.is_none() && t.sends.is_empty() && t.keys.is_empty() && t.fx.iter().all(|p| p.kind != crate::fx::Kind::Plugin && p.kind != crate::fx::Kind::HwInsert && uses.get(&p.slot) == Some(&1));
        }
        Arrangement {
            tracks,
            master: db_to_gain(spec.master_db),
            master_curve: Curve::new(&spec.master_auto, sample_rate, true),
            master_fx: fx.chain(&spec.master_inserts),
            click_gain: if spec.click_audible { db_to_gain(spec.click_db) } else { 0.0 },
            click_pan: spec.click_pan as f32,
            // 4 ms, net als de webkant.
            edge: 0.004 * sr,
            sync_disk: false,
            bus_order: routing.order.iter().filter(|(ti, _)| slots.contains_key(spec.tracks[*ti].id.as_str())).copied().collect(),
            cues,
        }
    }

    /// Welke blokken van schijf nodig zijn om monster `from` tot `to` op de tijdbalk
    /// te spelen: per bron het blok, en waar op de tijdbalk het eerst klinkt (om
    /// het dichtstbijzijnde eerst te laden).
    pub fn disk_needs(&self, from: i64, to: i64, out: &mut Vec<(Arc<DiskSource>, usize, i64)>) {
        for t in &self.tracks {
            for r in &t.regions {
                let Some(d) = &r.sample.disk else { continue };
                let a = r.start.max(from);
                let b = (r.start + r.length).min(to);
                if a >= b {
                    continue;
                }
                let (fa, fb) = match &r.tape {
                    // Tape-stand: het filter kijkt een paar monsters om zich heen.
                    Some((k, pos)) => (pos + (a - r.start) as f64 * k.rate - 64.0, pos + (b - r.start) as f64 * k.rate + 64.0),
                    None => ((r.offset + a - r.start) as f64, (r.offset + b - r.start) as f64),
                };
                let fa = fa.max(0.0) as usize;
                let fb = (fb.max(0.0) as usize).min(d.frames());
                if fa >= fb {
                    continue;
                }
                for blk in fa / BLOCK..=(fb - 1) / BLOCK {
                    // Waar dit blok op de tijdbalk begint te klinken (ongeveer).
                    let first = (blk * BLOCK).max(fa);
                    let rate = r.tape.as_ref().map(|(k, _)| k.rate).unwrap_or(1.0);
                    let tl = a + ((first - fa) as f64 / rate) as i64;
                    out.push((d.clone(), blk, tl));
                }
            }
        }
    }

    /// Het geluid van één spoor vanaf monster `from` op de tijdbalk, vóór fader
    /// en pan: mono regions in `mono`, stereo regions in `left` en `right`.
    /// Alle drie worden eerst leeggemaakt en zijn even lang. `entry` is waar het
    /// afspelen begon (of de lus opnieuw begon): een region die daar al klonk
    /// komt in een paar milliseconden op, net als in de browser, tegen een tik.
    /// Het geluid van de sampler op spoor `track` (voor live spelen).
    pub fn sampler_sound(&self, track: usize) -> Option<Arc<crate::sampler::SamplerSound>> {
        self.tracks.get(track)?.sampler.as_ref().map(|p| p.sound.clone())
    }

    pub fn render_track(&self, track: usize, from: u64, entry: u64, mono: &mut [f32], left: &mut [f32], right: &mut [f32]) -> (bool, bool) {
        mono.fill(0.0);
        left.fill(0.0);
        right.fill(0.0);
        let n = mono.len() as i64;
        let from = from as i64;
        let entry = entry as i64;
        let (mut has_mono, mut has_stereo) = (false, false);
        let Some(t) = self.tracks.get(track) else { return (false, false) };
        for r in &t.regions {
            let a = r.start.max(from);
            let b = (r.start + r.length).min(from + n);
            if a >= b {
                continue;
            }
            let mut tap = r.sample.tap(self.sync_disk);
            let stereo = tap.channels() >= 2;
            let mut tv = [0f64; 2];
            for at in a..b {
                let i = (at - from) as usize;
                let into = at - r.start;
                // Waar het afspelen in deze region instapte.
                let t0 = (entry - r.start).max(0) as f64;
                let mut g = r.envelope(into as f64, t0, self.edge);
                // Een stem die al klonk: kort laten opkomen tegen een tik.
                if r.raw && r.start < entry && self.edge > 0.0 {
                    g *= ((at - entry) as f64 / self.edge).min(1.0) as f32;
                }
                if let Some((k, pos)) = &r.tape {
                    // Tape-stand: monster `into` van de region komt van plek pos + into * rate.
                    if g != 0.0 {
                        k.read_tap(&mut tap, pos + into as f64 * k.rate, &mut tv);
                        if stereo {
                            left[i] += tv[0] as f32 * g;
                            right[i] += tv[1] as f32 * g;
                        } else {
                            mono[i] += tv[0] as f32 * g;
                        }
                    }
                    continue;
                }
                let src = (r.offset + into) as usize;
                if stereo {
                    left[i] += tap.get(0, src) * g;
                    right[i] += tap.get(1, src) * g;
                } else {
                    mono[i] += tap.get(0, src) * g;
                }
            }
            if stereo {
                has_stereo = true;
            } else {
                has_mono = true;
            }
        }
        if let Some(sy) = &t.synth {
            if sy.render(from, entry, self.edge, mono) {
                has_mono = true;
            }
        }
        if let Some(sp) = &t.sampler {
            if sp.render(from as i64, entry as i64, self.edge, mono, left, right) {
                if sp.stereo() {
                    has_stereo = true;
                } else {
                    has_mono = true;
                }
            }
        }
        (has_mono, has_stereo)
    }
}

/// Het mengen van alle sporen in een buffer, met kladblokken die vooraf
/// bestaan. Fader en pan glijden per buffer naar hun nieuwe stand, anders tikt
/// het als je een fader beweegt.
pub struct Mixdown {
    mono: Vec<f32>,
    left: Vec<f32>,
    right: Vec<f32>,
    /// Per groep links en rechts: wat de leden erin spelen, vóór de groepsfader.
    bus_l: Vec<Vec<f32>>,
    bus_r: Vec<Vec<f32>>,
    /// Per spoor de versterking van de vorige buffer (fader maal pan), links en rechts.
    last: Vec<[f32; 4]>,
    /// Per bus: hoeveel monsters vooruit zijn ingang ligt (zijn keten en alles erna tot en met
    /// de master; PDC, deze buffer).
    bus_adv: Vec<u64>,
    /// Kladblokken voor sends: de fader en het sendniveau per monster, en het signaal.
    tg: Vec<f32>,
    sg: Vec<f32>,
    cl: Vec<f32>,
    cr: Vec<f32>,
    /// Per spoor en send het niveau van de vorige buffer (het glijdt).
    send_last: Vec<f32>,
    /// Per sleutelvak (sidechain) links en rechts: wat de sleutelsporen er deze buffer in zetten.
    key_l: Vec<Vec<f32>>,
    key_r: Vec<Vec<f32>>,
    /// Cue-mixen (docs/cue.md): per vak links en rechts, deze buffer (na `mix_fx` te lezen met `cue`).
    cue_l: Vec<Vec<f32>>,
    cue_r: Vec<Vec<f32>>,
    /// Vertraaglijnen voor PDC over sends, en hoeveel er deze buffer uitgedeeld zijn.
    rings: Vec<Ring>,
    rings_used: usize,
    /// Kladblokken voor automation: versterking en pan per monster.
    auto_g: Vec<f32>,
    auto_p: Vec<f32>,
    /// Per spoor de hoogste uitslag na fader en pan, links en rechts, sinds de
    /// meters het laatst gelezen werden.
    pub peaks: Vec<[f32; 2]>,
    /// Stap 6c: per spoor (en groep) de keten die deze buffer bij een host ligt, de hosts
    /// die een bundel hebben, en de wachtgrens van deze buffer (ook voor de master).
    pend: Vec<Option<Pending>>,
    hosts: Hosts,
    pub deadline: Option<std::time::Instant>,
    /// Stap 7: hoe lang plug-ins van anderen mogen rekenen (None: 60% van de buffer).
    pub budget: Option<std::time::Duration>,
    /// Stap 5: werkthreads, en per spoor een eigen buffer (links en rechts na fader en
    /// pan, `stride` monsters elk), of het klonk, en hoeveel eerder het leest.
    pool: Option<crate::pool::Pool>,
    tbuf: Vec<f32>,
    stride: usize,
    sounded: Vec<bool>,
    ahead: Vec<u64>,
    list: Vec<u16>,
    /// Live noten van een keyboard voor instrument-plug-ins: (spoor, event), voor het
    /// eerstvolgende blok (midiin.rs). Na één keer mengen leeg.
    pub live: Vec<(u16, u32)>,
    /// Alleen offline (freeze, bounce in place): het geluid van één spoor na zijn inserts,
    /// vóór fader en pan, monster voor monster opgevangen (alloceert, dus nooit live).
    pub tap: Option<TapRec>,
    /// Luidheid per spoor (loudness.rs): welke sporen gemeten worden (`usize::MAX` = geen),
    /// hun meters na fader en pan, en of ze deze buffer geluid kregen (anders stilte).
    pub watch: [usize; MAX_WATCH],
    pub loud: Vec<crate::loudness::Loudness>,
    fed: [bool; MAX_WATCH],
    /// Of de sporen naar de aftakkingen van het scherm gaan (scope.rs): alleen bij het live afspelen, niet bij een export.
    pub scope_on: bool,
}

/// Zoveel sporen tegelijk kunnen een luidheidsmeter hebben (naast de master).
pub const MAX_WATCH: usize = 4;

/// Het geluid van spoor `ti` na fader en pan naar zijn meter, als het gemeten wordt.
fn feed_watch(watch: &[usize; MAX_WATCH], loud: &mut [crate::loudness::Loudness], fed: &mut [bool; MAX_WATCH], ti: usize, l: &[f32], r: &[f32]) {
    for k in 0..MAX_WATCH {
        if watch[k] == ti {
            if let Some(m) = loud.get_mut(k) {
                m.push(l, r);
                fed[k] = true;
            }
        }
    }
}

/// Wat een tap opvangt: het spoor `track` zoals het zijn fader in gaat (mono en stereo apart).
#[derive(Default)]
pub struct TapRec {
    pub track: usize,
    /// Het monster op de tijdbalk waar `mono[0]` hoort; de buffers zijn vooraf zo lang als nodig.
    pub origin: u64,
    pub mono: Vec<f32>,
    pub left: Vec<f32>,
    pub right: Vec<f32>,
}

pub const MAX_TRACKS: usize = 512;
/** Zoveel groepen kan een arrangement hebben. */
pub const MAX_BUSES: usize = 64;

impl Mixdown {
    pub fn new(max_frames: usize) -> Mixdown {
        Mixdown {
            mono: vec![0.0; max_frames],
            left: vec![0.0; max_frames],
            right: vec![0.0; max_frames],
            bus_l: vec![vec![0.0; max_frames]; MAX_BUSES],
            bus_r: vec![vec![0.0; max_frames]; MAX_BUSES],
            last: vec![[f32::NAN; 4]; MAX_TRACKS],
            bus_adv: vec![0; MAX_BUSES],
            tg: vec![0.0; max_frames],
            sg: vec![0.0; max_frames],
            cl: vec![0.0; max_frames],
            cr: vec![0.0; max_frames],
            send_last: vec![f32::NAN; MAX_TRACKS * MAX_SENDS],
            key_l: vec![vec![0.0; max_frames]; MAX_KEYS],
            key_r: vec![vec![0.0; max_frames]; MAX_KEYS],
            cue_l: vec![vec![0.0; max_frames]; MAX_CUES],
            cue_r: vec![vec![0.0; max_frames]; MAX_CUES],
            rings: (0..MAX_RINGS).map(|_| Ring::new()).collect(),
            rings_used: 0,
            auto_g: vec![0.0; max_frames],
            auto_p: vec![0.0; max_frames],
            peaks: vec![[0.0; 2]; MAX_TRACKS],
            pend: vec![None; MAX_TRACKS],
            hosts: Hosts::default(),
            deadline: None,
            budget: None,
            pool: None,
            tbuf: vec![],
            stride: 0,
            sounded: vec![],
            ahead: vec![],
            list: vec![],
            live: Vec::with_capacity(1024),
            tap: None,
            watch: [usize::MAX; MAX_WATCH],
            loud: vec![],
            fed: [false; MAX_WATCH],
            scope_on: false,
        }
    }

    /// Stap 5: rekenen met werkthreads (buiten de audiothread aanroepen: alloceert).
    pub fn set_pool(&mut self, pool: crate::pool::Pool) {
        self.stride = pool.frames;
        self.tbuf = vec![0.0; MAX_TRACKS * 2 * pool.frames];
        self.sounded = vec![false; MAX_TRACKS];
        self.ahead = vec![0; MAX_TRACKS];
        self.list = Vec::with_capacity(MAX_TRACKS);
        self.pool = Some(pool);
    }

    pub fn pool(&self) -> Option<&crate::pool::Pool> {
        self.pool.as_ref()
    }

    /// Alleen als de kaart ineens een grotere buffer vraagt dan bij het starten.
    pub fn ensure(&mut self, frames: usize) {
        if self.mono.len() < frames {
            self.mono.resize(frames, 0.0);
            self.left.resize(frames, 0.0);
            self.right.resize(frames, 0.0);
            self.auto_g.resize(frames, 0.0);
            self.auto_p.resize(frames, 0.0);
            for v in [&mut self.tg, &mut self.sg, &mut self.cl, &mut self.cr] {
                v.resize(frames, 0.0);
            }
            for b in self.bus_l.iter_mut().chain(self.bus_r.iter_mut()).chain(self.key_l.iter_mut()).chain(self.key_r.iter_mut()).chain(self.cue_l.iter_mut()).chain(self.cue_r.iter_mut()) {
                b.resize(frames, 0.0);
            }
        }
    }

    /// Telt alle sporen op bij `out_l` en `out_r`, vanaf monster `from`, zonder master.
    /// Eerst de sporen (een lid van een groep in de bus van die groep), dan elke
    /// groep door zijn fader en pan, zoals een StereoPannerNode op een stereobus.
    pub fn mix(&mut self, arr: &Arrangement, from: u64, entry: u64, out_l: &mut [f32], out_r: &mut [f32]) {
        self.mix_fx(arr, from, entry, out_l, out_r, &mut []);
    }

    /// Zoals `mix`, met de effecten van de inserts uit `rack`.
    pub fn mix_fx(&mut self, arr: &Arrangement, from: u64, entry: u64, out_l: &mut [f32], out_r: &mut [f32], rack: &mut Rack) {
        // Stap 5 op macOS: het systeem weet zo wanneer dit blok (en dus de werkthreads in de
        // workgroup) klaar moet zijn.
        let interval = match (&self.pool, self.budget) {
            (Some(p), Some(b)) if p.in_group() => {
                p.begin(b);
                true
            }
            _ => false,
        };
        self.fed = [false; MAX_WATCH];
        self.mix_tracks(arr, from, entry, out_l, out_r, rack);
        // Gemeten sporen die deze buffer niets gaven: stilte (anders blijft momentary hangen).
        let n = out_l.len() as u64;
        for k in 0..MAX_WATCH {
            if self.watch[k] != usize::MAX && !self.fed[k] {
                if let Some(m) = self.loud.get_mut(k) {
                    m.silence(n);
                }
            }
        }
        // Live noten gaan in één blok mee (bij een lusgrens het eerste stuk).
        self.live.clear();
        if interval {
            if let Some(p) = &self.pool {
                p.end();
            }
        }
    }

    /// Hoeveel monsters vooruit de uitgang van een spoor moet liggen (PDC): de verste van
    /// zijn bestemming (groep of master) en de doelen van zijn sends.
    fn out_adv(&self, t: &TrackPlan, master_lat: u64) -> u64 {
        let main = self.main_adv(t, master_lat);
        // Een sleutel komt aan bij de ingang van het spoor met de compressor, net als een send.
        t.sends.iter().map(|s| self.send_adv(s)).chain(t.keys.iter().map(|k| self.bus_adv[k.to])).fold(main, u64::max)
    }

    /// Hoe ver vooruit de uitgang van een spoor ligt: zijn groep, een cue (daarna komt niets meer: 0) of de master.
    fn main_adv(&self, t: &TrackPlan, master_lat: u64) -> u64 {
        match (t.to_bus, t.to_cue) {
            (Some(b), _) => self.bus_adv[b],
            (None, Some(_)) => 0,
            (None, None) => master_lat,
        }
    }

    fn send_adv(&self, s: &SendPlan) -> u64 {
        if s.cue {
            0
        } else {
            self.bus_adv[s.to]
        }
    }

    /// Cue-vak `i` van de laatste `mix_fx`: links en rechts, `n` monsters.
    pub fn cue(&self, i: usize, n: usize) -> (&[f32], &[f32]) {
        (&self.cue_l[i][..n], &self.cue_r[i][..n])
    }

    /// Hoeveel monsters eerder een spoor zijn regions leest: zijn keten plus wat erna komt.
    fn in_adv(&self, t: &TrackPlan, rack: &Rack, master_lat: u64) -> u64 {
        (chain_latency(&t.fx, rack) as u64 + self.out_adv(t, master_lat)).min(crate::fx::MAX_COMPENSATION as u64)
    }

    fn mix_tracks(&mut self, arr: &Arrangement, from: u64, entry: u64, out_l: &mut [f32], out_r: &mut [f32], rack: &mut Rack) {
        let n = out_l.len();
        // Compensatie (PDC): een spoor waarvan de keten (plus alles erna tot de master) het
        // geluid L monsters later geeft, leest zijn regions L monsters eerder. Komen twee wegen
        // vanaf een spoor (uitgang en sends) verschillend laat aan, dan krijgt de kortste een
        // vertraaglijn van het verschil. Per bus: hoe ver vooruit zijn ingang ligt, van achter
        // naar voren (een bus na alles waar hij in speelt).
        let master_lat = chain_latency(&arr.master_fx, rack) as u64;
        for &(ti, _) in arr.bus_order.iter().rev() {
            let t = &arr.tracks[ti];
            if let Some(b) = t.bus_slot {
                self.bus_adv[b] = self.in_adv(t, rack, master_lat);
            }
        }
        self.rings_used = 0;
        self.ensure(n);
        for c in 0..arr.cues.len() {
            self.cue_l[c][..n].fill(0.0);
            self.cue_r[c][..n].fill(0.0);
        }
        for t in &arr.tracks {
            if let Some(b) = t.bus_slot {
                self.bus_l[b][..n].fill(0.0);
                self.bus_r[b][..n].fill(0.0);
            }
            for k in &t.keys {
                self.key_l[k.slot][..n].fill(0.0);
                self.key_r[k.slot][..n].fill(0.0);
            }
        }
        // Stap 6c: één wachtgrens voor de hele buffer (sporen, groepen en master).
        let start = std::time::Instant::now();
        self.deadline = arr.tracks.iter().take(MAX_TRACKS).map(|t| &t.fx).chain(std::iter::once(&arr.master_fx)).find_map(|c| chain_deadline(c, rack, start, n))
            .map(|d| match self.budget {
                // Vooruit rekenen: de tijd tot de uitgang dit stuk nodig heeft (alleen live;
                // offline geeft chain_deadline al een ruime grens).
                Some(b) if d < start + std::time::Duration::from_secs(5) => start + b,
                _ => d,
            });
        // Eerst elk spoor met plug-ins van anderen tot aan die plug-ins rekenen en in de
        // bundel van zijn host zetten; dan elke host één seintje, en ze rekenen tegelijk
        // terwijl de motor hieronder de rest mengt.
        if self.deadline.is_some() {
            for (ti, t) in arr.tracks.iter().enumerate().take(MAX_TRACKS) {
                self.pend[ti] = None;
                if t.bus_slot.is_some() || t.fx.is_empty() {
                    continue;
                }
                // Zonder plug-in van anderen in de keten verandert hier niets (ook geen render).
                if !t.fx.iter().any(|p| p.kind == crate::fx::Kind::Plugin) {
                    continue;
                }
                let ahead = self.in_adv(t, rack, master_lat);
                let (mono, left, right) = (&mut self.mono[..n], &mut self.left[..n], &mut self.right[..n]);
                if let Some(ip) = &t.inst {
                    ip.send(&t.fx, rack, from + ahead, entry + ahead, n, &self.live, ti);
                }
                arr.render_track(ti, from + ahead, entry + ahead, mono, left, right);
                fold_mono(t.stereo_src, mono, left, right);
                // None (geen plek): straks gewoon; nog niets gerekend, alleen gelezen.
                self.pend[ti] = begin_chain(&t.fx, rack, from + ahead, left, right, t.stereo_src, &mut self.hosts);
            }
            self.hosts.kick();
        } else {
            self.pend.iter_mut().take(arr.tracks.len().min(MAX_TRACKS)).for_each(|p| *p = None);
        }
        // Stap 5: de sporen die los van elkaar kunnen op de werkthreads (en deze thread),
        // elk in een eigen buffer. Hieronder telt de gewone lus ze in de vaste volgorde op.
        let mut parallel = false;
        if self.pool.as_ref().is_some_and(|p| n <= p.frames && p.workers() > 0) {
            self.list.clear();
            for (ti, t) in arr.tracks.iter().enumerate().take(MAX_TRACKS) {
                if t.parallel {
                    self.ahead[ti] = self.in_adv(t, rack, master_lat);
                    self.list.push(ti as u16);
                }
            }
            if self.list.len() >= 4 {
                let job = crate::pool::Job {
                    arr: arr as *const Arrangement,
                    rack: rack.as_mut_ptr(),
                    rack_len: rack.len(),
                    from,
                    entry,
                    n,
                    list: self.list.as_ptr(),
                    ahead: self.ahead.as_ptr(),
                    out: self.tbuf.as_mut_ptr(),
                    stride: self.stride,
                    sounded: self.sounded.as_mut_ptr(),
                    last: self.last.as_mut_ptr(),
                    peaks: self.peaks.as_mut_ptr(),
                };
                // Veilig: alles waar de opdracht naar wijst leeft tot `run` terugkomt, deze
                // thread raakt het rek pas daarna weer aan, en een parallel spoor deelt geen vak.
                if let Some(pool) = self.pool.as_mut() {
                    unsafe { pool.run(job, self.list.len()) };
                }
                parallel = true;
            }
        }
        for (ti, t) in arr.tracks.iter().enumerate().take(MAX_TRACKS) {
            if t.bus_slot.is_some() {
                continue;
            }
            if parallel && t.parallel {
                // Geen sends en geen bus: de uitgang ligt precies zo ver vooruit als het doel.
                if self.sounded[ti] {
                    let (dl, dr): (&mut [f32], &mut [f32]) = match t.to_bus {
                        Some(b) => (&mut self.bus_l[b][..n], &mut self.bus_r[b][..n]),
                        None => (&mut out_l[..], &mut out_r[..]),
                    };
                    let base = ti * 2 * self.stride;
                    let (tl, tr) = (&self.tbuf[base..base + n], &self.tbuf[base + self.stride..base + self.stride + n]);
                    for i in 0..n {
                        dl[i] += tl[i];
                        dr[i] += tr[i];
                    }
                    feed_watch(&self.watch, &mut self.loud, &mut self.fed, ti, tl, tr);
                    if self.scope_on {
                        crate::scope::feed(crate::scope::TRACK + ti as u32, tl, tr);
                    }
                }
                continue;
            }
            let ahead = self.in_adv(t, rack, master_lat);
            let (mono, left, right) = (&mut self.mono[..n], &mut self.left[..n], &mut self.right[..n]);
            if let Some(p) = self.pend[ti].take() {
                // Klaargezet in de bundel: de uitkomst ophalen en de rest van de keten.
                mono.fill(0.0);
                let deadline = self.deadline.unwrap_or(start);
                if !finish_chain(&t.fx, rack, from + ahead, left, right, p, deadline) {
                    mono.copy_from_slice(left);
                    left.fill(0.0);
                    right.fill(0.0);
                }
            } else {
                if let Some(ip) = &t.inst {
                    ip.send(&t.fx, rack, from + ahead, entry + ahead, n, &self.live, ti);
                }
                let (has_mono, has_stereo) = arr.render_track(ti, from + ahead, entry + ahead, mono, left, right);
                if t.fx.is_empty() {
                    if !has_mono && !has_stereo {
                        continue;
                    }
                } else {
                    // Door de inserts: ook in stilte, want een galm of echo klinkt na.
                    fold_mono(t.stereo_src, mono, left, right);
                    if !run_chain(&t.fx, rack, from + ahead, left, right, t.stereo_src, self.deadline) {
                        mono.copy_from_slice(left);
                        left.fill(0.0);
                        right.fill(0.0);
                    }
                }
            }
            self.route(t, ti, from, n, master_lat, out_l, out_r);
        }
        // De bussen, laag voor laag: alles in een laag heeft zijn ingangen compleet.
        let mut i = 0;
        while i < arr.bus_order.len() {
            let level = arr.bus_order[i].1;
            let mut j = i;
            while j < arr.bus_order.len() && arr.bus_order[j].1 == level {
                j += 1;
            }
            // Eigen geluid van een bus (een spoor met regions dat ook sends ontvangt): eerst in
            // zijn bus, als tweekanaals (een mono bron links en rechts gelijk, zoals de browser).
            for &(ti, _) in &arr.bus_order[i..j] {
                let t = &arr.tracks[ti];
                let Some(b) = t.bus_slot else { continue };
                if let Some(ip) = &t.inst {
                    // Een instrument-plug-in vooraan de keten van een bus: zijn noten vóór de keten.
                    let ahead = self.bus_adv[b];
                    ip.send(&t.fx, rack, from + ahead, entry + ahead, n, &self.live, ti);
                }
                if t.regions.is_empty() && t.synth.is_none() && t.sampler.is_none() {
                    continue;
                }
                let ahead = self.bus_adv[b];
                let (mono, left, right) = (&mut self.mono[..n], &mut self.left[..n], &mut self.right[..n]);
                let (has_mono, has_stereo) = arr.render_track(ti, from + ahead, entry + ahead, mono, left, right);
                if has_mono || has_stereo {
                    let (bl, br) = (&mut self.bus_l[b][..n], &mut self.bus_r[b][..n]);
                    for k in 0..n {
                        bl[k] += left[k] + mono[k];
                        br[k] += right[k] + mono[k];
                    }
                }
            }
            // Bussen met plug-ins van anderen in een bundel (stap 6c), per laag.
            if self.deadline.is_some() {
                let mut any = false;
                for &(ti, _) in &arr.bus_order[i..j] {
                    let t = &arr.tracks[ti];
                    let Some(b) = t.bus_slot else { continue };
                    self.pend[ti] = None;
                    if t.fx.iter().any(|p| p.kind == crate::fx::Kind::Plugin) {
                        let ahead = self.bus_adv[b];
                        self.pend[ti] = begin_chain(&t.fx, rack, from + ahead, &mut self.bus_l[b][..n], &mut self.bus_r[b][..n], true, &mut self.hosts);
                        any = true;
                    }
                }
                if any {
                    self.hosts.kick();
                }
            }
            for &(ti, _) in &arr.bus_order[i..j] {
                let t = &arr.tracks[ti];
                let Some(b) = t.bus_slot else { continue };
                if !t.fx.is_empty() {
                    let ahead = self.bus_adv[b];
                    match self.pend[ti].take() {
                        Some(p) => {
                            finish_chain(&t.fx, rack, from + ahead, &mut self.bus_l[b][..n], &mut self.bus_r[b][..n], p, self.deadline.unwrap_or(start));
                        }
                        None => {
                            let keys = Keys { l: &self.key_l, r: &self.key_r };
                            run_chain_keyed(&t.fx, rack, from + ahead, &mut self.bus_l[b][..n], &mut self.bus_r[b][..n], true, self.deadline, keys);
                        }
                    }
                }
                // De bus als stereosignaal door fader, pan en sends (een StereoPannerNode op een stereobus).
                self.mono[..n].fill(0.0);
                self.left[..n].copy_from_slice(&self.bus_l[b][..n]);
                self.right[..n].copy_from_slice(&self.bus_r[b][..n]);
                self.route(t, ti, from, n, master_lat, out_l, out_r);
            }
            i = j;
        }
    }

    /// Een spoor na zijn inserts (in `mono`, `left`, `right`) naar zijn sends en zijn
    /// uitgang. Eerst de sends: een post-fader send volgt de fader van de vorige buffer
    /// naar deze, net als de uitgang.
    #[allow(clippy::too_many_arguments)]
    fn route(&mut self, t: &TrackPlan, ti: usize, from: u64, n: usize, master_lat: u64, out_l: &mut [f32], out_r: &mut [f32]) {
        if let Some(tp) = self.tap.as_mut().filter(|tp| tp.track == ti) {
            // Op zijn plek: een buffer waarin het spoor stil was komt hier niet langs.
            let at = from.saturating_sub(tp.origin) as usize;
            let end = (at + n).min(tp.mono.len());
            if at < end {
                tp.mono[at..end].copy_from_slice(&self.mono[..end - at]);
                tp.left[at..end].copy_from_slice(&self.left[..end - at]);
                tp.right[at..end].copy_from_slice(&self.right[..end - at]);
            }
        }
        let a_out = self.out_adv(t, master_lat);
        if !t.sends.is_empty() || !t.keys.is_empty() {
            // De fader per monster: de volumelijn (met fase), of glijdend naar de fader.
            let tg = &mut self.tg[..n];
            match &t.vol {
                Some(c) => {
                    c.fill(from, tg);
                    for g in tg.iter_mut() {
                        *g *= t.sign;
                    }
                }
                None => {
                    let prev = if self.last[ti][2].is_nan() { t.gain } else { self.last[ti][2] };
                    for (k, g) in tg.iter_mut().enumerate() {
                        *g = prev + (t.gain - prev) * (k + 1) as f32 / n as f32;
                    }
                }
            }
            for (si, s) in t.sends.iter().enumerate() {
                let sg = &mut self.sg[..n];
                let li = ti * MAX_SENDS + si;
                match &s.curve {
                    Some(c) => {
                        c.fill(from, sg);
                        self.send_last[li] = sg[n - 1];
                    }
                    None => {
                        let prev = if self.send_last[li].is_nan() { s.gain } else { self.send_last[li] };
                        for (k, g) in sg.iter_mut().enumerate() {
                            *g = prev + (s.gain - prev) * (k + 1) as f32 / n as f32;
                        }
                        self.send_last[li] = s.gain;
                    }
                }
                for k in 0..n {
                    sg[k] *= if s.pre { t.sign } else { self.tg[k] };
                }
                let (pm_l, pm_r) = pan_mono(s.pan);
                let (sl_l, sl_r) = pan_stereo(s.pan, 1.0, 0.0);
                let (sr_l, sr_r) = pan_stereo(s.pan, 0.0, 1.0);
                let (cl, cr) = (&mut self.cl[..n], &mut self.cr[..n]);
                let (mono, left, right) = (&self.mono[..n], &self.left[..n], &self.right[..n]);
                for k in 0..n {
                    let g = sg[k];
                    let (l, r) = (left[k] * g, right[k] * g);
                    cl[k] = mono[k] * g * pm_l + l * sl_l + r * sr_l;
                    cr[k] = mono[k] * g * pm_r + l * sl_r + r * sr_r;
                }
                let delay = a_out.saturating_sub(self.send_adv(s));
                let ring = self.take_ring(delay);
                let (cl, cr) = (&mut self.cl[..n], &mut self.cr[..n]);
                if let Some(rg) = ring {
                    self.rings[rg].pass(delay as usize, cl, cr);
                }
                let (bl, br) = if s.cue { (&mut self.cue_l[s.to][..n], &mut self.cue_r[s.to][..n]) } else { (&mut self.bus_l[s.to][..n], &mut self.bus_r[s.to][..n]) };
                for k in 0..n {
                    bl[k] += cl[k];
                    br[k] += cr[k];
                }
            }
            // Sleutels voor sidechains: zoals een send van 0 dB zonder pan (mono links en
            // rechts gelijk), pre of post fader, met dezelfde compensatie.
            for kp in &t.keys {
                let delay = a_out.saturating_sub(self.bus_adv[kp.to]);
                let ring = self.take_ring(delay);
                let (cl, cr) = (&mut self.cl[..n], &mut self.cr[..n]);
                let (mono, left, right, tg) = (&self.mono[..n], &self.left[..n], &self.right[..n], &self.tg[..n]);
                for k in 0..n {
                    let g = if kp.pre { t.sign } else { tg[k] };
                    cl[k] = (mono[k] + left[k]) * g;
                    cr[k] = (mono[k] + right[k]) * g;
                }
                if let Some(rg) = ring {
                    self.rings[rg].pass(delay as usize, cl, cr);
                }
                let (kl, kr) = (&mut self.key_l[kp.slot][..n], &mut self.key_r[kp.slot][..n]);
                for k in 0..n {
                    kl[k] += cl[k];
                    kr[k] += cr[k];
                }
            }
        }
        let delay = a_out.saturating_sub(self.main_adv(t, master_lat));
        let ring = self.take_ring(delay);
        let (mono, left, right) = (&self.mono[..n], &self.left[..n], &self.right[..n]);
        let (ag, ap) = (&mut self.auto_g[..n], &mut self.auto_p[..n]);
        let scoped = self.scope_on && crate::scope::wants(crate::scope::TRACK + ti as u32);
        let watched = self.watch.contains(&ti);
        if ring.is_some() || watched || scoped {
            let (cl, cr) = (&mut self.cl[..n], &mut self.cr[..n]);
            fader_pan(t, from, mono, left, right, cl, cr, true, &mut self.last[ti], &mut self.peaks[ti], ag, ap);
            if let Some(rg) = ring {
                self.rings[rg].pass(delay as usize, cl, cr);
            }
            let (dl, dr): (&mut [f32], &mut [f32]) = match (t.to_bus, t.to_cue) {
                (Some(b), _) => (&mut self.bus_l[b][..n], &mut self.bus_r[b][..n]),
                (None, Some(c)) => (&mut self.cue_l[c][..n], &mut self.cue_r[c][..n]),
                (None, None) => (&mut out_l[..], &mut out_r[..]),
            };
            for k in 0..n {
                dl[k] += cl[k];
                dr[k] += cr[k];
            }
            if watched {
                feed_watch(&self.watch, &mut self.loud, &mut self.fed, ti, &self.cl[..n], &self.cr[..n]);
            }
            if scoped {
                crate::scope::feed(crate::scope::TRACK + ti as u32, &self.cl[..n], &self.cr[..n]);
            }
            return;
        }
        let (dl, dr): (&mut [f32], &mut [f32]) = match (t.to_bus, t.to_cue) {
            (Some(b), _) => (&mut self.bus_l[b][..n], &mut self.bus_r[b][..n]),
            (None, Some(c)) => (&mut self.cue_l[c][..n], &mut self.cue_r[c][..n]),
            (None, None) => (&mut out_l[..], &mut out_r[..]),
        };
        fader_pan(t, from, mono, left, right, dl, dr, false, &mut self.last[ti], &mut self.peaks[ti], ag, ap);
    }

    /// Een vertraaglijn voor deze buffer (in vaste volgorde uitgedeeld, dus elke buffer
    /// dezelfde lijn voor dezelfde weg), of None als er geen nodig is of ze op zijn.
    fn take_ring(&mut self, delay: u64) -> Option<usize> {
        if delay == 0 || delay as usize >= RING_FRAMES || self.rings_used >= self.rings.len() {
            return None;
        }
        self.rings_used += 1;
        Some(self.rings_used - 1)
    }
}

/// Zo lang is een vertraaglijn voor PDC over sends (bij 48 kHz 340 ms).
const RING_FRAMES: usize = 16384;
/// Zoveel wegen kunnen tegelijk vertraagd worden.
const MAX_RINGS: usize = 32;

/// Een vertraaglijn voor een stereosignaal.
struct Ring {
    l: Vec<f32>,
    r: Vec<f32>,
    w: usize,
}

impl Ring {
    fn new() -> Ring {
        Ring { l: vec![0.0; RING_FRAMES], r: vec![0.0; RING_FRAMES], w: 0 }
    }

    /// `l` en `r` erin, en wat `d` monsters eerder binnenkwam eruit (op dezelfde plek).
    fn pass(&mut self, d: usize, l: &mut [f32], r: &mut [f32]) {
        for k in 0..l.len() {
            self.l[self.w] = l[k];
            self.r[self.w] = r[k];
            let at = (self.w + RING_FRAMES - d) % RING_FRAMES;
            l[k] = self.l[at];
            r[k] = self.r[at];
            self.w = (self.w + 1) % RING_FRAMES;
        }
    }
}

/// Fader en pan van een spoor (geen groep): mono, links en rechts (vóór de fader) naar
/// `dl` en `dr`, opgeteld (`assign` uit) of erin gezet (`assign` aan: een eigen buffer per
/// spoor, stap 5; de rekenthread telt ze daarna in de vaste volgorde op, dus de som is
/// bit voor bit die van optellen hier). `last` is de stand van de vorige buffer (de fader
/// glijdt), `pk` de meter.
#[allow(clippy::too_many_arguments)]
pub(crate) fn fader_pan(t: &TrackPlan, from: u64, mono: &[f32], left: &[f32], right: &[f32], dl: &mut [f32], dr: &mut [f32], assign: bool, last: &mut [f32; 4], pk: &mut [f32; 2], ag: &mut [f32], ap: &mut [f32]) {
    let n = mono.len();
    if t.vol.is_some() || t.pan_curve.is_some() {
        // Automation: versterking en pan per monster, precies op de tijdbalk.
        fill_auto(t, from, ag, ap);
        let fixed = t.pan_curve.is_none();
        let (fm, fs) = (pan_mono(t.pan), (pan_stereo(t.pan, 1.0, 0.0), pan_stereo(t.pan, 0.0, 1.0)));
        for i in 0..n {
            let g = ag[i];
            let ((pm_l, pm_r), ((sl_l, sl_r), (sr_l, sr_r))) =
                if fixed { (fm, fs) } else { (pan_mono(ap[i]), (pan_stereo(ap[i], 1.0, 0.0), pan_stereo(ap[i], 0.0, 1.0))) };
            let (l, r) = (left[i] * g, right[i] * g);
            let ol = mono[i] * g * pm_l + l * sl_l + r * sr_l;
            let or = mono[i] * g * pm_r + l * sl_r + r * sr_r;
            if assign {
                dl[i] = ol;
                dr[i] = or;
            } else {
                dl[i] += ol;
                dr[i] += or;
            }
            pk[0] = pk[0].max(ol.abs());
            pk[1] = pk[1].max(or.abs());
        }
        // Gaat de lijn weg, dan glijdt de fader vanaf hier.
        let (g, p) = (ag[n - 1], ap[n - 1]);
        let (pl, pr) = pan_mono(p);
        *last = [g * pl, g * pr, g, 0.0];
        return;
    }
    let (pm_l, pm_r) = pan_mono(t.pan);
    // Stereo: versterking van links naar links en rechts, en van rechts.
    let (sl_l, sl_r) = pan_stereo(t.pan, 1.0, 0.0);
    let (sr_l, sr_r) = pan_stereo(t.pan, 0.0, 1.0);
    let target = [t.gain * pm_l, t.gain * pm_r, t.gain, 0.0];
    let prev = if last[0].is_nan() { target } else { *last };
    *last = target;
    for i in 0..n {
        let k = (i + 1) as f32 / n as f32;
        let ml = prev[0] + (target[0] - prev[0]) * k;
        let mr = prev[1] + (target[1] - prev[1]) * k;
        let g = prev[2] + (target[2] - prev[2]) * k;
        let (l, r) = (left[i] * g, right[i] * g);
        let ol = mono[i] * ml + l * sl_l + r * sr_l;
        let or = mono[i] * mr + l * sl_r + r * sr_r;
        if assign {
            dl[i] = ol;
            dr[i] = or;
        } else {
            dl[i] += ol;
            dr[i] += or;
        }
        pk[0] = pk[0].max(ol.abs());
        pk[1] = pk[1].max(or.abs());
    }
}

/// Een spoor met inserts gaat als links en rechts door de keten: mono komt in links
/// (of, bij een stereobron, in allebei) en is daarna leeg.
pub(crate) fn fold_mono(stereo_src: bool, mono: &mut [f32], left: &mut [f32], right: &mut [f32]) {
    if stereo_src {
        for i in 0..mono.len() {
            left[i] += mono[i];
            right[i] += mono[i];
        }
    } else {
        left.copy_from_slice(mono);
    }
    mono.fill(0.0);
}

/// De automation van een spoor in de kladblokken: versterking (met demp en
/// fase) en pan per monster vanaf `from`. Zonder lijn de vaste waarde.
fn fill_auto(t: &TrackPlan, from: u64, ag: &mut [f32], ap: &mut [f32]) {
    match &t.vol {
        Some(c) => {
            c.fill(from, ag);
            for g in ag.iter_mut() {
                *g *= t.sign;
            }
        }
        None => ag.fill(t.gain),
    }
    match &t.pan_curve {
        Some(c) => c.fill(from, ap),
        None => ap.fill(t.pan),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lijnen van een instrument-plug-in (app 0.191.0): het veld `auto` per parameter-id, zonder blijft het leeg
    /// (een spec van een oudere app).
    #[test]
    fn instrument_plugin_krijgt_lijnen() {
        let p = r#"{"type":"plugin","plugin":{"format":"clap","path":"/x.clap","id":"a"},"auto":{"7":[[0.0,0.25],[2.0,1.0]]}}"#;
        match serde_json::from_str::<InstrumentSpec>(p).unwrap() {
            InstrumentSpec::Plugin { auto, .. } => assert_eq!(auto.get("7"), Some(&vec![(0.0, 0.25), (2.0, 1.0)])),
            _ => panic!("geen plug-in"),
        }
        let old = r#"{"type":"plugin","plugin":{"format":"clap","path":"/x.clap","id":"a"}}"#;
        match serde_json::from_str::<InstrumentSpec>(old).unwrap() {
            InstrumentSpec::Plugin { auto, .. } => assert!(auto.is_empty()),
            _ => panic!("geen plug-in"),
        }
    }

    const SR: u32 = 1000; // een monster per milliseconde: makkelijk rekenen

    fn close(a: f32, b: f32) -> bool {
        (a - b).abs() < 1e-5
    }

    /// Een region met fades in monsters, voor de envelop-tests.
    fn faded(len: i64, fi: f64, fo: f64, si: Option<FadeShape>, so: Option<FadeShape>) -> RegionPlan {
        RegionPlan { sample: Arc::new(Sample::mem(vec![vec![0.0; len as usize]])), start: 0, offset: 0, length: len, tape: None, fade_in: fi, fade_out: fo, shape_in: si, shape_out: so, gain: 1.0, raw: false, line: vec![], knots: vec![] }
    }

    #[test]
    fn fadevormen_met_de_hand() {
        // Met de hand: recht is x; gelijk vermogen sin(45°) op de helft; S-curve 0,5 op de helft;
        // buiging 1 (k = 6) op de helft: (e^3 - 1) / (e^6 - 1) = 19,0855 / 402,4288 = 0,047426.
        let eqp = Some(FadeShape { kind: FadeKind::Eqp, bend: 0.0 });
        let s = Some(FadeShape { kind: FadeKind::S, bend: 0.6 });
        let exp = Some(FadeShape { kind: FadeKind::Curve, bend: 1.0 });
        assert!((FadeShape::gain(&None, 0.25) - 0.25).abs() < 1e-12);
        assert!((FadeShape::gain(&eqp, 0.5) - 0.707_106_78).abs() < 1e-8);
        assert!((FadeShape::gain(&s, 0.5) - 0.5).abs() < 1e-12);
        assert!((FadeShape::gain(&exp, 0.5) - 0.047_426).abs() < 1e-6);
        assert!(FadeShape::gain(&exp, 1.0) == 1.0 && FadeShape::gain(&exp, 0.0) == 0.0);
    }

    #[test]
    fn gebogen_fades_volgen_de_punten_van_de_browser() {
        // Zoals scheduleRegion: punten t0, t0+rand, alle knikken van fadeKnots ertussen, len-rand, len,
        // met rechte lijnen. Dat vergelijken we met envelope_curved voor elk monster.
        let shapes = [None, Some(FadeShape { kind: FadeKind::Eqp, bend: 0.0 }), Some(FadeShape { kind: FadeKind::S, bend: 0.6 }), Some(FadeShape { kind: FadeKind::Curve, bend: -0.6 })];
        for (si, so) in [(1, 0), (0, 2), (3, 1), (2, 3)] {
            for (fi, fo, t0) in [(300.0, 200.0, 0.0), (500.0, 500.0, 0.0), (300.0, 250.0, 123.0), (0.0, 400.0, 50.0)] {
                let r = faded(1000, fi, fo, shapes[si], shapes[so]);
                let (edge, len) = (4.0, 1000.0);
                let mut pts = vec![(t0, 0.0), (t0 + edge, r.env(t0))];
                let n_in = FadeShape::steps(&r.shape_in);
                let n_out = FadeShape::steps(&r.shape_out);
                let mut knots: Vec<f64> = (1..=n_in).map(|i| fi * i as f64 / n_in as f64).chain((1..=n_out).map(|j| len - fo * j as f64 / n_out as f64)).filter(|&p| p > t0 + edge && p < len - edge).collect();
                knots.sort_by(f64::total_cmp);
                pts.extend(knots.iter().map(|&p| (p, r.env(p))));
                pts.push((len - edge, r.env(len - edge)));
                pts.push((len, 0.0));
                for t in (t0 as i64)..1000 {
                    let t = t as f64;
                    let mut want = 0.0;
                    for w in pts.windows(2) {
                        let ((x0, y0), (x1, y1)) = (w[0], w[1]);
                        if t >= x0 && t <= x1 {
                            want = if x1 > x0 { y0 + (y1 - y0) * (t - x0) / (x1 - x0) } else { y1 };
                            break;
                        }
                    }
                    let got = r.envelope(t, t0, edge) as f64;
                    assert!((got - want).abs() < 1e-6, "vorm {si}/{so} fades {fi}/{fo} t0 {t0} op {t}: {got} tegen {want}");
                }
            }
        }
    }

    #[test]
    fn clip_gain_volgt_de_punten_van_de_browser() {
        // Zoals scheduleRegion met een gain-lijn: punten t0, t0+rand, alle knikken (fades en lijn) ertussen,
        // len-rand, len; waarde env(p) = fade maal lijn. Met de hand: halverwege twee lijnpunten (0,5 en 1,0
        // op 400 en 600) zonder fades is de lijn 0,75.
        let mut r = faded(1000, 0.0, 0.0, None, None).with_line(&[(400.0, 0.5), (600.0, 1.0)], |x| x);
        assert!((r.line_gain(500.0) - 0.75).abs() < 1e-12 && r.line_gain(0.0) == 0.5 && r.line_gain(900.0) == 1.0);
        assert!((r.envelope(500.0, 0.0, 4.0) - 0.75).abs() < 1e-6);
        let shapes = [None, Some(FadeShape { kind: FadeKind::S, bend: 0.6 })];
        for (si, line) in [(0usize, vec![(-50.0, 1.2), (300.0, 0.4), (700.0, 0.9)]), (1, vec![(100.0, 0.3), (150.0, 2.0), (995.0, 0.1), (1200.0, 0.5)])] {
            for (fi, fo, t0) in [(0.0, 0.0, 0.0), (300.0, 200.0, 0.0), (250.0, 100.0, 120.0)] {
                r = faded(1000, fi, fo, shapes[si], shapes[si]).with_line(&line, |x| x);
                let (edge, len) = (4.0, 1000.0);
                let mut pts = vec![(t0, 0.0), (t0 + edge, r.env(t0))];
                let mut knots = r.knots.clone();
                knots.retain(|&p| p > t0 + edge && p < len - edge);
                pts.extend(knots.iter().map(|&p| (p, r.env(p))));
                pts.push((len - edge, r.env(len - edge)));
                pts.push((len, 0.0));
                for t in (t0 as i64)..1000 {
                    let t = t as f64;
                    let mut want = 0.0;
                    for w in pts.windows(2) {
                        let ((x0, y0), (x1, y1)) = (w[0], w[1]);
                        if t >= x0 && t <= x1 {
                            want = if x1 > x0 { y0 + (y1 - y0) * (t - x0) / (x1 - x0) } else { y1 };
                            break;
                        }
                    }
                    let got = r.envelope(t, t0, edge) as f64;
                    assert!((got - want).abs() < 1e-5, "t {t} fi {fi} fo {fo}: {got} tegen {want}");
                }
            }
        }
    }

    #[test]
    fn decibel_naar_versterking() {
        // Met de hand: 0 dB is 1, -6.0206 dB is de helft, +6.0206 dB het dubbele.
        assert!(close(db_to_gain(0.0), 1.0));
        assert!(close(db_to_gain(-6.020_6), 0.5));
        assert!(close(db_to_gain(6.020_6), 2.0));
        assert_eq!(db_to_gain(-100.0), 0.0);
        assert_eq!(db_to_gain(f64::NEG_INFINITY), 0.0);
    }

    #[test]
    fn pan_van_een_mono_spoor() {
        // Midden: cos(45°) = sin(45°) = 0.7071068 (3 dB zachter per kant).
        let (l, r) = pan_mono(0.0);
        assert!(close(l, 0.707_106_8) && close(r, 0.707_106_8));
        // Helemaal links of rechts.
        let (l, r) = pan_mono(-1.0);
        assert!(close(l, 1.0) && close(r, 0.0));
        let (l, r) = pan_mono(1.0);
        assert!(close(l, 0.0) && close(r, 1.0));
        // Half rechts: hoek 0.75 * 90° = 67.5°; cos = 0.3826834, sin = 0.9238795.
        let (l, r) = pan_mono(0.5);
        assert!(close(l, 0.382_683_4) && close(r, 0.923_879_5));
    }

    #[test]
    fn pan_van_een_stereo_spoor() {
        // Midden laat stereo zoals het is.
        let (l, r) = pan_stereo(0.0, 0.3, 0.6);
        assert!(close(l, 0.3) && close(r, 0.6));
        // Half rechts (45°): links wordt 0.7071 zachter en die 0.7071 schuift naar rechts.
        let (l, r) = pan_stereo(0.5, 1.0, 0.0);
        assert!(close(l, 0.707_106_8) && close(r, 0.707_106_8));
        let (l, r) = pan_stereo(0.5, 0.0, 1.0);
        assert!(close(l, 0.0) && close(r, 1.0));
        // Helemaal links: rechts gaat helemaal naar links.
        let (l, r) = pan_stereo(-1.0, 0.25, 0.5);
        assert!(close(l, 0.75) && close(r, 0.0));
    }

    #[test]
    fn fase_omgedraaid_is_min_de_fader() {
        let samples = HashMap::from([("t".to_string(), ramp(10))]);
        let mut spec = ArrangementSpec {
            tracks: vec![TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "a".into(), volume_db: -6.0, pan: 0.0, audible: true, invert: true, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![region(0.0, 0.0, 0.01)] }],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: true,
        };
        // -6 dB is 0,50119 (met de hand: 10^(-6/20)); omgedraaid wordt dat -0,50119.
        assert!(close(Arrangement::build(&spec, &samples, SR).tracks[0].gain, -0.501_187_2));
        spec.tracks[0].invert = false;
        assert!(close(Arrangement::build(&spec, &samples, SR).tracks[0].gain, 0.501_187_2));
        // Gedempt blijft stil, ook omgedraaid.
        spec.tracks[0].invert = true;
        spec.tracks[0].audible = false;
        assert_eq!(Arrangement::build(&spec, &samples, SR).tracks[0].gain, 0.0);
    }

    #[test]
    fn een_groep_is_de_som_van_zijn_leden_door_zijn_fader() {
        let samples = HashMap::from([("t".to_string(), ramp(100))]);
        let lid = |id: &str, bus: Option<&str>| TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
            id: id.into(), volume_db: 0.0, pan: 0.0, audible: true, invert: false, is_bus: false,
            bus: bus.map(String::from), volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![region(0.0, 0.0, 0.05)],
        };
        let groep = TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "g".into(), volume_db: -6.0, pan: 0.0, audible: true, invert: false, is_bus: true, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![] };
        let spec = |tracks: Vec<TrackSpec>| ArrangementSpec { tracks, master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false };
        let mix = |a: &Arrangement| {
            let mut m = Mixdown::new(64);
            let (mut l, mut r) = (vec![0.0; 50], vec![0.0; 50]);
            m.mix(a, 0, 0, &mut l, &mut r);
            (l, r, m.peaks[2])
        };
        let mut a = Arrangement::build(&spec(vec![lid("a", Some("g")), lid("b", Some("g")), groep]), &samples, SR);
        a.edge = 0.0;
        let (l, r, groep_piek) = mix(&a);
        // Twee leden in het midden (cos 45° = 0,70711) door -6 dB (0,50119): monster 40
        // wordt 2 * 40 * 0,70711 * 0,50119 = 28,350, links en rechts.
        assert!((l[40] - 28.350).abs() < 0.01 && (r[40] - 28.350).abs() < 0.01, "{} {}", l[40], r[40]);
        assert!((groep_piek[0] - 2.0 * 49.0 * 0.707_106_8 * 0.501_187_2).abs() < 0.01, "{:?}", groep_piek);
        // Gedempte groep: niets van de leden.
        let mut stil = spec(vec![lid("a", Some("g")), TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], audible: false, ..groep_kopie() }]);
        stil.tracks[1].id = "g".into();
        let mut a = Arrangement::build(&stil, &samples, SR);
        a.edge = 0.0;
        assert!(mix(&a).0.iter().all(|v| *v == 0.0));
        // Een lid van een groep die er niet is speelt gewoon op de master.
        let mut a = Arrangement::build(&spec(vec![lid("a", Some("weg"))]), &samples, SR);
        a.edge = 0.0;
        assert!((mix(&a).0[40] - 40.0 * 0.707_106_8).abs() < 0.01);
    }

    #[test]
    fn instrumentlagen_klinken_als_losse_sporen() {
        // Een spoor met twee lagen (docs/layers.md): elke laag een sub-spoor met eigen fader en pan, in de ingang van
        // het spoor; dat spoor (-3 dB, midden) als stereobus erover. Gelijk aan twee losse sporen met de faders opgeteld.
        use crate::synth::NoteSpec;
        let samples = HashMap::new();
        let notes = vec![NoteSpec { start: 0.0, length: 0.02, pitch: 60.0, vel: 100.0, rel: 0.0, ch: 0 }, NoteSpec { start: 0.005, length: 0.01, pitch: 67.0, vel: 80.0, rel: 0.0, ch: 0 }];
        let tr = |id: &str, db: f64, pan: f64, preset: Option<&str>, layer: Option<LayerSpec>| TrackSpec { layer, out: None, notes: if preset.is_some() { notes.clone() } else { vec![] }, ccs: vec![],
            instrument: preset.map(|p| InstrumentSpec::Synth { preset: p.into() }), sends: vec![],
            id: id.into(), volume_db: db, pan, audible: true, invert: false, is_bus: false,
            bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![],
        };
        let of = |inst: Option<&str>| Some(LayerSpec { of: "p".into(), inst_id: inst.map(String::from), keys: ALL_KEYS });
        let run = |tracks: Vec<TrackSpec>| {
            let spec = ArrangementSpec { tracks, master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false };
            let mut a = Arrangement::build(&spec, &samples, SR);
            a.edge = 0.0;
            let mut m = Mixdown::new(256);
            let (mut l, mut r) = (vec![0.0; 1500], vec![0.0; 1500]);
            for k in 0..6 {
                let (bl, br) = (&mut l[k * 250..(k + 1) * 250], &mut r[k * 250..(k + 1) * 250]);
                m.mix(&a, (k * 250) as u64, 0, bl, br);
            }
            (l, r)
        };
        let lagen = run(vec![tr("p", -3.0, 0.0, None, None), tr("p:main", -2.0, -0.5, Some("keys"), of(Some("inst:p"))), tr("p:b", 0.0, 0.4, Some("pluck"), of(None))]);
        let los = run(vec![tr("a", -5.0, -0.5, Some("keys"), None), tr("b", -3.0, 0.4, Some("pluck"), None)]);
        let loud = lagen.0.iter().fold(0f32, |m, v| m.max(v.abs()));
        assert!(loud > 0.01, "de lagen klinken: {loud}");
        let diff = lagen.0.iter().zip(&los.0).chain(lagen.1.iter().zip(&los.1)).fold(0f32, |m, (a, b)| m.max((a - b).abs()));
        assert!(diff < 1e-5, "lagen gelijk aan losse sporen: {diff}");
        // Een laag op een spoor dat niet bestaat speelt in de master, niet in het niets.
        let wees = run(vec![tr("p:b", -3.0, 0.4, Some("pluck"), of(None))]);
        assert!(wees.0.iter().any(|v| v.abs() > 0.001));
    }

    #[test]
    fn sends_naar_een_aux() {
        let samples = HashMap::from([("t".to_string(), ramp(100))]);
        let tr = |id: &str, db: f64, sends: Vec<SendSpec>, regions: Vec<RegionSpec>| TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends,
            id: id.into(), volume_db: db, pan: 0.0, audible: true, invert: false, is_bus: false,
            bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions,
        };
        let send = |pre: bool, pan: f64| SendSpec { to: "x".into(), db: 0.0, pan, pre, auto: vec![] };
        let run = |tracks: Vec<TrackSpec>| {
            let spec = ArrangementSpec { tracks, master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false };
            let mut a = Arrangement::build(&spec, &samples, SR);
            a.edge = 0.0;
            let mut m = Mixdown::new(64);
            let (mut l, mut r) = (vec![0.0; 50], vec![0.0; 50]);
            m.mix(&a, 0, 0, &mut l, &mut r);
            (l[40], r[40])
        };
        let close = |a: (f32, f32), b: (f32, f32)| (a.0 - b.0).abs() < 0.01 && (a.1 - b.1).abs() < 0.01;
        // Bron -6 dB (0,50119) in het midden (0,70711): direct 40 * 0,50119 * 0,70711 = 14,176.
        // Post fader naar de aux (0 dB, midden): nog eens 14,176; de aux laat een stereobus in het midden door.
        let v = run(vec![tr("a", -6.0, vec![send(false, 0.0)], vec![region(0.0, 0.0, 0.05)]), tr("x", 0.0, vec![], vec![])]);
        assert!(close(v, (28.351, 28.351)), "{v:?}");
        // Pre fader met de fader dicht: alleen de send, 40 * 0,70711 = 28,284.
        let v = run(vec![tr("a", -100.0, vec![send(true, 0.0)], vec![region(0.0, 0.0, 0.05)]), tr("x", 0.0, vec![], vec![])]);
        assert!(close(v, (28.284, 28.284)), "{v:?}");
        // Post fader met de fader dicht: niets.
        let v = run(vec![tr("a", -100.0, vec![send(false, 0.0)], vec![region(0.0, 0.0, 0.05)]), tr("x", 0.0, vec![], vec![])]);
        assert!(close(v, (0.0, 0.0)), "{v:?}");
        // Send helemaal links: de aux krijgt 40 * 0,50119 = 20,048 links.
        let v = run(vec![tr("a", -6.0, vec![send(false, -1.0)], vec![region(0.0, 0.0, 0.05)]), tr("x", 0.0, vec![], vec![])]);
        assert!(close(v, (34.224, 14.176)), "{v:?}");
        // Gedempte bron: ook geen pre-fader send.
        let mut stil = tr("a", 0.0, vec![send(true, 0.0)], vec![region(0.0, 0.0, 0.05)]);
        stil.audible = false;
        assert!(close(run(vec![stil, tr("x", 0.0, vec![], vec![])]), (0.0, 0.0)));
        // De aux heeft zelf ook geluid: zijn regions komen links en rechts gelijk in zijn bus,
        // dus 40 (eigen) plus 20 (de send, -6 dB... hier 0 dB pre: 40 * 0,70711 = 28,284).
        let v = run(vec![tr("a", -100.0, vec![send(true, 0.0)], vec![region(0.0, 0.0, 0.05)]), tr("x", 0.0, vec![], vec![region(0.0, 0.0, 0.05)])]);
        assert!(close(v, (68.284, 68.284)), "{v:?}");
    }

    #[test]
    fn cue_mix_naar_een_uitgangspaar() {
        let samples = HashMap::from([("t".to_string(), ramp(100))]);
        let tr = |id: &str, db: f64, out: Option<u16>, sends: Vec<SendSpec>| TrackSpec { layer: None, out, notes: vec![], ccs: vec![], instrument: None, sends,
            id: id.into(), volume_db: db, pan: 0.0, audible: true, invert: false, is_bus: false,
            bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![region(0.0, 0.0, 0.05)],
        };
        // a: -6 dB in de master, en pre fader helemaal links naar uitgang 3-4 (kanaal 2).
        // b: alleen in uitgang 5-6 (kanaal 4). c: uitgang 2 bestaat niet als cue (1-2 is de master): gewoon de master.
        let spec = ArrangementSpec {
            tracks: vec![
                tr("a", -6.0, None, vec![SendSpec { to: "out:2".into(), db: 0.0, pan: -1.0, pre: true, auto: vec![] }]),
                tr("b", 0.0, Some(4), vec![]),
                tr("c", 0.0, Some(1), vec![]),
            ],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false,
        };
        let mut a = Arrangement::build(&spec, &samples, SR);
        a.edge = 0.0;
        assert_eq!(a.cues, vec![2, 4]);
        assert!(!a.tracks[1].parallel && a.tracks[2].parallel);
        let mut m = Mixdown::new(64);
        let (mut l, mut r) = (vec![0.0; 50], vec![0.0; 50]);
        m.mix(&a, 0, 0, &mut l, &mut r);
        let close = |x: f32, y: f32| (x - y).abs() < 0.01;
        // Master: a 40 * 0,50119 * 0,70711 = 14,176 plus c 40 * 0,70711 = 28,284: 42,460; b niet.
        assert!(close(l[40], 42.460) && close(r[40], 42.460), "{} {}", l[40], r[40]);
        // Cue 3-4: de pre-fader send van a, helemaal links: 40 en 0.
        let (cl, cr) = m.cue(0, 50);
        assert!(close(cl[40], 40.0) && close(cr[40], 0.0), "{} {}", cl[40], cr[40]);
        // Cue 5-6: b door zijn fader en pan: 28,284 links en rechts.
        let (cl, cr) = m.cue(1, 50);
        assert!(close(cl[40], 28.284) && close(cr[40], 28.284), "{} {}", cl[40], cr[40]);
    }

    #[test]
    fn de_graaf_zonder_kringen_en_op_volgorde() {
        let tr = |id: &str, is_bus: bool, bus: Option<&str>, to: &[&str]| TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None,
            sends: to.iter().map(|t| SendSpec { to: (*t).into(), ..Default::default() }).collect(),
            id: id.into(), volume_db: 0.0, pan: 0.0, audible: true, invert: false, is_bus,
            bus: bus.map(String::from), volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![],
        };
        let spec = ArrangementSpec {
            // a stuurt naar b, b terug naar a (een kring: telt niet) en naar zichzelf (telt niet);
            // c stuurt naar x, x zit in groep g. Dus: b laag 1, x laag 1, g laag 2.
            tracks: vec![tr("a", false, None, &["b"]), tr("b", false, None, &["a", "b"]), tr("g", true, None, &[]), tr("c", false, None, &["x", "weg"]), tr("x", false, Some("g"), &[])],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false,
        };
        let r = Routing::new(&spec);
        assert_eq!(r.order, vec![(1, 1), (4, 1), (2, 2)]);
        let mut ok: Vec<_> = r.sends_ok.iter().copied().collect();
        ok.sort();
        assert_eq!(ok, vec![(0, 0), (3, 0)]);
        let a = Arrangement::build(&spec, &HashMap::new(), SR);
        assert_eq!(a.tracks.iter().map(|t| t.sends.len()).collect::<Vec<_>>(), vec![1, 0, 0, 1, 0]);
        assert!(a.tracks[4].bus_slot.is_some() && a.tracks[4].to_bus == a.tracks[2].bus_slot);
    }

    #[test]
    fn sidechain_laat_de_bas_duiken_op_de_kick() {
        use crate::fx::{FxBuilder, KeySpec, MAX_FX_SLOTS};
        let len = 1024;
        let samples = HashMap::from([("bas".to_string(), Arc::new(Sample::mem(vec![vec![0.1; len]]))), ("kick".to_string(), Arc::new(Sample::mem(vec![vec![1.0; len]])))]);
        let comp = |from: &str, pre: bool| FxSpec {
            id: "c".into(),
            kind: "comp".into(),
            bypass: false,
            params: HashMap::from([("threshold".into(), -30.0), ("ratio".into(), 20.0), ("attack".into(), 1.0), ("release".into(), 50.0)]),
            auto: HashMap::new(),
            plugin: None,
            key: Some(KeySpec { from: from.into(), pre }),
            profile: None,
        };
        let tr = |id: &str, db: f64, inserts: Vec<FxSpec>, regions: Vec<RegionSpec>| TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
            id: id.into(), volume_db: db, pan: 0.0, audible: true, invert: false, is_bus: false,
            bus: None, volume_auto: vec![], pan_auto: vec![], inserts, regions,
        };
        let reg = |take: &str, start: f64, length: f64| RegionSpec { take_id: take.into(), start, offset: 0.0, length, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: true, rate: None, elastic: None };
        // De kick met de fader dicht: alleen de bas klinkt. Geeft de bas vóór en tijdens de kick.
        let run = |pre: bool, kick_first: bool| {
            let bas = tr("bas", 0.0, vec![comp("kick", pre)], vec![reg("bas", 0.0, 1.0)]);
            let kick = tr("kick", -100.0, vec![], vec![reg("kick", 0.5, 0.5)]);
            let tracks = if kick_first { vec![kick, bas] } else { vec![bas, kick] };
            let spec = ArrangementSpec { tracks, master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false };
            let mut b = FxBuilder::new(SR);
            let mut pass = b.pass();
            let a = Arrangement::build_fx(&spec, &samples, SR, &mut pass);
            let mut rack: Vec<Option<Box<crate::fx::FxUnit>>> = (0..MAX_FX_SLOTS).map(|_| None).collect();
            for (slot, u) in pass.finish() {
                rack[slot] = u;
            }
            let mut m = Mixdown::new(128);
            let (mut l, mut r) = (vec![0.0; len], vec![0.0; len]);
            for f in (0..len).step_by(128) {
                m.mix_fx(&a, f as u64, 0, &mut l[f..f + 128], &mut r[f..f + 128], &mut rack);
            }
            (l[len * 2 / 5].abs(), l[len * 9 / 10].abs())
        };
        // Pre fader: de kick klinkt niet maar laat de bas duiken, in elke spoorvolgorde.
        for first in [false, true] {
            let (voor, tijdens) = run(true, first);
            assert!(voor > 0.05 && tijdens < voor * 0.3, "{voor} {tijdens}");
        }
        // Post fader met de fader dicht: geen sleutel, geen duiken.
        let (voor, tijdens) = run(false, false);
        assert!((voor - tijdens).abs() < 1e-3, "{voor} {tijdens}");
    }

    #[test]
    fn een_sidechain_in_een_kring_telt_niet() {
        use crate::fx::KeySpec;
        let keyed = |id: &str, from: &str| TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
            id: id.into(), volume_db: 0.0, pan: 0.0, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![],
            inserts: vec![FxSpec { id: format!("c{id}"), kind: "comp".into(), bypass: false, params: HashMap::new(), auto: HashMap::new(), plugin: None, key: Some(KeySpec { from: from.into(), pre: false }) , profile: None }],
            regions: vec![],
        };
        // a door b, b door a: de eerste (a) wint. En een send van a naar b zou nu een kring zijn.
        let mut a = keyed("a", "b");
        a.sends = vec![SendSpec { to: "b".into(), ..Default::default() }];
        let spec = ArrangementSpec { tracks: vec![a, keyed("b", "a")], master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false };
        let r = Routing::new(&spec);
        assert_eq!(r.keys_ok.iter().copied().collect::<Vec<_>>(), vec![(0, 1)]);
        assert!(r.sends_ok.is_empty());
        // De sleutel eerst: b op laag 0 (geen bus), a daarna.
        assert_eq!(r.order, vec![(0, 1)]);
    }

    fn groep_kopie() -> TrackSpec {
        TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "g".into(), volume_db: -6.0, pan: 0.0, audible: true, invert: false, is_bus: true, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![] }
    }

    fn ramp(frames: usize) -> Arc<Sample> {
        Arc::new(Sample::mem(vec![(0..frames).map(|i| i as f32).collect()]))
    }

    fn one(region: RegionSpec, samples: &HashMap<String, Arc<Sample>>) -> Arrangement {
        let spec = ArrangementSpec {
            tracks: vec![TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "a".into(), volume_db: 0.0, pan: 0.0, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![region] }],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: true,
        };
        let mut a = Arrangement::build(&spec, samples, SR);
        a.edge = 0.0; // de randen apart getest
        a
    }

    fn region(start: f64, offset: f64, length: f64) -> RegionSpec {
        RegionSpec { take_id: "t".into(), start, offset, length, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: None, elastic: None }
    }

    #[test]
    fn een_region_klinkt_op_zijn_plek_met_zijn_stuk_uit_het_bestand() {
        let samples = HashMap::from([("t".to_string(), ramp(1000))]);
        // Begint op 0,1 s (monster 100), vanaf 0,01 s in het bestand (monster 10), 0,05 s lang.
        let a = one(region(0.1, 0.01, 0.05), &samples);
        let (mut m, mut l, mut r) = (vec![0.0; 200], vec![0.0; 200], vec![0.0; 200]);
        a.render_track(0, 0, 0, &mut m, &mut l, &mut r);
        assert_eq!(m[99], 0.0);
        assert_eq!(m[100], 10.0);
        assert_eq!(m[149], 59.0);
        assert_eq!(m[150], 0.0);
        assert!(l.iter().chain(r.iter()).all(|v| *v == 0.0));
    }

    #[test]
    fn fades_als_rechte_lijnen() {
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![vec![1.0; 2000]])))]);
        // 1 s lang, fade in 0,1 s, fade out 0,2 s.
        let mut spec = region(0.0, 0.0, 1.0);
        spec.fade_in = 0.1;
        spec.fade_out = 0.2;
        let a = one(spec, &samples);
        let (mut m, mut l, mut r) = (vec![0.0; 1000], vec![0.0; 1000], vec![0.0; 1000]);
        a.render_track(0, 0, 0, &mut m, &mut l, &mut r);
        // Met de hand: halverwege de fade in 0,5; midden 1; halverwege de fade out 0,5.
        assert!(close(m[50], 0.5));
        assert!(close(m[500], 1.0));
        assert!(close(m[900], 0.5));
        assert!(close(m[0], 0.0));
    }

    #[test]
    fn fade_in_begint_na_de_afronding_zoals_in_de_browser() {
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![vec![1.0; 2000]])))]);
        let mut spec = region(0.0, 0.0, 1.0);
        spec.fade_in = 0.104;
        let mut a = one(spec, &samples);
        a.edge = 4.0;
        let (mut m, mut l, mut r) = (vec![0.0; 1000], vec![0.0; 1000], vec![0.0; 1000]);
        a.render_track(0, 0, 0, &mut m, &mut l, &mut r);
        // Punten: (0, 0), (4, env(0) = 0), (104, 1). Op monster 54 dus 50/100 = 0,5.
        assert!(close(m[4], 0.0));
        assert!(close(m[54], 0.5));
        assert!(close(m[104], 1.0));
    }

    #[test]
    fn instappen_midden_in_een_region() {
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![vec![1.0; 2000]])))]);
        let mut a = one(region(0.0, 0.0, 1.0), &samples);
        a.edge = 4.0;
        let (mut m, mut l, mut r) = (vec![0.0; 10], vec![0.0; 10], vec![0.0; 10]);
        // Afspelen begint op monster 500: daar van 0 naar vol in 4 monsters.
        a.render_track(0, 500, 500, &mut m, &mut l, &mut r);
        assert!(close(m[0], 0.0) && close(m[2], 0.5) && close(m[4], 1.0));
    }

    #[test]
    fn eigen_volume_van_een_region() {
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![vec![1.0; 100]])))]);
        let mut spec = region(0.0, 0.0, 0.1);
        spec.gain_db = -6.020_6;
        let a = one(spec, &samples);
        let (mut m, mut l, mut r) = (vec![0.0; 100], vec![0.0; 100], vec![0.0; 100]);
        a.render_track(0, 0, 0, &mut m, &mut l, &mut r);
        assert!(close(m[50], 0.5));
    }

    #[test]
    fn niet_voorbij_het_eind_van_het_bestand() {
        let samples = HashMap::from([("t".to_string(), ramp(100))]);
        // Vraagt 0,5 s vanaf 0,08 s, maar het bestand is maar 0,1 s.
        let a = one(region(0.0, 0.08, 0.5), &samples);
        let (mut m, mut l, mut r) = (vec![0.0; 100], vec![0.0; 100], vec![0.0; 100]);
        a.render_track(0, 0, 0, &mut m, &mut l, &mut r);
        assert_eq!(m[19], 99.0);
        assert_eq!(m[20], 0.0);
    }

    #[test]
    fn randen_worden_afgerond() {
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![vec![1.0; 1000]])))]);
        let mut a = one(region(0.0, 0.0, 0.1), &samples);
        a.edge = 4.0;
        let (mut m, mut l, mut r) = (vec![0.0; 100], vec![0.0; 100], vec![0.0; 100]);
        a.render_track(0, 0, 0, &mut m, &mut l, &mut r);
        // Met de hand, zoals de browser: van 0 op monster 0 naar vol op monster 4,
        // en van vol op monster 96 naar 0 op monster 100.
        assert!(close(m[0], 0.0));
        assert!(close(m[1], 0.25));
        assert!(close(m[4], 1.0));
        assert!(close(m[99], 0.25));
    }

    #[test]
    fn een_stem_wordt_niet_afgerond() {
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![vec![1.0; 1000]])))]);
        let mut spec = region(0.0, 0.0, 0.1);
        spec.raw = true;
        let mut a = one(spec, &samples);
        a.edge = 4.0;
        let (mut m, mut l, mut r) = (vec![0.0; 100], vec![0.0; 100], vec![0.0; 100]);
        a.render_track(0, 0, 0, &mut m, &mut l, &mut r);
        assert_eq!((m[0], m[99]), (1.0, 1.0));
    }

    #[test]
    fn mengen_in_stukjes_is_hetzelfde_als_in_een_keer() {
        let samples = HashMap::from([
            ("t".to_string(), ramp(3000)),
            ("s".to_string(), Arc::new(Sample::mem(vec![vec![0.5; 3000], vec![-0.25; 3000]]))),
        ]);
        let spec = ArrangementSpec {
            tracks: vec![
                TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "a".into(), volume_db: -3.0, pan: -0.3, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![region(0.2, 0.0, 1.5)] },
                TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
                    id: "b".into(),
                    volume_db: 0.0,
                    pan: 0.6,
                    audible: true,
                    invert: false,
                    is_bus: false,
                    bus: None,
                    volume_auto: vec![],
                    pan_auto: vec![],
                    inserts: vec![],
                    regions: vec![RegionSpec { take_id: "s".into(), start: 0.5, offset: 0.1, length: 2.0, fade_in: 0.3, fade_out: 0.4, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 2.0, raw: false, rate: None, elastic: None }],
                },
            ],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: true,
        };
        let a = Arrangement::build(&spec, &samples, SR);
        let total = 3000;
        let (mut wl, mut wr) = (vec![0.0; total], vec![0.0; total]);
        Mixdown::new(total).mix(&a, 0, 0, &mut wl, &mut wr);
        for chunk in [128usize, 97] {
            let mut md = Mixdown::new(chunk);
            let (mut pl, mut pr) = (vec![0.0; total], vec![0.0; total]);
            let mut f = 0;
            while f < total {
                let n = chunk.min(total - f);
                md.mix(&a, f as u64, 0, &mut pl[f..f + n], &mut pr[f..f + n]);
                f += n;
            }
            assert_eq!(pl, wl, "links, buffer van {chunk}");
            assert_eq!(pr, wr, "rechts, buffer van {chunk}");
        }
    }

    fn sine(freq: f64, frames: usize) -> Arc<Sample> {
        Arc::new(Sample::mem(vec![(0..frames).map(|i| (2.0 * std::f64::consts::PI * freq * i as f64 / SR as f64).sin() as f32).collect()]))
    }

    /// Hoe vaak het signaal van onder naar boven door nul gaat.
    fn doorgangen(x: &[f32]) -> usize {
        x.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count()
    }

    #[test]
    fn tape_twee_keer_zo_snel_is_half_zo_lang_met_het_dubbele_aantal_doorgangen() {
        // Een toon van 10 Hz, 2 s lang (2000 monsters): 20 doorgangen in het bestand.
        let samples = HashMap::from([("t".to_string(), sine(10.0, 2000))]);
        let mut spec = region(0.0, 0.0, 2.0);
        let (mut m, mut l, mut r) = (vec![0.0; 2000], vec![0.0; 2000], vec![0.0; 2000]);
        one(spec.clone(), &samples).render_track(0, 0, 0, &mut m, &mut l, &mut r);
        let gewoon = doorgangen(&m[..2000]);
        // Met de hand: 10 Hz over 2 s, de eerste begint op nul (niet meegeteld): 19.
        assert_eq!(gewoon, 19);
        spec.rate = Some(2.0);
        one(spec.clone(), &samples).render_track(0, 0, 0, &mut m, &mut l, &mut r);
        // Op de tijdbalk 1 s (1000 monsters), daarna stil.
        assert!(m[1000..].iter().all(|v| *v == 0.0));
        assert!(m[990].abs() > 0.0 || m[995].abs() > 0.0);
        // 20 Hz over 1 s: weer 19 doorgangen, maar in de helft van de tijd. Per seconde
        // het dubbele: tot en met 0,5 s (een paar monsters speling rond nul) 10 tegen 5.
        assert_eq!(doorgangen(&m[..1000]), 19);
        assert_eq!(doorgangen(&m[..511]), 10);
        // De golf klopt: monster 250 is sin(2 pi 20 * 0,25) = 0 en 262 is sin(2 pi 20 * 0,2625) = 1.
        assert!(m[262] > 0.99 && m[262] < 1.01, "{}", m[262]);
        // Half zo snel: twee keer zo lang (4000 monsters) en een octaaf lager.
        spec.rate = Some(0.5);
        let (mut m, mut l, mut r) = (vec![0.0; 5000], vec![0.0; 5000], vec![0.0; 5000]);
        one(spec, &samples).render_track(0, 0, 0, &mut m, &mut l, &mut r);
        assert!(m[3990].abs() > 0.0 || m[3980].abs() > 0.0);
        assert!(m[4000..].iter().all(|v| *v == 0.0));
        // 5 Hz: tot en met 1 s doorgangen op 0,2, 0,4, 0,6, 0,8 en 1 s.
        assert_eq!(doorgangen(&m[..1011]), 5);
        assert_eq!(doorgangen(&m[..4000]), 19);
    }

    #[test]
    fn tape_fades_en_offset_rekenen_in_het_bestand() {
        // Constant 1, 1 s fade in in het bestand: twee keer zo snel is dat 0,5 s op de tijdbalk.
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![vec![1.0; 4000]])))]);
        let mut spec = region(0.0, 0.5, 2.0);
        spec.fade_in = 1.0;
        spec.rate = Some(2.0);
        let (mut m, mut l, mut r) = (vec![0.0; 1200], vec![0.0; 1200], vec![0.0; 1200]);
        one(spec, &samples).render_track(0, 0, 0, &mut m, &mut l, &mut r);
        // Halverwege de fade (monster 250) de helft, daarna vol, na 1000 monsters stil.
        assert!((m[250] - 0.5).abs() < 2e-3, "{}", m[250]);
        assert!((m[700] - 1.0).abs() < 2e-3, "{}", m[700]);
        assert_eq!(m[1000], 0.0);
    }

    #[test]
    fn tape_in_stukjes_is_hetzelfde_als_in_een_keer() {
        let samples = HashMap::from([
            ("t".to_string(), sine(37.0, 3000)),
            ("s".to_string(), Arc::new(Sample::mem(vec![(0..3000).map(|i| ((i as f32) * 0.01).sin()).collect(), (0..3000).map(|i| ((i as f32) * 0.023).cos()).collect()]))),
        ]);
        let mut ra = region(0.2, 0.1, 1.5);
        ra.rate = Some(1.37);
        let spec = ArrangementSpec {
            tracks: vec![
                TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "a".into(), volume_db: -3.0, pan: -0.3, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![ra] },
                TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
                    id: "b".into(),
                    volume_db: 0.0,
                    pan: 0.6,
                    audible: true,
                    invert: false,
                    is_bus: false,
                    bus: None,
                    volume_auto: vec![],
                    pan_auto: vec![],
                    inserts: vec![],
                    regions: vec![RegionSpec { take_id: "s".into(), start: 0.5, offset: 0.1, length: 1.0, fade_in: 0.3, fade_out: 0.4, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 2.0, raw: false, rate: Some(0.6), elastic: None }],
                },
            ],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: true,
        };
        let a = Arrangement::build(&spec, &samples, SR);
        let total = 3000;
        let (mut wl, mut wr) = (vec![0.0; total], vec![0.0; total]);
        Mixdown::new(total).mix(&a, 0, 0, &mut wl, &mut wr);
        assert!(wl.iter().any(|v| v.abs() > 0.1));
        for chunk in [128usize, 97, 1] {
            let mut md = Mixdown::new(chunk);
            let (mut pl, mut pr) = (vec![0.0; total], vec![0.0; total]);
            let mut f = 0;
            while f < total {
                let n = chunk.min(total - f);
                md.mix(&a, f as u64, 0, &mut pl[f..f + n], &mut pr[f..f + n]);
                f += n;
            }
            assert_eq!(pl, wl, "links, buffer van {chunk}");
            assert_eq!(pr, wr, "rechts, buffer van {chunk}");
        }
    }

    #[test]
    fn gedempt_spoor_is_stil() {
        let samples = HashMap::from([("t".to_string(), ramp(1000))]);
        let spec = ArrangementSpec {
            tracks: vec![TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "a".into(), volume_db: 0.0, pan: 0.0, audible: false, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![region(0.0, 0.0, 1.0)] }],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: true,
        };
        let a = Arrangement::build(&spec, &samples, SR);
        let (mut l, mut r) = (vec![0.0; 1000], vec![0.0; 1000]);
        Mixdown::new(1000).mix(&a, 0, 0, &mut l, &mut r);
        assert!(l.iter().chain(r.iter()).all(|v| *v == 0.0));
    }

    fn auto_spoor(volume_auto: Vec<(f64, f64)>, pan_auto: Vec<(f64, f64)>) -> ArrangementSpec {
        ArrangementSpec {
            tracks: vec![TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![],
                id: "a".into(), volume_db: -40.0, pan: 0.9, audible: true, invert: false, is_bus: false, bus: None,
                volume_auto, pan_auto, inserts: vec![],
                regions: vec![RegionSpec { take_id: "een".into(), start: 0.0, offset: 0.0, length: 3.0, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: true, rate: None, elastic: None }],
            }],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: false,
        }
    }

    fn enen() -> HashMap<String, Arc<Sample>> {
        HashMap::from([("een".to_string(), Arc::new(Sample::mem(vec![vec![1.0; 3000]])))])
    }

    #[test]
    fn een_lijn_is_recht_tussen_de_punten_en_vlak_ervoor_en_erna() {
        // Pan van -1 op 0,5 s naar 1 op 1,5 s (monster 500 en 1500, bij 1000 Hz).
        let c = Curve::new(&[(0.5, -1.0), (1.5, 1.0)], SR, false).unwrap();
        assert_eq!(c.at(0), -1.0);
        assert_eq!(c.at(500), -1.0);
        assert_eq!(c.at(1000), 0.0);
        assert_eq!(c.at(1250), 0.5);
        assert_eq!(c.at(2000), 1.0);
        // Volume rekent in dB: halverwege 0 en -20 dB is -10 dB = 0,3162278 (10^(-10/20), met de hand).
        let v = Curve::new(&[(0.0, 0.0), (1.0, -20.0)], SR, true).unwrap();
        assert!(close(v.at(0), 1.0));
        assert!(close(v.at(500), 0.316_227_8));
        assert!(close(v.at(1000), 0.1));
        assert!(close(v.at(5000), 0.1));
        // Twee punten op dezelfde plek: een sprong, daarna geldt de tweede.
        let j = Curve::new(&[(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (2.0, 1.0)], SR, false).unwrap();
        assert_eq!(j.at(999), 0.0);
        assert_eq!(j.at(1001), 1.0);
        // Vullen is hetzelfde als los vragen, ook in stukjes.
        let mut buf = vec![0f32; 700];
        c.fill(900, &mut buf);
        for (k, x) in buf.iter().enumerate() {
            assert_eq!(*x, c.at(900 + k as u64), "monster {}", 900 + k);
        }
    }

    #[test]
    fn volumelijn_gaat_voor_de_fader_en_pan_volgt_zijn_lijn() {
        // Fader op -40 dB en pan op 0,9, maar de lijnen zeggen 0 dB naar -20 dB en pan -1 naar 1.
        let spec = auto_spoor(vec![(0.0, 0.0), (2.0, -20.0)], vec![(0.0, -1.0), (2.0, 1.0)]);
        let a = Arrangement::build(&spec, &enen(), SR);
        let (mut l, mut r) = (vec![0.0; 2000], vec![0.0; 2000]);
        Mixdown::new(2000).mix(&a, 0, 0, &mut l, &mut r);
        // Monster 0: 0 dB, helemaal links.
        assert!(close(l[0], 1.0) && close(r[0], 0.0));
        // Monster 1000: -10 dB (0,3162278), pan 0: per kant cos 45° (0,7071068): 0,2236068.
        assert!(close(l[1000], 0.223_606_8) && close(r[1000], 0.223_606_8), "{} {}", l[1000], r[1000]);
    }

    #[test]
    fn gedempt_blijft_stil_en_fase_draait_om_met_een_lijn() {
        let mut spec = auto_spoor(vec![(0.0, 0.0)], vec![]);
        spec.tracks[0].pan = -1.0;
        spec.tracks[0].invert = true;
        let a = Arrangement::build(&spec, &enen(), SR);
        let (mut l, mut r) = (vec![0.0; 10], vec![0.0; 10]);
        Mixdown::new(10).mix(&a, 0, 0, &mut l, &mut r);
        assert!(close(l[5], -1.0));
        spec.tracks[0].audible = false;
        let a = Arrangement::build(&spec, &enen(), SR);
        let (mut l, mut r) = (vec![0.0; 10], vec![0.0; 10]);
        Mixdown::new(10).mix(&a, 0, 0, &mut l, &mut r);
        assert!(l.iter().chain(r.iter()).all(|v| *v == 0.0));
    }

    #[test]
    fn automation_in_stukjes_is_hetzelfde_als_in_een_keer() {
        let mut spec = auto_spoor(vec![(0.1, -3.0), (0.9, -30.0), (1.7, 6.0)], vec![(0.0, 0.5), (2.5, -0.5)]);
        // Ook een groep met een lijn, met het spoor erin.
        spec.tracks[0].bus = Some("g".into());
        spec.tracks.push(TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], volume_auto: vec![(0.3, 0.0), (2.0, -12.0)], pan_auto: vec![(1.0, 0.7)], ..groep_kopie() });
        let a = Arrangement::build(&spec, &enen(), SR);
        let total = 3000;
        let (mut wl, mut wr) = (vec![0.0; total], vec![0.0; total]);
        Mixdown::new(total).mix(&a, 0, 0, &mut wl, &mut wr);
        assert!(wl.iter().any(|v| *v != 0.0));
        for chunk in [128usize, 97] {
            let mut md = Mixdown::new(chunk);
            let (mut pl, mut pr) = (vec![0.0; total], vec![0.0; total]);
            let mut f = 0;
            while f < total {
                let n = chunk.min(total - f);
                md.mix(&a, f as u64, 0, &mut pl[f..f + n], &mut pr[f..f + n]);
                f += n;
            }
            assert_eq!(pl, wl, "links, buffer van {chunk}");
            assert_eq!(pr, wr, "rechts, buffer van {chunk}");
        }
    }
}
