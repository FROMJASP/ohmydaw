# Gitaarversterker

Laatste effect uit de lijst "Meer eigen effecten" in `docs/gaten.md` (8-12-2026). Effectsoort `amp`, in de inserts, het
insertmenu, de Browser en REGION FX. Voor wie een gitaar of bas direct in de kaart speelt en geen plug-ins heeft.

## Wat erin zit

| Parameter | Bereik | Standaard | Wat |
|---|---|---|---|
| `model` | 0 tot 2 | 1 | Karakter: Clean, Crunch, High Gain (niet te automatiseren) |
| `gain` | 0 tot 10 | 5 | Hoe hard de vervormer wordt aangestuurd, per karakter een eigen bereik in dB |
| `bass` | 0 tot 10 | 5 | Laag schap op 100 Hz, 2,4 dB per stap (5 is vlak, 0 en 10 zijn -12 en +12 dB) |
| `mid` | 0 tot 10 | 5 | Piek op de mid van het karakter (600, 700 of 500 Hz), Q 0,7, 2,4 dB per stap |
| `treble` | 0 tot 10 | 5 | Hoog schap op 3 kHz, 2,4 dB per stap |
| `presence` | 0 tot 10 | 5 | Piek op 4,5 kHz, Q 0,6, 1,6 dB per stap (±8 dB) |
| `master` | -24 tot +12 dB | 0 | Uitgang |
| `cab` | 0 tot 3 | 2 | Kast: Off, 1x12 Open, 2x12, 4x12 Closed (niet te automatiseren) |
| `mix` | 0 tot 100% | 100 | Droog erbij (parallel) |

Geen namen of logo's van echte versterkers: de karakters en kasten zijn eigen ontwerpen.

## Het rekenen

Per kanaal, altijd stereo (een mono ingang wordt links en rechts gelijk, zoals elk eigen effect):

1. Hoogdoorlaat per karakter (70, 90 of 110 Hz, Q 0,707): minder modder in de vervormer.
2. Voorbuiging per karakter: een piek vóór de vervormer (Crunch +4 dB op 900 Hz, High Gain +8 dB op 700 Hz; Clean niets).
   Daardoor vervormt het midden eerder dan het laag, zoals een echte voorversterker.
3. Gain: gain in dB = basis + knop/10 x bereik. Clean -6 tot +18, Crunch +6 tot +36, High Gain +20 tot +54 dB.
4. 4x oversampling rond de vervormer, met precies de Kaiser-FIR van de saturatie (193 tikken, beta 8; `kernel()` in
   satfx.rs). Vervormer: Clean `tanh(v + 0,1) - tanh(0,1)`, Crunch `tanh(v + 0,3) - tanh(0,3)` (meer voorspanning, dus meer
   even harmonischen), High Gain twee trappen: `s = tanh(v + 0,35) - tanh(0,35)`, dan `tanh(2,5 s) / tanh(2,5)`.
5. Hoogdoorlaat van 10 Hz tegen de gelijkstroom van de voorspanning (dezelfde als de buis van de saturatie).
6. Toonstack: bass, mid, treble, presence (RBJ-biquads, getransponeerde directe vorm II). Coëfficiënten worden alleen
   opnieuw gerekend als een knop verandert (in browser en motor op dezelfde manier).
7. Kast: zes uitgerekende biquads per kast (hoogdoorlaat met wat resonantie, een bult in het laag, een dal rond 400 Hz,
   aanwezigheid rond 2 kHz, twee laagdoorlaten rond 4 tot 7 kHz). Geen impulsresponsies of samples van anderen.
8. Niveau van het karakter (1, 0,5, 0,32) zodat ze ongeveer even hard zijn, dan master.
9. Mix met het droge signaal, 48 monsters vertraagd (zoveel vertraagt het oversamplen).

De rekensom staat in `src/lib/ampFx.ts` (`AMP_CORE`, tekst voor de worklet `omd-amp` via `VOICE_SOURCE`, `ampCore()` voor
de controles) en regel voor regel in `engine/src/fx/ampfx.rs` (`Voice::Amp`, `PARAM_LIST` op dezelfde volgorde als
`ampParamSpecs`). Een wijziging: in beide bestanden, `scripts/verify-amp.ts` en `verify:parity` (variant `amp`).

## Venster

`AmpEditor.tsx` (`amp.css`, teksten `src/i18n/amp.ts`): bovenaan Model als knoppenrij, dan het front met zeven draaiknoppen
(Gain, Bass, Mid, Treble, Presence, Master, Mix), onderaan Cabinet. Slepen omhoog of omlaag (Shift fijn), het wiel, pijltjes
(Shift fijn), dubbelklik of Alt-klik terug naar de standaard. Knoppen met een lijn volgen die en schrijven mee
(`useAutoValue`). Alleen tokens uit de thema's.

## Presets

Sparkle clean, Blues crunch, Modern lead (`BUILT` in presets.ts).

## Testen

- `npx tsx scripts/verify-amp.ts` (in `verify:theory`): filters op 0 dB, schappen en piek precies op hun gain, vervormer,
  droog 48 monsters later, lineaire gain van Clean met de hand (-6 dB maal sech²(0,1)), mid/treble/presence op hun dB,
  master, kast, High Gain begrensd en zonder gelijkstroom, links en rechts los, reset, parameterlijst gelijk aan de motor.
- `cargo test -p ohmydaw-engine fx::ampfx`.
- `VARIANT=amp pnpm verify:parity`: High Gain met 4x12 en lijnen op gain en treble, Crunch half droog op een mono spoor,
  Clean zonder kast op de master.
- `tests/e2e/amp.mjs` (Chromium en WebKit; `DEVLOG=1` maakt `public/devlog/amp.jpg`).

## Nog niet

- Een noise gate in de versterker (de eigen Gate ervoor werkt).
- Eigen impulsresponsies laden.
