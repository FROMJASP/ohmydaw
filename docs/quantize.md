# Audio kwantiseren, transiënten en warp-markers

3-12-2026. Zoals Elastic Audio (Pro Tools), Flex Time (Logic) en Warp (Ableton): opgenomen geluid op
het raster zetten zonder te knippen, ook een drumstel met meerdere microfoons tegelijk.

## Wat het doet

- **Show transients** (regionmenu, blok ELASTIC): streepjes bij de aanslagen in elke region, hoger
  naarmate de aanslag harder is. Alleen als ze minstens 4 px uit elkaar liggen (genoeg ingezoomd).
  Bewaard bij het project (`StudioState.transients`).
- **Quantize audio…** (regionmenu, of het commando `quantizeAudio`, zonder standaardtoets, ook in de
  macOS-menubalk onder Edit): een klein venster met
  - **Grid**: 1/4, 1/8, 1/16, 1/32, 1/8T, 1/16T;
  - **Strength** 0 tot 100%: hoe ver naar het raster;
  - **Swing** 0 tot 100%: elke tweede rasterplek later, 100% is een triool;
  - **Range** 0 tot 100%: alleen aanslagen binnen zoveel procent van een halve stap van het raster
    (100% is alles, 30% laat alles wat bewust ver van het raster ligt staan);
  - **Sensitivity** 0 tot 100%: welke aanslagen meedoen (70%: alles boven ongeveer 16% van de
    hardste in de take);
  - **Algorithm**: Rhythmic (standaard, drums: knippen op de aanslagen) of Polyphonic;
  - **Linked** (bij meer sporen, standaard aan): alle regions dezelfde verschuiving;
  - **Preview**: elke wijziging hoor en zie je meteen (de motor rekent alleen de stukken die
    veranderen). Quantize legt het vast als één stap voor ongedaan maken, Cancel of Esc zet het terug.
  De laatste instellingen blijven op deze computer (`ohmydaw-quantize-audio`).
- **Waarop**: de gekozen regions (Shift/Ctrl-klik, ook over meerdere sporen), of met een tijdselectie
  alles op de gekozen sporen daarin (de regions worden op de randen van de selectie geknipt). Ligt een
  spoor in een groep, dan doen de regions van de andere leden die op dezelfde tijd liggen vanzelf mee:
  een drumstel met kick, snare, toms en overheads in een groep wordt in één keer gekwantiseerd.
- **Remove warp markers**: de region klinkt weer gelijkmatig op zijn eigen tempo.
- Het venster staat buiten Edit en Mix: het blijft staan als je wisselt, en het commando werkt in
  beide (op de gekozen regions of de tijdselectie).

## Hoe

### Transiënten zoeken (motor)

`engine/src/transients.rs`, commando `engine_take_transients(take)` (per aanslag seconde als f64 en
sterkte als f32), scherm `src/lib/transients.ts` (onthoudt per take; null in de browser of bij een
app van voor deze versie).

- Detectiefunctie: spectrale flux op log-magnitude (`ln(1 + 2000/N * |X|)`, zodat rekenruis van de FFT
  niet meetelt), alleen wat erbij komt, met een lichte weging naar de hoge kant (high-frequency
  content: 1 tot 3 keer, boven 16 kHz niets). Venster 1024 (Hann), stap 128.
- Piek kiezen: boven 2 keer het gemiddelde van de omgeving (60 ms terug, 20 ms vooruit) plus een
  vloer (2% van de hardste en een vaste ondergrens), en de hoogste binnen 30 ms.
- Precies begin: uit het geluid zelf. De omhullende van het verschil tussen opeenvolgende monsters (de
  hoge kant, dan golft de staart van een lage kick niet mee) met de grootste uitslag van de laatste
  milliseconde; waar die het snelst stijgt zit de aanslag, en het begin is waar hij over een vijfde van
  laag naar piek gaat.
- Sterkte: hoe ver de piek boven zijn omgeving uitsteekt, ten opzichte van de hardste in de take
  (wortel, 0 tot 1). Het scherm filtert met de gevoeligheid (`minStrength`).
- Eén keer per take, buiten de audiothread, leest monster voor monster (een take van een uur staat
  niet in het geheugen). Bewaard als `<wav>.onsets` naast het bestand (zoals de `.peaks` van een
  opname), anders in `<app cache>/onsets/`; daarna meteen. Andere versie van het rekenwerk:
  `VERSION` in transients.rs ophogen.

### Warp-markers (scherm)

`Region.elastic.markers`: paren (seconde in het bestand, seconde zoals het klinkt), oplopend in
beide. Zonder markers klinkt seconde `f` als `f`; ertussen rechte lijnen; ervoor en erna schuift alles
mee met het eerste of laatste paar. Kwantiseren zet altijd twee ankers op de randen van de region
(`(offset, offset)` en `(offset + length, offset + length)`), dus de region blijft even lang.

