//! Multiband-compressor (docs/multiband.md): drie of vier banden met Linkwitz-Riley-wissels van 24 dB per octaaf, per
//! band een compressor (drempel, ratio, attack, release, gain, solo, bypass), dan uitgang en mix. Dezelfde rekensom staat
//! in src/lib/mbFx.ts (AudioWorklet voor de mixer en de export), regel voor regel in f64, zodat `verify:parity` (variant
//! `multiband`) de motor en de export gelijk houdt. Geen allocatie na `new`.
//!
//! Een LR4-laagdoorlaat is twee keer dezelfde Butterworth-biquad (RBJ, Q = 1/wortel 2), de hoogdoorlaat net zo. Laag plus
//! hoog is precies de allpass van de tweede orde met dezelfde Q, dus band 1 krijgt de allpasses van de wissels erboven en
//! band 2 die van wissel 3: de som van de banden is vlak (alleen de fase draait).

use std::f64::consts::PI;

pub const BANDS: usize = 4;
const STRIDE: usize = 7;
const Q: f64 = 0.7071067811865476;
const KNEE: f64 = 6.0;
/// Banden, drie wissels, vier banden van zeven, uitgang en mix.
pub const PARAMS: usize = 4 + BANDS * STRIDE + 2;

/// De parameters op volgorde met hun standaardwaarde (zoals `EFFECTS.multiband` en `mbParamKeys`).
pub static PARAM_LIST: [(&str, f64); PARAMS] = [
    ("bands", 3.0),
    ("x1", 120.0),
    ("x2", 2500.0),
    ("x3", 8000.0),
    ("b1thr", -20.0),
    ("b1ratio", 2.0),
    ("b1att", 30.0),
    ("b1rel", 250.0),
    ("b1gain", 0.0),
    ("b1solo", 0.0),
    ("b1byp", 0.0),
    ("b2thr", -20.0),
    ("b2ratio", 2.0),
    ("b2att", 10.0),
    ("b2rel", 150.0),
    ("b2gain", 0.0),
    ("b2solo", 0.0),
    ("b2byp", 0.0),
    ("b3thr", -20.0),
    ("b3ratio", 2.0),
    ("b3att", 3.0),
    ("b3rel", 80.0),
    ("b3gain", 0.0),
    ("b3solo", 0.0),
    ("b3byp", 0.0),
    ("b4thr", -20.0),
    ("b4ratio", 2.0),
    ("b4att", 1.0),
    ("b4rel", 60.0),
    ("b4gain", 0.0),
    ("b4solo", 0.0),
    ("b4byp", 0.0),
    ("output", 0.0),
    ("mix", 100.0),
];

/// Half van nul af, zoals `mbrnd` in de browser.
fn rnd(x: f64) -> f64 {
    if x < 0.0 {
        -(-x + 0.5).floor()
    } else {
        (x + 0.5).floor()
    }
}

/// Laag, hoog en allpass (elk b0 b1 b2 a1 a2) op dezelfde frequentie, zoals `mbCoefs`.
fn coefs(f: f64, sr: f64, out: &mut [f64]) {
    let w = (2.0 * PI * f) / sr;
    let cw = w.cos();
    let sw = w.sin();
    let alpha = sw / (2.0 * Q);
    let a0 = 1.0 + alpha;
    let a1 = (-2.0 * cw) / a0;
    let a2 = (1.0 - alpha) / a0;
    out[0] = (1.0 - cw) / 2.0 / a0;
    out[1] = (1.0 - cw) / a0;
    out[2] = (1.0 - cw) / 2.0 / a0;
    out[3] = a1;
    out[4] = a2;
    out[5] = (1.0 + cw) / 2.0 / a0;
    out[6] = -(1.0 + cw) / a0;
    out[7] = (1.0 + cw) / 2.0 / a0;
    out[8] = a1;
    out[9] = a2;
    out[10] = (1.0 - alpha) / a0;
    out[11] = (-2.0 * cw) / a0;
    out[12] = (1.0 + alpha) / a0;
    out[13] = a1;
    out[14] = a2;
}

/// Eén biquad (directe vorm 1), zoals `mbBq`.
#[inline]
fn bq(x: f64, c: &[f64; 45], k: usize, s: &mut [f64; 60], o: usize) -> f64 {
    let y = c[k] * x + c[k + 1] * s[o] + c[k + 2] * s[o + 1] - c[k + 3] * s[o + 2] - c[k + 4] * s[o + 3];
    s[o + 1] = s[o];
    s[o] = x;
    s[o + 3] = s[o + 2];
    s[o + 2] = y;
    y
}

