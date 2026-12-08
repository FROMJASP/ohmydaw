//! Geluid offline bewerken, zoals AudioSuite: een stuk uit een take lezen, er iets
//! mee doen en het als nieuw bestand bewaren. Het origineel blijft altijd staan;
//! het scherm maakt van de uitkomst een nieuwe take (docs/offline.md).
//!
//! Alles hier is rekenwerk zonder bestanden of threads, met tests.

use serde::Deserialize;

use crate::arrange::Sample;

/// Een bewerking op een stuk geluid, in de volgorde van de lijst.
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum EditOp {
    /// De hoogste uitslag (over alle kanalen) op `db` dBFS.
    Normalize { db: f64 },
    /// Achterstevoren.
    Reverse,
    /// Harder of zachter, in dB.
    Gain { db: f64 },
    /// Een rechte fade-in van `sec` seconden vanaf het begin.
    FadeIn { sec: f64 },
    /// Een rechte fade-out van `sec` seconden tot het eind.
    FadeOut { sec: f64 },
    /// Toonhoogte per noot (pitchedit.rs): verhouding `ratios[i]` vanaf `i * hop` seconden.
    PitchCurve { hop: f64, ratios: Vec<f32> },
    /// Spectraal bewerken (spectral.rs): vlakken [t0, t1, f0, f1] in seconden vanaf het begin en Hz.
    Spectral { areas: Vec<[f64; 4]>, mode: crate::spectral::SpecMode, db: f64 },
}

/// Monster `from` tot `to` van een take (voor het begin of na het eind: stil), hoogstens twee kanalen.
pub fn read(sample: &Sample, from: i64, to: i64) -> Vec<Vec<f32>> {
    let mut tap = sample.tap(true);
    let chans = tap.channels().clamp(1, 2);
    let total = sample.frames() as i64;
    let n = (to - from).max(0) as usize;
    let mut out = vec![vec![0f32; n]; chans];
    for (c, ch) in out.iter_mut().enumerate() {
        for (i, v) in ch.iter_mut().enumerate() {
            let at = from + i as i64;
            if at >= 0 && at < total {
                *v = tap.get(c, at as usize);
            }
        }
    }
    out
}

/// De hoogste uitslag over alle kanalen.
pub fn peak(data: &[Vec<f32>]) -> f32 {
    data.iter().flatten().fold(0f32, |m, v| m.max(v.abs()))
}

fn db_gain(db: f64) -> f32 {
    10f64.powf(db / 20.0) as f32
}

/// De bewerkingen op volgorde toepassen.
pub fn apply(data: &mut [Vec<f32>], ops: &[EditOp], sample_rate: u32) {
    let sr = sample_rate as f64;
    for op in ops {
        match *op {
            EditOp::Normalize { db } => {
                let p = peak(data);
                if p > 0.0 && db.is_finite() {
                    let g = (db_gain(db.min(24.0)) as f64 / p as f64) as f32;
                    data.iter_mut().flatten().for_each(|v| *v *= g);
                }
            }
            EditOp::Reverse => data.iter_mut().for_each(|c| c.reverse()),
            EditOp::Gain { db } => {
                let g = if db.is_finite() && db > -100.0 { db_gain(db.min(48.0)) } else { 0.0 };
                data.iter_mut().flatten().for_each(|v| *v *= g);
            }
            EditOp::FadeIn { sec } => {
                for c in data.iter_mut() {
                    let n = ((sec.max(0.0) * sr).round() as usize).min(c.len());
                    for (i, v) in c[..n].iter_mut().enumerate() {
                        *v *= (i as f64 / n as f64) as f32;
                    }
                }
            }
            EditOp::FadeOut { sec } => {
                for c in data.iter_mut() {
                    let len = c.len();
                    let n = ((sec.max(0.0) * sr).round() as usize).min(len);
                    for (i, v) in c[len - n..].iter_mut().enumerate() {
                        *v *= ((n - 1 - i) as f64 / n as f64) as f32;
                    }
                }
            }
            EditOp::PitchCurve { hop, ref ratios } => crate::pitchedit::shift_curve(data, sample_rate, hop, ratios),
            EditOp::Spectral { ref areas, mode, db } => crate::spectral::apply_spectral(data, sample_rate, areas, mode, db),
        }
    }
}

