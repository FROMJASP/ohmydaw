//! Spectraal bewerken (docs/spectral.md), zoals SpectraLayers en RX in het klein: een spectrogram van een take voor
//! het scherm (`get`, op schijf bewaard zoals de `.onsets`) en een bewerking op gekozen tijd-frequentievlakken
//! (`apply_spectral`, via `EditOp::Spectral` in edit.rs): dempen in dB, weghalen of opvullen uit de buren in tijd
//! ("heal"), met zachte randen.
//!
//! De bewerking rekent alleen het verschil uit: per STFT-venster (Hann, 2048, stap 512) wat de gekozen vlakken
//! veranderen, terug via inverse STFT met overlap-add, en dat erbij opgeteld. Waar niets gekozen is blijft elk monster
//! bit voor bit gelijk. Offline: vrij om te alloceren, geen threads.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use realfft::num_complex::Complex;
use realfft::RealFftPlanner;
use serde::Deserialize;

use crate::arrange::Sample;

/// Venster en stap van de STFT.
pub const N: usize = 2048;
pub const HOP: usize = 512;
/// Rijen van het spectrogram voor het scherm: logaritmisch van `FMIN` tot de helft van de samplerate.
pub const ROWS: usize = 256;
pub const FMIN: f64 = 20.0;
/// Het spectrogram in u8: 0 is `DB_FLOOR` of zachter, 255 is 0 dBFS.
pub const DB_FLOOR: f64 = -120.0;
/// Zachte randen: zoveel seconden in tijd, zoveel octaaf in toonhoogte, met een halve cosinus.
pub const FEATHER_T: f64 = 0.02;
pub const FEATHER_OCT: f64 = 1.0 / 6.0;
/// Verandert het spectrogram, hoog dit op: dan worden oude `.spec`-bestanden niet gebruikt.
const VERSION: u32 = 1;

/// Wat er met de gekozen vlakken gebeurt.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum SpecMode {
    /// Zachter met `db`.
    Attenuate,
    /// Helemaal weg.
    Remove,
    /// Opvullen uit wat ervoor en erna klinkt (per frequentie, de fase blijft).
    Heal,
}

fn hann() -> Vec<f64> {
    (0..N).map(|i| 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / N as f64).cos()).collect()
}

/// Analyse en synthese met Hann bij een kwart venster stap: de som van w² over alle vensters is 1,5.
const OLA: f64 = 1.5;

/// Een halve cosinus van 1 (afstand 0) naar 0 (afstand `width`).
fn ramp(d: f64, width: f64) -> f64 {
    if d <= 0.0 {
        1.0
    } else if d >= width {
        0.0
    } else {
        0.5 + 0.5 * (std::f64::consts::PI * d / width).cos()
    }
}

/// Hoeveel vlak `a` ([t0, t1, f0, f1], seconden en Hz) telt op tijd `t` en frequentie `f`.
fn weight(a: &[f64; 4], t: f64, f: f64) -> f64 {
    let (t0, t1) = (a[0].min(a[1]), a[0].max(a[1]));
    let (f0, f1) = (a[2].min(a[3]).max(0.0), a[2].max(a[3]));
    let wt = ramp((t0 - t).max(t - t1), FEATHER_T);
    if wt == 0.0 || f1 <= 0.0 {
        return 0.0;
    }
    let wf = if f >= f0 && f <= f1 {
        1.0
    } else if f < f0 {
        if f <= 0.0 {
            0.0
        } else {
            ramp((f0 / f).log2(), FEATHER_OCT)
        }
    } else {
        ramp((f / f1).log2(), FEATHER_OCT)
    };
    wt * wf
}

