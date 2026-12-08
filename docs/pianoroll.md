# Plan: een piano roll op het niveau van de grote DAW's

Stand: 3-12-2026. Jasper: "We moeten echt super goede piano rol en alle gangbare midi
functionaliteit hebben". Wat er al is staat in `docs/midi.md` (blokken, noten, eigen synth,
instrument-plug-ins, keyboard, opnemen, .mid, MIDI learn, bedieningspanelen, MIDI naar buiten).
De piano roll zelf (`PianoRoll.tsx`, ongeveer 400 regels) kan nu: tekenen, slepen, lengte,
velocitybaan, raster, quantize (Q), pijltjes, Delete, Mod+A, onderin of los.

Dit plan zet naast elkaar wat Logic, Cubase, Ableton, FL Studio, Bitwig, Studio One en REAPER
in hun piano roll hebben, en wat wij daarvan bouwen. Alles hieronder is gangbaar in minstens
drie van die zeven; wat maar één DAW heeft staat apart onder "Eigen".

## 1. Bewerken (de basis, moet perfect)

| Functie | Wie | Bij ons |
|---|---|---|
| Rechthoek selecteren, Shift/Mod erbij, lasso | allemaal | rechthoek, uitbreiden |
| Klik op een toets selecteert alle noten van die toonhoogte | Logic, Cubase, Ableton, FL | nieuw |
| Knippen, kopiëren, plakken op de cursor, Mod+D dupliceren (achter de selectie) | allemaal | nieuw (zelfde gedrag als `rangeEdit.ts`) |
| Alt-slepen kopieert | allemaal | nieuw |
| Verschuiven met pijltjes per rasterstap, Shift per maat, Alt per tick | allemaal | deels |
| Transponeren: pijltjes, Shift = octaaf, ook via een getal | allemaal | deels |
| Lengte met Shift+pijltjes, beide randen slepen (ook het begin) | allemaal | alleen eind |
| Noten knippen (schaar, op raster), samenvoegen (lijm) | Logic, Cubase, Bitwig, FL | nieuw |
| Legato (tot de volgende noot), vaste lengte, overlap weghalen | allemaal | nieuw |
| Noten dempen (blijven zichtbaar, klinken niet) | Logic, Cubase, Ableton, Bitwig, REAPER | nieuw (`Note.mute`) |
| Tijd uitrekken (x2, x0,5, vrij slepen aan een greep), omkeren, spiegelen | Ableton, Bitwig, FL, Cubase | nieuw |
| Inspector met de waarden van de selectie (toon, begin, lengte, aanslag, kanaal), relatief aanpassen | Logic, Cubase, Studio One, Bitwig | nieuw |
| Gereedschappen: pijl, potlood, gum, schaar, lijm, demp, aanslag; sneltoetsen en een tweede gereedschap onder Mod | Logic, Cubase, Studio One, FL | alleen pijl/potlood gemengd |
| Nieuwe noot neemt de lengte en aanslag van de laatst aangeraakte | FL, Ableton, Bitwig | nieuw |
| Voorluisteren bij klikken, slepen en op de toetsen (aan/uit) | allemaal | nieuw (`engine_midi_inject`) |

## 2. Zien

| Functie | Wie | Bij ons |
|---|---|---|
| Inzoomen op beide assen, Mod+wiel en Alt+wiel, zoom naar selectie | allemaal | gebouwd 0.93.0 |
| Kleur per aanslag, per toonhoogte of per kanaal; naam in de noot bij inzoomen | Logic, Cubase, Bitwig, FL | gebouwd 0.93.0 (spoor, aanslag, toonhoogte) |
| Andere blokken en sporen als spook op de achtergrond, en meerdere blokken tegelijk bewerken | Logic, Cubase, Bitwig, Studio One, FL | spoken gebouwd 0.93.0; meerdere blokken nog niet |
| Toonsoort: noten buiten de toonsoort gemarkeerd, rijen van de toonladder licht | Ableton 12, Bitwig 6, FL, Logic | gebouwd 4-12-2026 (`keySnap.ts`, `docs/chords.md`) |
| Vouwen: alleen rijen met noten (Fold) of alleen de toonladder | Ableton, Logic, Cubase | gebouwd 0.93.0 |
| Drumnamen in de rijen (GM of de pads van de kit), vouwen op de kit | Cubase, Logic, Ableton, Studio One | gebouwd 0.93.0 (`drumRowNames`) |
| Raster: 1/1 tot 1/64, triolen, gepunteerd, adaptief met de zoom | allemaal | gebouwd 0.93.0; adaptief nog niet |
| Volgen van de playhead, de lus van het blok, begin- en eindmarker van het blok | allemaal | volgen gebouwd 0.93.0; lus en markers nog niet |
| Akkoordnaam van de selectie, de Chords-liniaal erboven | Logic, Cubase, Studio One | akkoordnaam gebouwd 0.93.0 (`chordOfPitches`) |