/// Stilte weghalen (strip silence): de stukken met geluid, als (van, tot) in monsters.
/// Geluid is waar een venster van 10 ms boven `threshold_db` uitkomt. Een stilte korter
/// dan `min_silence` seconden telt niet (het stuk loopt door), een stuk korter dan
/// `min_sound` valt weg, en elk stuk krijgt `pad` seconden ervoor en erna.
pub fn sound_parts(data: &[Vec<f32>], sample_rate: u32, threshold_db: f64, min_silence: f64, min_sound: f64, pad: f64) -> Vec<(usize, usize)> {
    let sr = sample_rate as f64;
    let len = data.first().map(|c| c.len()).unwrap_or(0);
    if len == 0 {
        return vec![];
    }
    let win = ((0.01 * sr) as usize).max(1);
    let limit = db_gain(threshold_db);
    // Per venster: is er geluid?
    let mut parts: Vec<(usize, usize)> = vec![];
    let mut w = 0;
    while w < len {
        let end = (w + win).min(len);
        let loud = data.iter().any(|c| c[w..end].iter().any(|v| v.abs() >= limit));
        if loud {
            match parts.last_mut() {
                Some(p) if p.1 == w => p.1 = end,
                _ => parts.push((w, end)),
            }
        }
        w = end;
    }
    // Korte stiltes dichtmaken.
    let gap = (min_silence.max(0.0) * sr) as usize;
    let mut merged: Vec<(usize, usize)> = vec![];
    for p in parts {
        match merged.last_mut() {
            Some(m) if p.0 - m.1 < gap => m.1 = p.1,
            _ => merged.push(p),
        }
    }
    // Te korte stukken weg, dan de marge erbij (en wat elkaar dan raakt samen).
    let shortest = (min_sound.max(0.0) * sr) as usize;
    let pad = (pad.max(0.0) * sr) as usize;
    let mut out: Vec<(usize, usize)> = vec![];
    for (a, b) in merged.into_iter().filter(|(a, b)| b - a >= shortest.max(1)) {
        let (a, b) = (a.saturating_sub(pad), (b + pad).min(len));
        match out.last_mut() {
            Some(m) if a <= m.1 => m.1 = m.1.max(b),
            _ => out.push((a, b)),
        }
    }
    out
}

/// Wat een tap (freeze, bounce in place) opving: het spoor na zijn inserts, vóór fader en pan.
/// Alleen mono gebleven: één kanaal. Anders twee, met wat mono was links en rechts erbij
/// (zoals de motor een mono-region op een stereospoor speelt).
pub fn tap_channels(mono: Vec<f32>, left: Vec<f32>, right: Vec<f32>) -> Vec<Vec<f32>> {
    let stereo = left.iter().chain(right.iter()).any(|v| *v != 0.0);
    if !stereo {
        return vec![mono];
    }
    let l = left.iter().zip(&mono).map(|(a, m)| a + m).collect();
    let r = right.iter().zip(&mono).map(|(a, m)| a + m).collect();
    vec![l, r]
}

/// Tot en met het laatste hoorbare monster (stilte achteraan weg), hoogstens zo lang als het was.
pub fn trim_tail(data: &mut [Vec<f32>], keep_at_least: usize) {
    let len = data.first().map(|c| c.len()).unwrap_or(0);
    let last = (0..len).rev().find(|&i| data.iter().any(|c| c[i].abs() > 1e-7)).map(|i| i + 1).unwrap_or(0);
    let n = last.max(keep_at_least).min(len);
    for c in data.iter_mut() {
        c.truncate(n);
    }
}