/// De gekozen vlakken bewerken. `areas` zijn [t0, t1, f0, f1] in seconden vanaf het begin van `data` en Hz.
pub fn apply_spectral(data: &mut [Vec<f32>], sr: u32, areas: &[[f64; 4]], mode: SpecMode, db: f64) {
    let len = data.first().map(|c| c.len()).unwrap_or(0);
    let areas: Vec<[f64; 4]> = areas.iter().copied().filter(|a| a.iter().all(|v| v.is_finite()) && a[0] != a[1] && a[2] != a[3]).collect();
    if len == 0 || areas.is_empty() {
        return;
    }
    let gain = if db.is_finite() { 10f64.powf(db.clamp(-120.0, 0.0) / 20.0) } else { 0.0 };
    if mode == SpecMode::Attenuate && gain == 1.0 {
        return;
    }
    let srf = sr.max(1) as f64;
    // Venster k heeft zijn midden op monster k * HOP; het begint op k * HOP - N/2.
    let t_lo = areas.iter().map(|a| a[0].min(a[1])).fold(f64::INFINITY, f64::min) - FEATHER_T;
    let t_hi = areas.iter().map(|a| a[0].max(a[1])).fold(f64::NEG_INFINITY, f64::max) + FEATHER_T;
    let last = ((len + N / 2) / HOP) as i64 + 1;
    // Twee vensters extra aan elke kant: de buren van heal.
    let k0 = ((t_lo * srf / HOP as f64).floor() as i64 - 2).max(-((N / 2 / HOP) as i64));
    let k1 = ((t_hi * srf / HOP as f64).ceil() as i64 + 2).min(last);
    if k1 < k0 {
        return;
    }
    let frames = (k1 - k0 + 1) as usize;
    let bins = N / 2 + 1;
    // De maskers per venster en bin.
    let mut mask = vec![0f64; frames * bins];
    let mut any = false;
    for f in 0..frames {
        let t = (k0 + f as i64) as f64 * HOP as f64 / srf;
        for b in 0..bins {
            let hz = b as f64 * srf / N as f64;
            let w = areas.iter().fold(0f64, |m, a| m.max(weight(a, t, hz)));
            mask[f * bins + b] = w;
            any |= w > 0.0;
        }
    }
    if !any {
        return;
    }
    let win = hann();
    let mut planner = RealFftPlanner::<f64>::new();
    let fwd = planner.plan_fft_forward(N);
    let inv = planner.plan_fft_inverse(N);
    let mut buf = fwd.make_input_vec();
    let mut spec = fwd.make_output_vec();
    for ch in data.iter_mut() {
        // Alle vensters van het stuk uitrekenen.
        let mut xs: Vec<Vec<Complex<f64>>> = Vec::with_capacity(frames);
        for f in 0..frames {
            let start = (k0 + f as i64) * HOP as i64 - (N / 2) as i64;
            for (i, v) in buf.iter_mut().enumerate() {
                let at = start + i as i64;
                *v = if at >= 0 && (at as usize) < len { ch[at as usize] as f64 * win[i] } else { 0.0 };
            }
            fwd.process(&mut buf, &mut spec).expect("fft");
            xs.push(spec.clone());
        }
        // Wat elk venster moet worden.
        let mut target: Vec<Vec<Complex<f64>>> = xs.clone();
        match mode {
            SpecMode::Attenuate | SpecMode::Remove => {
                let g = if mode == SpecMode::Remove { 0.0 } else { gain };
                target.iter_mut().flatten().for_each(|v| *v *= g);
            }
            SpecMode::Heal => {
                for b in 0..bins {
                    let mut f = 0;
                    while f < frames {
                        if mask[f * bins + b] == 0.0 {
                            f += 1;
                            continue;
                        }
                        let a = f;
                        while f < frames && mask[f * bins + b] > 0.0 {
                            f += 1;
                        }
                        // Gat a..f: van de buren ervoor en erna, het gemiddelde van twee vensters per kant.
                        let side = |r: std::ops::Range<usize>| -> Option<f64> {
                            let v: Vec<f64> = r.filter(|&i| i < frames).map(|i| xs[i][b].norm()).collect();
                            if v.is_empty() {
                                None
                            } else {
                                Some(v.iter().sum::<f64>() / v.len() as f64)
                            }
                        };
                        let left = if a > 0 { side(a.saturating_sub(2)..a) } else { None };
                        let right = side(f..f + 2);
                        let (ml, mr) = match (left, right) {
                            (Some(l), Some(r)) => (l, r),
                            (Some(l), None) => (l, l),
                            (None, Some(r)) => (r, r),
                            (None, None) => (0.0, 0.0),
                        };
                        let span = (f - a + 1) as f64;
                        for (j, i) in (a..f).enumerate() {
                            let m = ml + (mr - ml) * (j + 1) as f64 / span;
                            let x = xs[i][b];
                            let n = x.norm();
                            target[i][b] = if n > 0.0 { x * (m / n) } else { Complex::new(m, 0.0) };
                        }
                    }
                }
            }
        }
        // Het verschil terug in tijd en erbij optellen.
        let mut add = vec![0f64; len];
        for f in 0..frames {
            let mut changed = false;
            for b in 0..bins {
                let w = mask[f * bins + b];
                spec[b] = (target[f][b] - xs[f][b]) * w;
                changed |= spec[b].norm_sqr() > 0.0;
            }
            if !changed {
                continue;
            }
            // De inverse van realfft wil een zuiver reële DC en Nyquist.
            spec[0].im = 0.0;
            spec[N / 2].im = 0.0;
            inv.process(&mut spec, &mut buf).expect("ifft");
            let start = (k0 + f as i64) * HOP as i64 - (N / 2) as i64;
            for (i, v) in buf.iter().enumerate() {
                let at = start + i as i64;
                if at >= 0 && (at as usize) < len {
                    add[at as usize] += v * win[i] / (N as f64 * OLA);
                }
            }
        }
        for (x, d) in ch.iter_mut().zip(add) {
            if d != 0.0 {
                *x = (*x as f64 + d) as f32;
            }
        }
    }
}

