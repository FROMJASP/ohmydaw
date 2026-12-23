# Plan: externe plug-ins (VST3, AU, CLAP) in de motor

Stand: 2-12-2026. Jasper koos het advies (apart hostproces, eerst de eigen effecten naar Rust,
CLAP dan VST3 dan AU). Stap 1 is klaar (app 0.24.0): de vijf eigen effecten draaien live in
`engine/src/fx/`, `verify:parity` -86 dB.
Stap 2 en 3 zijn er als beta (app 0.25.0): crate `plugins/` (`ohmydaw-plugins`), CLAP via
`clack-host`, hostproces = de app zelf met `--plughost`, scannen met `--plugscan`. Stap 4 (vensters) in
app 0.27.0, samen met stap 6 (VST3) en 7 (AU). Stap 8 (PDC) en 9
(export via de motor) in 0.28.0. Daarmee is het plan af. Nog niet (buiten dit plan): instrumenten en
MIDI, automation van plug-in-parameters. Sidechain (tweede ingangsbus) kwam in 0.49.0: `docs/sidechain.md`.
Linux-vensters (VST3 via `IRunLoop`, CLAP via posix-fd), AUv3-vensters en het opruimen na een crash kwamen in
0.50.0: zie "Linux, AUv3 en opruimen" hieronder.

## Linux, AUv3 en opruimen (3-12-2026, 0.50.0)

- **VST3 op Linux**: een plug-in vraagt zijn `IPlugFrame` om `Linux::IRunLoop` en meldt daar zijn
  bestanden (meestal de X11-verbinding) en timers. `RunLoop` in `vst3host.rs` bewaart ze (met een eigen
  verwijzing), de host roept `tick` in zijn eigen lus aan: `poll` zonder wachten, `onFDIsSet` voor wat
  iets te lezen heeft, `onTimer` voor verlopen timers. Een handler mag zichzelf in zijn eigen aanroep
  afmelden (we werken op een kopie). Sluiten ruimt alles op (`clear`), ook wat de plug-in vergat.
  Het X11-venster wordt zichtbaar gemaakt voor `attached`.
- **CLAP op Linux**: `HostPosixFd` (posix-fd-support): `register_fd`/`modify_fd`/`unregister_fd`, en in
  `tick` `poll_fds` met de gevraagde vlaggen en `on_fd`. Timers hadden we al.
- De host tikt elke 8 ms als er een venster open is (anders 15 ms). Geen eigen epoll in de lus van winit:
  zo blijft het één thread en één plek.
- **AUv3**: heeft een AU geen CocoaUI, dan vraagt de host zijn view controller
  (`kAudioUnitProperty_RequestViewController`, een block). Het antwoord kan meteen komen (in ons proces)
  of later op de hoofdthread (een AUv3 buiten ons proces, dan tekent het systeem zijn view op afstand in
  ons venster). `attach_v3` hangt de view in het venster (`preferredContentSize`, anders zijn frame,
  anders 480x320) en de host zet het venster op die maat. Geen view controller: Apple's AUGenericView.
  Komt het antwoord nadat het venster dicht ging, dan laten we de controller los. AU's met de vlag
  `RequiresAsyncInstantiation` laden via `AudioComponentInstantiate` (buiten ons proces), wachtend met de
  runloop draaiend.
- **Plek en maat over herstarts heen**: `places.rs`, per plug-in-id in `plugin-windows.json` in de
  instellingenmap van het systeem (hoogstens 500, atomisch geschreven). Bewaard bij bewegen, groter maken
  en sluiten (hooguit eens per seconde naar schijf), dus ook als de host daarna crasht. Een plek die op
  geen scherm meer ligt (tweede scherm weg) wordt niet gebruikt. De maat alleen als de plug-in van maat mag
  veranderen.
- **Opruimen**: na een crash zet de bridge de vensters die open stonden weer open (op hun plek). Een host
  die niet crasht maar vastloopt (hoofdthread tikt 30 s niet, zonder lopend verzoek) wordt gestopt, zodat
  zijn bevroren vensters verdwijnen, en herstart zoals na een crash. Is de motor weg (app dicht of
  gecrasht) en hangt de hoofdthread van de host, dan stopt hij zichzelf na 3 s.
- **Getest**: op de Mini `proefrit` met Surge XT (CLAP en VST3) en AUDelay (AUv2): venster open, crash,
  bevriezen, venster terug op dezelfde plek; de runloop met een pipe en een timer in een eenheidstest. Op
  Linux de CI-job `plugins` (Surge XT CLAP en VST3 onder Xvfb): beide vensters tekenen, Surge VST3 meldt
  twee fd's bij `IRunLoop`. Surge CLAP gebruikt geen posix-fd (alleen timers), dus die weg is gebouwd maar
  nog door geen echte plug-in aangeroepen. **Niet getest**: een echte AUv3. Op de
  Mini draait de AudioComponentRegistrar als root zonder GUI-sessie en ziet hij extensies van de gebruiker
  niet (een zelfgebouwde test-AUv3 werd wel ontdekt maar niet aan apps gegeven). `plugins/ci/auv3/`
  heeft de bron en een bouwscript voor die test-AUv3 (clang, geen Xcode), voor een Mac met een gewone
  sessie.