## 3. Aanslag en controllers

| Functie | Wie | Bij ons |
|---|---|---|
| Aanslag tekenen als lijn, ramp, verhogen of verlagen in procenten, comprimeren of uitrekken, willekeur | allemaal | gebouwd 0.95.0 (rechtsklik in de baan: schalen, erbij, ramp, comprimeren, humanize) |
| Release velocity | Logic, Cubase, Bitwig, FL | gebouwd 0.95.0 (eigen baan, naar plug-ins en .mid) |
| CC-banen: modwiel (1), expressie (11), sustain (64), pitch bend, aftertouch, program change; meerdere banen open | allemaal | gebouwd 0.95.0, ook in de motor (CLAP, VST3, AU, extern); één baan tegelijk |
| Punten tekenen, lijnen en curves, uitdunnen, raster aan/uit | allemaal | gebouwd 0.95.0 (klik, Shift vrije hand, Cmd/Ctrl lijn, glijden per punt, Alt los van het raster) |
| Opgenomen CC's blijven als data (nu wordt sustain omgezet in lange noten) | allemaal | nog niet (stap 5, opnemen) |
| MPE en note expression: per noot toonhoogte, druk, timbre | Bitwig, Cubase, Logic, Pro Tools 2026.11 | gebouwd 0.111.0 (`mpe.ts`: kanaal per noot naar CLAP/AU/extern, note expression naar VST3; stap 7); opnemen van een MPE-keyboard 0.125.0 (`mpeExpr`) |

## 4. Timing

| Functie | Wie | Bij ons |
|---|---|---|
| Quantize met sterkte, swing, alleen begin of ook eind, drempel (wat dichtbij is laten staan) | allemaal | gebouwd 0.97.0 (`midiTiming.ts`) |
| Quantize bij opnemen (input quantize) | Logic, Cubase, Ableton, FL | gebouwd 0.97.0 |
| Humanize: willekeur op tijd, aanslag en lengte | allemaal | gebouwd 0.97.0 |
| Groove: de timing van een ander blok of een audiospoor overnemen | Logic, Cubase, Ableton, Studio One | gebouwd 0.97.0 (MIDI-blokken en audio-regions), drumpatroonblokken 0.126.0 |

## 5. Opnemen en invoeren

| Functie | Wie | Bij ons |
|---|---|---|
| Altijd meeopnemen van MIDI, ook zonder op opnemen te drukken (Capture MIDI, Capture Recording) | Ableton, Logic, Cubase, Bitwig | gebouwd 0.103.0 (laatste afspeelronde, `captureMidi`) |
| Opnamestanden: samenvoegen, vervangen, takes (een baan per lusronde om uit te kiezen) | allemaal | samenvoegen en vervangen gebouwd 0.99.0 (`midiRecord.ts`); takes per ronde 0.103.0 (kiezen in het blokmenu) |
| Stapinvoer: een toets op het keyboard zet een noot en schuift een stap op | Logic, Cubase, Ableton, Studio One, REAPER | gebouwd 0.99.0 (akkoorden, rust, terug) |
| Het toetsenbord van de computer als keyboard (musical typing), schermtoetsenbord | Logic, Ableton, Bitwig, FL | gebouwd 0.99.0 (`MusicalTyping.tsx`) |
| Note repeat en een akkoordknop op één toets | Logic, Ableton, FL | later |

## 6. MIDI-effecten en gereedschap

| Functie | Wie | Bij ons |
|---|---|---|
| MIDI-effecten vóór het instrument: arpeggiator, akkoord, toonladder (scale quantize), velocity, note echo, randomizer | Logic, Ableton, Bitwig, Cubase | gebouwd 0.106.0 (`midiFx.ts`, in TypeScript op de notenlijst vóór motor en export); live MIDI-invoer 0.119.0 (`engine/src/midifx.rs`), ook naar een extern instrument 0.129.0 |
| Vastzetten als noten (bounce MIDI-effecten naar het blok) | Logic, Ableton, Bitwig | gebouwd 0.106.0 (Freeze to notes) |
| Strum en arpeggio op de selectie, flam, akkoorden uit de toonsoort stempelen | FL, Ableton 12, Cubase | gebouwd 0.105.0 (`noteTools.ts`, notenmenu) |
| Logische editor: selecteer of verander op voorwaarde (alle noten onder C3 met aanslag < 40) | Cubase, Logic, REAPER | later |
| Splitsen op toonhoogte naar sporen (drums uit één blok) | Logic, Cubase, Bitwig | gebouwd 0.105.0 (blokmenu, `splitByPitch`) |

## Eigen (één DAW, maar sterk)