/// Het spectrogram van een take: per venster `ROWS` waarden (u8, zie `DB_FLOOR`), laag naar hoog.
pub struct Spectro {
    pub frames: usize,
    pub sr: u32,
    pub rows: Vec<u8>,
}

/// De onderkant van rij `r` in Hz (rij `ROWS` is de bovenkant van het spectrum).
pub fn row_hz(r: f64, sr: u32) -> f64 {
    let top = sr as f64 / 2.0;
    FMIN * (top / FMIN).powf(r / ROWS as f64)
}

/// Van welke bins rij `r` het hoogste neemt (minstens één: de bin van het midden).
fn row_bins(sr: u32) -> Vec<(usize, usize)> {
    let bin_hz = sr as f64 / N as f64;
    (0..ROWS)
        .map(|r| {
            let lo = row_hz(r as f64, sr) / bin_hz;
            let hi = row_hz(r as f64 + 1.0, sr) / bin_hz;
            let a = lo.ceil() as usize;
            let b = (hi.floor() as usize).min(N / 2);
            if a <= b {
                (a, b + 1)
            } else {
                let c = (row_hz(r as f64 + 0.5, sr) / bin_hz).round().min((N / 2) as f64) as usize;
                (c, c + 1)
            }
        })
        .collect()
}

/// Het spectrogram uitrekenen (gemiddeld vermogen over de kanalen, hoogstens twee).
pub fn analyze(chans: &[Vec<f32>], sr: u32) -> Spectro {
    let len = chans.first().map(|c| c.len()).unwrap_or(0);
    let frames = if len == 0 { 0 } else { len / HOP + 1 };
    let win = hann();
    let map = row_bins(sr);
    let mut planner = RealFftPlanner::<f64>::new();
    let fwd = planner.plan_fft_forward(N);
    let mut buf = fwd.make_input_vec();
    let mut spec = fwd.make_output_vec();
    let mut power = vec![0f64; N / 2 + 1];
    let mut rows = vec![0u8; frames * ROWS];
    // Een sinus van 0 dBFS geeft in zijn bin |X| = N/4 (Hann): daarop schalen.
    let full = (N as f64 / 4.0).powi(2);
    let nch = chans.len().clamp(1, 2);
    for k in 0..frames {
        power.iter_mut().for_each(|p| *p = 0.0);
        let start = (k * HOP) as i64 - (N / 2) as i64;
        for ch in chans.iter().take(2) {
            for (i, v) in buf.iter_mut().enumerate() {
                let at = start + i as i64;
                *v = if at >= 0 && (at as usize) < len { ch[at as usize] as f64 * win[i] } else { 0.0 };
            }
            fwd.process(&mut buf, &mut spec).expect("fft");
            for (p, s) in power.iter_mut().zip(&spec) {
                *p += s.norm_sqr() / nch as f64;
            }
        }
        for (r, &(a, b)) in map.iter().enumerate() {
            let p = power[a..b].iter().fold(0f64, |m, v| m.max(*v));
            rows[k * ROWS + r] = to_u8(10.0 * (p / full).max(1e-30).log10());
        }
    }
    Spectro { frames, sr, rows }
}

