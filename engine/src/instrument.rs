//! Een instrument-plug-in van anderen als bron van een spoor: per buffer de noten
//! als events (aan en uit, op het monster) in het gedeelde geheugen van zijn vak,
//! vlak voordat de keten van het spoor naar de host gaat. De plug-in staat als
//! eerste vak in de keten (zie `Arrangement::build_fx`), dus bundels, PDC en
//! exporteren gaan zoals bij effecten.
//!
//! Controllers (CC, pitch bend, aftertouch, program change; docs/pianoroll.md stap 3) gaan
//! mee als `NoteEvent::Ctl`, vóór de noten op hetzelfde monster. Bij een start of sprong
//! krijgt elke controller die het spoor gebruikt eerst de waarde die daar geldt.
//!
//! MPE (docs/pianoroll.md stap 7): een noot kan een eigen MIDI-kanaal hebben (`NoteSpec::ch`) en een
//! controller ook (de soort draagt het kanaal in de bovenste vier bits: `soort | kanaal << 4`). Zo'n
//! event gaat met een voorvoegsel (`pack_chan`) naar de host.
//!
//! Geen allocatie in de audiothread: de noten staan vooraf gesorteerd, de events
//! gaan via een vaste rij op de stack.

use ohmydaw_plugins::shm::{pack_chan, rank, NoteEvent, CTL_BEND, CTL_CC, CTL_POLY, CTL_PROGRAM, MAX_EVENTS};

use crate::fx::{instrument_slot, FxPlan, Rack};
use crate::synth::NoteSpec;

/// De noten van een spoor in monsters: begins en einden elk op volgorde.
pub struct InstPlan {
    /// (begin, einde, toets, velocity, kanaal), op volgorde van begin.
    ons: Vec<(i64, i64, u8, u8, u8)>,
    /// (einde, toets, release velocity, kanaal), op volgorde van einde.
    offs: Vec<(i64, u8, u8, u8)>,
    /// (monster, soort, nummer, waarde), op volgorde van monster.
    ctls: Vec<(i64, u8, u8, u16)>,
    /// Per controller (soort, nummer, beginwaarde): zijn waarden (monster, waarde) op volgorde.
    lanes: Vec<(u8, u8, Option<u16>, Vec<(i64, u16)>)>,
    /// De langste noot, in monsters: zo ver terug zoeken naar noten die nog klinken.
    span: i64,
    /// Zo ver voor het begin van een noot telt druk op zijn toets nog voor die noot (5 ms, zoals de sampler).
    early: i64,
}

impl InstPlan {
    /// `ccs`: (seconde, soort, nummer, waarde) zoals `ccInSeconds` in src/lib/midiCc.ts ze geeft
    /// (soort 0 CC, 1 pitch bend 0..16383, 2 aftertouch, 3 program change, 4 aftertouch per toets met de toets als
    /// nummer; plus kanaal × 16).
    pub fn new(notes: &[NoteSpec], ccs: &[(f64, u8, u8, u16)], sample_rate: u32) -> InstPlan {
        let sr = sample_rate as f64;
        let mut ons: Vec<(i64, i64, u8, u8, u8)> = notes
            .iter()
            .filter(|n| n.length > 0.0 && n.start.is_finite())
            .map(|n| {
                let a = (n.start * sr).round() as i64;
                let b = ((n.start + n.length) * sr).round() as i64;
                (a, b.max(a + 1), n.pitch.clamp(0.0, 127.0) as u8, n.vel.clamp(1.0, 127.0) as u8, n.ch & 15)
            })
            .collect();
        let rels: Vec<(i64, u8, u8, u8)> = notes
            .iter()
            .filter(|n| n.length > 0.0 && n.start.is_finite())
            .map(|n| {
                let a = (n.start * sr).round() as i64;
                let b = ((n.start + n.length) * sr).round() as i64;
                (b.max(a + 1), n.pitch.clamp(0.0, 127.0) as u8, n.rel.clamp(0.0, 127.0) as u8, n.ch & 15)
            })
            .collect();
        ons.sort_by_key(|x| (x.0, x.2));
        let mut offs = rels;
        offs.sort_by_key(|x| (x.0, x.1));
        let span = ons.iter().map(|x| x.1 - x.0).max().unwrap_or(0);
        let mut ctls: Vec<(i64, u8, u8, u16)> = ccs
            .iter()
            .filter(|c| c.0.is_finite() && c.1 & 15 <= CTL_POLY)
            .map(|&(t, kind, num, v)| {
                let base = kind & 15;
                ((t * sr).round() as i64, kind, if base == CTL_CC || base == CTL_POLY { num.min(127) } else { 0 }, v.min(if base == CTL_BEND { 16383 } else { 127 }))
            })
            .collect();
        ctls.sort_by_key(|c| c.0);
        let mut lanes: Vec<(u8, u8, Option<u16>, Vec<(i64, u16)>)> = vec![];
        for &(t, kind, num, v) in &ctls {
            match lanes.iter_mut().find(|l| l.0 == kind && l.1 == num) {
                Some(l) => l.3.push((t, v)),
                None => lanes.push((kind, num, default_of(kind, num), vec![(t, v)])),
            }
        }
        InstPlan { ons, offs, ctls, lanes, span, early: (0.005 * sr) as i64 }
    }