## Samenvatting

- **Nu**: vijf ingebouwde effecten (EQ, compressor, reverb, delay, limiter), gebouwd uit
  Web Audio-knopen in `src/lib/effects.ts`. In de motor klinken ze alleen als vooraf
  uitgerekende stem (`renderStem` in `bounce.ts`, `needsStem` in `nativeSpec.ts`). Geen
  plug-ins van anderen, geen automation, meeluisteren gaat nooit door inserts.
- **Licenties zijn geen probleem.** De VST3 SDK staat sinds versie 3.8 (oktober 2025) onder
  MIT. CLAP is MIT. AU is een systeemframework van Apple. De Rust-crates die we nodig hebben
  (`clack-host`, `vst3`, `objc2-audio-toolbox`) zijn MIT/Apache-2.0 (of Zlib). Dat mag
  allemaal in een AGPL-3.0-or-later-programma.
- **Voorstel**: plug-ins draaien in een **apart proces** (`ohmydaw-plughost`, meegeleverd
  naast de app). Een plug-in die crasht neemt alleen dat proces mee; de motor speelt door,
  het spoor zwijgt even, de host start opnieuw met de bewaarde state. Per buffer gaat er één
  ronde heen en terug voor alle sporen tegelijk (plus hooguit één voor groepen en één voor
  de master), synchroon, dus zonder extra buffer vertraging.
- **Eerst de eigen effecten naar Rust.** Een keten als `EQ (eigen) > plug-in > reverb (eigen)`
  kan niet half vooraf en half live. Daarom komen de vijf eigen effecten eerst als Rust-code
  in de motor, live per buffer, en wordt de stem "droog". Dat is ook los waardevol: geen
  herberekening meer bij elke schuif, en effecten op de master in de motor.
- **Volgorde**: (1) eigen effecten live in de motor, (2) plug-in-host als apart proces met
  CLAP, (3) scannen en kiezen, (4) plug-in-vensters, (5) opslaan, ontbrekend, undo,
  (6) VST3, (7) AU, (8) latentiecompensatie, (9) export via de motor. Ruwe som: 9 tot 14
  weken werk, elke stap los uit te brengen.

## 1. Wat er bestaat: crates, bindings en licenties

Gecontroleerd op het web op 2-12-2026. Bij elke crate: pin een versie (of commit) en lees
bij het binnenhalen de `Cargo.toml` en de licentiebestanden nog eens na.

