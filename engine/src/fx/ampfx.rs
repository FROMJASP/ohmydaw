//! Gitaarversterker (docs/amp.md): drie eigen karakters (Clean, Crunch, High Gain), gain, toonstack (bass, mid, treble),
//! presence, master, een uitgerekende kast (vier soorten, geen samples) en mix. Dezelfde rekensom staat in src/lib/ampFx.ts
//! (AudioWorklet voor de mixer en de export), regel voor regel in f64, zodat `verify:parity` (variant `amp`) de motor en
//! de export gelijk houdt. Geen allocatie na `new`.
//!
//! Per kanaal: hoogdoorlaat en voorbuiging, gain, 4x oversampling rond de vervormer (de Kaiser-FIR van satfx.rs), 10 Hz
//! hoogdoorlaat tegen gelijkstroom, bass, mid, treble, presence, kast, niveau en master, dan mix met het droge signaal
//! (`LATENCY` monsters vertraagd, zoals het oversamplen).

use std::f64::consts::PI;

use super::satfx::{kernel, OS, PHASE, TAPS};

/// Vertraging in gewone monsters (zoals de saturatie).
pub const LATENCY: usize = 48;
/// Karakter, gain, bass, mid, treble, presence, master, kast, mix.
pub const PARAMS: usize = 9;
const NF: usize = 12;

/// De parameters op volgorde met hun standaardwaarde (zoals `EFFECTS.amp` en `ampParamSpecs`).
pub static PARAM_LIST: [(&str, f64); PARAMS] = [
    ("model", 1.0),
    ("gain", 5.0),
    ("bass", 5.0),
    ("mid", 5.0),
    ("treble", 5.0),
    ("presence", 5.0),
    ("master", 0.0),
    ("cab", 2.0),
    ("mix", 100.0),
];

/// Per karakter: hoogdoorlaat, voorbuiging (Hz, dB), gain bij knop 0 en het bereik, mid-frequentie, niveau.
const MODEL: [[f64; 7]; 3] = [
    [70.0, 800.0, 0.0, -6.0, 24.0, 600.0, 1.0],
    [90.0, 900.0, 4.0, 6.0, 30.0, 700.0, 0.5],
    [110.0, 700.0, 8.0, 20.0, 34.0, 500.0, 0.32],
];

/// Per kast zes filters: soort (0 hoog, 1 laag, 2 piek), frequentie, dB, Q. Kast 0 is uit.
const CAB: [[[f64; 4]; 6]; 3] = [
    [[0.0, 80.0, 0.0, 0.707], [2.0, 180.0, 1.5, 1.0], [2.0, 1800.0, 3.0, 1.2], [2.0, 3800.0, -3.0, 2.0], [1.0, 5600.0, 0.0, 0.8], [1.0, 7500.0, 0.0, 0.7]],
    [[0.0, 70.0, 0.0, 0.9], [2.0, 120.0, 2.5, 1.2], [2.0, 450.0, -2.5, 1.0], [2.0, 2400.0, 4.0, 1.3], [1.0, 4800.0, 0.0, 0.9], [1.0, 6200.0, 0.0, 0.7]],
    [[0.0, 90.0, 0.0, 1.3], [2.0, 110.0, 4.0, 1.4], [2.0, 400.0, -4.0, 1.0], [2.0, 2200.0, 3.0, 1.0], [1.0, 4200.0, 0.0, 1.0], [1.0, 5200.0, 0.0, 0.7]],
];

/// Half van nul af, zoals `arnd` in de browser.
fn rnd(x: f64) -> f64 {
    if x < 0.0 {
        -(-x + 0.5).floor()
    } else {
        (x + 0.5).floor()
    }
}