fn to_u8(db: f64) -> u8 {
    (((db - DB_FLOOR) / -DB_FLOOR).clamp(0.0, 1.0) * 255.0).round() as u8
}

/// Voor het scherm: monster `from` tot `to` van de take in `cols` kolommen, per kolom het hoogste van de vensters
/// waarvan het midden erin valt (anders het dichtstbijzijnde venster).
pub fn columns(s: &Spectro, from: i64, to: i64, cols: usize) -> Vec<u8> {
    let cols = cols.clamp(1, 8192);
    let mut out = vec![0u8; cols * ROWS];
    if s.frames == 0 || to <= from {
        return out;
    }
    let span = (to - from) as f64;
    for c in 0..cols {
        let a = from as f64 + span * c as f64 / cols as f64;
        let b = from as f64 + span * (c + 1) as f64 / cols as f64;
        let mut k0 = (a / HOP as f64).ceil() as i64;
        let mut k1 = (b / HOP as f64).ceil() as i64;
        if k1 <= k0 {
            k0 = ((a + b) / 2.0 / HOP as f64).round() as i64;
            k1 = k0 + 1;
        }
        let k0 = k0.max(0) as usize;
        let k1 = (k1.max(0) as usize).min(s.frames);
        let dst = &mut out[c * ROWS..(c + 1) * ROWS];
        for k in k0..k1 {
            for (d, v) in dst.iter_mut().zip(&s.rows[k * ROWS..(k + 1) * ROWS]) {
                *d = (*d).max(*v);
            }
        }
    }
    out
}

fn dir_slot() -> &'static Mutex<Option<PathBuf>> {
    static D: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
    D.get_or_init(|| Mutex::new(std::env::var_os("OHMYDAW_SPECTRUM_DIR").map(PathBuf::from)))
}

/// Waar spectrogrammen van takes zonder eigen bestand komen (de app: zijn cachemap).
pub fn set_cache_dir(dir: PathBuf) {
    let _ = std::fs::create_dir_all(&dir);
    *dir_slot().lock().unwrap() = Some(dir);
}

/// De laatste paar spectrogrammen in het geheugen (zoomen en scrollen vraagt steeds dezelfde).
fn recent() -> &'static Mutex<Vec<(u64, Arc<Spectro>)>> {
    static C: OnceLock<Mutex<Vec<(u64, Arc<Spectro>)>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(vec![]))
}

/// Hoe vaak er echt gerekend is (tests: de tweede keer komt uit het geheugen of van schijf).
pub static RUNS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn key(take: &str, s: &Sample, sr: u32) -> u64 {
    let mut h = DefaultHasher::new();
    take.hash(&mut h);
    s.frames().hash(&mut h);
    s.channel_count().hash(&mut h);
    sr.hash(&mut h);
    VERSION.hash(&mut h);
    h.finish()
}

fn files_for(take: &str, s: &Sample, sr: u32) -> Vec<PathBuf> {
    let mut out = vec![];
    if let Some(d) = &s.disk {
        let mut p = d.path().as_os_str().to_owned();
        p.push(".spec");
        out.push(PathBuf::from(p));
    }
    if let Some(dir) = dir_slot().lock().unwrap().clone() {
        out.push(dir.join(format!("{:016x}.spec", key(take, s, sr))));
    }
    out
}

const MAGIC: &[u8; 4] = b"OMDS";

