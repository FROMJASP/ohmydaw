//! Saturatie en distortie (docs/saturate.md, effectenlijst stap 4): tape (tanh), buis (asymmetrisch, met een
//! hoogdoorlaat van 10 Hz tegen gelijkstroom) en harde clip, met 4x oversampling. Dezelfde rekensom staat in
//! src/lib/satFx.ts (AudioWorklet voor de mixer en de export), regel voor regel in f64, zodat `verify:parity` (variant
//! `sat`) de motor en de export gelijk houdt. Geen allocatie na `new`.
//!
//! Oversampling: een laagdoorlaat met een Kaiser-venster (193 tikken, beta 8, kantelpunt 0,1175 van de hoge samplerate).
//! Omhoog in vier takken die elk op som 1 staan (een constante blijft precies die constante), omlaag met dezelfde kern op
//! som 1, het monster op 4n. Samen precies `LATENCY` monsters vertraging; het droge signaal wacht even lang.

use std::f64::consts::PI;

pub(crate) const OS: usize = 4;
pub(crate) const TAPS: usize = 193;
pub(crate) const PHASE: usize = 49;
/// Vertraging in gewone monsters (twee keer 96 hoge monsters).
pub const LATENCY: usize = 48;
const BETA: f64 = 8.0;
const FC: f64 = 0.1175;

/// Bessel I0 als reeks, altijd 40 termen (zelfde optelling als `satI0` in de browser).
fn i0(x: f64) -> f64 {
    let mut sum = 1.0;
    let mut term = 1.0;
    for k in 1..=40 {
        let f = x / 2.0 / k as f64;
        term *= f * f;
        sum += term;
    }
    sum
}

pub(crate) fn kernel() -> [f64; TAPS] {
    let mut h = [0.0; TAPS];
    let mid = (TAPS - 1) as f64 / 2.0;
    let i0b = i0(BETA);
    for (i, hi) in h.iter_mut().enumerate() {
        let t = i as f64 - mid;
        let sinc = if t == 0.0 { 2.0 * FC } else { (2.0 * PI * FC * t).sin() / (PI * t) };
        let u = (2.0 * i as f64) / (TAPS - 1) as f64 - 1.0;
        *hi = sinc * (i0(BETA * (1.0 - u * u).max(0.0).sqrt()) / i0b);
    }
    h
}

/// Half van nul af, zoals `srnd` in de browser.
fn rnd(x: f64) -> f64 {
    if x < 0.0 {
        -(-x + 0.5).floor()
    } else {
        (x + 0.5).floor()
    }
}

pub struct Saturate {
    sr: f64,
    up: [[f64; PHASE]; OS],
    down: [f64; TAPS],
    xs: [[f64; PHASE]; 2],
    zs: [[f64; TAPS]; 2],
    dry: [[f64; LATENCY]; 2],
    xi: usize,
    zi: usize,
    di: usize,
    dc: [f64; 4],
    lp: [f64; 2],
}

impl Saturate {
    pub fn new(sample_rate: u32) -> Saturate {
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
        Saturate {
            sr: (sample_rate as f64).max(1.0),
            up,
            down,
            xs: [[0.0; PHASE]; 2],
            zs: [[0.0; TAPS]; 2],
            dry: [[0.0; LATENCY]; 2],
            xi: 0,
            zi: 0,
            di: 0,
            dc: [0.0; 4],
            lp: [0.0; 2],
        }
    }

    pub fn reset(&mut self) {
        self.xs = [[0.0; PHASE]; 2];
        self.zs = [[0.0; TAPS]; 2];
        self.dry = [[0.0; LATENCY]; 2];
        self.xi = 0;
        self.zi = 0;
        self.di = 0;
        self.dc = [0.0; 4];
        self.lp = [0.0; 2];
    }