De elastische region ligt al in tellen (`elastic.bpm`, docs/stretch.md); "zoals het klinkt" wordt met
dat tempo kwartnoten. Alle regionfuncties gaan erdoorheen (`fileSec`, `barAfterFile` via `fileAtQ` en
`qOfFile` in regions.ts), dus knippen, bijsnijden, verplaatsen, crossfades, fades, het tekenen van
de golfvorm en een tempowijziging volgen vanzelf. Uitrekken (TCE) rekt de markers gelijk mee.
`elasticWarp` zet een punt op elke marker, zodat de motor per stuk tussen twee markers rekent.

### Kwantiseren (scherm)

`src/lib/audioQuantize.ts` (zonder React, in `verify:theory` via `scripts/verify-quantize.ts`):

1. De region wordt elastisch (zonder iets te verschuiven) en zonder oude markers: kwantiseren gaat
   altijd van het origineel uit, dus twee keer 50% is 50%.
2. De aanslagen (in seconden van het bestand) worden kwartnoten op de tijdlijn.
3. **Gekoppeld**: de aanslagen van alle regions samen, wat binnen 15 ms ligt telt als één (de
   vroegste, de microfoon het dichtst bij de bron). Elke region krijgt markers op die plekken in de
   tijd met dezelfde verschuiving; een kick-microfoon die een klap 3 ms later hoort dan de overhead
   schuift precies even ver, dus de fase tussen de microfoons blijft gelijk.
4. Per plek de rasterplek (`gridTarget`, met swing), binnen het venster (`movedTo`), met de sterkte.
5. `cleanMarkers`: oplopend, minstens 4 ms uit elkaar, en tussen twee markers niet sneller of
   trager dan een kwart tot vier keer (anders valt de marker weg).

### Motor en export

Niets nieuws nodig: de motor kreeg al een warp per region (docs/stretch.md) en rekent elk stuk tussen
twee punten met de stretcher, vooraf en buiten de audiothread. Afspelen, export, freeze en bounce in
place gebruiken hetzelfde uitgerekende geluid. Met Rhythmic blijft elke klap het origineel: de stukken
tussen de aanslagen komen op hun nieuwe plek.

## Gemeten

`cargo run --release -p ohmydaw-engine --example transients`: zelfgemaakte signalen met bekende
aanslagen (`transients::testsig`), 10 keer 10 seconden per regel, aanslag geteld als hij binnen 10 ms
gevonden is, gevoeligheid zoals 80% (sterkte vanaf 0,2):

| signaal | gevonden | te veel | gemiddeld | grootste |
|---|---|---|---|---|
| drums (kick, snare, hihat), 48 kHz | 380/380 | 0 | 0,018 ms | 0,125 ms |
| drums, dynamiek -20 dB tot 0 dB | 380/380 | 0 | 0,017 ms | 0,167 ms |
| drums, ruis -40 dB | 380/380 | 0 | 0,020 ms | 0,125 ms |
| drums, dynamiek en ruis -46 dB | 376/380 | 0 | 0,021 ms | 0,188 ms |
| plukken legato (Karplus-Strong, 110 tot 330 Hz) | 282/282 | 0 | 0,017 ms | 0,188 ms |
| drums, 44,1 kHz | 380/380 | 0 | 0,013 ms | 0,113 ms |
| drums, dynamiek en ruis, 44,1 kHz | 379/380 | 0 | 0,023 ms | 0,204 ms |
| plukken legato, 44,1 kHz | 283/283 | 0 | 0,016 ms | 0,159 ms |

De gemiste vier zijn hihats op -20 dB onder ruis van -46 dB: ze komen er wel uit, maar onder de
gevoeligheid. Zoeken gaat 365 keer sneller dan realtime (mono, één kern): een take van 10 minuten
kost 1,6 s, één keer.

Een zuivere sinus en stilte geven geen aanslagen (rekenruis van de FFT telt niet, test
`stilte_en_een_sinus_hebben_geen_aanslagen`).

## Testen

- `cargo test -p ohmydaw-engine transients`: drums op een milliseconde, plukken legato, geen valse
  aanslagen in een sinus, bestand heen en terug en de cache.
- `pnpm verify:theory` (`scripts/verify-quantize.ts`): warp heen en terug, een region met markers
  (lengte, warp voor de motor, knippen, links bijsnijden, op een ander tempo), raster en swing,
  sterkte en venster, opruimen, kwantiseren (los, gekoppeld met 3 ms verschil, opnieuw vanaf het
  origineel, over een tempowissel), gevoeligheid.
- `pnpm verify:parity` variant `warp`: drie gekwantiseerde regions (polyfoon met swing, ritmisch,
  twee gekoppeld en een getransponeerd) over een tempowissel en een ramp; afspelen door de
  rekenthread met takes en uitgerekend geluid van schijf tegen de export van de motor: -196 dB.
- Headless: `.qa-out/site/quantize.mjs` (twee sporen in een groep, menu, venster, voorbeeld volgt de
  sterkte, gekoppeld dezelfde warp, knikken op het raster, Mix, undo en redo, Esc zet terug,
  streepjes en markers bewaard na herladen).

## Nog niet

Markers met de hand zetten en slepen: de audio-editor (docs/audioeditor.md).

- Kwantiseren naar een groove of naar een ander spoor (groove-template uit een opname).
- Transiënten in de browserstudio (alleen de app).
