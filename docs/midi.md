# Plan: MIDI en instrumenten

Stand: 3-12-2026. Jasper koos MIDI als volgende grote functie: het grootste wat OhMyDAW nog
mist om een volledige DAW te zijn. Stap 1 en 2 zijn af (app 0.39.0, daarna omgebouwd naar
één soort spoor). Stap 3 (instrument-plug-ins) is af in 0.43.0. Stap 4 (keyboard, live spelen, opnemen) en stap 5
(.mid importeren en exporteren) zijn af in 0.47.0.

## Eén soort spoor, zoals REAPER

Jasper (3-12-2026): "wat voor soort track het is wordt bepaald door wat jij als gebruiker ermee
doet. Dus als je een vst instrument laadt dan is het een instrument track, heb je er alleen
audioplugins op is het audiotrack".

- Er is geen MIDI-spoorsoort. Een gewoon spoor kan audio-regions én MIDI-blokken hebben.
- Een instrument staat vooraan in de keten (`TrackSpec.instrument`): het eigen instrument of
  (stap 3) een instrument-plug-in. Het speelt de MIDI-blokken; het geluid van de regions komt
  erbij. Daarna de gewone inserts, fader en pan.
- `instrumentOf(spoor, project)`: het gekozen instrument; zonder keuze maar met MIDI-blokken het
  eigen instrument (Keys); anders null, en dan is het een audiospoor.
- "+ New track" blijft een gewoon spoor. Een MIDI-blok maken (dubbelklik op een lege plek in de
  baan) of een instrument kiezen (bovenaan het insert-menu, of de instrumentknop) maakt er
  vanzelf een instrumentspoor van.
- De kop toont wat er op het spoor zit: met een instrument de instrumentknop (gestreept zolang het
  vanzelf het eigen instrument is, zonder uitlegtekst) en de piano-rollknop; zonder instrument de
  audio-ingang en de opnameknoppen zoals altijd. Met stap 4 krijgt een instrumentspoor een
  MIDI-ingang en weer opnameknoppen.
- Projecten uit 0.39.0 met `kind: "midi"` worden bij openen een gewoon spoor met een instrument
  (`adoptMidiKind`).
- **Drumsporen bestaan niet meer als soort** (0.55.0): de drumkit is een instrument. Zie "Drums als
  instrument" hieronder.

## Drums als instrument (0.55.0)

Jasper (3-12-2026): geen aparte spoorsoorten, wat een spoor is volgt uit wat je ermee doet.

**Gekozen: patroonblokken blijven patroonblokken, naast MIDI-blokken op hetzelfde spoor.** Het
alternatief (een patroonblok als MIDI-blok met een stappenweergave) gooit weg wat een patroon is:
één patroon dat zich herhaalt en dat je op één plek aanpast, met swing per patroon. Bovendien zou het
geluid van oude projecten dan door een nieuwe weg gaan, en die moeten bit voor bit gelijk blijven.
Zo is het eenvoudiger en sterker:

- `Instrument` heeft drie soorten: `synth` (eigen instrument), `drums` (de eigen kit uit
  `drumSynth.ts`) en `plugin`. De pads en patronen staan zoals altijd in `TrackSpec.drums`, de blokken
  in `SongData.drumClips`.
- `instrumentOf`: een gekozen instrument; anders patroonblokken de kit, MIDI-blokken Keys; een spoor
  met `kind: "drums"` (van voor 0.55.0) is de kit. `playsKit` en `engineInstrument` (synth of plug-in)
  zeggen welk pad het geluid neemt.