pub struct Multiband {
    sr: f64,
    c: [f64; 45],
    cf: [f64; 3],
    s: [[f64; 60]; 2],
    env: [f64; BANDS],
    /// De reductie per band in dB (0 bij bypass), zoals `gr` in de browser.
    pub gr: [f64; BANDS],
    aa: [f64; BANDS],
    ar: [f64; BANDS],
    ta: [f64; BANDS],
    tr: [f64; BANDS],
}

impl Multiband {
    pub fn new(sample_rate: u32) -> Multiband {
        Multiband {
            sr: (sample_rate as f64).max(1.0),
            c: [0.0; 45],
            cf: [f64::NAN; 3],
            s: [[0.0; 60]; 2],
            env: [0.0; BANDS],
            gr: [0.0; BANDS],
            aa: [0.0; BANDS],
            ar: [0.0; BANDS],
            ta: [f64::NAN; BANDS],
            tr: [f64::NAN; BANDS],
        }
    }

    pub fn reset(&mut self) {
        self.s = [[0.0; 60]; 2];
        self.env = [0.0; BANDS];
        self.gr = [0.0; BANDS];
    }

    fn split(&mut self, ch: usize, x: f64, four: bool) -> [f64; BANDS] {
        let k = &self.c;
        let s = &mut self.s[ch];
        let lo1a = bq(x, k, 0, s, 0);
        let lo1 = bq(lo1a, k, 0, s, 4);
        let hi1a = bq(x, k, 5, s, 8);
        let hi1 = bq(hi1a, k, 5, s, 12);
        let lo2a = bq(hi1, k, 15, s, 16);
        let lo2 = bq(lo2a, k, 15, s, 20);
        let hi2a = bq(hi1, k, 20, s, 24);
        let hi2 = bq(hi2a, k, 20, s, 28);
        let lo3a = bq(hi2, k, 30, s, 32);
        let lo3 = bq(lo3a, k, 30, s, 36);
        let hi3a = bq(hi2, k, 35, s, 40);
        let hi3 = bq(hi3a, k, 35, s, 44);
        let b1 = bq(lo1, k, 25, s, 48);
        let b1a = bq(b1, k, 40, s, 52);
        let b2a = bq(lo2, k, 40, s, 56);
        if four {
            [b1a, b2a, lo3, hi3]
        } else {
            [b1, lo2, hi2, 0.0]
        }
    }