    /// De events van de buffer `from..from + frames` in `out`, op volgorde van monster (uit
    /// vóór aan op hetzelfde monster). Begint het afspelen hier (`from == entry`: start,
    /// sprong of lusronde), dan eerst alles uit en daarna de noten die op dit moment klinken.
    pub fn events(&self, from: i64, entry: i64, frames: usize, out: &mut [u32]) -> usize {
        let end = from + frames as i64;
        let mut n = 0;
        // Een event op kanaal `ch` > 0 krijgt een voorvoegsel; past het paar niet meer, dan geen van beide.
        let mut push = |e: NoteEvent, ch: u8, n: &mut usize| {
            let v = e.pack();
            if ch > 0 {
                if *n + 2 > out.len() {
                    return;
                }
                out[*n] = pack_chan(e.frame(), ch, rank(v).1);
                *n += 1;
            }
            if *n < out.len() {
                out[*n] = v;
                *n += 1;
            }
        };
        if from == entry {
            push(NoteEvent::AllOff { frame: 0 }, 0, &mut n);
            // Elke controller op de waarde die hier geldt (de laatste ervoor, anders zijn beginwaarde); de druk per toets
            // hieronder bij zijn noot.
            for (kind, num, dflt, pts) in self.lanes.iter().filter(|l| l.0 & 15 != CTL_POLY) {
                let i = pts.partition_point(|p| p.0 < from);
                let v = if i > 0 { Some(pts[i - 1].1) } else { *dflt };
                if let Some(v) = v {
                    push(ctl(0, *kind, *num, v), *kind >> 4, &mut n);
                }
            }
            let first = self.ons.partition_point(|x| x.0 < from - self.span);
            for &(a, b, key, vel, ch) in &self.ons[first..] {
                if a >= from {
                    break;
                }
                if b > from {
                    push(NoteEvent::On { frame: 0, key, vel }, ch, &mut n);
                    // Met de druk die deze noot hier had (de laatste op zijn toets sinds zijn begin).
                    if let Some((kind, _, _, pts)) = self.lanes.iter().find(|l| l.0 & 15 == CTL_POLY && l.0 >> 4 == ch && l.1 == key) {
                        let i = pts.partition_point(|p| p.0 < from);
                        if i > 0 && pts[i - 1].0 >= a - self.early {
                            push(ctl(0, *kind, key, pts[i - 1].1), ch, &mut n);
                        }
                    }
                }
            }
        }
        // Einden in deze buffer (een noot die precies op `from` eindigt ook, behalve na alles uit).
        let lo = self.offs.partition_point(|x| x.0 < from);
        for &(b, key, vel, ch) in &self.offs[lo..] {
            if b >= end {
                break;
            }
            if b == from && from == entry {
                continue;
            }
            push(NoteEvent::Off { frame: (b - from) as u32, key, vel }, ch, &mut n);
        }
        let lo = self.ctls.partition_point(|x| x.0 < from);
        for &(t, kind, num, v) in &self.ctls[lo..] {
            if t >= end {
                break;
            }
            push(ctl((t - from) as u32, kind, num, v), kind >> 4, &mut n);
        }
        let lo = self.ons.partition_point(|x| x.0 < from);
        for &(a, _, key, vel, ch) in &self.ons[lo..] {
            if a >= end {
                break;
            }
            push(NoteEvent::On { frame: (a - from) as u32, key, vel }, ch, &mut n);
        }
        // Op volgorde van monster, uit vóór aan (insertion sort: kort, geen allocatie, stabiel: een
        // voorvoegsel heeft de rang van zijn event en blijft er dus vlak voor staan).
        for i in 1..n {
            let mut j = i;
            while j > 0 && rank(out[j - 1]) > rank(out[j]) {
                out.swap(j - 1, j);
                j -= 1;
            }
        }
        n
    }