    fn shape(v: f64, mode: u8) -> f64 {
        match mode {
            2 => v.max(-1.0).min(1.0),
            1 => (v + 0.25).tanh() - 0.25f64.tanh(),
            _ => v.tanh(),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn ch(&mut self, c: usize, x: f64, mode: u8, g: f64, tone: f64, out: f64, m: f64) -> f64 {
        self.xs[c][self.xi] = x;
        let mut zi = self.zi;
        for k in 0..OS {
            let mut acc = 0.0;
            for q in 0..PHASE {
                acc += self.up[k][q] * self.xs[c][(self.xi + PHASE - q) % PHASE];
            }
            self.zs[c][zi] = Self::shape(acc * g, mode);
            zi = (zi + 1) % TAPS;
        }
        let newest = (zi + TAPS - OS) % TAPS;
        let mut y = 0.0;
        for i in 0..TAPS {
            y += self.down[i] * self.zs[c][(newest + TAPS - i) % TAPS];
        }
        if mode == 1 {
            let r = 1.0 - (2.0 * PI * 10.0) / self.sr;
            let v = y - self.dc[2 * c] + r * self.dc[2 * c + 1];
            self.dc[2 * c] = y;
            self.dc[2 * c + 1] = v;
            y = v;
        }
        if tone < 20000.0 {
            let a = ((-2.0 * PI * tone) / self.sr).exp();
            self.lp[c] = (1.0 - a) * y + a * self.lp[c];
            y = self.lp[c];
        }
        let d = self.dry[c][self.di];
        self.dry[c][self.di] = x;
        d * (1.0 - m) + y * out * m
    }

    #[allow(clippy::too_many_arguments)]
    pub fn tick(&mut self, l: f64, r: f64, mode: f64, drive: f64, tone: f64, output: f64, mix: f64) -> (f64, f64) {
        let md = rnd(mode).max(0.0).min(2.0) as u8;
        let g = 10f64.powf(drive / 20.0);
        let out = 10f64.powf(output / 20.0);
        let m = (mix / 100.0).max(0.0).min(1.0);
        let a = self.ch(0, l, md, g, tone, out, m);
        let b = self.ch(1, r, md, g, tone, out, m);
        self.xi = (self.xi + 1) % PHASE;
        self.zi = (self.zi + OS) % TAPS;
        self.di = (self.di + 1) % LATENCY;
        (a, b)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn last(mode: f64, drive: f64, input: f64, output: f64) -> f64 {
        let mut fx = Saturate::new(48000);
        let mut y = 0.0;
        for _ in 0..400 {
            y = fx.tick(input, input, mode, drive, 20000.0, output, 100.0).0;
        }
        y
    }

    #[test]
    fn constante_door_de_vorm() {
        // Zoals verify-satfx.ts: tanh(0,5), de helft bij -6,02 dB, harde clip op 1 en eronder onveranderd.
        assert!((last(0.0, 0.0, 0.5, 0.0) - 0.46211715726000974).abs() < 1e-12);
        assert!((last(0.0, 0.0, 0.5, -6.020599913279624) - 0.46211715726000974 / 2.0).abs() < 1e-12);
        assert!((last(2.0, 12.0, 0.5, 0.0) - 1.0).abs() < 1e-12);
        assert!((last(2.0, 0.0, 0.2, 0.0) - 0.2).abs() < 1e-12);
    }

    #[test]
    fn vertraging_van_het_droge_en_natte() {
        let mut fx = Saturate::new(48000);
        let dry: Vec<f64> = (0..60).map(|i| fx.tick(if i == 0 { 1.0 } else { 0.0 }, 0.0, 0.0, 0.0, 20000.0, 0.0, 0.0).0).collect();
        assert_eq!(dry[LATENCY], 1.0);
        let mut fx = Saturate::new(48000);
        let wet: Vec<f64> = (0..120).map(|i| fx.tick(if i == 0 { 1e-4 } else { 0.0 }, 0.0, 0.0, 0.0, 20000.0, 0.0, 100.0).0).collect();
        let top = (0..wet.len()).max_by(|&a, &b| wet[a].abs().total_cmp(&wet[b].abs())).unwrap();
        assert_eq!(top, LATENCY);
    }

    #[test]
    fn buis_zonder_gelijkstroom() {
        let mut fx = Saturate::new(48000);
        let mut y = 1.0;
        for _ in 0..96000 {
            y = fx.tick(0.5, 0.5, 1.0, 0.0, 20000.0, 0.0, 100.0).0;
        }
        assert!(y.abs() < 1e-4, "{y}");
    }
}