- **Wat speelt wat.** Het instrument speelt alle blokken van het spoor:
  - de kit: patroonblokken, en MIDI-blokken via de GM-drummap (`noteHits`, `padForNote`). Het geluid
    rekent de bestaande code van de export uit (`scheduleDrums`, als stem in de motor, `kitStem`); de
    eigen regions van het spoor speelt de motor ernaast. Geen nieuwe geluidsweg.
  - de synth of een plug-in: MIDI-blokken, en patroonblokken als GM-noten (`drumNotes`, `trackNotes`
    in nativeSpec.ts): elke slag de noot van zijn pad (`Pad.note`, anders `GM_NOTE` van zijn klank:
    kick 36, snare 38, clap 39, hihat dicht 42 en open 46, lage tom 45, hoge tom 50, crash 49), 20 ms
    lang, aanslag = sterkte maal het volume van de pad. Gedempte pads sturen niets. Zo stuurt een patroon
    EZdrummer, Superior of een sampler aan. Export dan via de motor (`usesMidi`).
- **Oude projecten**: `adoptDrumKind` bij openen (EditWindow): `kind` weg, `instrument: { type: "drums" }`,
  een lege regions-lijst (oude takes zonder spoor komen er zo nooit op). De spec voor de motor is
  dezelfde als vroeger, veld voor veld (`verify:native`), de stemafdruk ook (dus geen nieuwe stem), en
  `verify:parity` heeft variant `drumoud` (zonder omzetten). Vingerafdruk van wat de motor voor het
  drumspoor krijgt: in de uitvoer van `verify:parity` (`drumspoor: spec ... stem ...`); de spec bleef
  `d0a0381b...`, de stem een van de waarden die Chromium ook vroeger gaf (offline renderen wisselt tussen
  een paar uitkomsten).
- **Scherm**: "+ New track" heeft geen Drum track meer. De kit kies je als instrument: de instrumentknop
  in de kop, rechtsklik in de kop (Instrument...), het insertmenu (ook in Mix en het losse Mix-venster) en
  de sequencer zelf. Kiezen op een spoor zonder sequencer maakt er een, met een eerste patroon als blok (over
  het hele stuk, of vanaf de cursor als er al iets staat), en opent de sequencer (in Mix zwevend). Een
  spoor met een sequencer heeft de patroonknop in de kop; dubbelklik op de baan maakt een patroonblok.
  Blokken op één baan overlappen niet, welke soort ook (`clipsIn`/`putClips` in EditWindow). Met een
  ander instrument toont de sequencer per pad de MIDI-noot (aan te passen) in plaats van pan en stemming,
  en geen "Patroon spelen" (dat zou de kit laten horen). De kit heeft geen ● en I: hij speelt niet live.
- **Nog niet**: de kit live spelen vanaf een keyboard (de kit zit niet in de motor), patronen voorluisteren
  met een plug-in, stemming en pan per pad naar een plug-in.

## Uitgangspunten

- **Alle geluid van MIDI komt uit de motor.** De browserstudio krijgt geen nieuwe
  geluidsfuncties. Exporteren van een project met MIDI gaat via de motor (`BounceJob`).
- **Het eigen instrument is stateloos.** Een noot is een zuivere functie van de tijd sinds zijn
  begin (FM met twee operators, envelope in formules). Springen, lussen, vooruit rekenen (stap 7
  van zware-sessies) en werkthreads (stap 5) werken zonder extra moeite.
- **Geen slot en geen allocatie in de audiothread.** Noten staan gesorteerd in het `Arrangement`;
  per buffer zoekt de motor met een binaire zoektocht welke noten klinken.

## Datamodel

- `SongData.midiClips[spoor]`: blokken (`start`, `bars`, `offset` in maten, zoals drumblokken) met
  noten (`pitch` 0 tot 127, `start` en `length` in tellen vanaf het begin van de inhoud, `vel` 1 tot
  127). Rekenwerk in `src/lib/midi.ts`, nagerekend in `verify:theory`. Undo gaat vanzelf.
- In de spec van de motor heeft een gewoon spoor naast `regions` ook `notes` (seconden) en
  `instrument`, alleen als `instrumentOf` iets geeft.

## Stappen

