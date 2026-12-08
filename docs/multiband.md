# Multiband-compressor

Uit `docs/gaten.md`, rij "Meer eigen effecten" (7-12-2026). Effect `multiband` (Multiband) in de inserts, de browser en
als effect per region (REGION FX). Zelf geschreven: de rekensom staat in `src/lib/mbFx.ts` (AudioWorklet `omd-multiband`,
geladen met de stemeffecten via `VOICE_SOURCE`) en regel voor regel in `engine/src/fx/mbfx.rs` (de motor, `Voice::Mb`),
in f64. Altijd stereo en altijd doorrekenend, zoals de andere eigen effecten met een worklet.

## Parameters

Op deze volgorde (de motor leest ze op hun plek: `mbParamKeys` in TypeScript, `PARAM_LIST` in Rust; `verify-multiband.ts`
vergelijkt de twee lijsten).

| Sleutel | Wat | Standaard |
|---|---|---|
| `bands` | 3 of 4 (geen automation) | 3 |
| `x1`, `x2`, `x3` | wissels in Hz (20 tot 20 000; in de rekensom tot 0,45 x samplerate); `x3` alleen bij vier banden | 120, 2500, 8000 |
| `b<n>thr` | drempel in dBFS, -60 tot 0 | -20 |
| `b<n>ratio` | 1 tot 20 | 2 |
| `b<n>att`, `b<n>rel` | attack en release in ms | laag traag, hoog snel: 30/250, 10/150, 3/80, 1/60 |
| `b<n>gain` | gain van de band na de compressor, -24 tot 24 dB | 0 |
| `b<n>solo`, `b<n>byp` | aan/uit (geen automation) | 0 |
| `output` | -24 tot 12 dB, over alles (ook het droge deel) | 0 |
| `mix` | droog tegen nat in % | 100 |

Alles behalve `bands`, solo en bypass is te automatiseren (lijnen `fx:<id>:<sleutel>`); de grafiek en de getallen volgen
de lijnen en slepen schrijft mee in Touch, Latch en Write.

## Hoe het rekent

1. **Wissels**: een LR4-laagdoorlaat is twee keer dezelfde Butterworth-biquad (RBJ, Q = 1/wortel 2), de hoogdoorlaat net
   zo, directe vorm 1. Laag plus hoog is precies de allpass van de tweede orde met dezelfde Q (de identiteit
   (1 + s^4)/(s^2 + wortel 2 s + 1)^2 = (s^2 - wortel 2 s + 1)/(s^2 + wortel 2 s + 1) blijft gelden na de bilineaire
   transformatie). De boom: wissel 1 op de ingang, wissel 2 op het hoge deel, wissel 3 op wat daarboven ligt. Band 1
   krijgt de allpass van wissel 2 (en 3), band 2 die van wissel 3. De som van de banden is daardoor een allpass: vlak,
   alleen de fase draait. Dat geldt ook als de wissels door elkaar staan.
2. Alle vijftien biquads per kanaal rekenen altijd mee, ook bij drie banden, zodat wisselen tussen 3 en 4 geen sprong in de
   toestand geeft. De coëfficiënten worden alleen opnieuw uitgerekend als een wissel verandert.
3. **Compressor per band**: links en rechts gekoppeld (hoogste piek), niveau in dB, zachte knie van 6 dB:
   reductie = (1 - 1/ratio) x (over + 3)^2 / 12 binnen de knie, (1 - 1/ratio) x over erboven. De reductie glijdt in dB met
   attack (omhoog) en release (omlaag), elk een eerste orde met coëfficiënt e^(-1/(ms x sr / 1000)).
4. **Gain, solo, bypass**: een band krijgt 10^((gain - reductie)/20); bypass laat de band ongemoeid (ook geen gain). Staat
   ergens solo aan, dan tellen alleen de banden met solo, in nat en droog.
5. **Mix en uitgang**: droog is de som van de banden zonder bewerking (dus met dezelfde fasedraaiing als nat, geen
   kamfilter bij half droog), daarna de uitgang over het geheel.