/// Kanalen als wav in het geheugen, 32-bit float: houdt alles boven 0 dBFS heel (een
/// freeze voor de fader kan harder zijn dan nul), zonder afronding.
pub fn wav_float(channels: &[Vec<f32>], sample_rate: u32) -> Result<Vec<u8>, String> {
    let spec = hound::WavSpec { channels: channels.len().max(1) as u16, sample_rate, bits_per_sample: 32, sample_format: hound::SampleFormat::Float };
    let mut cursor = std::io::Cursor::new(Vec::new());
    {
        let mut w = hound::WavWriter::new(&mut cursor, spec).map_err(|e| e.to_string())?;
        let frames = channels.first().map(|c| c.len()).unwrap_or(0);
        for i in 0..frames {
            for c in channels {
                w.write_sample(c[i]).map_err(|e| e.to_string())?;
            }
        }
        w.finalize().map_err(|e| e.to_string())?;
    }
    Ok(cursor.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: u32 = 1000;

    #[test]
    fn normaliseren_zet_de_hoogste_uitslag_op_het_doel() {
        // Links 0.25 hoogst, rechts 0.5 hoogst: samen 0.5. Doel -6.0206 dB is 0.5, dus niets verandert.
        let mut d = vec![vec![0.25, -0.1], vec![0.1, -0.5]];
        apply(&mut d, &[EditOp::Normalize { db: -6.020_599_913 }], SR);
        assert!((d[1][1] + 0.5).abs() < 1e-6);
        // Naar 0 dB: alles maal 2.
        apply(&mut d, &[EditOp::Normalize { db: 0.0 }], SR);
        assert!((d[0][0] - 0.5).abs() < 1e-6 && (d[1][1] + 1.0).abs() < 1e-6);
        // Stilte blijft stilte.
        let mut s = vec![vec![0.0; 4]];
        apply(&mut s, &[EditOp::Normalize { db: 0.0 }], SR);
        assert_eq!(s, vec![vec![0.0; 4]]);
    }

    #[test]
    fn omkeren_gain_en_fades() {
        let mut d = vec![vec![1.0, 2.0, 3.0, 4.0]];
        apply(&mut d, &[EditOp::Reverse], SR);
        assert_eq!(d, vec![vec![4.0, 3.0, 2.0, 1.0]]);
        // +6.0206 dB is maal 2.
        apply(&mut d, &[EditOp::Gain { db: 6.020_599_913 }], SR);
        assert!(d[0].iter().zip([8.0, 6.0, 4.0, 2.0]).all(|(a, b)| (a - b).abs() < 1e-5));
        // Fade-in van 4 ms bij 1000 Hz: 0, 1/4, 2/4, 3/4. Fade-out: 3/4, 2/4, 1/4, 0.
        let mut e = vec![vec![1.0; 4]];
        apply(&mut e, &[EditOp::FadeIn { sec: 0.004 }], SR);
        assert_eq!(e, vec![vec![0.0, 0.25, 0.5, 0.75]]);
        let mut f = vec![vec![1.0; 4]];
        apply(&mut f, &[EditOp::FadeOut { sec: 0.004 }], SR);
        assert_eq!(f, vec![vec![0.75, 0.5, 0.25, 0.0]]);
        // Langer dan het stuk: niet verder dan het stuk.
        let mut g = vec![vec![1.0; 2]];
        apply(&mut g, &[EditOp::FadeIn { sec: 10.0 }], SR);
        assert_eq!(g, vec![vec![0.0, 0.5]]);
    }

    #[test]
    fn stilte_weghalen_vindt_de_stukken_met_geluid() {
        // 1 s bij 1000 Hz, vensters van 10. Geluid op 100..200 en 230..300 en 600..605 (te kort) en 800..900.
        let mut c = vec![0f32; 1000];
        for i in (100..200).chain(230..300).chain(600..605).chain(800..900) {
            c[i] = 0.5;
        }
        let d = vec![c];
        // Stilte van 30 ms tussen 200 en 230 telt niet (korter dan 50 ms); het stukje van 5 ms valt weg.
        let parts = sound_parts(&d, SR, -40.0, 0.05, 0.02, 0.0);
        assert_eq!(parts, vec![(100, 300), (800, 900)]);
        // Met 10 ms marge.
        assert_eq!(sound_parts(&d, SR, -40.0, 0.05, 0.02, 0.01), vec![(90, 310), (790, 910)]);
        // Onder de drempel is alles stil.
        assert_eq!(sound_parts(&d, SR, 0.0, 0.05, 0.02, 0.0), vec![]);
        // Marges die elkaar raken worden één stuk.
        assert_eq!(sound_parts(&d, SR, -40.0, 0.05, 0.02, 0.3), vec![(0, 1000)]);
    }

    #[test]
    fn tap_mono_blijft_mono_anders_stereo_met_mono_erbij() {
        assert_eq!(tap_channels(vec![1.0, 2.0], vec![0.0; 2], vec![0.0; 2]), vec![vec![1.0, 2.0]]);
        assert_eq!(tap_channels(vec![1.0, 0.0], vec![0.0, 3.0], vec![0.5, 0.0]), vec![vec![1.0, 3.0], vec![1.5, 0.0]]);
    }

    #[test]
    fn staart_weg_en_wav_in_float() {
        let mut d = vec![vec![0.5, 2.0, 0.0, 0.0], vec![0.0, 0.0, -0.1, 0.0]];
        trim_tail(&mut d, 0);
        assert_eq!(d[0].len(), 3);
        let bytes = wav_float(&d, 48000).unwrap();
        let r = hound::WavReader::new(std::io::Cursor::new(bytes)).unwrap();
        assert_eq!(r.spec().sample_format, hound::SampleFormat::Float);
        // Boven nul blijft heel.
        let v: Vec<f32> = r.into_samples::<f32>().map(|x| x.unwrap()).collect();
        assert_eq!(v, vec![0.5, 0.0, 2.0, 0.0, 0.0, -0.1]);
    }

    #[test]
    fn lezen_voor_het_begin_en_na_het_eind_is_stil() {
        let s = Sample::mem(vec![vec![1.0, 2.0, 3.0]]);
        assert_eq!(read(&s, -1, 4), vec![vec![0.0, 1.0, 2.0, 3.0, 0.0]]);
    }

    /// Freeze: het spoor via de tap uitrekenen en dat als één ruwe region (zonder inserts en
    /// instrument) laten spelen klinkt precies als het spoor live, met fader, pan en een send.
    #[test]
    fn freeze_klinkt_als_live() {
        use crate::arrange::{ArrangementSpec, InstrumentSpec, RegionSpec, SendSpec, TrackSpec};
        use crate::engine::BounceJob;
        use crate::fx::FxSpec;
        use crate::tempo::TempoMap;
        use std::collections::HashMap;
        use std::sync::Arc;
        const SR: u32 = 48000;
        let n = SR as usize * 2;
        // Een zaagtand van 1 s, mono.
        let saw: Vec<f32> = (0..SR as usize).map(|i| ((i % 109) as f32 / 109.0 - 0.5) * 0.6).collect();
        let mut samples: HashMap<String, Arc<Sample>> = HashMap::from([("t".to_string(), Arc::new(Sample::mem(vec![saw])))]);
        let fx = |id: &str, kind: &str, p: &[(&str, f64)]| FxSpec { id: id.into(), kind: kind.into(), bypass: false, params: p.iter().map(|(k, v)| (k.to_string(), *v)).collect(), auto: Default::default(), plugin: None, key: None , profile: None };
        let track = |id: &str, inserts: Vec<FxSpec>, regions: Vec<RegionSpec>, synth: bool, sends: Vec<SendSpec>| TrackSpec { layer: None, out: None,
            ccs: vec![],
            id: id.into(),
            volume_db: -3.0,
            pan: 0.4,
            audible: true,
            invert: false,
            is_bus: false,
            bus: None,
            volume_auto: vec![(0.0, -3.0), (1.5, -9.0)],
            pan_auto: vec![],
            inserts,
            regions,
            notes: if synth { vec![crate::synth::NoteSpec { start: 0.1, length: 0.5, pitch: 60.0, vel: 0.8, rel: 0.0, ch: 0 }] } else { vec![] },
            instrument: if synth { Some(InstrumentSpec::Synth { preset: "keys".into() }) } else { None },
            sends,
        };
        let region = RegionSpec { take_id: "t".into(), start: 0.2, offset: 0.0, length: 0.8, fade_in: 0.01, fade_out: 0.05, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: -2.0, raw: false, rate: None, elastic: None };
        let chain = || vec![fx("e", "eq", &[]), fx("c", "comp", &[("threshold", -20.0)]), fx("v", "reverb", &[("mix", 0.4)])];
        let send = SendSpec { to: "aux".into(), db: -6.0, pan: 0.0, pre: false, auto: vec![] };
        let aux = track("aux", vec![fx("d", "delay", &[])], vec![], false, vec![]);
        let spec = |a: TrackSpec| ArrangementSpec { tracks: vec![a, aux.clone()], master_db: -1.0, master_auto: vec![], master_inserts: vec![fx("l", "limiter", &[])], click_db: 0.0, click_pan: 0.0, click_audible: false };
        let tempo = || TempoMap::new(120.0, 4, 4);
        for synth in [false, true] {
            let live = track("a", chain(), vec![region.clone()], synth, vec![send.clone()]);
            let mix = BounceJob::new(spec(live.clone()), samples.clone(), SR, tempo(), 0, n as u64, false).run();
            // De freeze: alleen het spoor, droog naar de master.
            let solo = ArrangementSpec { tracks: vec![TrackSpec { layer: None, out: None, volume_db: 0.0, pan: 0.0, volume_auto: vec![], sends: vec![], ..live.clone() }], master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false };
            let frozen = BounceJob::new(solo, samples.clone(), SR, tempo(), 0, n as u64, false).run_tap("a").unwrap();
            assert_eq!(frozen.len(), 2, "de galm maakt hem stereo");
            let len = frozen[0].len() as f64 / SR as f64;
            samples.insert("f".into(), Arc::new(Sample::mem(frozen)));
            let played = TrackSpec { layer: None, out: None,
                inserts: vec![],
                notes: vec![],
                instrument: None,
                regions: vec![RegionSpec { take_id: "f".into(), start: 0.0, offset: 0.0, length: len, fade_in: 0.0, fade_out: 0.0, fade_in_shape: None, fade_out_shape: None, gain_line: vec![], gain_db: 0.0, raw: true, rate: None, elastic: None }],
                ..live.clone()
            };
            let mix2 = BounceJob::new(spec(played), samples.clone(), SR, tempo(), 0, n as u64, false).run();
            let worst = mix.iter().zip(&mix2).fold(0f32, |m, (a, b)| m.max((a - b).abs()));
            let loud = peak(&[mix.clone()]);
            assert!(loud > 0.05, "er klinkt iets");
            assert!(worst < 1e-6, "verschil {worst} (synth {synth})");
        }
        // Zonder effect dat breder maakt blijft een mono spoor mono.
        let dry = TrackSpec { layer: None, out: None, inserts: vec![fx("e", "eq", &[])], ..track("a", vec![], vec![region.clone()], false, vec![]) };
        let solo = ArrangementSpec { tracks: vec![dry], master_db: 0.0, master_auto: vec![], master_inserts: vec![], click_db: 0.0, click_pan: 0.0, click_audible: false };
        assert_eq!(BounceJob::new(solo, samples, SR, tempo(), 0, n as u64, false).run_tap("a").unwrap().len(), 1);
    }
}
