# Sampler, drum-pads met samples, audio naar MIDI

Stand: 4-12-2026. Coördinator (namens Jasper): "Eigen instrumenten, die een volledige DAW nodig heeft. 1. Sampler zoals
Simpler of Logic Quick Sampler (one-shot, classic, slice). 2. Drum-pads met samples naast de gerekende kit. 3. Audio
naar MIDI (melodie, drums, akkoorden)."

## Hoe anderen het doen

| | Hoe |
|---|---|
| **Ableton Simpler** | Een sample op een spoor slepen maakt een Simpler. Classic (toonhoogte over het toetsenbord, loop, ADSR, filter), One-Shot (speelt het hele stuk, noot-uit doet niets), Slice (op transiënten, maten of handmatig; elk stukje een noot vanaf C1). |
| **Logic Quick Sampler** | Hetzelfde idee: Classic, One Shot, Slice, Recorder; sample op een leeg spoor slepen vraagt "Quick Sampler (Original)" of "(Optimized)". |
| **FL Studio** | Een sample in de Channel Rack is meteen een sampler-kanaal; slicen via Slicex. |
| **Drum Rack / Drum Machine Designer / FPC** | Per pad een sample, met toonhoogte, decay, volume, pan en choke (een open hi-hat wordt afgekapt door de gesloten). |
| **Audio naar MIDI** | Ableton (Melody, Harmony, Drums to MIDI), Logic (Flex Pitch "Create MIDI track"), Melodyne. |

## 1. Sampler

### In het project

`Instrument` krijgt een vierde soort: `{ type: "sampler", take, mode, root, start, end, loop, adsr, filter, gain, slices }`
(`src/lib/sampler.ts`, met `cleanSampler` voor oude of rommelige waarden):

- `take`: de take met het geluid (een geïmporteerd bestand is al een take; uit de Clips is het die take zelf). Het geluid
  staat dus waar elke take staat (projectmap of de opslag van deze computer), nooit op de server.
- `mode`: `oneshot` (het hele stuk, noot-uit doet niets, geen toonhoogte over het toetsenbord), `classic` (toonhoogte
  vanaf `root`, loop, ADSR, filter) of `slice` (stukje *i* op noot 36 + *i*, C2 bij C4 = 60, elk stukje als one-shot).
- `start`/`end` in seconden van de take; `loop` { on, start, end } in seconden; `adsr` { a, d, s, r } (ms, ms, 0 tot 1,
  ms); `filter` { cutoff (Hz, 20000 is uit), res (0 tot 1) }; `gain` in dB; `slices` (seconden, uit de transiënten van de
  motor, `engine_take_transients`, of met de hand).

### In de motor (`engine/src/sampler.rs`)

- `InstrumentSpec::Sampler` met dezelfde velden; `SamplerSound` (in een `Arc`, gemaakt in `set_arrangement`, nooit op de
  audiothread) heeft het geluid in het geheugen (een take die van schijf speelt wordt dan één keer helemaal gelezen,
  hoogstens 10 minuten) en de instellingen in monsters.
- Een noot is een stem: positie = start + t × snelheid (snelheid 2^((noot − root)/12) in classic, 1 anders), 4-punts
  Hermite-interpolatie, in een lus terug naar de lus-start; ADSR rechtlijnig met minstens 2 ms aan- en uitloop (geen
  tik); filter een biquad-laagdoorlaat (RBJ) per stem, coëfficiënten één keer per stem.
- **Toestand en sprongen**: het filter is de enige toestand. Die staat per noot in de plan (vooraf gemaakt, `UnsafeCell`:
  één thread rekent een spoor per buffer). Loopt het afspelen door, dan loopt het filter door; na een sprong of een nieuw
  arrangement begint het filter van een noot die al klinkt bij nul. De export rekent aan één stuk, dus die is exact.