| # | Stap | Stand |
|---|---|---|
| 1 | Datamodel, eigen synth in de motor (`engine/src/synth.rs`), spec, `verify:native`, parity-variant "midi" | af (0.39.0) |
| 2 | Scherm: MIDI-blokken met een mini-weergave, piano roll (tekenen, slepen, lengte, velocitybaan, raster, quantize, onderin of los), instrument kiezen, export via de motor | af (0.39.0), daarna één soort spoor |
| 3 | Instrument-plug-ins (CLAP, VST3, AU `aumu`) in de bestaande hosts: noten als events per buffer (sample-nauwkeurig) via het gedeelde geheugen, venster, `state`, PDC en export | af (0.43.0) |
| 4 | MIDI-invoer van een keyboard (midir in de motor), meespelen en opnemen | af (0.47.0) |
| 5 | MIDI-bestanden importeren (.mid naar blokken) en een blok exporteren als .mid | af (0.47.0) |

## Stap 3: hoe het werkt

Het instrument is de bron van het spoor: de host krijgt per buffer een lijst noten (aan/uit met een
monsterpositie binnen de buffer) in een eigen vak van het gedeelde geheugen (`shm.rs`, VERSION 4)
en geeft stereo terug. De motor rekent de events uit de noten van het `Arrangement` (begin of eind
binnen deze buffer), en stuurt "alle noten uit" bij springen, een lusronde en stoppen. CLAP via
note-ports en `InputEvents`, VST3 via een eigen `IEventList`, AU via `MusicDeviceMIDIEvent` met
een offset; de scanner neemt AU `aumu` mee. De plug-in is het eerste vak van de keten (id
`inst:<spoor>`), zo werken bundels, PDC, export, vensters en toestand zoals bij effecten. Getest met
`--example instrument`: Surge XT als CLAP en VST3, Apple DLSMusicDevice als AU.

## Controllers (0.95.0, stap 3 van docs/pianoroll.md)

Een MIDI-blok heeft controllerbanen (`MidiClip.cc`) en noten een release velocity (`Note.rel`). De motor krijgt ze per
spoor als `ccs`: (seconde, soort, nummer, waarde), soort 0 CC, 1 pitch bend (0 tot 16383), 2 aftertouch, 3 program change,
4 aftertouch per toets (nummer de toets; 0.251.0, shm VERSION 10, docs/sampler.md onder "Polyfone aftertouch").
`shm.rs` is VERSION 6: naast aan, uit (nu met release velocity in de bits 22 tot 28) en alles uit is er `NoteEvent::Ctl`
(bits 13 en 14 allebei aan, soort in de bits 29 tot 31, twee getallen van 7 bits; bend als laag en hoog deel).
`InstPlan` legt controllers op het monster, vóór de noten van datzelfde monster, en geeft na "alles uit" (start, sprong,
lusronde) elke controller van het spoor de waarde die daar geldt: het laatste punt ervoor, anders zijn beginwaarde
(`default_of`: bend 8192, CC7 100, CC10 64, CC11 127, de rest 0; program change niet, dan blijft de klank in de plug-in).
CLAP krijgt ze als MIDI-event op note-poort 0. VST3 kent geen CC-events: bij het laden vraagt de host `IMidiMapping` per
controller (0 tot 127, 128 aftertouch, 129 pitch bend, 130 program change) welke parameter erbij hoort en zet die als
parameterwijziging aan het begin van de buffer (program change gedeeld door het aantal stappen van die parameter). AU
krijgt `MusicDeviceMIDIEvent` met een offset. Een extern instrument krijgt ze via de uitgaande thread (`OutTrack.ccs`,
`Out::Short` voor berichten van twee bytes), met dezelfde regel bij een sprong. Het eigen instrument kent alleen sustain:
nativeSpec maakt de noten langer (`sustainNotes`). Getest met `--example instrument`: zonder en met sustainpedaal (het
eind moet dan nog klinken) voor Surge XT als CLAP en VST3 en Apple DLSMusicDevice als AU (`-- dls`).

## Stap 4: hoe het werkt (0.47.0)

Code in `engine/src/midiin.rs`; scherm in `EditWindow.tsx` (zoek `midiTargetKey`, `saveMidiTakes`).

