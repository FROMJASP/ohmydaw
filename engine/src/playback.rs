//! Eén buffer afspelen: sporen, klik, lus, het eind van het bereik en de in-
//! en uitfade bij starten en stoppen. Los van de geluidskaart, zodat het met
//! gewone tests na te rekenen is; de callback in engine.rs roept dit aan.
//! Alloceert niets zolang de buffer niet groter is dan bij het maken.

use crate::arrange::{pan_mono, Arrangement, Mixdown};
use crate::click::ClickRenderer;
use crate::fx::{chain_latency, instrument_slot, run_chain, FxUnit, MAX_FX_SLOTS};
use crate::tempo::TempoMap;

pub const NONE: u64 = u64::MAX;

/// Wat de bediening wil, gelezen aan het begin van de buffer.
#[derive(Clone, Copy, Debug)]
pub struct Controls {
    pub click_on: bool,
    pub loop_start: u64,
    /// NONE = geen lus.
    pub loop_end: u64,
    /// NONE = doorspelen.
    pub end: u64,
    pub stopping: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Outcome {
    /// Waar de volgende buffer begint.
    pub pos: u64,
    /// Hoeveel monsters aan het begin van deze buffer nog aftellen waren.
    /// Het eerste monster van de tijdbalk klinkt pas daarna.
    pub counted: usize,
    /// Het afspelen is klaar (eind bereikt, of uitgefade na stoppen).
    pub stopped: bool,
    /// Hoe vaak de lus in deze buffer rond ging.
    pub laps: u64,
}

/// Per monster van een buffer: waar het op de tijdbalk staat (stap 7, vooruit rekenen).
/// Zo weet de uitgang van elk monster dat hij later laat horen wat de klok, de lus en
/// het aftellen op dat moment waren, ook al is het eerder uitgerekend.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Meta {
    /// De plek op de tijdbalk (tijdens het aftellen: waar de tijdbalk straks begint).
    pub pos: u64,
    /// Waar de tijdbalk na dit monster staat (bij een lus: weer het begin).
    pub next: u64,
    /// Nog af te tellen monsters, dit monster meegeteld (0: geen aftellen).
    pub count: u32,
    /// `LAP`: na dit monster gaat de lus rond. `STOP`: na dit monster is het afspelen klaar.
    pub flags: u16,
}

pub const LAP: u16 = 1;
pub const STOP: u16 = 2;

pub struct Player {
    /// Live: het volgnummer van het eerste monster van de volgende `render` (hwinsert.rs); None offline.
    pub hw_seq: Option<u64>,
    click: ClickRenderer,
    /// De klik van het aftellen, op een eigen tijdbalk die bij nul begint.
    count_click: ClickRenderer,
    /// Nog af te tellen monsters, en hoeveel het er in totaal waren.
    counting: u64,
    count_total: u64,
    /// Het tempo en de maatsoort van waar het afspelen begint: daarin wordt afgeteld.
    count_map: TempoMap,
    sample_rate: u32,
    mixdown: Mixdown,
    tick: Vec<f32>,
    /// Per monster de versterking van de master (met automation).
    mgain: Vec<f32>,
    fade: f32,
    fade_step: f32,
    /// Waar het afspelen begon of de lus opnieuw begon.
    entry: u64,
    /// De hoogste uitslag van de master, links en rechts.
    pub master_peaks: [f32; 2],
    /// De effecten van de inserts, per vak (zie fx/). Alleen de audiothread raakt ze aan.
    rack: Vec<Option<Box<FxUnit>>>,
    /// Per monster van de laatste buffer: zie `Meta`.
    pub meta: Vec<Meta>,
    /// Cue-mixen van de laatste buffer (docs/cue.md): per vak links en rechts, `Arrangement::cues` lang gevuld.
    pub cue: Vec<Vec<f32>>,
    /// Kladblokken voor live spelen bij stilstand (`render_live`).
    live_l: Vec<f32>,
    live_r: Vec<f32>,
    /// Luidheid van de master (loudness.rs); die van sporen zit in de mixdown.
    pub loud: crate::loudness::Loudness,
}

impl Player {
    /// Offline: het opvangen van één spoor (zie `Mixdown::tap`).
    pub fn tap_mut(&mut self) -> &mut Option<crate::arrange::TapRec> {
        &mut self.mixdown.tap
    }