- **Live spelen** (keyboard, musical typing): `LiveTarget` krijgt naast `synth` ook `sampler` (de `Arc`); de stemmen in
  `midiin.rs` hebben hun eigen filtertoestand. Geen allocatie op de audiothread: de `Arc` wordt alleen gekloond.
- Export, freeze en bounce gaan via de motor (`usesMidi` telt een sampler mee), dus ze klinken als het afspelen.

### Gelijk houden

- `cargo test -p ohmydaw-engine sampler::`: in stukjes is hetzelfde als in één keer, een noot begint en eindigt zonder
  tik, de lus, de modi, het filter.
- `verify:parity` variant `sampler`: een proefproject met drie samplers (classic met lus en filter, one-shot, slice), via
  de motor en via een losse rekensom in `scripts/parity.mjs` (zoals de synth), onder -50 dB.
- `scripts/verify-sampler.ts` (in `verify:theory`): `cleanSampler`, noot naar stukje, de spec.
- `.qa-out/site/sampler.mjs`: een sample uit de browser op een spoorkop slepen maakt een sampler, het venster, modus
  wisselen, de spec naar de motor.

### Scherm

- **Maken**: een sample uit de Browser of een take uit de Clips op een **spoorkop** slepen (op de baan blijft het een
  region, zoals nu); in de Browser onder Instruments "Sampler" (leeg, slepen of kiezen); het instrumentmenu "Sampler".
- **Venster** `SamplerWindow.tsx`: golfvorm met start, eind en lus (slepen), modus (One-shot, Classic, Slice), root,
  ADSR, filter, gain; in Slice de streepjes en "Detect slices". Een sample erop slepen vervangt het geluid.

### Gebouwd (app 0.159.0, Sampler)

Zoals hierboven. Twee keuzes onderweg: de spoorkop is de plek om te slepen (op de baan blijft het een region, met een
lichtende kop als je erboven bent); noot 36 heet in OhMyDAW C2 (C4 = 60), waar Simpler hem C1 noemt. Live spelen gaat via
`LiveTargets::sounds` (een `LiveTarget` blijft Copy met een index; elke stem houdt een kloon van de `Arc` en zijn eigen
filtertoestand). Gemeten: `verify:parity` variant `sampler` -99,8 dB (zonder de losse rekensom -0,7 dB: de sampler klinkt
echt). Testen: `cargo test -p ohmydaw-engine sampler::`, `scripts/verify-sampler.ts`, `.qa-out/site/sampler.mjs`.

### Zones: multisample en aanslaglagen (app 0.197.0)

Stap 7 van de lijst na `docs/gaten.md`: "Sampler: velocity-lagen en meer samples per noot (multisample)". Zoals de zones
van Logic Sampler (EXS24) en Kontakt.

- **In het project**: het hoofdgeluid (`take`, `root`, `start`, `end`, `loop`) is zone 0, met zijn bereik in `lo`, `hi`
  (noten) en `vlo`, `vhi` (aanslag); `zones` zijn er meer, elk `{ take, name, root, lo, hi, vlo, vhi, start, end, loop,
  gain }` (`SamplerZone` in `src/lib/sampler.ts`, hoogstens 127). `zonesOf` geeft ze op een rij, `withZones` zet ze terug
  (standaarden blijven weg, dus een sampler zonder zones houdt precies dezelfde spec en afdruk).
- **Klinken**: een noot laat elke zone klinken waar hij in valt (noot en aanslag afgerond, grenzen erbij), opgeteld:
  zo maak je ook lagen die tegelijk klinken. Elke zone heeft zijn eigen root, stuk, lus en volume; ADSR, filter en
  gain gelden voor de som (het filter is lineair, dus één filter op de som is hetzelfde als een filter per zone). Een
  noot klinkt zo lang als zijn langste zone. Slice kent alleen het hoofdgeluid.