- **Invoer**: `midir` (MIT). `MidiInputs` opent elke ingang (elke 2 s kijkt de thread `ohmydaw-midi` of er
  een bij kwam). De callback van midir leest noten, sustain (CC 64), alles uit (CC 120/123) en (vanaf 0.122.0) elke
  andere CC, pitch bend, aftertouch per kanaal en programmawissel (`MsgKind::Ctl`, live naar plug-ins; sinds 0.251.0 ook
  aftertouch per toets, die ook naar de sampler gaat) en zet ze met
  een `Instant` in één ring; het slot daarvoor delen alleen de MIDI-threads. Een poort heeft een nummer zolang
  de motor draait. `engine_midi_inject` doet alsof een bericht van een ingang kwam (proeven).
- **Doel**: elk spoor met een instrument dat scherp staat (●) of meeluistert (I). Het scherm stuurt de lijst
  met `engine_midi_targets` (spoor-id en ingang, `TrackSpec.midiIn`, null is alle) en zet bij stilstand eerst
  het arrangement in de motor. De ingang kies je met rechtsklik op ● of I; Setup > Audio toont de ingangen
  met een lampje.
- **De uitgang leest de ring** (`Live::process`, elke buffer): een noot klinkt op het monster `B - leeftijd`
  in de buffer, dus altijd precies één buffer na het spelen (geen schommeling). Daarna het sustainpedaal
  (`Sustain`: loslaten met het pedaal in klinkt door tot het pedaal omhoog gaat), zodat alles verderop gewone
  noten ziet.
- **Eigen instrument**: stemmen in de uitgang zelf (64, de oudste valt weg), stateloos zoals synth.rs met een
  open lengte tot loslaten. Door fader, pan en master van het spoor, **niet door de inserts** (zoals
  meeluisteren); de meter van het spoor loopt mee. Vertraging: één buffer.
- **Instrument-plug-in**: de uitgang geeft (spoor, event) aan de rekenthread. Tijdens afspelen gaan ze in de
  events van het volgende blok (`Mixdown::live`, op monster 0, na de events van `InstPlan`); vertraging is de
  vooruitreken-marge plus een buffer (rond 25 ms). Bij stilstand rekent de rekenthread alleen de ketens van
  die sporen (`Player::render_live`, met de inserts erachter) in blokjes naar een eigen ring die de uitgang
  erbij mengt; eerst alles uit. Master-inserts doen bij stilstand niet mee.
- **Opnemen**: met `engine_midi_record(true)` schrijft de uitgang elke noot met de plek die je hoorde toen je
  hem speelde (de plek van de buffer plus het monster, min buffer en uitgangsvertraging) en de lusronde in een
  tweede ring; `assemble` maakt er noten van (los of opnieuw aangeslagen sluit, vastgehouden tot de plek van
  nu, een plek over de lusgrens hoort bij de vorige of volgende ronde). `engine_midi_take` geeft ze in
  monsters met de ingang. Proef met een virtuele poort: binnen 2 ms van waar je speelde.
- **Blok maken** (`recordedClip` in midi.ts): per scherp instrumentspoor de noten van zijn ingang, als één
  blok van het opnamebegin tot de hele maat na de laatste noot. **In een lus: alle rondes samen in één blok**
  (gekozen boven een blok per ronde: zo bouw je een patroon ronde voor ronde op, zoals Logic standaard doet;
  MIDI-takebanen hebben we nog niet). Wat eronder lag wordt bijgesneden (`placeClip`), zoals bij audio;
  undo zet het terug. Audio- en MIDI-sporen nemen tegelijk op.

## Stap 5: .mid (0.47.0)

`src/lib/smf.ts`: `readSmf` (formaat 0 en 1, running status, aan met 0 is uit, per kanaal en toets) geeft
noten in tellen; het tempo van het bestand doet niet mee, de tellen blijven (het projecttempo geldt). Een .mid
slepen op een spoor of via importeren (Mod+Shift+I): het eerste spoor met noten op dit spoor, elk volgend op
een nieuw instrumentspoor eronder met zijn naam. `writeSmf`: rechtsklik op een blok, "Export as .mid"
(formaat 0, 480 per kwart, tempo en naam erin).

## Nog niet