    /// De events van deze buffer naar het vak van het instrument (het eerste in de keten),
    /// met de live noten van een keyboard voor spoor `track` erachter (op monster 0, zie midiin.rs).
    #[allow(clippy::too_many_arguments)]
    pub fn send(&self, chain: &[FxPlan], rack: &Rack, from: u64, entry: u64, frames: usize, live: &[(u16, u32)], track: usize) {
        let Some((bridge, slot)) = instrument_slot(chain, rack) else { return };
        let mut buf = [0u32; MAX_EVENTS];
        let mut n = self.events(from as i64, entry as i64, frames, &mut buf);
        for &(t, e) in live {
            if t as usize == track && n < buf.len() {
                buf[n] = e;
                n += 1;
            }
        }
        bridge.set_events(slot, &buf[..n]);
    }
}

/// Waar een controller staat als het spoor er (nog) niets voor zegt, zoals `laneDefault` in midiCc.ts.
/// Program change heeft er geen: dan blijft de klank die in de plug-in gekozen is. Aftertouch per toets ook niet: die
/// hoort bij een noot, en een noot die bij een sprong opnieuw begint krijgt zijn druk bij het volgende punt.
pub(crate) fn default_of(kind: u8, num: u8) -> Option<u16> {
    match (kind & 15, num) {
        (CTL_PROGRAM, _) | (CTL_POLY, _) => None,
        (CTL_BEND, _) => Some(8192),
        (CTL_CC, 7) => Some(100),
        (CTL_CC, 10) => Some(64),
        (CTL_CC, 11) => Some(127),
        _ => Some(0),
    }
}