- **Motor**: `SamplerSpec` krijgt `lo`, `hi`, `velLo`, `velHi` en `zones` (`ZoneSpec`), `SamplerSound` een lijst `Zone`;
  `sound_for` leest de take van elke zone (een ontbrekende take: die zone valt weg). Live spelen werkt vanzelf (de stem
  rekent met het hele geluid); `duration` kent nu de aanslag.
- **Gereedschap**: `spreadKeys` (Map keys) verdeelt de toetsen tot halverwege de volgende root (zones met dezelfde root
  zijn lagen en delen hun bereik; een toets precies in het midden hoort bij de lagere); `layerVelocity` (Layer velocity)
  verdeelt de aanslag gelijk over zones met hetzelfde toetsbereik, de eerste is de zachtste (laag j van n tot
  round(127 (j + 1) / n)); `rootFromName` leest de root uit de bestandsnaam ("Piano C4", "Cello_A#2", "bass-Eb1",
  "Cs3"; C4 = 60), ook voor een nieuwe sampler.
- **Scherm**: in het venster een kaart (noten van links naar rechts, aanslag van onder naar boven; klik kiest), een
  tab per zone met zijn root, + kiest bestanden, samples op het venster slepen voegt zones toe (meer tegelijk mag,
  `addSamplerZones` in EditWindow, één undo-stap). Golfvorm, root, lus, Keys en Vel horen bij de gekozen zone; een extra
  zone heeft een eigen volume en ×.
- **Testen**: `cargo test -p ohmydaw-engine sampler::` (zones kiezen, lagen tellen op, slice, mono zone in stereo, in
  stukjes gelijk), `scripts/verify-sampler.ts` (met de hand: verdelen, lagen, root uit de naam, spec, rondgang),
  `verify:parity` variant `sampler` met een vierde spoor met zones (-100 dB; zonder de zones in de losse rekensom
  -9,8 dB, dus ze klinken echt), `.qa-out/site/samplerzones.mjs`.
- **Nog niet**: zones in een drum-pad.

### Overvloeien en round robin (app 0.200.0)

- **Overvloeien** (`velFade`, 0 tot 64 aanslagstappen, schuif X-fade in het venster): elke grens van een laag wordt een
  rechte helling van `velFade` breed, gecentreerd op de halve waarde tussen de lagen (een laag 0-64 en een laag 65-127
  delen 64,5). Twee lagen naast elkaar tellen dus altijd op tot 1 (gelijke versterking). De buitenkant (0 en 127) blijft
  hard: daar is niets om naar over te vloeien. Zonder `velFade` precies als vroeger.
- **Round robin** (`roundRobin`, knop RR): zones met precies hetzelfde toets- en aanslagbereik wisselen elkaar af. Welke
  klinkt is de hoeveelste aanslag op die toets (afgerond) in tijdsvolgorde, modulo het aantal zones in de groep
  (`round_robin_counts` in sampler.rs, dezelfde telling in parity.mjs). Telt per toets, niet per sampler, zoals Kontakt.
  Vast uit te rekenen, dus afspelen, export, freeze en de losse rekensom zijn gelijk. Live spelen telt in `Live.rr_count`.
- **Testen**: `cargo test -p ohmydaw-engine sampler::` (`lagen_vloeien_over`, `round_robin_per_toets`, met de hand
  uitgeschreven), `scripts/verify-sampler.ts`, `verify:parity` variant `sampler` met spoor sm5 (-101,8 dB; zonder de
  twee in de losse rekensom -14,8 dB), `.qa-out/site/samplerrr.mjs`.

### Polyfone aftertouch (app 0.251.0)

Druk per toets (aftertouch per toets, 0xA0) is de druklijn van een noot: `Note.expr.press`, dezelfde lijn als de druk van
MPE (Note expression > Pressure in de piano roll, recht tussen de punten). Zo komt hij erin:

- **Opnemen** van een keyboard: de motor leest 0xA0 als controller soort 4 (`CTL_POLY`, nummer de toets; `parse` in
  midiin.rs, `assemble_ccs`), en `polyExpr` (midiRecord.ts, vooraan in `mpeExpr`) maakt er de lijn van de noot van die op
  dat kanaal en in die lusronde op die toets klinkt, vanaf 5 ms voor de aanslag tot het loslaten. Druk zonder klinkende
  noot valt weg. Ook Capture MIDI.
- **.mid** heen en terug (`smf.ts`): lezen hangt de 0xA0-punten aan de noot bij het loslaten, schrijven zet ze als 0xA0
  tussen aan en uit (`pressSteps`: de beginwaarde, dan per 1/32 tel alleen waar de waarde verandert).

Afspelen: een noot met alleen druk (geen bend of timbre) hoeft geen MPE. `usesMpe` kijkt alleen nog naar bend en timbre;
`usesPress` en `polyOut` (mpe.ts) zetten de druk als soort 4 op de toets in de `ccs` van het spoor, op het kanaal van het
spoor. Met bend of timbre gaat alles als MPE, zoals voorheen (druk als kanaal-aftertouch op het ledenkanaal).

- **Plug-ins**: `shm.rs` VERSION 10, `NoteEvent::Ctl` soort 4 (`a` toets, `b` druk). CLAP en AU krijgen het MIDI-bericht
  0xA0 (`midi()`), VST3 een `kPolyPressureEvent` met de toets (geen note expression: die heeft een note-id nodig, en een
  noot zonder MPE heeft er geen). `rank` zet druk per toets na de aanslag op hetzelfde monster (een instrument negeert
  druk op een toets die niet klinkt). `InstPlan` geeft bij een sprong de noten die klinken met hun druk van daar terug,
  zonder beginwaarde voor de toets. Live van een keyboard gaat hij als elke controller naar de plug-in.
- **Extern instrument**: dezelfde 0xA0 via de uitgaande thread (`ctl_msg`), live via de doorvoer.
- **Sampler**: `SamplerInstrument.press` = `{ to: "filter" | "volume", amount }`, in het venster de rij Pressure
  (Off, Filter, Volume) en Amount. Volume geeft bij volle druk `PRESS_DB` (12 dB) erbij, Filter zet de cutoff tot
  `PRESS_OCTAVES` (5) octaven hoger; Filter op een open filter zet de cutoff eerst op `PRESS_CUTOFF` (800 Hz), anders
  doet drukken niets. Motor: `SamplerSpec.press_to`/`press_amount`, `SamplerPlan::with_ccs` geeft elke noot zijn punten
  (op zijn toets, van 5 ms voor het begin tot het loslaten), `render` volgt ze per monster (een nieuw filter alleen bij
  een andere waarde); live houdt `Live.press` per stem de druk bij. De sampler krijgt druk altijd als soort 4, ook met
  bend of timbre op de noot. Zonder druk-instelling verandert de spec niet (zelfde afdruk).

Testen: `cargo test -p ohmydaw-engine` (`druk_per_toets_op_volume_en_filter`, `aftertouch_per_toets_naar_plugin_sampler_en_opname`,
`aftertouch_per_toets_na_de_aanslag_en_niet_bij_een_sprong`, de midictl-tests), `verify-mpe.ts` (`pressSteps`, `polyOut`),
`verify-midirecord.ts` (`polyExpr`), `verify-midicc.ts` (.mid heen en terug), `verify-sampler.ts`, `tests/e2e/polyat.mjs`
(sampler-knoppen, .mid met 0xA0, de baan in de piano roll, de spec naar de motor).

## 2. Drum-pads met samples