- Sustain als eigen data in een blok: bij opnemen wordt sustain nog omgezet in langere noten. Andere CC's, pitch
  bend en aftertouch gaan sinds 0.122.0 live naar plug-ins en externe instrumenten en worden sinds 0.124.0
  meeopgenomen als banen in het blok (Merge vervangt de baan over de lengte van de opname, takes per ronde).
- Een toetsenbord op het scherm (`engine_midi_inject` bestaat al).
- MIDI-takebanen (een blok per lusronde om uit te kiezen), quantize bij opnemen.
- Live spelen door de inserts van het eigen instrument.

## Controles

- `verify:theory`: blokken knippen, noten binnen een blok, quantize, naar seconden.
- `verify:native`: een spoor met MIDI krijgt noten en een instrument, zonder MIDI niet; `adoptMidiKind`.
- `verify:parity` variant "midi": de motor tegen een onafhankelijke rekensom van dezelfde
  synthformule in JavaScript (alleen in de controle, niet in de studio); met een MIDI-blok op het
  drumspoor (de kit) en een patroonblok op een synthspoor (GM-noten). Variant `drumoud`: het drumspoor
  zonder omzetten.
- `verify:theory`: GM-drummap, noot naar pad, patroon als noten (met de hand uitgerekend).
- `verify:native`: oud drumspoor omgezet geeft dezelfde spec en afdruk; kit met regions; plug-in krijgt
  de slagen als noten.
- `.qa-out/site/drums.mjs`: kit kiezen in kop, sequencer en Mix; GM-noten; oud project openen.
- `cargo test`: synth in stukjes gelijk aan in een keer, geen tik bij begin en eind.
- `.qa-out/site/midi.mjs`: het scherm headless.
- `cargo test -p ohmydaw-engine midiin`: berichten, sustain, noten uit berichten, lusrondes, live stemmen, opnameplek.
- `cargo run --release -p ohmydaw-engine --example midi_live [-- plugin]`: de echte motor met een virtuele
  MIDI-poort (live bij stilstand, live tijdens afspelen, opnemen op de goede plek), met het eigen instrument of
  Surge XT.
- `.qa-out/site/midiin.mjs` (nagebootste motor: doelen, ingang kiezen, opnemen, Setup) en `.qa-out/site/smf.mjs`
  (.mid slepen en exporteren).

## Bediening: MIDI learn, bedieningspanelen en MIDI naar buiten (0.70.0)

Jasper (3-12-2026): "net als dat je elke knop aan een key kan mappen dit ook voor midi learn mogelijk maken
en rete goeie stabiele support hebben voor midi".

### Opzet

- **Motor** (`engine/src/midictl.rs`, `Ctl`): elk bericht van elke ingang gaat eerst door `Ctl::feed` (in de
  callback van midir, nooit in de audiothread). Kanaalberichten gaan met poortnummer en tijd in een rij voor
  het scherm (`engine_midi_poll`, hoogstens 8192, daarna vallen de oudste weg en telt `dropped`). Noten,
  CC's, pitch bend, aftertouch per kanaal en programmawissel gaan daarna nog naar de instrumenten, tenzij ze aan een knop hangen (`swallow`: een bit per
  poort, kanaal en noot of CC), er geleerd wordt, of de poort alleen bedient (`ROLE_CONTROL`, ook elk
  bedieningspaneel). `engine_midi_control(swallow, controlPorts, learning)` zet dat.
- **Klok en MTC als ingang**: tikken (F8) worden per poort een tempo (gemiddelde van de laatste 24 tussentijden,
  na 0,5 s stilte opnieuw); start, verder en stop (FA/FB/FC) gaan naar het scherm; MTC-kwartframes worden een plek
  in seconden (`mtc_seconds`, met de twee beelden die het sturen duurt en drop frame). `engine_midi_poll` geeft
  `clocks` en `mtc` per ingang. **MMC** (F0 7F .. 06 cmd F7, de transportknoppen van veel keyboards) gaat als
  `[F0, 06, cmd]` naar het scherm en werkt altijd (stop, play, terug, opnemen).