fn write_file(path: &Path, frames_in: u64, s: &Spectro) -> std::io::Result<()> {
    let mut b = Vec::with_capacity(28 + s.rows.len());
    b.extend_from_slice(MAGIC);
    b.extend_from_slice(&VERSION.to_le_bytes());
    b.extend_from_slice(&s.sr.to_le_bytes());
    b.extend_from_slice(&frames_in.to_le_bytes());
    b.extend_from_slice(&(s.frames as u32).to_le_bytes());
    b.extend_from_slice(&(ROWS as u32).to_le_bytes());
    b.extend_from_slice(&s.rows);
    let tmp = path.with_extension("spec.tmp");
    std::fs::File::create(&tmp)?.write_all(&b)?;
    std::fs::rename(tmp, path)
}

fn read_file(path: &Path, frames_in: u64, sr: u32) -> Option<Spectro> {
    let mut b = vec![];
    std::fs::File::open(path).ok()?.read_to_end(&mut b).ok()?;
    if b.len() < 28 || &b[0..4] != MAGIC {
        return None;
    }
    let u32_at = |i: usize| u32::from_le_bytes(b[i..i + 4].try_into().unwrap());
    let u64_at = |i: usize| u64::from_le_bytes(b[i..i + 8].try_into().unwrap());
    if u32_at(4) != VERSION || u32_at(8) != sr || u64_at(12) != frames_in || u32_at(24) as usize != ROWS {
        return None;
    }
    let frames = u32_at(20) as usize;
    if b.len() != 28 + frames * ROWS {
        return None;
    }
    Some(Spectro { frames, sr, rows: b[28..].to_vec() })
}

/// Het spectrogram van take `take`: uit het geheugen, van schijf, of nu uitgerekend (en dan bewaard). Leest de hele
/// take; niet op de audiothread.
pub fn get(take: &str, s: &Sample, sr: u32) -> Arc<Spectro> {
    let k = key(take, s, sr);
    if let Some((_, v)) = recent().lock().unwrap().iter().find(|(x, _)| *x == k) {
        return v.clone();
    }
    let frames_in = s.frames() as u64;
    let files = files_for(take, s, sr);
    let spec = Arc::new(match files.iter().find_map(|p| read_file(p, frames_in, sr)) {
        Some(v) => v,
        None => {
            RUNS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let v = analyze(&crate::edit::read(s, 0, frames_in as i64), sr);
            for p in &files {
                if write_file(p, frames_in, &v).is_ok() {
                    break;
                }
            }
            v
        }
    });
    let mut r = recent().lock().unwrap();
    r.retain(|(x, _)| *x != k);
    r.insert(0, (k, spec.clone()));
    r.truncate(4);
    spec
}