`Pad` (drums.ts) krijgt `sample?: { take, start?, end? }` en `pitch` (halve tonen), `decay` (ms, 0 is de hele sample),
`choke` (groep 1 tot 8). Een pad met een sample speelt dat in plaats van de gerekende klank. De kit klinkt nu als stem
(`renderStem` in bounce.ts, gedeeld met de export), dus de samples komen daar: dezelfde Hermite-interpolatie en
dezelfde choke-regel. Slepen op een pad in de sequencer zet het sample; rechtsklik op het pad: Pitch, Decay, Choke,
Remove sample. MIDI-blokken spelen ze via de GM-map zoals nu. Test: `verify:parity` variant met sample-pads,
`.qa-out/site/drumsamples.mjs`.

### Gebouwd (app 0.162.0, Sample-pads)

Zoals hierboven, in `drumPlay.ts`: `loadKitSamples` zet de samples klaar (export, afspelen, voorluisteren), `padBuffer`
kiest sample of gerekende klank, `applyDecay` laat een slag in `decay` ms rechtlijnig uitsterven, een choke-groep kapt de
vorige slag van de groep in 5 ms af (een eigen gain per slag); zonder choke-groep blijft de oude hi-hat-regel. Omdat de
export en de stem voor de motor dezelfde `scheduleDrums` gebruiken is er niets apart voor de motor nodig: `verify:parity`
variant `drumsamples` -96 dB, met een andere stemafdruk dan de gerekende kit. Slepen op de padnaam (Browser, Clips, bestand;
`takeFromDrop` in EditWindow), rechtsklik op de padnaam: Decay, Choke, Remove sample. Test: `.qa-out/site/drumsamples.mjs`.

## 3. Audio naar MIDI

Regionmenu (en spoorkop) "Convert to MIDI": Melody, Drums, Chords. Altijd een nieuw spoor onder het origineel met één
MIDI-blok over de lengte van de region, één undo-stap.

- **Melody**: de toonhoogtemeting van Edit pitch (`pitchedit.rs`, noten met begin, eind, toonhoogte), afgerond op
  halve tonen, aanslag uit de luidheid.
- **Drums**: de transiënten van de motor (`transients.rs`), per aanslag het spectrum van de eerste 30 ms: laag (kick,
  36), midden met ruis (snare, 38), hoog (hi-hat, 42); het nieuwe spoor krijgt de kit.
- **Chords**: Detect chords (`chordDetect.ts`, per tel of per maat) wordt akkoorden als noten (grondtoon in de bas,
  drieklank erboven), plus de akkoorden in de Chords-liniaal als die leeg is.
- Rekenwerk zonder React in `src/lib/audioToMidi.ts` (in `verify:theory` met gemaakte signalen: een toonladder van
  sinussen, een kick/snare/hat-patroon, een akkoordenreeks).

### Gebouwd (app 0.163.0, To MIDI)

Regionmenu, rij "To MIDI": Melody, Drums, Chords (`convertToMidi` in EditWindow, rekenwerk in `src/lib/audioToMidi.ts`). Het
nieuwe spoor komt onder het origineel, met één MIDI-blok over de region (Melody: synth Keys, Chords: synth Pad, Drums: de
kit), één undo-stap "Convert to MIDI". Drums: de take wordt op 22050 Hz mono gezet (`CLASSIFY_SR`) en per aanslag de eerste
30 ms gemeten: veel energie onder 150 Hz is een kick, een heldere klank (energie van het verschil tussen opeenvolgende
monsters gedeeld door de energie, boven 2,2) een hi-hat, de rest een snare. Melody en Drums hebben de motor nodig (de
meting en de aanslagen), Chords werkt ook zonder. Testen: `scripts/verify-audiotomidi.ts` (een toonladder, gemaakte
kick/snare/hi-hat, een akkoordenreeks), `.qa-out/site/tomidi.mjs`.

## Nog niet

Audio naar MIDI met meer drumsoorten (toms, bekkens) en een eigen gevoeligheid, melodie met aanslag uit de luidheid,
opnemen in de sampler (Recorder), warpen in de sampler,
filterenvelope en LFO in de sampler (modulatoren werken wel op het spoor), druk op toonhoogte of een andere bestemming dan
filter en volume.