/// RBJ-biquad (b0 b1 b2 a1 a2, gedeeld door a0), zoals `ampBiquad`. Soort 0 hoog, 1 laag, 2 piek, 3 laag schap,
/// 4 hoog schap, anders doorlaten.
pub fn biquad(kind: u8, f: f64, db: f64, q: f64, sr: f64) -> [f64; 5] {
    if kind > 4 {
        return [1.0, 0.0, 0.0, 0.0, 0.0];
    }
    let w = (2.0 * PI * f.min(sr * 0.45)) / sr;
    let cs = w.cos();
    let sn = w.sin();
    let al = sn / (2.0 * q);
    let a = 10f64.powf(db / 40.0);
    let (b0, b1, b2, a0, a1, a2);
    if kind == 0 {
        b0 = (1.0 + cs) / 2.0;
        b1 = -(1.0 + cs);
        b2 = (1.0 + cs) / 2.0;
        a0 = 1.0 + al;
        a1 = -2.0 * cs;
        a2 = 1.0 - al;
    } else if kind == 1 {
        b0 = (1.0 - cs) / 2.0;
        b1 = 1.0 - cs;
        b2 = (1.0 - cs) / 2.0;
        a0 = 1.0 + al;
        a1 = -2.0 * cs;
        a2 = 1.0 - al;
    } else if kind == 2 {
        b0 = 1.0 + al * a;
        b1 = -2.0 * cs;
        b2 = 1.0 - al * a;
        a0 = 1.0 + al / a;
        a1 = -2.0 * cs;
        a2 = 1.0 - al / a;
    } else {
        let sa = 2.0 * a.sqrt() * al;
        if kind == 3 {
            b0 = a * (a + 1.0 - (a - 1.0) * cs + sa);
            b1 = 2.0 * a * (a - 1.0 - (a + 1.0) * cs);
            b2 = a * (a + 1.0 - (a - 1.0) * cs - sa);
            a0 = a + 1.0 + (a - 1.0) * cs + sa;
            a1 = -2.0 * (a - 1.0 + (a + 1.0) * cs);
            a2 = a + 1.0 + (a - 1.0) * cs - sa;
        } else {
            b0 = a * (a + 1.0 + (a - 1.0) * cs + sa);
            b1 = -2.0 * a * (a - 1.0 + (a + 1.0) * cs);
            b2 = a * (a + 1.0 + (a - 1.0) * cs - sa);
            a0 = a + 1.0 - (a - 1.0) * cs + sa;
            a1 = 2.0 * (a - 1.0 - (a + 1.0) * cs);
            a2 = a + 1.0 - (a - 1.0) * cs - sa;
        }
    }
    [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
}

/// De vervormer per karakter, zoals `ampShape`.
fn shape(v: f64, md: usize) -> f64 {
    match md {
        0 => (v + 0.1).tanh() - 0.1f64.tanh(),
        1 => (v + 0.3).tanh() - 0.3f64.tanh(),
        _ => {
            let s = (v + 0.35).tanh() - 0.35f64.tanh();
            (2.5 * s).tanh() / 2.5f64.tanh()
        }
    }
}

pub struct Amp {
    sr: f64,
    up: [[f64; PHASE]; OS],
    down: [f64; TAPS],
    /// Filters: 0 hoogdoorlaat, 1 voorbuiging, 2 bass, 3 mid, 4 treble, 5 presence, 6 tot 11 de kast.
    c: [[f64; 5]; NF],
    z: [[[f64; 2]; NF]; 2],
    /// Waarvoor de filters gerekend zijn (NaN = nog niet).
    k: [f64; 6],
    xs: [[f64; PHASE]; 2],
    zs: [[f64; TAPS]; 2],
    dry: [[f64; LATENCY]; 2],
    xi: usize,
    zi: usize,
    di: usize,
    dc: [f64; 4],
}

impl Amp {
    pub fn new(sample_rate: u32) -> Amp {
        let h = kernel();
        let mut up = [[0.0; PHASE]; OS];
        for (k, g) in up.iter_mut().enumerate() {
            let mut sum = 0.0;
            for (q, gq) in g.iter_mut().enumerate() {
                let i = k + OS * q;
                *gq = if i < TAPS { h[i] } else { 0.0 };
                sum += *gq;
            }
            for gq in g.iter_mut() {
                *gq /= sum;
            }
        }
        let mut sum = 0.0;
        for v in h.iter() {
            sum += v;
        }
        let mut down = [0.0; TAPS];
        for (d, v) in down.iter_mut().zip(h.iter()) {
            *d = v / sum;
        }
        Amp {
            sr: (sample_rate as f64).max(1.0),
            up,
            down,
            c: [[0.0; 5]; NF],
            z: [[[0.0; 2]; NF]; 2],
            k: [f64::NAN; 6],
            xs: [[0.0; PHASE]; 2],
            zs: [[0.0; TAPS]; 2],
            dry: [[0.0; LATENCY]; 2],
            xi: 0,
            zi: 0,
            di: 0,
            dc: [0.0; 4],
        }
    }

    pub fn reset(&mut self) {
        self.z = [[[0.0; 2]; NF]; 2];
        self.xs = [[0.0; PHASE]; 2];
        self.zs = [[0.0; TAPS]; 2];
        self.dry = [[0.0; LATENCY]; 2];
        self.xi = 0;
        self.zi = 0;
        self.di = 0;
        self.dc = [0.0; 4];
    }

    /// Eén filter op kanaal `ch` (getransponeerde directe vorm II), zoals `f` in de browser.
    fn f(&mut self, ch: usize, i: usize, x: f64) -> f64 {
        let c = &self.c[i];
        let z = &mut self.z[ch][i];
        let y = c[0] * x + z[0];
        z[0] = c[1] * x - c[3] * y + z[1];
        z[1] = c[2] * x - c[4] * y;
        y
    }

    fn coefs(&mut self, md: usize, bass: f64, mid: f64, treble: f64, pres: f64, cab: usize) {
        let sr = self.sr;
        let m = &MODEL[md];
        let mdf = md as f64;
        let cabf = cab as f64;
        if self.k[0] != mdf {
            self.c[0] = biquad(0, m[0], 0.0, 0.707, sr);
            self.c[1] = biquad(if m[2] == 0.0 { 5 } else { 2 }, m[1], m[2], 0.8, sr);
        }
        if self.k[1] != bass {
            self.c[2] = biquad(3, 100.0, (bass - 5.0) * 2.4, 0.707, sr);
        }
        if self.k[0] != mdf || self.k[2] != mid {
            self.c[3] = biquad(2, m[5], (mid - 5.0) * 2.4, 0.7, sr);
        }
        if self.k[3] != treble {
            self.c[4] = biquad(4, 3000.0, (treble - 5.0) * 2.4, 0.707, sr);
        }
        if self.k[4] != pres {
            self.c[5] = biquad(2, 4500.0, (pres - 5.0) * 1.6, 0.6, sr);
        }
        if self.k[5] != cabf {
            for j in 0..6 {
                self.c[6 + j] = if cab > 0 {
                    let f = &CAB[cab - 1][j];
                    biquad(f[0] as u8, f[1], f[2], f[3], sr)
                } else {
                    biquad(5, 0.0, 0.0, 1.0, sr)
                };
            }
        }
        self.k = [mdf, bass, mid, treble, pres, cabf];
    }

    #[allow(clippy::too_many_arguments)]
    fn ch(&mut self, c: usize, x: f64, md: usize, g: f64, cab: usize, out: f64, m: f64) -> f64 {
        let pre = self.f(c, 0, x);
        self.xs[c][self.xi] = self.f(c, 1, pre) * g;
        let mut zi = self.zi;
        for k in 0..OS {
            let mut acc = 0.0;
            for q in 0..PHASE {
                acc += self.up[k][q] * self.xs[c][(self.xi + PHASE - q) % PHASE];
            }
            self.zs[c][zi] = shape(acc, md);
            zi = (zi + 1) % TAPS;
        }
        let newest = (zi + TAPS - OS) % TAPS;
        let mut y = 0.0;
        for i in 0..TAPS {
            y += self.down[i] * self.zs[c][(newest + TAPS - i) % TAPS];
        }
        let r = 1.0 - (2.0 * PI * 10.0) / self.sr;
        let v = y - self.dc[2 * c] + r * self.dc[2 * c + 1];
        self.dc[2 * c] = y;
        self.dc[2 * c + 1] = v;
        y = v;
        for i in 2..6 {
            y = self.f(c, i, y);
        }
        if cab > 0 {
            for i in 6..NF {
                y = self.f(c, i, y);
            }
        }
        let d = self.dry[c][self.di];
        self.dry[c][self.di] = x;
        d * (1.0 - m) + y * MODEL[md][6] * out * m
    }

    /// `p`: karakter, gain, bass, mid, treble, presence, master, kast, mix (zoals `PARAM_LIST`).
    pub fn tick(&mut self, l: f64, r: f64, p: &[f64; PARAMS]) -> (f64, f64) {
        let md = rnd(p[0]).max(0.0).min(2.0) as usize;
        let cab = rnd(p[7]).max(0.0).min(3.0) as usize;
        let kn = |v: f64| v.max(0.0).min(10.0);
        self.coefs(md, kn(p[2]), kn(p[3]), kn(p[4]), kn(p[5]), cab);
        let m = &MODEL[md];
        let g = 10f64.powf((m[3] + (kn(p[1]) / 10.0) * m[4]) / 20.0);
        let out = 10f64.powf(p[6] / 20.0);
        let mix = (p[8] / 100.0).max(0.0).min(1.0);
        let a = self.ch(0, l, md, g, cab, out, mix);
        let b = self.ch(1, r, md, g, cab, out, mix);
        self.xi = (self.xi + 1) % PHASE;
        self.zi = (self.zi + OS) % TAPS;
        self.di = (self.di + 1) % LATENCY;
        (a, b)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn params(model: f64, gain: f64, cab: f64, mix: f64) -> [f64; PARAMS] {
        [model, gain, 5.0, 5.0, 5.0, 5.0, 0.0, cab, mix]
    }

    #[test]
    fn droog_is_de_ingang_vertraagd() {
        let mut fx = Amp::new(48000);
        let p = params(2.0, 10.0, 3.0, 0.0);
        let out: Vec<f64> = (0..60).map(|i| fx.tick(if i == 0 { 1.0 } else { 0.0 }, 0.0, &p).0).collect();
        assert_eq!(out[LATENCY], 1.0);
        assert!(out.iter().enumerate().all(|(i, v)| i == LATENCY || *v == 0.0));
    }

    #[test]
    fn vlakke_toonstack_is_doorlaten() {
        // Knop 5 is 0 dB: elk schap- en piekfilter is dan precies doorlaten (b = a).
        for kind in [2u8, 3, 4] {
            let c = biquad(kind, 1000.0, 0.0, 0.7, 48000.0);
            let w = 2.0 * PI * 1000.0 / 48000.0;
            // Op 1 kHz: |H| = 1.
            let (re_n, im_n) = (c[0] + c[1] * w.cos() + c[2] * (2.0 * w).cos(), -(c[1] * w.sin() + c[2] * (2.0 * w).sin()));
            let (re_d, im_d) = (1.0 + c[3] * w.cos() + c[4] * (2.0 * w).cos(), -(c[3] * w.sin() + c[4] * (2.0 * w).sin()));
            let mag = ((re_n * re_n + im_n * im_n) / (re_d * re_d + im_d * im_d)).sqrt();
            assert!((mag - 1.0).abs() < 1e-12, "{kind} {mag}");
        }
    }

    #[test]
    fn begrensd_en_zonder_gelijkstroom() {
        // High gain op vol met een harde sinus: nooit boven het niveau van het karakter, en na een seconde geen
        // gelijkstroom (gemiddelde over hele perioden).
        let mut fx = Amp::new(48000);
        let p = params(2.0, 10.0, 0.0, 100.0);
        let mut top: f64 = 0.0;
        let mut sum = 0.0;
        for i in 0..96000 {
            let x = (2.0 * PI * 100.0 * i as f64 / 48000.0).sin();
            let y = fx.tick(x, x, &p).0;
            if i >= 48000 {
                top = top.max(y.abs());
                sum += y;
            }
        }
        assert!(top < 0.32 * 4.0, "{top}");
        assert!((sum / 48000.0).abs() < 1e-3, "{}", sum / 48000.0);
    }

    #[test]
    fn links_en_rechts_los() {
        let mut fx = Amp::new(44100);
        let p = params(1.0, 6.0, 2.0, 100.0);
        let mut quiet = 0.0f64;
        for i in 0..4000 {
            let x = (i as f64 * 0.05).sin() * 0.5;
            let (_, r) = fx.tick(x, 0.0, &p);
            quiet = quiet.max(r.abs());
        }
        assert_eq!(quiet, 0.0);
    }
}