/// Het antwoord van `engine_take_spectrum`: kop (u32 rijen, u32 kolommen, f32 FMIN, f32 bovenkant in Hz, f32
/// DB_FLOOR), dan per kolom `ROWS` bytes van laag naar hoog.
pub fn pack(s: &Spectro, from: i64, to: i64, cols: usize) -> Vec<u8> {
    let data = columns(s, from, to, cols);
    let cols = data.len() / ROWS;
    let mut b = Vec::with_capacity(20 + data.len());
    b.extend_from_slice(&(ROWS as u32).to_le_bytes());
    b.extend_from_slice(&(cols as u32).to_le_bytes());
    b.extend_from_slice(&(FMIN as f32).to_le_bytes());
    b.extend_from_slice(&((s.sr as f64 / 2.0) as f32).to_le_bytes());
    b.extend_from_slice(&(DB_FLOOR as f32).to_le_bytes());
    b.extend_from_slice(&data);
    b
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: u32 = 48000;

    fn sine(f: f64, amp: f64, from: f64, to: f64, secs: f64) -> Vec<f32> {
        let n = (secs * SR as f64) as usize;
        (0..n)
            .map(|i| {
                let t = i as f64 / SR as f64;
                // Met 5 ms in en uit, anders spat het begin over alle frequenties.
                let e = ((t - from).min(to - t) / 0.005).clamp(0.0, 1.0);
                if t >= from && t < to {
                    (amp * e * (2.0 * std::f64::consts::PI * f * t).sin()) as f32
                } else {
                    0.0
                }
            })
            .collect()
    }
    fn mix(a: &[f32], b: &[f32]) -> Vec<f32> {
        a.iter().zip(b).map(|(x, y)| x + y).collect()
    }
    /// Het verschil tussen twee stukken (monster a tot b) in dB ten opzichte van `amp`.
    fn err_db(x: &[f32], y: &[f32], a: usize, b: usize, amp: f64) -> f64 {
        let e = x[a..b].iter().zip(&y[a..b]).map(|(p, q)| ((p - q) as f64).powi(2)).sum::<f64>() / (b - a) as f64;
        10.0 * (e.sqrt() / (amp / 2f64.sqrt())).max(1e-20).log10() * 2.0
    }

    #[test]
    fn niets_gekozen_is_bit_voor_bit_gelijk() {
        let base = mix(&sine(220.0, 0.5, 0.0, 1.0, 1.0), &sine(3000.0, 0.2, 0.2, 0.7, 1.0));
        let mut d = vec![base.clone(), base.clone()];
        apply_spectral(&mut d, SR, &[], SpecMode::Remove, 0.0);
        assert_eq!(d[0], base);
        // Dempen met 0 dB verandert ook niets.
        apply_spectral(&mut d, SR, &[[0.1, 0.5, 100.0, 5000.0]], SpecMode::Attenuate, 0.0);
        assert_eq!(d[1], base);
        // Een vlak waar geen bin in valt (boven Nyquist) ook niet.
        apply_spectral(&mut d, SR, &[[0.1, 0.5, 30000.0, 40000.0]], SpecMode::Remove, 0.0);
        assert_eq!(d[0], base);
    }

    #[test]
    fn een_sinus_in_een_vlak_wegpoetsen_laat_de_rest_staan() {
        let low = sine(200.0, 0.5, 0.0, 1.0, 1.0);
        let beep = sine(1000.0, 0.5, 0.4, 0.6, 1.0);
        let mut d = vec![mix(&low, &beep)];
        let before = d[0].clone();
        apply_spectral(&mut d, SR, &[[0.3, 0.7, 700.0, 1500.0]], SpecMode::Remove, 0.0);
        let at = |s: f64| (s * SR as f64) as usize;
        // De piep is weg: wat overblijft is de 200 Hz.
        let e = err_db(&d[0], &low, at(0.42), at(0.58), 0.5);
        assert!(e < -60.0, "piep nog {e:.1} dB");
        // Ver van het vlak is elk monster gelijk.
        let edge = at(0.3 - FEATHER_T) - N;
        assert_eq!(&d[0][..edge], &before[..edge]);
        let edge2 = at(0.7 + FEATHER_T) + N + HOP;
        assert_eq!(&d[0][edge2..], &before[edge2..]);
        // En de 200 Hz in het vlak is niet aangeraakt.
        let e2 = err_db(&d[0], &low, at(0.2), at(0.8), 0.5);
        assert!(e2 < -50.0, "200 Hz veranderd {e2:.1} dB");
    }

    #[test]
    fn dempen_in_db() {
        let low = sine(200.0, 0.5, 0.0, 1.0, 1.0);
        let beep = sine(1000.0, 0.5, 0.3, 0.7, 1.0);
        let mut d = vec![mix(&low, &beep)];
        apply_spectral(&mut d, SR, &[[0.2, 0.8, 700.0, 1500.0]], SpecMode::Attenuate, -12.0);
        let at = |s: f64| (s * SR as f64) as usize;
        // In het midden is de piep 12 dB zachter: wat overblijft is de piep maal 0,25.
        let quiet: Vec<f32> = beep.iter().map(|v| v * 10f32.powf(-12.0 / 20.0)).collect();
        let e = err_db(&d[0], &mix(&low, &quiet), at(0.4), at(0.6), 0.5);
        assert!(e < -60.0, "{e:.1} dB");
    }

    #[test]
    fn heal_vult_op_uit_de_buren() {
        let tone = sine(1000.0, 0.4, 0.0, 1.0, 1.0);
        let blip = sine(3000.0, 0.4, 0.45, 0.55, 1.0);
        let mut d = vec![mix(&tone, &blip), mix(&tone, &blip)];
        apply_spectral(&mut d, SR, &[[0.4, 0.6, 2500.0, 3600.0]], SpecMode::Heal, 0.0);
        let at = |s: f64| (s * SR as f64) as usize;
        for c in &d {
            let e = err_db(c, &tone, at(0.46), at(0.54), 0.4);
            assert!(e < -40.0, "blip nog {e:.1} dB");
        }
        // Heal over een vlak met alleen een doorlopende toon laat hem (bijna) staan.
        let mut t = vec![tone.clone()];
        apply_spectral(&mut t, SR, &[[0.4, 0.6, 700.0, 1500.0]], SpecMode::Heal, 0.0);
        let e = err_db(&t[0], &tone, at(0.42), at(0.58), 0.4);
        assert!(e < -40.0, "toon {e:.1} dB");
    }

    #[test]
    fn spectrogram_zet_een_toon_in_zijn_rij() {
        let s = analyze(&[sine(1000.0, 1.0, 0.0, 1.0, 1.0)], SR);
        assert_eq!(s.frames, SR as usize / HOP + 1);
        let k = s.frames / 2;
        let col = &s.rows[k * ROWS..(k + 1) * ROWS];
        let (best, &v) = col.iter().enumerate().max_by_key(|(_, v)| **v).unwrap();
        // Rij van 1000 Hz: ROWS * log(1000/20) / log(24000/20).
        let want = (ROWS as f64 * (1000f64 / FMIN).ln() / (24000f64 / FMIN).ln()).floor() as usize;
        assert!((best as i64 - want as i64).abs() <= 1, "rij {best}, verwacht {want}");
        // 0 dBFS staat bovenaan de schaal.
        assert!(v >= 250, "{v}");
        // Ver ervan af is het stil.
        assert!(col[10] < 40, "{}", col[10]);
        // Kolommen: hoogste per kolom; ingezoomd het dichtstbijzijnde venster.
        let c = columns(&s, 0, SR as i64, 10);
        assert_eq!(c.len(), 10 * ROWS);
        assert_eq!(c[5 * ROWS + best], v);
        let z = columns(&s, 24000, 24010, 4);
        assert_eq!(z[best], v);
        let p = pack(&s, 0, SR as i64, 10);
        assert_eq!(p.len(), 20 + 10 * ROWS);
        assert_eq!(u32::from_le_bytes(p[0..4].try_into().unwrap()), ROWS as u32);
    }

    #[test]
    fn edit_op_uit_json() {
        let op: crate::edit::EditOp = serde_json::from_str(r#"{"type":"spectral","areas":[[0.1,0.2,100,2000]],"mode":"heal","db":-6}"#).unwrap();
        assert_eq!(op, crate::edit::EditOp::Spectral { areas: vec![[0.1, 0.2, 100.0, 2000.0]], mode: SpecMode::Heal, db: -6.0 });
    }

    #[test]
    fn spectrogram_op_schijf_en_in_het_geheugen() {
        let dir = std::env::temp_dir().join(format!("omd-spec-{}", std::process::id()));
        set_cache_dir(dir.clone());
        let sample = Sample::mem(vec![sine(440.0, 0.5, 0.0, 0.5, 0.5)]);
        let before = RUNS.load(std::sync::atomic::Ordering::Relaxed);
        let a = get("spec-test", &sample, SR);
        let b = get("spec-test", &sample, SR);
        assert!(Arc::ptr_eq(&a, &b));
        assert_eq!(RUNS.load(std::sync::atomic::Ordering::Relaxed), before + 1);
        // Van schijf: zelfde inhoud.
        recent().lock().unwrap().clear();
        let c = get("spec-test", &sample, SR);
        assert_eq!(c.rows, a.rows);
        assert_eq!(RUNS.load(std::sync::atomic::Ordering::Relaxed), before + 1);
        let _ = std::fs::remove_dir_all(dir);
    }
}