- **Uitgangen** (`MidiOutputs`): elke uitgang open, net als de ingangen; elke seconde kijkt `ohmydaw-midi` wat er
  bij kwam of verdween (beide kanten). `engine_midi_outputs` (met een teller voor het lampje), `engine_midi_send`.
- **De uitgaande thread** `ohmydaw-midi-out` (realtime-voorrang, stap van 0,5 ms tijdens afspelen): MIDI-klok
  (songpositie, start of verder, 24 tikken per kwart volgens de tempokaart, stop), MTC (volledig bericht bij een
  sprong, daarna kwartframes; 24, 25, 29,97 drop of 30) en de noten van sporen met een **extern instrument**
  (`InstrumentSpec::External { port, channel }`, in het scherm `{ type: "external", port, channel }` onder
  EXTERNAL MIDI in het instrumentmenu). Alles op het moment dat je het geluid hoort: de uitgang schrijft een
  tweede klok (`Shared.wall`, in de tijd van `midictl::base`) met de uitgangsvertraging erbij. Het rekenwerk
  (`OutState::step`) staat los van poorten en klok, met tests. Live spelen op een extern spoor: doorvoer in de
  callback van de ingang (`Thru`), zonder audiothread. Met MIDI-effecten op het spoor (sinds 0.129.0) gaan de noten door
  de keten in de uitgang (midiin.rs) en als `ExtEv` naar de uitgaande thread (`LiveExt`), op de tijd waarop ze in de
  buffer vallen; controllers blijven doorvoer.
- **Scherm**: `src/lib/midiLearn.ts` (bronnen, decoder, relatief, pickup, toepassen), `midiParams.ts` (0..1 en
  terug: fadercurve, pan, tempo, logaritmisch voor Hz), `midiMap.ts` (sets), `surface.ts` (MCU en HUI),
  `controlHost.ts` (waar de studio zich meldt), `MidiControl.tsx` (de runtime in `HotkeysProvider`, alleen in het
  hoofdvenster), `MidiDevices.tsx` (Setup), de MIDI-stand in `Hotkeys.tsx`. Teksten `src/i18n/midiCtl.ts`.

### MIDI learn

- **Bronnen**: CC (7 bit), CC 14 bit (MSB 0-31 met LSB +32: zodra een LSB komt is die CC 14 bit), NRPN
  (99/98 kiest, 6/38 zet, 96/97 een stap; RPN 101/100 zet hem uit), pitch bend, noten.