| Formaat | Crate of binding | Licentie | Wat het is | Oordeel |
|---|---|---|---|---|
| CLAP | [`clack-host`](https://github.com/prokopyl/clack) (prokopyl) | MIT of Apache-2.0 | Veilige, lage laag om een CLAP-host te maken, bovenop `clap-sys` | Eerste keus. Volgens de README het enige werkende hostpakket voor CLAP in Rust |
| CLAP | [`clap-sys`](https://docs.rs/crate/clap-sys/0.4.0) | MIT of Apache-2.0 | Kale C-bindings van de CLAP-headers | Valt terug als clack iets mist |
| VST3 | [`vst3`](https://github.com/coupler-rs/vst3-rs) 0.3 (Coupler) | MIT of Apache-2.0 | Bindings gegenereerd uit de C++-headers, COM-hulp; vanaf 0.3 vooraf gegenereerd, geen SDK of libclang nodig bij bouwen | Eerste keus. De hostlogica (IHostApplication, IComponentHandler, IPlugFrame, verbinding component en controller, parameterwijzigingen) schrijven we zelf |
| VST3 | [`vst3-sys`](https://github.com/RustAudio/vst3-sys) | GPLv3 | Oudere bindings | Mag met AGPL (GPLv3 en AGPLv3 mogen samen, AGPL sectie 13), maar verouderd; niet nemen |
| AU (Mac) | [`objc2-audio-toolbox`](https://lib.rs/crates/objc2-audio-toolbox) en familie (`objc2-core-audio`, `objc2-av-f-audio`) | Zlib of Apache-2.0 of MIT (zoals de rest van objc2; per crate nalezen) | Bindings van AudioToolbox, AudioComponent en AUAudioUnit | Eerste keus voor AUv2 (C-API) en AUv3 (AUAudioUnit) |
| Alles | [`rack`](https://docs.rs/crate/rack/latest) 0.4 | MIT of Apache-2.0 | Host voor VST3 (via de C++ SDK, FFI) en AU; CLAP nog gepland | Jong, VST3 buiten de Mac ongetest. Lezen als voorbeeld, niet op bouwen |
| Alles | [`truce-rack`](https://docs.rs/crate/truce-rack-clap/1.1.2) | MIT of Apache-2.0 | Host voor CLAP en VST3, AU en LV2 als optie | Interessant om te bekijken; ook jong |

**Advies**: een eigen dunne laag (`trait PluginInstance` in een nieuwe crate
`ohmydaw-plugins`) met drie uitvoeringen bovenop `clack-host`, `vst3` en `objc2`. Zo hangt de
kern niet af van één jong pakket, en de rest van de motor ziet maar één soort plug-in.

**VST3-licentie** ([Steinberg](https://steinbergmedia.github.io/vst3_dev_portal/pages/VST+3+Licensing/VST3+License),
[persbericht 29-10-2025](https://ocl-steinberg-live.steinberg.net/_storage/asset/819253/storage/master/Press%20Release%20-%202025-10-29%20-%20VST%203.8%20-%20EN.pdf),
[Sound On Sound](https://www.soundonsound.com/news/steinberg-adopt-mit-license-vst3)):

- Vanaf SDK 3.8 is het MIT. De oude keuze (eigen Steinberg-licentie of GPLv3) bestaat niet meer.
  Vroeger moest een host óf een overeenkomst met Steinberg tekenen óf GPLv3 zijn; dat is voorbij.
- MIT vraagt alleen de copyrightregel en de licentietekst mee te leveren. Die komen in een
  `THIRD-PARTY-LICENSES` in de app en op GitHub.
- De naam "VST" en het logo zijn een merk. Gebruik mag, maar volgens de merkregels van
  Steinberg; logo weglaten mag ook. In de app gewoon "VST3" als formaat tonen.
- Kanttekening: bij het inpakken voor Fedora (december 2025) bleken honderden bestanden in de SDK
  een onduidelijke licentieregel te hebben. Wij gebruiken alleen de headers via de `vst3`-crate,
  niet de hulpcode van de SDK, dus dat raakt ons weinig.

**AU**: AudioToolbox en AudioUnit zijn systeemframeworks van macOS; daar zit geen licentie op
die met de AGPL botst (systeembibliotheek).

**Plug-ins van anderen in een AGPL-programma**: een plug-in is een los werk dat de gebruiker
zelf laadt, net als in Ardour (GPL) dat ook gesloten plug-ins host. De AGPL vraagt de broncode
van OhMyDAW, niet van wat iemand erin laadt. Met een apart hostproces is de scheiding ook
technisch helder. (Geen juridisch advies; als Jasper zekerheid wil, één vraag aan een jurist.)

## 2. Waar plug-ins draaien

### Hoe het nu loopt

`Arrangement` (regions per spoor) wordt via `ArcSwap` aan de uitgangsthread gegeven en per
buffer gemengd door `Mixdown::mix` in `arrange.rs`: per spoor `render_track`, dan fader en pan,
leden in de bus van hun groep, dan de groepen. Een spoor met inserts is een stem: de webkant
rekent het hele spoor met effecten vooraf uit en de motor speelt dat als één region (`raw`).

Dat werkt niet voor plug-ins: ze hebben state (een reverbstaart, een compressor die al aan het
werk is), moeten live reageren op hun eigen venster, en zijn niet in de webkant te draaien.

### De nieuwe plek in de keten

Per spoor komt er een **insertketen in de motor**, tussen `render_track` en fader/pan, zoals in
`mixer.ts` van de webkant. De keten hoort niet bij het `Arrangement` (dat wordt bij elke wijziging
vervangen) maar bij een eigen `FxGraph` die de uitgangsthread bezit. Wijzigingen (insert erbij,
weg, verplaatst, bypass) gaan via een `rtrb`-wachtrij als kant-en-klaar gebouwde objecten; het
oude object gaat via een tweede wachtrij terug om buiten de audiothread opgeruimd te worden.
Zo blijft de regel staan: geen slot, geen allocatie, geen vrijgeven in de callback.

Een stem wordt droog: `renderStem` rekent drums en (nu nog) de akkoordbegeleiding zonder inserts;
de inserts draaien live in de motor. `playedAs`/`needsStem` krijgen daarvoor een nieuwe uitkomst.

### In het proces of erbuiten

| | In de motor (zelfde proces) | Apart proces (`ohmydaw-plughost`) |
|---|---|---|
| Crash van een plug-in | Hele app weg, opname kwijt | Alleen de host; motor speelt door, spoor zwijgt, host start opnieuw |
| Kosten per buffer | Geen extra | Eén ronde heen en terug via gedeeld geheugen, orde 10 tot 50 µs per ronde (meten) |
| Vensters | In het Tauri-proces, botst met de webview en zijn hoofdthread | Eigen hoofdthread, eigen vensters, geen gedoe met Tauri |
| Intel-plug-ins op Apple Silicon | Kan niet | Een x86_64-build van de host onder Rosetta (zoals Logic doet) |
| Bouwen | Eenvoudiger | Meer werk: gedeeld geheugen, wekken, opnieuw starten |

**Advies: apart proces, vanaf de eerste versie.** De eis "een crash mag de app niet meenemen" is
anders niet te halen, en tijdens een opname is dat het ergste wat kan gebeuren. Later kan een
"in proces"-stand per plug-in erbij voor wie het laatste beetje wil, als metingen zeggen dat het
loont; de eigen effecten draaien wel altijd in de motor zelf (onze code, veilig).

Standaard één hostproces voor alle plug-ins (zuinig). Instelling onder Setup > Plug-ins: "Eén
proces" of "Elke plug-in apart" (zoals Bitwig), en per plug-in "Apart houden" voor een plug-in die
vaker crasht.

### Hoe een buffer door de host gaat

1. De uitgangsthread rekent alle sporen droog (`render_track`) en schrijft per spoor met een
   plug-in de buffer in gedeeld geheugen (vooraf gemaakt, vaste plekken per spoor, zoals de
   `MAX_MONITORS`-plekken in `monitor.rs`).
2. Eén seintje naar de host (Mac: Mach-semafoor of `os_sync_wait_on_address`; Linux: futex op het
   gedeelde geheugen; Windows: een Event). Geen pipe of socket in de audiothread.
3. De host rekent alle ketens, verdeeld over een paar eigen realtime-threads, en geeft één seintje terug.
4. De motor wacht met een deadline (bijvoorbeeld 70 procent van de buffertijd min wat hij zelf nog
   moet). Te laat: dat spoor deze buffer stil, teller voor "plug-in te zwaar" omhoog, melding zoals
   bij een tekort bij opnemen. Host dood (seintje komt nooit, proces weg): ketens op doorlaten of
   stil, melding "Plug-in X is gecrasht", host opnieuw starten met de laatste states.
5. Groepen met plug-ins: tweede ronde na de leden. Master met plug-ins: derde ronde. Een groep zit
   nooit in een groep, dus meer rondes zijn er niet.

Realtime-voorrang in de host: Mac via de audio-workgroup van het apparaat
(`kAudioDevicePropertyIOThreadOSWorkgroup`, uitzoeken of die vanuit een tweede proces te pakken
is), Windows via MMCSS "Pro Audio", Linux via rtkit.

**Later, als de CPU krap wordt**: sporen die alleen afspelen (niet scherp, geen meeluisteren)
kunnen vooruit gerekend worden in grotere blokken, los van de callback, zoals "anticipative FX" in
REAPER. Dat geeft veel lucht bij grote sessies. Pas doen als het nodig is.

## 3. Prestatie

- **Geen allocatie of slot in de callback**: geldt voor de motor en voor de audiothreads van de
  host. Wat een plug-in zelf doet, is niet in onze hand; in een apart proces is dat ook zijn eigen probleem.
- **Bufferformaat**: een plug-in krijgt bij `activate` de samplerate en de grootste buffer.
  Die grootste waarde is de `bufferFrames` van de motor, met marge. Geeft de kaart ineens meer,
  dan hakt de host de buffer in stukken; nooit opnieuw activeren in de audiothread. Een andere
  samplerate of buffer (Setup > Audio, Low Latency Mode, `setProjectRate`) gaat al via een herstart
  van de motor; de host deactiveert en activeert dan alle plug-ins (buiten de audiothread).
- **Latentiecompensatie (PDC)**: elke plug-in meldt zijn vertraging (CLAP `latency`, VST3
  `getLatencySamples`, AU `kAudioUnitProperty_Latency`). Per spoor tellen we de keten op.
  - Afspelen: een spoor met minder vertraging wordt vertraagd tot het langste pad. Voor sporen die
    uit regions spelen kan dat zonder vertraaglijn: het spoor leest gewoon eerder (de motor kent
    de toekomst van een bestand). Voor live bronnen en groepen een vertraaglijn (vooraf gemaakt).
  - De hele mix komt zo een vast aantal frames later uit; de playhead, de klik en het uitlijnen van
    opnames (`align.rs`, `offsetMs`) rekenen die vertraging mee.
  - Verandert een vertraging (plug-in meldt het), dan stuurt de host een bericht en zet de motor de
    nieuwe waarden bij de volgende start van afspelen; tijdens afspelen eventueel een korte fade.
  - Een plafond (instelbaar, bijvoorbeeld 8192 frames) zodat een lookahead-limiter het geheel niet
    onbespeelbaar maakt.
- **Meeluisteren en Low Latency Mode**: meeluisteren gaat nu nooit door inserts
  (`monitor.rs`, test `meeluisteren_voegt_geen_vertraging_toe`). Dat blijft de standaard. Komt er
  later "meeluisteren door de inserts" (zang met reverb in je oor, gitaar door een amp-plug-in):
  - dan loopt dat pad via dezelfde host, met hooguit één buffer erbij;
  - in Low Latency Mode slaan we elke plug-in met vertraging boven een drempel over op dat pad
    (zoals Logic), en zeggen dat met een klein label in de insert;
  - de eigen effecten zonder vertraging (EQ, compressor) mogen blijven.
- **Meters**: de bestaande `track_peaks` meten na fader en pan, dus na de keten; dat blijft kloppen.

## 4. Plug-in-vensters

Het hostproces opent de editor van een plug-in in een eigen venster van dat proces. Het
Tauri-venster praat alleen met de host ("open venster voor insert X", "sluit", "positie").

| | Hoe | Let op |
|---|---|---|
| Mac | NSWindow in de host (CLAP `gui` met cocoa, VST3 `IPlugView` met NSView, AUv2 via `kAudioUnitProperty_CocoaUI`, AUv3 via `requestViewController`) | Een venster van een ander proces kan niet aan het Tauri-venster hangen. Daarom drijvend (`NSFloatingWindowLevel`) zolang OhMyDAW voor is, en verbergen als je naar een andere app gaat (de motor seint de host). Host als "accessory" (geen Dock-icoon) |
| Windows | Eigen HWND in de host, met het Tauri-venster als eigenaar (owner) | Een eigenaar uit een ander proces mag, maar koppelt invoerwachtrijen; testen op vastlopen. Anders gewoon "altijd boven" zolang OhMyDAW actief is |
| Linux | X11-venster in de host, `XSetTransientForHint` naar het Tauri-venster | CLAP en VST3 kennen nog geen Wayland: onder Wayland draait het venster via XWayland en kan het niet aan het hoofdvenster hangen (drijvend) |

- Plek en grootte onthouden per plug-in-soort, zoals `ohmydaw-window-pos` voor de eigen
  effectvensters. Vergroten waar de plug-in het toestaat (CLAP `can_resize`, VST3 `canResize`);
  HiDPI via CLAP `set_scale` en VST3 `IPlugViewContentScaleSupport` op Windows en Linux.
- Titel: spoornaam en plug-in. Bypass, preset en "vervang" staan in de insertplek in ons scherm, niet
  in het plug-in-venster (zo min mogelijk eigen knoppen in andermans venster).
- Een plug-in zonder venster (of op Linux zonder X11) krijgt een eenvoudig venster van ons met zijn
  parameters als schuiven, getekend in het Tauri-venster zoals `FxWindow.tsx`.
- Volgens "Altijd binnen beeld": een plug-in-venster dat buiten alle schermen zou vallen, zet de host
  terug op het scherm van het hoofdvenster.

## 5. Opslaan, ontbrekend, undo

### In het project

Een insert wordt een `Effect` met `type: "plugin"` naast de eigen soorten:

```ts
{ id, type: "plugin", bypass?,
  plugin: { format: "clap" | "vst3" | "au", uid, name, vendor, version },
  state: "<sha256>" }
```

- `uid`: CLAP plugin-id, VST3 class-id (16 bytes, hex), AU type+subtype+fabrikant.
- **De state zelf staat niet in het projectbestand.** Plug-in-states lopen van een paar bytes tot
  vele megabytes (samplers, amp-sims), en een project moet klein blijven (de server bewaart alleen
  de gegevens, een paar KB). De state wordt een los blok, genoemd naar zijn sha256:
  - projectmap (`.ohmydaw`, `folderProject.ts`): `Plugin Data/<hash>.state` naast `Audio Files`,
    atomisch geschreven zoals de rest (`project/`-crate);
  - lokaal project zonder map: een vak `pluginstate` in IndexedDB `makemusic`, net als `takes`;
  - project op een account: de state blijft op deze computer, net als geluid. Op een andere
    computer geldt dan "ontbrekende state": de plug-in laadt met zijn standaardklank en zegt dat.
- Dezelfde state twee keer (gedupliceerd spoor, undo) kost geen extra ruimte: zelfde hash.
- **Wanneer ophalen**: CLAP `state` en VST3 `getState` vraag je in de host buiten de audiothread.
  De host vraagt de state op bij opslaan (de studio vraagt het via de motor), bij het sluiten van
  een plug-in-venster en als de plug-in meldt dat er iets veranderd is (CLAP `mark_dirty`, VST3
  `performEdit`/`restartComponent`), samengevoegd met de 600 ms van undo.
- **Opruimen** (Setup > Clean up unused audio) neemt `Plugin Data` mee: blokken waar geen insert en
  geen undo-stap meer naar wijst.

### Ontbrekende plug-in op een andere computer

Zoals ontbrekende audio: de insert blijft staan met naam, fabrikant en state, grijs, met een
streep. Hij laat het geluid ongemoeid door (doorlaten, geen stilte) en zegt dat in de melding
rechtsboven ("2 plug-ins ontbreken: FabFilter Pro-Q 4, ..."). Weggooien of vervangen kan; de state
blijft onaangeroerd, zodat het project op de oorspronkelijke computer weer klinkt zoals het was.

Valt een plug-in terug op een ander formaat (VST3 hier, CLAP daar)? Sommige fabrikanten geven
dezelfde state voor beide formaten; CLAP heeft daar een uitbreiding voor in de maak. Niet in de
eerste versie; wel `vendor` en `name` bewaren zodat dat later kan.

### Undo

- Insert erbij, weg, verplaatst, bypass: gewone wijziging van `SongData`, al in undo.
- Draaien aan een knop in het plug-in-venster: de host meldt "veranderd"; na 600 ms stilte (zelfde
  samenvoegen als nu) haalt de studio de state op en maakt een undo-stap met de nieuwe hash.
  Terug = de oude state zetten (`set_state`). Grote states maken die stap trager; daarom alleen bij
  stilte en niet per beweging.
- Een plug-in die niets meldt (komt voor bij oude VST3's): stap bij het sluiten van het venster.

### Per computer, niet per project

- De **plug-in-lijst** (wat er geïnstalleerd is, uit het scannen) staat in de appmap, niet in het
  project. Scannen gebeurt in een eigen proces met een tijdslimiet per plug-in; een plug-in die
  crasht of blijft hangen komt op een zwarte lijst (opnieuw proberen kan onder Setup > Plug-ins).
  Opnieuw scannen alleen voor nieuwe of gewijzigde bestanden (pad, grootte, datum).
- Standaardmappen: CLAP (`~/Library/Audio/Plug-Ins/CLAP`, `%COMMONPROGRAMFILES%\CLAP`,
  `~/.clap` en `/usr/lib/clap`), VST3 (de vaste VST3-mappen per systeem), AU via de
  AudioComponent-registry van macOS. Eigen mappen erbij onder Setup.

## 6. Samen met de eigen effecten en de controles

### De eigen effecten

Een keten mag eigen effecten en plug-ins mengen. Dat kan alleen als alles live in de motor rekent.
Daarom stap 1: de vijf eigen effecten als Rust-code (`engine/src/fx/`), met dezelfde parameters als
`EFFECTS` in `effects.ts`. EQ en delay zijn biquads en een vertraaglijn: precies na te bouwen. De
reverb rekent nu zijn eigen galm uit; die berekening gaat mee naar Rust (zelfde formule en
zaadje), de convolutie met een FFT (`realfft`, MIT/Apache). Compressor en limiter gebruiken nu
`DynamicsCompressorNode`, waarvan de werking niet vastligt (Chromium en WebKit verschillen); daar
wordt de Rust-versie de maat en is de webversie alleen nog een benadering voor de browserstudio,
die toch weggaat.

Vanaf dan:

- een spoor met inserts is geen stem meer; de stem van drums is droog;
- een schuif verzetten stuurt alleen een getal naar de motor, geen nieuwe stem;
- effecten op de master werken in de motor (staat nu als "nog niet" in CLAUDE.md).

### `verify:native`

`playedAs` krijgt per insertsoort een weg in de motor: `"engine-fx"` voor de eigen vijf,
`"plugin"` voor externe. Een nieuwe `EffectType` die nergens staat laat de compiler weigeren,
precies zoals nu met spoorsoorten.

### `verify:parity`

- Eigen effecten: het proefproject krijgt op een paar sporen EQ, delay en reverb; export (web)
  tegen motor moet onder -50 dB blijven. Compressor en limiter: vergelijken tegen een vaste
  statische curve (in dB in, dB uit) en tegen een opgenomen Rust-referentie, niet tegen Web Audio.
- Plug-ins: we bouwen zelf twee kleine testplug-ins met `clack-plugin` (CLAP) en de `vst3`-crate:
  `ohmydaw-test-gain` (vaste versterking plus een opgegeven vertraging in frames, om PDC te testen)
  en `ohmydaw-test-crash` (crasht of blijft hangen op commando). Controles in CI:
  - project met de testgain: motor offline met compensatie is gelijk aan zonder plug-in maal de
    versterking (onder -120 dB);
  - een crash tijdens afspelen: motor speelt door, andere sporen ongestoord, host komt terug met
    zijn state;
  - state opslaan, project openen, zelfde klank.

### Export

Met plug-ins kan `bounce.ts` (Web Audio, offline) het stuk niet meer uitrekenen. De export gaat in de
app via de motor: offline, sneller dan realtime, plug-ins in offline-stand (CLAP `render`, VST3
`kOffline`), dezelfde keten en compensatie. `bounce.ts` blijft voor de browserstudio zolang die er
is. `verify:parity` vergelijkt dan export-via-motor met afspelen-via-motor.

### A/B (3-12-2026)

Elke insert heeft twee standen (`src/lib/abCompare.ts`). Wat klinkt staat gewoon in `params` en `state`;
de andere stand in `Effect.ab.other`. Wisselen ruilt ze om, kopiëren zet de klinkende in de andere. Bij een
plug-in van anderen haalt `abInsert` (EditWindow) eerst de toestand van nu op (`engine_plugin_state`) en
zet de undo-synchronisatie daarna de andere stand in de plug-in (`engine_plugin_set_state`). Het venster van
een plug-in tekent de plug-in zelf, dus daar staat A/B in het rechtsklikmenu van de insert. `ab` telt niet
mee voor freeze en de motor (`noState`, `insertSpecs`).

## 7. Stappen

Elke stap is los uit te brengen (eigen versie van de app) en laat de app werkend achter. Inschatting
in werkdagen, ruw, inclusief tests en devlog.

| # | Stap | Uitbrengen als | Inschatting |
|---|---|---|---|
| 1 | **Eigen effecten live in de motor**: `engine/src/fx/` (EQ, compressor, reverb, delay, limiter), `FxGraph` per spoor plus groepen en master, wijzigen via rtrb, droge stems, `playedAs` per insertsoort, parity voor de effecten | "Effecten reageren direct, ook op de master" | 8 tot 12 dagen |
| 2 | **Hostproces met CLAP**: crate `ohmydaw-plugins` (`trait PluginInstance`, CLAP via `clack-host`), sidecar `ohmydaw-plughost`, gedeeld geheugen en seinen, deadline, opnieuw starten na een crash, testplug-ins en CI-controles. Nog zonder venster (parameters als schuiven) | "CLAP-plug-ins (beta)" | 10 tot 15 dagen |
| 3 | **Scannen en kiezen**: scanner in eigen proces, cache en zwarte lijst, Setup > Plug-ins (mappen, opnieuw scannen, proces-stand), plug-ins in de insertkeuze met zoeken | samen met 2 of direct erna | 4 tot 6 dagen |
| 4 | **Plug-in-vensters** op Mac, Windows en Linux (X11), plek onthouden, drijven en verbergen | "Plug-in-vensters" | 6 tot 10 dagen |
| 5 | **Opslaan, ontbrekend, undo**: `Plugin Data/`, IndexedDB-vak, hash, state ophalen bij opslaan en stilte, ontbrekende plug-in, opruimen | voorwaarde voordat iemand er echt mee mixt; kan met 2 tot 4 samen | 5 tot 7 dagen |
| 6 | **VST3** via de `vst3`-crate: eigen host-kant (component, controller, parameterwachtrijen, `IPlugView`), testplug-in in VST3, `THIRD-PARTY-LICENSES` | "VST3" | 8 tot 12 dagen |
| 7 | **AU op de Mac**: AUv2 via de AudioComponent-API, AUv3 via AUAudioUnit, vensters; x86_64-host onder Rosetta voor oude Intel-plug-ins | "Audio Units" | 6 tot 9 dagen |
| 8 | **Latentiecompensatie**: optellen per keten, regions eerder lezen, vertraaglijnen voor groepen en live, playhead en uitlijnen bij opnemen, plafond; daarna eventueel meeluisteren door inserts met de Low Latency-regel | "Latentiecompensatie" | 5 tot 8 dagen |
| 9 | **Export via de motor**: offline renderen met plug-ins, stems, zelfde instellingen als nu; parity export tegen afspelen | "Exporteren met plug-ins" | 4 tot 6 dagen |

Som: ongeveer 56 tot 85 werkdagen, dus 9 tot 14 weken. Stap 1 is ook zonder plug-ins nuttig. Stap 8
kan naar voren als de eerste plug-ins die Jasper gebruikt vertraging hebben (lookahead-limiters,
lineaire-fase-EQ).

Zonder stap 9 werkt exporteren niet met plug-ins; tot die er is moet de export dat zeggen ("Dit
project gebruikt plug-ins; exporteren met plug-ins komt in een volgende versie") in plaats van stil
zonder te klinken.

## 8. Niet in dit plan

- **Automation**: apart plan. Wel nu al voorbereid: elke parameter heeft een vaste id (CLAP param-id,
  VST3 ParamID, AU parameter-id), en de host stuurt parameterwijzigingen per buffer met een
  sample-positie (CLAP events, VST3 `IParameterChanges`), zodat automation daar later op kan.
- **Instrumenten en MIDI**: er zijn nog geen MIDI-sporen of pianorol. De host kan het (CLAP note
  ports, VST3 event bus), maar dat komt met de MIDI-sporen.
- **Sidechain**: plug-ins met een tweede ingang (compressor op de kick). Na automation.
- **Sends en effectbussen**: hoort bij het mixerplan.
- **LV2** op Linux: kan later als vierde formaat (`truce-rack` heeft het), weinig vraag.
- **Plug-ins in de browserstudio**: nooit; die gaat weg.

## 9. Vragen voor Jasper

1. Eens met een apart hostproces vanaf het begin (veilig, een paar tientallen microseconden per
   buffer), of eerst in proces en het aparte proces later?
2. Eens dat de eigen effecten eerst naar Rust gaan (stap 1) voordat de eerste plug-in klinkt?
3. Welk formaat eerst: CLAP (schoonste API, beste Rust-crate) of VST3 (meeste plug-ins)? Het plan
   zegt CLAP eerst om de host te bouwen, VST3 meteen daarna; omdraaien kost een paar dagen extra.
4. Welke plug-ins gebruik je zelf het meest? Die worden de testlijst per stap.

## Bronnen

- [VST 3 License (Steinberg)](https://steinbergmedia.github.io/vst3_dev_portal/pages/VST+3+Licensing/VST3+License)
- [Persbericht VST 3.8, 29-10-2025](https://ocl-steinberg-live.steinberg.net/_storage/asset/819253/storage/master/Press%20Release%20-%202025-10-29%20-%20VST%203.8%20-%20EN.pdf)
- [Sound On Sound: Steinberg adopt MIT license for VST3](https://www.soundonsound.com/news/steinberg-adopt-mit-license-vst3)
- [Fedora review vst3sdk (onduidelijke licentieregels)](https://bugzilla.redhat.com/show_bug.cgi?id=2416903)
- [clack (CLAP voor Rust)](https://github.com/prokopyl/clack), [clack-host docs](https://docs.rs/clack-host), [clap-sys](https://docs.rs/crate/clap-sys/0.4.0)
- [vst3-rs (Coupler)](https://github.com/coupler-rs/vst3-rs), [vst3 0.3.0](https://docs.rs/crate/vst3/0.3.0), [vst3-sys](https://github.com/RustAudio/vst3-sys)
- [objc2-audio-toolbox](https://lib.rs/crates/objc2-audio-toolbox)
- [rack](https://docs.rs/crate/rack/latest), [truce-rack-clap](https://docs.rs/crate/truce-rack-clap/1.1.2)

## Zoeken naar plug-ins en de mappen (22-12-2026, app 0.270.0)

Jasper: "ik zie helemaal niks bij plugins geen manier om opnieuw te scannen gebruikers hebben geen idee welke map wordt
gescant". Een lijst die ooit leeg bewaard was, bleef leeg.

- **Vanzelf bij** (`checkPlugins`, `useFreshPlugins` in `src/lib/pluginLibrary.ts`): bij het openen van de plek Plug-ins of de
  kiezer, en als je terugkomt in het venster. `plugins_folders` geeft de bestanden in de mappen (niets geopend); alleen wat nog
  niet in `PluginLibrary.files` staat wordt gelezen, wat weg is gaat uit de lijst. Audio Units (geen bestanden) hooguit elke
  30 s, zonder voortgang op het scherm. Na Stop begint hij niet vanzelf weer.
- **Rescan** (`scanPlugins`) opent alles opnieuw, ook wat eerder mislukte. Stop houdt de lijst zoals hij was, plus wat al gelezen is.
- **Plug-in folders** (`PluginFolders.tsx`, `openPluginFolders()`; knop Folders… in de Browser en de kiezer, rechtsklik op de plek):
  de vaste mappen van VST3 en CLAP, Audio Units, eigen mappen (`plugin-roots.json`, de app kiest zelf:
  `src-tauri/src/pluginfolders.rs`), het aantal per map en wat overgeslagen is.
- De lijst om over te slaan gaat via een tijdelijk bestand (`--skipfile`): op Windows past hij bij honderden plug-ins niet op de
  opdrachtregel, en dan stopte het zoeken stil na de eerste crash. Een zoekproces dat niet start geeft nu "Scan failed".
- Testen: `cargo test -p ohmydaw-plugins --test scan` (ook op Windows in CI), `tests/e2e/pluginscan.mjs`.

**Splice Sounds** (0.17.0, VST3, instrument): laadt in de host, het venster opent (1080 x 720) en komt terug na een crash en na
vastlopen (`proefrit`, Mini).

**Rekenen bij stilstand** (23-12-2026; Splice bleef eindeloos laden bij voorluisteren): een plug-in die zelf geluid maakt
wacht op `process`, en bij stilstand kregen alleen sporen met live noten een buffer. Nu rekent `Renderer::idle` elk spoor met
een plug-in waarvan het venster open staat (`Player::open_windows`, bits in `Bridge::window_open`), en `render_live` geeft het
transport met het echte tempo en "speelt niet" (`tell_transport(.., false)`); eerst zag een plug-in tot de eerste Play geen
tempo. EditWindow stuurt tempo en mix ook bij stilstand. Een plug-in op een groep of op de master rekent bij stilstand niet mee
als bus: alleen zijn eigen keten, en de masterketen niet. Proef: `cargo run --release -p ohmydaw-engine --example open_window --
"splice sounds" vst3`. Icoon op de vensters: `window_icon` in host.rs (Windows uit de exe, Linux `icon-64.rgba`).
 De AU van Splice verschijnt op de Mini niet in de lijst van het systeem (geen GUI-sessie, net als Surge).
