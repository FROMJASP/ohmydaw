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
- **Windows (ASIO, WASAPI) en Linux**: nog niet, dus het nummer. `ASIOGetChannelInfo` zit in asio-sys achter een
  C++-naam en een privé-module, en cpal geeft het ASIO-object niet vrij; WASAPI en ALSA hebben via cpal geen namen.
  Een eigen weg voor ASIO kan later (de driver is na het openen geladen, dus `ASIOGetChannelInfo` zou werken).
- Een naam die alleen een getal is ("1", zo noemt de Mac zijn eigen speakers) telt als geen naam. Stuurtekens weg,
  hooguit 48 tekens (`clean`).

Proef: `cargo run -p ohmydaw-engine --example channames` print elke kaart met zijn namen.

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

`cargo test -p ohmydaw-engine chnames`, `verify-channelnames.ts`, `tests/e2e/channelnames.mjs` (bevroren app met een
kaart van 32 in en 36 uit met UAD-achtige namen; `OLD=1` een app zonder namen: precies de oude lijst). De nagebootste
motor van `tests/e2e/lib.mjs` neemt `window.__engineInfo` over.

## Nog niet

- Namen op Windows en Linux (zie boven).
- Een eigen naam per kanaal in Setup > Audio (per computer, zoals I/O Setup in Pro Tools).