- **Modus**: absoluut, of relatief in drie vormen (two's complement, binary offset, sign magnitude).
  `guessMode`: een fader stuurt nooit twee keer dezelfde waarde achter elkaar, een draaiknop zonder eind wel;
  dan zegt de plek van de waarden welke vorm. Tijdens het leren (tot 1,5 s na de eerste beweging) wordt de modus
  bijgesteld; daarna in de lijst te kiezen.
- **Pickup** (soft takeover, standaard aan voor absolute bronnen): een fader neemt pas over als hij binnen 2% komt
  of erlangs gaat; zet iets anders de waarde (muis, automation), dan opnieuw.
- **Doelen** zonder spoor-id's, zodat een set in elk project werkt: commando's (alles uit `COMMANDS`, uitgevoerd
  via `runCommand` van de menubalk, dus in Edit en Mix en de vensters), en parameters met `scope` `pos` (spoor op
  plek n), `sel` (het geselecteerde spoor), `master` of `song` (tempo). Volume, pan, sends (op plek) en de
  schuiven van de eigen effecten (insert op plek, schuif op naam). Een CC als knop werkt bij indrukken (boven de
  helft); een noot op een parameter wisselt tussen boven en onder.
- **Leren**: Keys (Mod+K), dan MIDI in de balk onderin. Klik een knop met een commando (`data-cmd`), een fader,
  pan, send of effectschuif (aanraken: `setTouchProbe` in autoLive vangt `touchStart`), of het tempo, en beweeg
  iets op de controller. Labels bij elke knop (`data-midi`, `KeyBadges` met `midi`), Esc stopt, Delete haalt de
  koppelingen van de gekozen knop weg. Alles in Hotkeys > MIDI mappings: bron, Selected/This track, modus,
  pickup, ×.
- **Automation**: een parameter zetten gaat zoals de muis: `touchStart`, `touchMove` (blijft hij bij de lijn, dan
  zet hij het project niet) en `touchEnd` na 300 ms zonder beweging (een paneel met aanraakgevoelige faders: bij
  loslaten). Touch en Latch schrijven dus mee.
- **Opslag**: per computer in `ohmydaw-midimap`, in sets met templates (Empty, Selected track op CC 7/10, GM-mixer
  met kanaal n op spoor n; poort `*` is elke ingang). Een koppeling bewaart de naam van de ingang: opnieuw
  aansluiten geeft dezelfde koppelingen (de motor geeft een naam ook hetzelfde nummer zolang hij draait).

### Bedieningspanelen

In Setup > Audio kies je per ingang Mackie Control of HUI, met de uitgang erbij (zelfde naam, anders de beste
gelijkenis). `surface.ts` vertaalt beide kanten, `MidiControl.tsx` doet de rest:

- **Mackie Control**: faders (pitch bend kanaal 0-7, master 8) met touch (noot 0x68-0x70: zolang je vasthoudt
  geen stand terug, en het schrijft automation); V-pots (CC 0x10-0x17, sign magnitude) op pan of de eerste send
  (Pan/Send-knop), ring terug (CC 0x30+, vorm 1); rec, solo, mute, select, V-pot-druk (pan midden); bank en kanaal
  links/rechts (banken van 8); transport, Cycle, Click, Undo, Save, zoom met de jog; display twee regels (naam,
  pan of send) via sysex 66 14 12; tijd in maat, tel en tick op CC 0x40-0x49. Alleen wat verandert wordt
  gestuurd; komt de uitgang terug, dan alles opnieuw.
- **HUI**: faders (CC 0-7 + 0x20-0x27), schakelaars via zone (CC 0x0F) en poort (CC 0x2F), lampjes via CC 0x0C/0x2C,
  V-pots (CC 0x40+), naam van 4 tekens (sysex 66 05 00 10), ping elke seconde.
- **Nog niet**: meters naar het paneel, de extender (MCU XT, sysex 0x15), plug-in-parameters op de V-pots,
  Flip, automation-modus-knoppen, HUI-tijddisplay.

### Testen

- `cargo test -p ohmydaw-engine midictl`: MTC heen en terug (alle vier de soorten, drop frame), klok als ingang,
  inslikken en rollen, MMC, de uitgaande stap (klok, MTC, noten, sprong met songpositie).
- `cargo run --release -p ohmydaw-engine --example midi_control`: de echte motor met virtuele poorten: aansluiten,
  loskoppelen en terug (zelfde nummer), bediening via poll, inslikken, poort die alleen bedient, klok als ingang
  (119,85 bpm), sturen, klok uit (start, 47 tikken in een seconde, stop), MTC (98 kwartframes), extern instrument
  (noten 350,3 ms uit elkaar, verwacht 350).
- `verify:theory` draait `scripts/verify-midilearn.ts`: decoder, relatief, raden, pickup, toepassen, parameters,
  MCU en HUI in en uit (met de hand uit de protocollen).
- `.qa-out/site/midilearn.mjs`: headless met een nagebootste motor: leren in Edit (noot op Play, CC 7 op de
  fader) en in Mix (draaiknop op pan, modus herkend), pickup, relatief, MMC, inslikken, Mackie Control (display,
  fader, mute met lampje terug, play), Setup met lampjes.

### Nog niet (bediening)

- Parameters van plug-ins van anderen (die zijn ook nog niet te automatiseren).
- MTC als ingang volgen (de plek komt binnen, de studio springt nog niet mee); de klok volgen doet tempo, start
  en stop.
- Een MIDI-uitgang per spoor voor andere data dan noten (CC, pitch bend uit blokken), en meerdere externe
  instrumenten op een spoor.