Geen vertraging (geen vooruitkijken), dus niets voor PDC.

## Het venster

`MultibandEditor.tsx` (`multiband.css`, teksten `src/i18n/multiband.ts`), in FxWindow en als kolom in het rack via
`FxBody`. Bovenaan de grafiek: per band zijn kromme (zoals de wissels hem maken, plus zijn gain) in de kleur van de band,
de som erover, het spectrum van het spoor uit de motor erachter (`watchScope`, zoals de EQ). Een wissel sleep je zijwaarts
aan zijn lijn of greep (blijft een factor 1,6 van zijn buren), een band omhoog of omlaag voor zijn gain (Shift fijn).
Daaronder per band solo (S) en bypass, drempel, ratio, attack, release en gain (slepen of dubbelklik om te typen), onderin
3|4 banden, uitgang en mix. Getallen en `NumField` delen de stijl van de EQ.

**Gain reduction live** (app 0.251.0): de motor meldt per band hoeveel hij indrukt. `engine/src/fxmeter.rs` heeft acht vaste
vakken met atomics (geen slot, geen allocatie): het scherm zet met `engine_fx_meter(ids)` welke inserts het volgt (FNV-hash
van de `Effect.id`, `id_hash`), de multiband schrijft na elk blok zijn `gr` (dB per band) in het vak van zijn id
(`FxPlan.meter`, alleen bij live afspelen: een export of freeze rekent dezelfde insert offline en schrijft niets). Het
antwoord is per id een teller (u64, hoe vaak er geschreven werd) en vier f32. Scherm: `src/lib/fxMeter.ts` (`watchFxMeter`,
één lus voor alle kijkers, ~30 per seconde, zoals `watchScope`; `meterFall`: meteen omhoog, 0,8 dB per meting terug als er
niets of minder kwam). Het venster tekent in zijn eigen beeldlus (buiten React) per band een vlak van zijn gain omlaag in
de grafiek en een balkje met het getal onder de bandnaam (`.mbgr`, `--g`, tot 24 dB). Een nieuw effect met een meter:
`FxPlan.meter` zetten voor die soort en na het blok `fxmeter::feed`. Nog niet: de meter in de browser (de worklet rekent
`gr` ook, maar geeft hem niet door).

## Presets

Drie ingebouwd (`BUILT` in presets.ts): Gentle glue, Vocal de-mud, Mastering 4-band.

## Testen

- Meter: `cargo test -p ohmydaw-engine fxmeter` (vakken) en `multiband_meldt_zijn_indrukking_alleen_live` (live 10,5 dB op
  band 1, offline niets), `tests/e2e/mbmeter.mjs` (nagebootste motor: getallen, balkje, terugzakken, afmelden).

- `verify:theory` draait `scripts/verify-multiband.ts`: coëfficiënten op een kwart van de samplerate met de hand
  ((2 - wortel 2)/2, 3 - 2 wortel 2), -6,0206 dB op de wissel, de som vlak (energie van een impuls 1 bij drie en vier banden,
  wissels dicht op elkaar en door elkaar; sinussen op en tussen de wissels op 0 dB), drempel -20 en ratio 4 op 0,5
  geeft -16,505 dB, de knie 0,5625 dB op de drempel, 63,2% na de attacktijd, bypass, mix, uitgang, solo met de LR4-helling
  1/(1 + (f/fc)^4), en de parameterlijst gelijk aan die van de motor.
- `cargo test -p ohmydaw-engine fx::mbfx` (som vlak, reductie, solo).
- `verify:parity` variant `multiband` (drie banden met lijnen op wissel 1 en een drempel, vier banden met solo, bypass en
  half droog op een mono spoor, vier banden op de master): -133 dB.
- `tests/e2e/multiband.mjs` (in run.mjs): insertmenu, standaardwaarden, 3 naar 4 banden, wissel en gain slepen, solo,
  bypass, een getal, een preset. `SHOT=<pad>` voor een beeld, `DEVLOG=1` maakt `public/devlog/multiband.jpg`.