    pub fn new(sample_rate: u32, max_frames: usize) -> Player {
        Player {
            hw_seq: None,
            click: ClickRenderer::new(sample_rate),
            count_click: ClickRenderer::new(sample_rate),
            counting: 0,
            count_total: 0,
            count_map: TempoMap::new(120.0, 4, 4),
            sample_rate,
            mixdown: {
                let mut m = Mixdown::new(max_frames);
                m.loud = (0..crate::arrange::MAX_WATCH).map(|_| crate::loudness::Loudness::new(sample_rate)).collect();
                m
            },
            tick: vec![0.0; max_frames],
            mgain: vec![0.0; max_frames],
            fade: 1.0,
            entry: 0,
            master_peaks: [0.0; 2],
            rack: (0..MAX_FX_SLOTS).map(|_| None).collect(),
            meta: vec![Meta::default(); max_frames],
            cue: vec![vec![0.0; max_frames]; 2 * crate::arrange::MAX_CUES],
            live_l: vec![0.0; max_frames],
            live_r: vec![0.0; max_frames],
            loud: crate::loudness::Loudness::new(sample_rate),
            // 4 ms
            fade_step: 1.0 / (0.004 * sample_rate as f32),
        }
    }

    /// Opnieuw beginnen (starten of springen) op monster `at`: klik opnieuw
    /// zoeken. Wat daar al klonk komt kort op (zie render_track); wat daarna
    /// begint klinkt meteen, net als in de browser.
    pub fn restart(&mut self, at: u64) {
        // De effecten beginnen stil, zoals bij exporteren: geen echo van waar je was.
        for u in self.rack.iter_mut().flatten() {
            u.reset();
        }
        self.click.reset();
        self.fade = 1.0;
        self.entry = at;
        // Luidheid: een nieuwe meting vanaf hier.
        self.reset_loudness();
    }

    /// Alle luidheidsmeters opnieuw (master en sporen).
    pub fn reset_loudness(&mut self) {
        self.loud.reset();
        for m in self.mixdown.loud.iter_mut() {
            m.reset();
        }
    }

    /// Welke sporen een luidheidsmeter hebben (`usize::MAX` = geen); een ander spoor begint opnieuw.
    pub fn watch_loudness(&mut self, watch: [usize; crate::arrange::MAX_WATCH]) {
        for k in 0..crate::arrange::MAX_WATCH {
            if self.mixdown.watch[k] != watch[k] {
                self.mixdown.watch[k] = watch[k];
                if let Some(m) = self.mixdown.loud.get_mut(k) {
                    m.reset();
                }
            }
        }
    }

    /// Het live afspelen: sporen en master gaan naar de aftakkingen van het scherm (scope.rs), een export niet.
    pub fn scope_live(&mut self) {
        self.mixdown.scope_on = true;
    }

    /// Wat de meters zeggen: de master en de gemeten sporen.
    pub fn loudness(&self) -> (crate::loudness::Reading, [crate::loudness::Reading; crate::arrange::MAX_WATCH]) {
        (self.loud.reading(), std::array::from_fn(|k| self.mixdown.loud.get(k).map_or(crate::loudness::Reading::EMPTY, |m| m.reading())))
    }

    /// De meters per spoor en van de master doorgeven via `put(index, links, rechts)`
    /// (de master als index `usize::MAX`) en weer op nul zetten.
    pub fn take_peaks(&mut self, tracks: usize, mut put: impl FnMut(usize, f32, f32)) {
        for (i, p) in self.mixdown.peaks.iter_mut().enumerate().take(tracks) {
            if p[0] > 0.0 || p[1] > 0.0 {
                put(i, p[0], p[1]);
                *p = [0.0; 2];
            }
        }
        put(usize::MAX, self.master_peaks[0], self.master_peaks[1]);
        self.master_peaks = [0.0; 2];
    }

    /// Een effect in vak `slot` zetten (of het vak leegmaken). Geeft het oude
    /// terug, om buiten de audiothread op te ruimen.
    pub fn install(&mut self, slot: usize, unit: Option<Box<FxUnit>>) -> Option<Box<FxUnit>> {
        match self.rack.get_mut(slot) {
            Some(v) => std::mem::replace(v, unit),
            None => unit,
        }
    }

    /// Hoe lang plug-ins van anderen deze buffer mogen rekenen (None: 60% van de buffer).
    /// Bij vooruit rekenen is dat de tijd tot de uitgang het geluid nodig heeft.
    pub fn set_budget(&mut self, budget: Option<std::time::Duration>) {
        self.mixdown.budget = budget;
    }

    /// Stap 5: met werkthreads rekenen (buiten de audiothread: alloceert).
    pub fn set_pool(&mut self, pool: crate::pool::Pool) {
        self.mixdown.set_pool(pool);
    }

    pub fn pool(&self) -> Option<&crate::pool::Pool> {
        self.mixdown.pool()
    }