/// Een controller als event; pitch bend in twee helften van 7 bits.
fn ctl(frame: u32, kind: u8, num: u8, v: u16) -> NoteEvent {
    let kind = kind & 15;
    match kind {
        CTL_CC => NoteEvent::Ctl { frame, kind, a: num, b: (v & 127) as u8 },
        CTL_BEND => NoteEvent::Ctl { frame, kind, a: (v & 127) as u8, b: (v >> 7 & 127) as u8 },
        CTL_POLY => NoteEvent::Ctl { frame, kind, a: num, b: (v & 127) as u8 },
        _ => NoteEvent::Ctl { frame, kind, a: (v & 127) as u8, b: 0 },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan() -> InstPlan {
        let notes = [
            NoteSpec { start: 0.0, length: 1.0, pitch: 60.0, vel: 100.0, rel: 0.0, ch: 0 },
            NoteSpec { start: 0.5, length: 1.0, pitch: 64.0, vel: 80.0, rel: 0.0, ch: 0 },
            NoteSpec { start: 1.0, length: 0.25, pitch: 60.0, vel: 90.0, rel: 0.0, ch: 0 },
        ];
        InstPlan::new(&notes, &[], 100)
    }
    fn evs(p: &InstPlan, from: i64, entry: i64, frames: usize) -> Vec<NoteEvent> {
        let mut out = [0u32; 64];
        let n = p.events(from, entry, frames, &mut out);
        out[..n].iter().map(|v| NoteEvent::unpack(*v)).collect()
    }

    #[test]
    fn noten_op_het_monster() {
        let p = plan();
        // Van het begin: alles uit, dan C aan op 0.
        assert_eq!(evs(&p, 0, 0, 10), vec![NoteEvent::AllOff { frame: 0 }, NoteEvent::On { frame: 0, key: 60, vel: 100 }]);
        assert_eq!(evs(&p, 40, 0, 20), vec![NoteEvent::On { frame: 10, key: 64, vel: 80 }]);
        // Op 100 houdt C op en begint dezelfde C opnieuw: eerst uit, dan aan.
        assert_eq!(evs(&p, 95, 0, 10), vec![NoteEvent::Off { frame: 5, key: 60, vel: 0 }, NoteEvent::On { frame: 5, key: 60, vel: 90 }]);
        assert_eq!(evs(&p, 120, 0, 10), vec![NoteEvent::Off { frame: 5, key: 60, vel: 0 }]);
        assert_eq!(evs(&p, 145, 0, 10), vec![NoteEvent::Off { frame: 5, key: 64, vel: 0 }]);
    }

    #[test]
    fn midden_in_beginnen_speelt_wat_klinkt() {
        let p = plan();
        // Springen naar 70: alles uit, C en E klinken op dat moment.
        assert_eq!(
            evs(&p, 70, 70, 10),
            vec![NoteEvent::AllOff { frame: 0 }, NoteEvent::On { frame: 0, key: 60, vel: 100 }, NoteEvent::On { frame: 0, key: 64, vel: 80 }]
        );
    }

    #[test]
    fn in_stukjes_zijn_alle_events_er_een_keer() {
        let p = plan();
        let mut all = vec![];
        let mut from = 0;
        while from < 200 {
            for e in evs(&p, from, 0, 7) {
                if !matches!(e, NoteEvent::AllOff { .. }) {
                    all.push(e);
                }
            }
            from += 7;
        }
        assert_eq!(all.iter().filter(|e| matches!(e, NoteEvent::On { .. })).count(), 3);
        assert_eq!(all.iter().filter(|e| matches!(e, NoteEvent::Off { .. })).count(), 3);
    }

    #[test]
    fn controllers_en_release_velocity() {
        use ohmydaw_plugins::shm::CTL_PRESSURE;
        let notes = [NoteSpec { start: 0.5, length: 0.5, pitch: 60.0, vel: 100.0, rel: 40.0, ch: 0 }];
        // Sustain aan op 0,2 s, uit op 1,2; bend omhoog op 0,5; program 5 op 0,1; aftertouch 30 op 0,5.
        let ccs = [(0.2, 0, 64, 127), (1.2, 0, 64, 0), (0.5, 1, 0, 12000), (0.1, 3, 0, 5), (0.5, 2, 0, 30)];
        let p = InstPlan::new(&notes, &ccs, 100);
        assert_eq!(evs(&p, 10, 0, 5), vec![NoteEvent::Ctl { frame: 0, kind: CTL_PROGRAM, a: 5, b: 0 }]);
        // Op hetzelfde monster eerst de controllers, dan de noot.
        assert_eq!(
            evs(&p, 48, 0, 5),
            vec![
                NoteEvent::Ctl { frame: 2, kind: CTL_BEND, a: (12000 & 127) as u8, b: (12000 >> 7) as u8 },
                NoteEvent::Ctl { frame: 2, kind: CTL_PRESSURE, a: 30, b: 0 },
                NoteEvent::On { frame: 2, key: 60, vel: 100 },
            ]
        );
        assert_eq!(evs(&p, 98, 0, 5), vec![NoteEvent::Off { frame: 2, key: 60, vel: 40 }]);
        // Springen naar 0,3 s: alles uit, dan program 5, sustain aan, bend in het midden en aftertouch 0, geen noot.
        assert_eq!(
            evs(&p, 30, 30, 5),
            vec![
                NoteEvent::AllOff { frame: 0 },
                NoteEvent::Ctl { frame: 0, kind: CTL_PROGRAM, a: 5, b: 0 },
                NoteEvent::Ctl { frame: 0, kind: CTL_CC, a: 64, b: 127 },
                NoteEvent::Ctl { frame: 0, kind: CTL_BEND, a: 0, b: 64 },
                NoteEvent::Ctl { frame: 0, kind: CTL_PRESSURE, a: 0, b: 0 },
            ]
        );
        // Vanaf het begin: program heeft geen beginwaarde.
        assert!(!evs(&p, 0, 0, 5).iter().any(|e| matches!(e, NoteEvent::Ctl { kind: CTL_PROGRAM, .. })));
    }

    #[test]
    fn aftertouch_per_toets_na_de_aanslag_en_niet_bij_een_sprong() {
        // Samplerate 100: noot 60 op 0,1 s, druk 90 op die toets op hetzelfde monster en 50 op 0,2 s.
        let notes = [NoteSpec { start: 0.1, length: 0.3, pitch: 60.0, vel: 100.0, rel: 0.0, ch: 0 }];
        let p = InstPlan::new(&notes, &[(0.1, CTL_POLY, 60, 90), (0.2, CTL_POLY, 60, 50)], 100);
        assert_eq!(evs(&p, 5, 0, 10), vec![NoteEvent::On { frame: 5, key: 60, vel: 100 }, NoteEvent::Ctl { frame: 5, kind: CTL_POLY, a: 60, b: 90 }]);
        assert_eq!(evs(&p, 15, 0, 10), vec![NoteEvent::Ctl { frame: 5, kind: CTL_POLY, a: 60, b: 50 }]);
        // Een sprong midden in de noot: de noot weer aan met de druk van daar.
        assert_eq!(
            evs(&p, 25, 25, 10),
            vec![NoteEvent::AllOff { frame: 0 }, NoteEvent::On { frame: 0, key: 60, vel: 100 }, NoteEvent::Ctl { frame: 0, kind: CTL_POLY, a: 60, b: 50 }]
        );
        // Een druk van een eerdere noot op die toets telt niet.
        let p = InstPlan::new(&[NoteSpec { start: 0.5, length: 0.3, pitch: 60.0, vel: 100.0, rel: 0.0, ch: 0 }], &[(0.2, CTL_POLY, 60, 50)], 100);
        assert_eq!(evs(&p, 60, 60, 10), vec![NoteEvent::AllOff { frame: 0 }, NoteEvent::On { frame: 0, key: 60, vel: 100 }]);
    }

    #[test]
    fn mpe_noot_en_controller_op_hun_kanaal() {
        use ohmydaw_plugins::shm::chan_of;
        // Samplerate 100: een noot op 0,1 s op kanaal 3 met een pitch bend op dat kanaal op hetzelfde monster.
        let notes = [NoteSpec { start: 0.1, length: 0.2, pitch: 60.0, vel: 100.0, rel: 0.0, ch: 3 }];
        let p = InstPlan::new(&notes, &[(0.1, CTL_BEND | 3 << 4, 0, 12000)], 100);
        let mut out = [0u32; 16];
        let n = p.events(5, 0, 10, &mut out);
        let got: Vec<_> = out[..n].iter().map(|&v| chan_of(v).map(|c| c.0).ok_or(NoteEvent::unpack(v))).collect();
        assert_eq!(
            got,
            vec![Ok(3), Err(NoteEvent::Ctl { frame: 5, kind: CTL_BEND, a: (12000 & 127) as u8, b: (12000 >> 7) as u8 }), Ok(3), Err(NoteEvent::On { frame: 5, key: 60, vel: 100 })]
        );
        // Het einde ook op kanaal 3; bij een sprong krijgt de bend van kanaal 3 zijn waarde terug.
        let n = p.events(25, 0, 10, &mut out);
        assert_eq!(chan_of(out[0]).map(|c| c.0), Some(3));
        assert_eq!(NoteEvent::unpack(out[1]), NoteEvent::Off { frame: 5, key: 60, vel: 0 });
        assert_eq!(n, 2);
        let n = p.events(20, 20, 5, &mut out);
        let evs: Vec<_> = out[..n].iter().map(|&v| (chan_of(v).map(|c| c.0), NoteEvent::unpack(v))).collect();
        assert!(evs.contains(&(None, NoteEvent::Ctl { frame: 0, kind: CTL_BEND, a: (12000 & 127) as u8, b: (12000 >> 7) as u8 })));
        assert_eq!(evs.iter().filter(|e| e.0 == Some(3)).count(), 2, "bend en de klinkende noot op kanaal 3");
    }
}
