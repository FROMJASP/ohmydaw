# Kanaalnamen van de geluidskaart

Testronde 6-12-2026 op Jaspers MacBook met een UAD-interface (32 in, 36 uit): de ingangskeuze toonde alleen "In 1" tot
"In 32" en de uitgangen "Out 3-4", terwijl de kaart zijn kanalen zelf "Mic/Line 1", "ADAT 3", "Virtual 1" en
"Monitor L/R" noemt. Pro Tools, Logic en Cubase tonen die namen. Sinds app 0.239.0 wij ook.

## Motor

`engine/src/chnames.rs`, `channel_names(device_id, input, count)`: altijd `count` namen, leeg is "geen naam". Gevraagd
één keer bij het openen van de streams (`open_at` in engine.rs), nooit op een audiothread, en meegegeven in
`RunningInfo.inputNames` / `outputNames` (dus via de bestaande commando's `engine_start` en `engine_ensure`).

- **macOS**: CoreAudio `kAudioObjectPropertyElementName` ('lchn') per kanaal, element = kanaal + 1, scope in- of
  uitgang. Het apparaat via zijn UID (`kAudioHardwarePropertyTranslateUIDToDevice`), want de id van cpal is
  `coreaudio:<uid>` en cpal geeft zijn `AudioDeviceID` niet vrij. Eigen FFI naar CoreAudio en CoreFoundation, geen
  extra crate.
- **ASIO** (Windows, app 0.257.0, 9-12-2026; Jasper: "heel belangrijk"): `ASIOGetChannelInfo` per kanaal, van de
  driver die cpal al geladen en geïnitialiseerd heeft (de SDK houdt één driver tegelijk, `theAsioDriver`). Daar zit bij
  een UAD, RME of Focusrite de echte naam ("Mic/Line 1", "AN 1", "ADAT 3"). asio-sys houdt de functie in een
  privé-module, dus `chnames.rs` roept het symbool van de meegelinkte SDK zelf aan: de C++-naam van MSVC
  `?ASIOGetChannelInfo@@YAJPEAUASIOChannelInfo@@@Z` (nagerekend met `clang++ --target=x86_64-pc-windows-msvc`), alleen
  op x86_64 en met de feature `asio`. `ASIOChannelInfo.name` is 32 bytes tot de eerste nul; geen geldige UTF-8 wordt
  gelezen als Windows-1252 (`asio_name`). De CI-job `engine-windows` bouwt de motor met de SDK, dus een verkeerde
  naam faalt daar bij het linken en niet pas bij een release.
- **WASAPI** (Windows): een endpoint heeft geen kanaalnamen, alleen speakerposities: `dwChannelMask` van het
  mixformaat (`IMMDeviceEnumerator::GetDevice` met de id na "wasapi:", `IAudioClient::GetMixFormat`), elke gezette bit
  is het volgende kanaal (`mask_positions`). IPart/IConnector via IDeviceTopology geven bij gewone USB-kaarten alleen de
  naam van het endpoint zelf, en een kaart met veel kanalen verdeelt die onder WASAPI meestal over endpoints
  ("Analogue 1 + 2 (Focusrite USB Audio)"), dus dat leverde niets op.
- **Linux (ALSA)**: ook alleen posities, uit `snd_pcm_query_chmaps` (de kaart met precies zoveel kanalen, als tekst
  gelezen met `snd_pcm_chmap_print` zodat een onbekende positie geen paniek geeft; `chmap_positions`). Het apparaat
  gaat daarvoor even niet-blokkerend open; een hw-apparaat dat de motor al open heeft is bezet en geeft dan geen
  namen. JACK en PipeWire (poortnamen en aliassen) staan in onze cpal-build niet aan.
- **Posities alleen bij meer dan twee kanalen** (`fill_positions`): op een 5.1- of 7.1-uitgang staan "Center", "LFE",
  "Side Left"; bij stereo zegt "Front Left" niets meer dan het nummer. Namen: `POSITION_NAMES` ("FL" Front Left, "RL"
  Rear Left, "FC" Center ...).
- **Namen die niets zeggen** tellen als geen naam (`says_nothing`): alleen cijfers ("1", zo noemt de Mac zijn eigen
  speakers) of het nummer van dat kanaal met een algemeen woord ervoor ("Input 3", "IN 3", "Ch 3", "Out 3" op kanaal
  3). Een ander nummer blijft staan (de kaart telt dan anders), "Analog 1" ook (naast "ADAT 1" zegt het wel iets).
- Stuurtekens weg, hooguit 48 tekens (`clean`).

Proef: `cargo run -p ohmydaw-engine --example channames` (Windows met ASIO: `--features asio`) print per host elke
kaart met zijn namen; bij ASIO vraagt hij eerst de standaardformaten, want dat laadt de driver. Draait ook in CI (de
Linux-job en `engine-windows`), daar zonder kaart.

## Scherm

`src/lib/channelNames.ts` (zonder React, `scripts/verify-channelnames.ts` in verify:theory):

- `splitName`: stam en staart ("Mic/Line 1" is Mic/Line en 1, "Monitor L" Monitor en L; L/R alleen na een spatie,
  zodat "Channel" heel blijft).
- `pairName`: "Monitor L/R" en "Mic/Line 1/2" bij dezelfde stam, anders "Mic/Line 8 + ADAT 1", één kant zonder naam
  de andere.
- `channelText(names, ch, stereo, fallback)`: "1 Mic/Line 1", "3-4 Phones L/R", zonder naam `fallback` (de oude tekst).
- `groupChannels`: groepen per stam in de volgorde van de kaart, alleen als minstens twee stammen elk twee kanalen
  hebben; een paar hoort bij de groep van zijn eerste kanaal; zonder naam "Other".

Waar het staat:

- Ingangskeuze van spoorkop, mixerstrook en inspector: één lijst `inputOptions` (`inputChoices` in
  `ChannelChoices.tsx`), het nummer klein ervoor (`.chn`), `optgroup` per stam, en vanaf 17 kanalen een zoekveld
  (`Select searchable`, zoekt in tekst en groepsnaam, Enter neemt de eerste).
- Uitgangen: `outLabel(ch, names)` in cue.ts, dus het uitgangsvak, het uitgangsmenu in de spoorkop, sends naar een
  uitgangspaar en de automation-namen daarvan.
- Hardware-insert (`HwPanel`): `channelLabel` met de namen uit `useRunningInfo`.
- Setup > Audio: onder de regel van de kaart een uitklapbare lijst Channels (In en Out met naam).
- Remote (telefoon): de ingang van een strook als tekst (`channelText`).

**Opgeslagen wordt het kanaalnummer**, nooit de naam: een project verhuist naar een computer met een andere kaart.
EditWindow houdt de namen als state (`useSameList`: alleen een nieuwe lijst als de inhoud verandert) en ze staan in
`laneGen` en `headGen`.

## Testen

`cargo test -p ohmydaw-engine chnames` (ook `says_nothing`, `asio_name`, masker en ALSA-kaart naar namen), `verify-channelnames.ts`, `tests/e2e/channelnames.mjs` (bevroren app met een
kaart van 32 in en 36 uit met UAD-achtige namen; `OLD=1` een app zonder namen: precies de oude lijst). De nagebootste
motor van `tests/e2e/lib.mjs` neemt `window.__engineInfo` over.

## Nog niet

- Niet getest met een echte kaart op Windows of Linux (geen machine hier). Wat Jasper op Windows moet nalopen: met een
  ASIO-kaart (UAD, RME, Focusrite) onder Tools > Audio de driver kiezen, dan in een spoorkop de ingangskeuze en onder
  Audio de lijst Channels; `cargo run -p ohmydaw-engine --features asio --example channames` print hetzelfde.
- Eigen naam per kanaal (zoals I/O Setup in Pro Tools).