    /// Live noten van een keyboard (spoor, event) voor het volgende blok met `render`.
    pub fn push_live(&mut self, track: u16, event: u32) {
        if self.mixdown.live.len() < self.mixdown.live.capacity() {
            self.mixdown.live.push((track, event));
        }
    }

    /// Het transport van deze buffer naar elke plug-in van anderen (docs/ara.md stap 2): plek in seconden en
    /// kwartnoten, tempo, maatsoort en of het speelt. Alleen atomics, dus mag in de audiothread.
    fn tell_transport(&self, map: &TempoMap, pos: u64, playing: bool) {
        let mut seen: [usize; 8] = [0; 8];
        let mut n = 0;
        let sec = pos as f64 / self.sample_rate as f64;
        let mut t = None;
        for u in self.rack.iter().flatten() {
            let Some(b) = u.bridge() else { continue };
            let key = std::sync::Arc::as_ptr(b) as usize;
            if seen[..n].contains(&key) {
                continue;
            }
            if n < seen.len() {
                seen[n] = key;
                n += 1;
            }
            let t = *t.get_or_insert_with(|| {
                let (bpm, num, den) = map.tempo_at_seconds(sec);
                ohmydaw_plugins::shm::Transport { seconds: sec, quarters: map.q_of_sec(sec), bpm, num: num as u16, den: den as u16, playing }
            });
            b.set_transport(t);
        }
    }

    /// Sporen met een plug-in van anderen waarvan het venster open staat, bij `out` erbij. Zo'n
    /// plug-in moet ook bij stilstand rekenen: hij kan zelf geluid maken (voorluisteren in Splice
    /// Sounds, het klavier in een synth) en wacht anders eindeloos op een buffer.
    pub fn open_windows(&self, arr: &Arrangement, out: &mut Vec<usize>) {
        for (ti, t) in arr.tracks.iter().enumerate() {
            if out.len() == out.capacity() {
                return;
            }
            let open = t.fx.iter().any(|p| {
                let unit = self.rack.get(p.slot).and_then(|u| u.as_ref()).filter(|u| u.kind == p.kind);
                unit.is_some_and(|u| u.window_open())
            });
            if open && !out.contains(&ti) {
                out.push(ti);
            }
        }
    }

    /// Rekenen bij stilstand: alleen de ketens van de sporen `tracks` (live gespeeld, midiin.rs, of
    /// met een open plug-in-venster), met de live noten `events` (spoor, event; met `all_off` eerst
    /// alles uit), door fader en pan van het spoor en de master. Telt op bij `l` en `r`.
    #[allow(clippy::too_many_arguments)]
    pub fn render_live(&mut self, arr: &Arrangement, map: &TempoMap, tracks: &[usize], events: &[(u16, u32)], all_off: bool, pos: u64, l: &mut [f32], r: &mut [f32]) {
        use ohmydaw_plugins::shm::{NoteEvent, MAX_EVENTS};
        let n = l.len();
        if self.live_l.len() < n {
            self.live_l.resize(n, 0.0);
            self.live_r.resize(n, 0.0);
        }
        let mut sounded = false;
        self.tell_transport(map, pos, false);
        for &ti in tracks {
            let Some(t) = arr.tracks.get(ti) else { continue };
            let mut buf = [0u32; MAX_EVENTS];
            let mut k = 0;
            if all_off {
                buf[0] = NoteEvent::AllOff { frame: 0 }.pack();
                k = 1;
            }
            for &(tt, e) in events {
                if tt as usize == ti && k < buf.len() {
                    buf[k] = e;
                    k += 1;
                }
            }
            if let Some((bridge, slot)) = instrument_slot(&t.fx, &self.rack) {
                bridge.set_events(slot, &buf[..k]);
            }
            let (ll, lr) = (&mut self.live_l[..n], &mut self.live_r[..n]);
            ll.fill(0.0);
            lr.fill(0.0);
            run_chain(&t.fx, &mut self.rack, pos, ll, lr, true, None);
            let (mut ml, mut mr) = (0f32, 0f32);
            for i in 0..n {
                let (a, b) = crate::arrange::pan_stereo(t.pan, ll[i] * t.gain, lr[i] * t.gain);
                l[i] += a * arr.master;
                r[i] += b * arr.master;
                ml = ml.max(a.abs());
                mr = mr.max(b.abs());
            }
            if let Some(p) = self.mixdown.peaks.get_mut(ti) {
                p[0] = p[0].max(ml);
                p[1] = p[1].max(mr);
            }
            sounded = true;
        }
        if sounded {
            for i in 0..n {
                self.master_peaks[0] = self.master_peaks[0].max(l[i].abs());
                self.master_peaks[1] = self.master_peaks[1].max(r[i].abs());
            }
        }
    }

