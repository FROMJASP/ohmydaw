//! Meters van een effect naar het scherm (docs/multiband.md): de gain reduction per band van de multiband-compressor.
//! Zoals scope.rs: vaste vakken met atomics, geen slot en geen allocatie. Het scherm zet met `engine_fx_meter` welk effect
//! een vak volgt (een hash van de insert-id); de rekenthread (of een werkthread) schrijft na elk blok de waarden erin.
//! Alleen live afspelen schrijft (een export of freeze rekent dezelfde insert offline en zou het venster laten verspringen).

use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};

/// Zoveel effecten tegelijk (een paar open vensters en kolommen in het rack).
pub const SLOTS: usize = 8;
/// Waarden per effect (vier banden).
pub const VALUES: usize = 4;
/// Geen doel.
pub const OFF: u64 = 0;

struct Slot {
    target: AtomicU64,
    /// Hoe vaak er geschreven werd: het scherm ziet aan een gelijke teller dat er niets klinkt of speelt.
    gen: AtomicU64,
    vals: [AtomicU32; VALUES],
}

#[allow(clippy::declare_interior_mutable_const)]
const SLOT: Slot = Slot { target: AtomicU64::new(OFF), gen: AtomicU64::new(0), vals: [const { AtomicU32::new(0) }; VALUES] };

static METERS: [Slot; SLOTS] = [SLOT; SLOTS];

/// De hash van een insert-id (FNV-1a, 64 bits; nooit `OFF`). Hetzelfde getal rekent het scherm niet: het stuurt de id.
pub fn id_hash(id: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in id.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    if h == OFF {
        1
    } else {
        h
    }
}

/// Zet wat vak `k` volgt. Een ander doel begint op nul.
pub fn set(k: usize, target: u64) {
    let Some(s) = METERS.get(k) else { return };
    if s.target.swap(target, Ordering::AcqRel) != target {
        for v in s.vals.iter() {
            v.store(0, Ordering::Relaxed);
        }
    }
}

/// Of iemand dit effect volgt (anders hoeft de rekenthread niets).
#[inline]
pub fn wants(target: u64) -> bool {
    target != OFF && METERS.iter().any(|s| s.target.load(Ordering::Relaxed) == target)
}

/// Rekenthread: de waarden van effect `target` na een blok.
pub fn feed(target: u64, vals: &[f64]) {
    if target == OFF {
        return;
    }
    for s in METERS.iter() {
        if s.target.load(Ordering::Relaxed) != target {
            continue;
        }
        for (a, v) in s.vals.iter().zip(vals) {
            a.store((*v as f32).to_bits(), Ordering::Relaxed);
        }
        s.gen.fetch_add(1, Ordering::Release);
    }
}

/// Vak `k`: (teller, waarden).
pub fn read(k: usize) -> (u64, [f32; VALUES]) {
    let Some(s) = METERS.get(k) else { return (0, [0.0; VALUES]) };
    let g = s.gen.load(Ordering::Acquire);
    (g, std::array::from_fn(|i| f32::from_bits(s.vals[i].load(Ordering::Relaxed))))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Eén test: de vakken zijn gedeeld over het hele proces.
    #[test]
    fn volgt_alleen_het_gekozen_effect() {
        let a = id_hash("fx-a");
        let b = id_hash("fx-b");
        assert_ne!(a, b);
        assert_ne!(id_hash(""), OFF);
        set(5, a);
        assert!(wants(a));
        assert!(!wants(b));
        assert!(!wants(OFF));
        feed(b, &[9.0, 9.0]);
        let (g0, _) = read(5);
        feed(a, &[1.5, 0.0, 3.25, 0.0]);
        let (g1, v) = read(5);
        assert_eq!(g1, g0 + 1);
        assert_eq!(v, [1.5, 0.0, 3.25, 0.0]);
        // Ander doel: weer nul.
        set(5, b);
        assert_eq!(read(5).1, [0.0; VALUES]);
        set(5, OFF);
        assert!(!wants(b));
    }
}