    /// `p` zijn de parameters op volgorde (`PARAM_LIST`).
    pub fn tick(&mut self, l: f64, r: f64, p: &[f64; PARAMS]) -> (f64, f64) {
        let n = rnd(p[0]).max(3.0).min(4.0) as usize;
        let four = n == 4;
        for x in 0..3 {
            let f = p[1 + x].max(20.0).min(0.45 * self.sr);
            // NaN != NaN: de eerste keer altijd.
            if f != self.cf[x] {
                self.cf[x] = f;
                coefs(f, self.sr, &mut self.c[15 * x..15 * x + 15]);
            }
        }
        let bl = self.split(0, l, four);
        let br = self.split(1, r, four);
        let mut solo = false;
        for i in 0..n {
            if p[4 + i * STRIDE + 5] >= 0.5 {
                solo = true;
            }
        }
        let (mut dl, mut dr, mut wl, mut wr) = (0.0, 0.0, 0.0, 0.0);
        for i in 0..BANDS {
            let o = 4 + i * STRIDE;
            let thr = p[o];
            let ratio = p[o + 1].max(1.0);
            let att = p[o + 2];
            let rel = p[o + 3];
            let gain = p[o + 4];
            if att != self.ta[i] {
                self.ta[i] = att;
                self.aa[i] = (-1.0 / (att.max(0.01) * 0.001 * self.sr)).exp();
            }
            if rel != self.tr[i] {
                self.tr[i] = rel;
                self.ar[i] = (-1.0 / (rel.max(0.01) * 0.001 * self.sr)).exp();
            }
            let lvl = bl[i].abs().max(br[i].abs());
            let over = 20.0 * lvl.max(1e-9).log10() - thr;
            let slope = 1.0 - 1.0 / ratio;
            let mut t = 0.0;
            if 2.0 * over >= KNEE {
                t = slope * over;
            } else if 2.0 * over > -KNEE {
                t = (slope * (over + KNEE / 2.0) * (over + KNEE / 2.0)) / (2.0 * KNEE);
            }
            let e = self.env[i];
            self.env[i] = if t > e { self.aa[i] * e + (1.0 - self.aa[i]) * t } else { self.ar[i] * e + (1.0 - self.ar[i]) * t };
            if i >= n {
                self.gr[i] = 0.0;
                continue;
            }
            let byp = p[o + 6] >= 0.5;
            self.gr[i] = if byp { 0.0 } else { self.env[i] };
            if solo && p[o + 5] < 0.5 {
                continue;
            }
            let g = if byp { 1.0 } else { 10f64.powf((gain - self.env[i]) / 20.0) };
            dl += bl[i];
            dr += br[i];
            wl += bl[i] * g;
            wr += br[i] * g;
        }
        let out = 10f64.powf(p[4 + BANDS * STRIDE] / 20.0);
        let m = (p[5 + BANDS * STRIDE] / 100.0).max(0.0).min(1.0);
        ((dl * (1.0 - m) + wl * m) * out, (dr * (1.0 - m) + wr * m) * out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn defaults() -> [f64; PARAMS] {
        let mut p = [0.0; PARAMS];
        for (v, (_, d)) in p.iter_mut().zip(PARAM_LIST.iter()) {
            *v = *d;
        }
        p
    }

    /// De som van de banden zonder compressie (drempel 0, ratio 1) heeft overal grootte 1: een sinus komt even hard terug (RMS).
    fn gain_at(f: f64, bands: f64) -> f64 {
        let mut p = defaults();
        p[0] = bands;
        for i in 0..BANDS {
            p[4 + i * STRIDE + 1] = 1.0;
        }
        let mut fx = Multiband::new(48000);
        let n = 48000;
        let (mut e_in, mut e_out) = (0.0f64, 0.0f64);
        for i in 0..n {
            let x = 0.25 * (2.0 * PI * f * i as f64 / 48000.0).sin();
            let (y, _) = fx.tick(x, x, &p);
            if i > n / 2 {
                e_in += x * x;
                e_out += y * y;
            }
        }
        (e_out / e_in).sqrt()
    }

    #[test]
    fn som_van_de_banden_is_vlak() {
        for bands in [3.0, 4.0] {
            for f in [40.0, 120.0, 500.0, 2500.0, 5000.0, 8000.0, 15000.0] {
                let g = gain_at(f, bands);
                assert!((20.0 * g.log10()).abs() < 0.01, "{bands} banden, {f} Hz: {} dB", 20.0 * g.log10());
            }
        }
    }

    #[test]
    fn de_compressor_knijpt_boven_de_drempel() {
        // Een constante van 0,5 (-6,02 dB) op band 1 met drempel -20 en ratio 4: (14,0206) * 0,75 = 10,515 dB eraf.
        let mut p = defaults();
        p[5] = 4.0;
        let mut fx = Multiband::new(48000);
        for _ in 0..48000 {
            fx.tick(0.5, 0.5, &p);
        }
        let want = (20.0 * 0.5f64.log10() + 20.0) * 0.75;
        assert!((fx.gr[0] - want).abs() < 1e-3, "{} tegen {want}", fx.gr[0]);
        // Bypass: geen reductie te zien.
        p[10] = 1.0;
        fx.tick(0.5, 0.5, &p);
        assert_eq!(fx.gr[0], 0.0);
    }

    #[test]
    fn solo_laat_alleen_die_band_horen() {
        // Een sinus van 50 Hz met alleen band 3 solo: bijna stil.
        let mut p = defaults();
        p[4 + 2 * STRIDE + 5] = 1.0;
        let mut fx = Multiband::new(48000);
        let mut peak = 0.0f64;
        for i in 0..48000 {
            let x = 0.5 * (2.0 * PI * 50.0 * i as f64 / 48000.0).sin();
            let (y, _) = fx.tick(x, x, &p);
            if i > 24000 {
                peak = peak.max(y.abs());
            }
        }
        assert!(peak < 0.5 * 10f64.powf(-60.0 / 20.0), "{peak}");
    }
}