    /// De plek verschoof zonder herstart (Ableton Link: ander tempo of bijgeschoven): de klik
    /// zoekt zijn volgende tik opnieuw.
    pub fn retarget(&mut self) {
        self.click.retarget();
    }

    /// Hoeveel er nog af te tellen is.
    pub fn counting_left(&self) -> u64 {
        self.counting
    }

    /// Voor het begin eerst `frames` monsters aftellen: alleen de klik, de
    /// tijdbalk staat stil. Hele maten, zodat de laatste tel netjes uitkomt.
    pub fn count_in(&mut self, frames: u64) {
        self.counting = frames;
        self.count_total = frames;
        self.count_click.reset();
    }

    /// Rekent `l` en `r` (al leeg) vanaf monster `start` op de tijdbalk.
    pub fn render(&mut self, arr: &Arrangement, map: &TempoMap, ctl: Controls, start: u64, l: &mut [f32], r: &mut [f32]) -> Outcome {
        let frames = l.len();
        if self.tick.len() < frames {
            self.tick.resize(frames, 0.0);
        }
        if self.mgain.len() < frames {
            self.mgain.resize(frames, 0.0);
        }
        if self.meta.len() < frames {
            self.meta.resize(frames, Meta::default());
        }
        let cues = arr.cues.len().min(crate::arrange::MAX_CUES);
        for c in &mut self.cue[..2 * cues] {
            if c.len() < frames {
                c.resize(frames, 0.0);
            }
            c[..frames].fill(0.0);
        }
        // De master: vast, of de lijn op elk monster van de tijdbalk (ook over de lusgrens).
        let curve = arr.master_curve.as_ref();
        let first = curve.map(|c| c.at(start)).unwrap_or(arr.master);
        self.mgain[..frames].fill(first);
        let (cl, cr) = pan_mono(arr.click_pan);
        let mut pos = start;
        let mut done = 0usize;
        // Eerst het aftellen: alleen de klik, altijd, ook als de klik verder uit staat.
        let counted = (self.counting.min(frames as u64)) as usize;
        for (i, m) in self.meta[..counted].iter_mut().enumerate() {
            *m = Meta { pos: start, next: start, count: (self.counting - i as u64).min(u32::MAX as u64) as u32, flags: 0 };
        }
        if counted > 0 {
            if self.counting == self.count_total {
                // Het begin van het aftellen: in het tempo en de maatsoort van waar je begint.
                let (bpm, num, den) = map.tempo_at_seconds(start as f64 / self.sample_rate as f64);
                self.count_map.set_constant(bpm, num, den);
            }
            let t = &mut self.tick[..counted];
            t.fill(0.0);
            self.count_click.render(&self.count_map, self.count_total - self.counting, t, 1);
            for i in 0..counted {
                let c = t[i] * arr.click_gain.max(0.5);
                l[i] += c * cl;
                r[i] += c * cr;
            }
            self.counting -= counted as u64;
            done = counted;
        }
        let mut finished = false;
        let mut laps = 0;
        while done < frames {
            let mut seg = frames - done;
            if ctl.loop_end != NONE && pos < ctl.loop_end {
                seg = seg.min((ctl.loop_end - pos) as usize);
            } else if ctl.end != NONE {
                if pos >= ctl.end {
                    finished = true;
                    break;
                }
                seg = seg.min((ctl.end - pos) as usize);
            }
            self.tell_transport(map, pos, true);
            let t = &mut self.tick[..seg];
            t.fill(0.0);
            // Vertraagt de master-keten het geluid, dan komt ook de klik eerder (hij gaat erdoor).
            let master_lat = chain_latency(&arr.master_fx, &self.rack) as u64;
            if ctl.click_on {
                self.click.render(map, pos + master_lat, t, 1);
            }
            crate::hwinsert::set_seq(self.hw_seq.map(|b| b + done as u64));
            self.mixdown.mix_fx(arr, pos, self.entry, &mut l[done..done + seg], &mut r[done..done + seg], &mut self.rack);
            crate::hwinsert::set_seq(None);
            for c in 0..cues {
                let (a, b) = self.mixdown.cue(c, seg);
                self.cue[2 * c][done..done + seg].copy_from_slice(a);
                self.cue[2 * c + 1][done..done + seg].copy_from_slice(b);
            }
            if let Some(c) = curve {
                c.fill(pos, &mut self.mgain[done..done + seg]);
                // Na het eind van dit stuk (uitfaden) blijft de laatste waarde staan.
                let last = self.mgain[done + seg - 1];
                self.mgain[done + seg..frames].fill(last);
            }
            for i in 0..seg {
                let c = t[i] * arr.click_gain;
                l[done + i] += c * cl;
                r[done + i] += c * cr;
            }
            // De inserts van de master, vóór de masterfader (zoals de export: de klik gaat erdoor).
            if !arr.master_fx.is_empty() {
                let deadline = self.mixdown.deadline;
                run_chain(&arr.master_fx, &mut self.rack, pos + master_lat, &mut l[done..done + seg], &mut r[done..done + seg], true, deadline);
            }
            for (i, m) in self.meta[done..done + seg].iter_mut().enumerate() {
                let at = pos + i as u64;
                *m = Meta { pos: at, next: at + 1, count: 0, flags: 0 };
            }
            done += seg;
            pos += seg as u64;
            if ctl.loop_end != NONE && pos >= ctl.loop_end {
                self.meta[done - 1].next = ctl.loop_start;
                self.meta[done - 1].flags |= LAP;
                pos = ctl.loop_start;
                self.entry = pos;
                self.click.reset();
                laps += 1;
            }
        }
        for i in 0..frames {
            if ctl.stopping || i >= done {
                self.fade = (self.fade - self.fade_step).max(0.0);
            }
            let g = self.mgain[i] * self.fade;
            l[i] *= g;
            r[i] *= g;
            // Een cue-mix gaat niet door de master, wel door het in- en uitfaden.
            for c in &mut self.cue[..2 * cues] {
                c[i] *= self.fade;
            }
            self.master_peaks[0] = self.master_peaks[0].max(l[i].abs());
            self.master_peaks[1] = self.master_peaks[1].max(r[i].abs());
        }
        self.loud.push(&l[..frames], &r[..frames]);
        if self.mixdown.scope_on {
            crate::scope::feed(crate::scope::MASTER, &l[..frames], &r[..frames]);
        }
        let stopped = finished || (ctl.stopping && self.fade <= 0.0);
        for m in &mut self.meta[done..frames] {
            *m = Meta { pos, next: pos, count: 0, flags: 0 };
        }
        if stopped {
            self.click.reset();
            if frames > 0 {
                self.meta[frames - 1].flags |= STOP;
            }
        }
        Outcome { pos, counted, stopped, laps }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::arrange::{ArrangementSpec, RegionSpec, Sample, TrackSpec};
    use std::collections::HashMap;
    use std::sync::Arc;

    const SR: u32 = 1000;

    /// Een spoor met een oplopende rij: elk monster zegt waar in het bestand het vandaan komt.
    fn arrangement() -> Arrangement {
        arrangement_at(SR)
    }

    fn arrangement_at(sr: u32) -> Arrangement {
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![(0..5000).map(|i| i as f32).collect()])))]);
        let spec = ArrangementSpec {
            // Helemaal links, zodat links precies het bestand is (pan_mono(-1) = (1, 0)).
            tracks: vec![TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "a".into(), volume_db: 0.0, pan: -1.0, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![RegionSpec { take_id: "t".into(), start: 0.0, offset: 0.0, length: 5.0, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: None, elastic: None }] }],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: false,
        };
        Arrangement::build(&spec, &samples, sr)
    }

    fn ctl() -> Controls {
        Controls { click_on: false, loop_start: 0, loop_end: NONE, end: NONE, stopping: false }
    }

    #[test]
    fn luidheid_van_het_enige_spoor_is_die_van_de_master() {
        let arr = arrangement_at(48000);
        let map = TempoMap::new(120.0, 4, 4);
        let mut p = Player::new(48000, 512);
        p.restart(0);
        let mut w = [usize::MAX; crate::arrange::MAX_WATCH];
        w[1] = 0;
        p.watch_loudness(w);
        let (mut l, mut r) = (vec![0.0; 480], vec![0.0; 480]);
        let mut at = 0;
        for _ in 0..100 {
            l.fill(0.0);
            r.fill(0.0);
            at = p.render(&arr, &map, ctl(), at, &mut l, &mut r).pos;
        }
        let (master, tracks) = p.loudness();
        assert!(master.integrated > -100.0 && master.true_peak > 0.0, "{master:?}");
        assert_eq!(tracks[1], master);
        // Een vak zonder spoor meet niets.
        assert_eq!(tracks[0].integrated, crate::loudness::NONE);
        // Opnieuw beginnen (starten, springen) wist de meting.
        p.restart(0);
        assert_eq!(p.loudness().0.integrated, crate::loudness::NONE);
    }

    #[test]
    fn lus_springt_op_het_monster_terug() {
        let arr = arrangement();
        let map = TempoMap::new(120.0, 4, 4);
        let mut p = Player::new(SR, 512);
        p.fade = 1.0;
        let c = Controls { loop_start: 1000, loop_end: 1100, ..ctl() };
        let (mut l, mut r) = (vec![0.0; 256], vec![0.0; 256]);
        let o = p.render(&arr, &map, c, 1000, &mut l, &mut r);
        // Met de hand: 100 monsters 1000..1099, dan weer 1000..1099, dan 1000..1055.
        assert_eq!(o, Outcome { pos: 1056, counted: 0, stopped: false, laps: 2 });
        assert_eq!(l[0], 1000.0);
        assert_eq!(l[99], 1099.0);
        // Nieuwe ronde: de region klonk al, dus hij komt in 4 monsters op (0, 1/4, 2/4, 3/4, vol).
        assert_eq!(&l[100..105], &[0.0, 250.25, 501.0, 752.25, 1004.0]);
        assert_eq!(l[255], 1055.0);
    }

    #[test]
    fn stopt_aan_het_eind_van_het_bereik() {
        let arr = arrangement();
        let map = TempoMap::new(120.0, 4, 4);
        let mut p = Player::new(SR, 512);
        p.fade = 1.0;
        let c = Controls { end: 2050, ..ctl() };
        let (mut l, mut r) = (vec![0.0; 128], vec![0.0; 128]);
        let o = p.render(&arr, &map, c, 2000, &mut l, &mut r);
        assert_eq!(o.pos, 2050);
        assert!(o.stopped);
        assert_eq!(l[49], 2049.0);
        // Na het eind niets meer van het bestand; hooguit de uitfade van nul.
        assert!(l[50..].iter().all(|v| *v == 0.0));
    }

    #[test]
    fn opkomen_midden_in_een_region_en_uitfaden_bij_stoppen() {
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![vec![1.0; 5000]])))]);
        let spec = ArrangementSpec {
            tracks: vec![TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "a".into(), volume_db: 0.0, pan: -1.0, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![RegionSpec { take_id: "t".into(), start: 0.0, offset: 0.0, length: 5.0, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: None, elastic: None }] }],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: false,
        };
        let arr = Arrangement::build(&spec, &samples, SR);
        let map = TempoMap::new(120.0, 4, 4);
        let mut p = Player::new(SR, 64);
        p.restart(1000);
        let (mut l, mut r) = (vec![0.0; 16], vec![0.0; 16]);
        // Midden in de region beginnen: 4 ms is 4 monsters bij 1000 Hz.
        p.render(&arr, &map, ctl(), 1000, &mut l, &mut r);
        assert_eq!(&l[..5], &[0.0, 0.25, 0.5, 0.75, 1.0]);
        // Stoppen: in 4 monsters naar nul, en dan klaar.
        let (mut l, mut r) = (vec![0.0; 16], vec![0.0; 16]);
        let o = p.render(&arr, &map, Controls { stopping: true, ..ctl() }, 1016, &mut l, &mut r);
        assert_eq!(&l[..5], &[0.75, 0.5, 0.25, 0.0, 0.0]);
        assert!(o.stopped);
    }

    #[test]
    fn eerst_aftellen_dan_de_tijdbalk() {
        // 8000 Hz, zodat de toon van de klik (1000 en 1600 Hz) echt klinkt.
        let sr = 8000;
        let arr = arrangement_at(sr);
        // 120 bpm: een tel is 4000 monsters, een maat van 4/4 16000.
        let map = TempoMap::new(120.0, 4, 4);
        let mut p = Player::new(sr, 20_000);
        p.restart(1000);
        p.count_in(16_000);
        let (mut l, mut r) = (vec![0.0; 20_000], vec![0.0; 20_000]);
        let o = p.render(&arr, &map, ctl(), 1000, &mut l, &mut r);
        // Met de hand: 16000 monsters aftellen, dan 4000 van de tijdbalk vanaf monster 1000.
        assert_eq!(o.counted, 16_000);
        assert_eq!(o.pos, 5000);
        // Op monster 16000 begint de tijdbalk bij 1000 (pan links: links is het bestand),
        // met een infade van 4 ms (32 monsters); daarna precies het bestand.
        assert_eq!(l[16_100], 1100.0);
        assert_eq!(l[19_000], 4000.0);
        // De tikken van het aftellen: op 0, 4000, 8000 en 12000. Rechts zit alleen de klik.
        let loud = |i: usize| r[i..i + 40].iter().any(|v| v.abs() > 0.01);
        let quiet = |i: usize| r[i - 200..i].iter().all(|v| v.abs() < 1e-4);
        assert!(loud(0) && loud(4000) && loud(8000) && loud(12_000));
        assert!(quiet(4000) && quiet(8000) && quiet(12_000) && quiet(16_000));
    }

    #[test]
    fn aftellen_in_stukjes_is_hetzelfde() {
        let arr = arrangement();
        let map = TempoMap::new(97.0, 3, 4);
        let total = 5000;
        let mut whole = Player::new(SR, total);
        whole.restart(700);
        whole.count_in(1855);
        let (mut wl, mut wr) = (vec![0.0; total], vec![0.0; total]);
        whole.render(&arr, &map, Controls { click_on: true, ..ctl() }, 700, &mut wl, &mut wr);
        let mut p = Player::new(SR, 97);
        p.restart(700);
        p.count_in(1855);
        let (mut pl, mut pr) = (vec![0.0; total], vec![0.0; total]);
        let (mut f, mut pos) = (0, 700);
        while f < total {
            let n = 97.min(total - f);
            pos = p.render(&arr, &map, Controls { click_on: true, ..ctl() }, pos, &mut pl[f..f + n], &mut pr[f..f + n]).pos;
            f += n;
        }
        assert_eq!(pl, wl);
        assert_eq!(pr, wr);
    }

    #[test]
    fn tape_met_lus_in_stukjes_is_hetzelfde_als_in_een_keer() {
        // Tape-stand op 1,5 keer: een lus over het midden, in een keer en in stukjes van 97.
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![(0..6000).map(|i| ((i as f32) * 0.05).sin()).collect()])))]);
        let spec = ArrangementSpec {
            tracks: vec![TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "a".into(), volume_db: 0.0, pan: -1.0, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![RegionSpec { take_id: "t".into(), start: 0.1, offset: 0.2, length: 5.0, fade_in: 0.1, fade_out: 0.3, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: false, rate: Some(1.5), elastic: None }] }],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: false,
        };
        let arr = Arrangement::build(&spec, &samples, SR);
        let map = TempoMap::new(120.0, 4, 4);
        let c = Controls { loop_start: 1000, loop_end: 1800, ..ctl() };
        let total = 4000;
        let mut whole = Player::new(SR, total);
        whole.restart(900);
        let (mut wl, mut wr) = (vec![0.0; total], vec![0.0; total]);
        let o = whole.render(&arr, &map, c, 900, &mut wl, &mut wr);
        assert!(o.laps >= 4);
        assert!(wl.iter().any(|v| v.abs() > 0.5));
        let mut p = Player::new(SR, 97);
        p.restart(900);
        let (mut pl, mut pr) = (vec![0.0; total], vec![0.0; total]);
        let (mut f, mut pos) = (0, 900);
        while f < total {
            let n = 97.min(total - f);
            pos = p.render(&arr, &map, c, pos, &mut pl[f..f + n], &mut pr[f..f + n]).pos;
            f += n;
        }
        assert_eq!(pl, wl);
        assert_eq!(pr, wr);
    }

    #[test]
    fn vanaf_het_begin_van_een_region_klinkt_hij_meteen() {
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![vec![1.0; 5000]])))]);
        let spec = ArrangementSpec {
            tracks: vec![TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "a".into(), volume_db: 0.0, pan: -1.0, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![RegionSpec { take_id: "t".into(), start: 0.01, offset: 0.0, length: 4.0, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: true, rate: None, elastic: None }] }],
            master_db: 0.0, master_auto: vec![], master_inserts: vec![],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: false,
        };
        let arr = Arrangement::build(&spec, &samples, SR);
        let map = TempoMap::new(120.0, 4, 4);
        let mut p = Player::new(SR, 64);
        p.restart(0);
        let (mut l, mut r) = (vec![0.0; 16], vec![0.0; 16]);
        p.render(&arr, &map, ctl(), 0, &mut l, &mut r);
        // Een stem die op monster 10 begint: daar meteen vol, geen opkomen.
        assert_eq!(&l[9..12], &[0.0, 1.0, 1.0]);
    }

    #[test]
    fn meters_per_spoor_en_master() {
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![vec![0.5; 5000]])))]);
        let spec = ArrangementSpec {
            // Fader -6,0206 dB (de helft), helemaal links: links 0,5 * 0,5 = 0,25, rechts niets.
            tracks: vec![TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "a".into(), volume_db: -6.020_6, pan: -1.0, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![RegionSpec { take_id: "t".into(), start: 0.0, offset: 0.0, length: 4.0, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: true, rate: None, elastic: None }] }],
            master_db: -6.020_6, master_auto: vec![], master_inserts: vec![],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: false,
        };
        let arr = Arrangement::build(&spec, &samples, SR);
        let map = TempoMap::new(120.0, 4, 4);
        let mut p = Player::new(SR, 64);
        p.restart(0);
        let (mut l, mut r) = (vec![0.0; 32], vec![0.0; 32]);
        p.render(&arr, &map, ctl(), 100, &mut l, &mut r);
        let mut got = vec![];
        p.take_peaks(1, |i, a, b| got.push((i, (a * 1e4).round() / 1e4, b)));
        // Spoor: 0,25 links. Master: daarna nog eens de helft, 0,125 links.
        assert_eq!(got, vec![(0, 0.25, 0.0), (usize::MAX, 0.125, 0.0)]);
        // Daarna staan ze weer op nul.
        let mut again = vec![];
        p.take_peaks(1, |i, a, b| again.push((i, a, b)));
        assert_eq!(again, vec![(usize::MAX, 0.0, 0.0)]);
    }

    #[test]
    fn lus_in_stukjes_is_hetzelfde_als_in_een_keer() {
        let arr = arrangement();
        let map = TempoMap::new(97.0, 4, 4);
        let c = Controls { click_on: true, loop_start: 300, loop_end: 1700, ..ctl() };
        let total = 6000;
        let mut whole = Player::new(SR, total);
        whole.restart(300);
        let (mut wl, mut wr) = (vec![0.0; total], vec![0.0; total]);
        whole.render(&arr, &map, c, 300, &mut wl, &mut wr);
        for chunk in [128usize, 97] {
            let mut p = Player::new(SR, chunk);
            p.restart(300);
            let (mut pl, mut pr) = (vec![0.0; total], vec![0.0; total]);
            let (mut f, mut pos) = (0, 300);
            while f < total {
                let n = chunk.min(total - f);
                pos = p.render(&arr, &map, c, pos, &mut pl[f..f + n], &mut pr[f..f + n]).pos;
                f += n;
            }
            assert_eq!(pl, wl, "links, buffer van {chunk}");
            assert_eq!(pr, wr, "rechts, buffer van {chunk}");
        }
    }

    #[test]
    fn mastervolume_volgt_zijn_lijn_ook_over_de_lusgrens() {
        let samples = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![vec![1.0; 5000]])))]);
        let spec = ArrangementSpec {
            tracks: vec![TrackSpec { layer: None, out: None, notes: vec![], ccs: vec![], instrument: None, sends: vec![], id: "a".into(), volume_db: 0.0, pan: -1.0, audible: true, invert: false, is_bus: false, bus: None, volume_auto: vec![], pan_auto: vec![], inserts: vec![], regions: vec![RegionSpec { take_id: "t".into(), start: 0.0, offset: 0.0, length: 4.0, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: true, rate: None, elastic: None }] }],
            // Masterfader op -40 dB, maar de lijn gaat van 0 dB (0 s) naar -20 dB (2 s).
            master_db: -40.0, master_auto: vec![(0.0, 0.0), (2.0, -20.0)], master_inserts: vec![],
            click_db: 0.0,
            click_pan: 0.0,
            click_audible: false,
        };
        let arr = Arrangement::build(&spec, &samples, SR);
        let map = TempoMap::new(120.0, 4, 4);
        // Lus van 0,4 s tot 0,6 s (monster 400 tot 600), beginnend op 500.
        let c = Controls { loop_start: 400, loop_end: 600, ..ctl() };
        let mut p = Player::new(SR, 300);
        p.restart(500);
        let (mut l, mut r) = (vec![0.0; 300], vec![0.0; 300]);
        p.render(&arr, &map, c, 500, &mut l, &mut r);
        let close = |a: f32, b: f32| (a - b).abs() < 1e-5;
        // De lijn zakt 10 dB per seconde. Index 50 is monster 550 (0,55 s): -5,5 dB. Na de
        // lusgrens (index 100) weer monster 400: index 120 is monster 420, -4,2 dB; index 150
        // is monster 450, -4,5 dB. (De eerste monsters na een start komen kort op.)
        let db = |x: f32| 10f32.powf(x / 20.0);
        assert!(close(l[50], db(-5.5)), "{}", l[50]);
        assert!(close(l[120], db(-4.2)), "{}", l[120]);
        assert!(close(l[150], db(-4.5)), "{}", l[150]);
    }
}