- **Ableton 12 generators en transforms** (Rhythm, Seed, Stacks, Strum, Ornament, Connect): MIDI maken en
  omvormen met een paar knoppen. Gebouwd 0.113.0 (`noteGen.ts`): Rhythm, Seed, Stacks, Connect, Recombine; Strum en
  Ornament (flam) zaten al in stap 6a.
- **Bitwig Clip Aliases**: gekoppelde kopieën. Gebouwd 0.115.0 (`clipAlias.ts`, voor MIDI-blokken; regions niet).
- **FL Studio Ghost notes en Chord stamp**: noten van andere kanalen en een akkoord in één klik.
- **Cubase Expression Maps**: articulaties per noot voor orkestbibliotheken. Gebouwd 0.136.0, zie hieronder.

## 8. Expression maps (articulaties per noot)

Plan (4-12-2026, MIDI-lijst 2 punt 7), zoals Cubase, eerst de "attribute"-soort: elke noot draagt zelf zijn
articulatie.

- **Map per spoor** `TrackSpec.artMap` (`src/lib/articulation.ts`): een lijst articulaties (hooguit 32), elk met een
  naam, kort label en wat het instrument moet krijgen om te wisselen: een keyswitch-noot (met aanslag), een CC met
  waarde, een programmawissel en/of een ander kanaal (opgeteld bij dat van het spoor). Ingebouwd om mee te beginnen:
  Keyswitches (C1 tot F1) en CC 32.
- **Per noot** `Note.art` (de id). Zonder: de eerste articulatie van de map, de standaard.
- **Afspelen**: `articulate` zet bij elke noot waarvan de articulatie anders is dan die van de vorige noot, op
  hetzelfde moment, de wissel ervoor: keyswitch als korte noot (20 ms), CC en programma als controllers. De motor zet
  controllers vóór noten en noten op hetzelfde monster op toonhoogte, en keyswitches liggen onder het speelbereik,
  dus de wissel gaat altijd eerst. Aan het begin van elk blok gaat de wissel opnieuw mee, zodat afspelen vanaf een blok
  klopt. Alleen in de motor voor een instrument-plug-in of extern instrument (`nativeSpec`), dus export, freeze en
  bounce volgen vanzelf; `freezeKey` kent de map.
- **Scherm**: "Expression map…" in het instrumentmenu (alleen bij een plug-in of extern instrument) opent
  `ExpressionMapWindow.tsx`: sjablonen, een rij per articulatie (naam, label, key als notenaam, CC en waarde,
  programma 1 tot 128, kanaal). In de piano roll kiest het notenmenu de articulatie (rij Articulation), het label
  staat rechts op de noot (`.prart`).
- **Grenzen**: een akkoord met twee keyswitch-articulaties op hetzelfde moment krijgt de laatste wissel voor alle noten
  (zoals in Cubase); niet samen met MPE (dan geen wissels); "direction"-soort (geldt tot de volgende), keyswitches
  opnemen naar `art` en een eigen articulatiebaan komen later.
- Status: gebouwd 0.136.0. Testen: `scripts/verify-articulation.ts` (in `verify:theory`), `.qa-out/site/artmap.mjs`.

## Volgorde

| # | Stap | Inhoud |
|---|---|---|
| 1 | Bewerken | hoofdstuk 1: alles, met undo en `verify:theory` voor het rekenwerk in `midi.ts` |
| 2 | Zien | hoofdstuk 2: zoom, kleuren, spoken en meerdere blokken, vouwen, drumnamen |
| 3 | Aanslag en CC's | hoofdstuk 3: banen in het scherm, CC's als data in het blok, naar plug-ins en externe MIDI in de motor |
| 4 | Timing | hoofdstuk 4 |
| 5 | Opnemen | hoofdstuk 5: capture, takebanen, stapinvoer, toetsenbord |
| 6 | MIDI-effecten | hoofdstuk 6 |
| 7 | MPE | per noot bend, druk en timbre; shm VERSION 7; druk alleen gaat sinds 0.252.0 als aftertouch per toets (docs/sampler.md) |

Elke stap: de bediening uit de sneltoetsen-templates (Logic, Cubase, Ableton, FL, Pro Tools, REAPER) zodat
iemand die overstapt de toetsen kent; alles bewaard in het project; headless test in `.qa-out/site/`.

## Let op

- Andere sessies werken tegelijk in `PianoRoll.tsx` en `midi.ts` (snap op toonsoort, MIDI learn). Begin pas als
  hun werk gecommit is, en houd het rekenwerk in `midi.ts` (zuivere functies) zodat het in `verify:theory` past.
- CC's naar plug-ins raken `shm.rs` (versie omhoog) en alle drie de hosts (CLAP, VST3, AU). Gedaan in 0.95.0 (VERSION 6,
  zie `docs/midi.md`, "Controllers").
