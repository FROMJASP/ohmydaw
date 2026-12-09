# Instrumentlagen en slepen uit de browser

Jasper, 6-12-2026: "als je vanuit browser een plugin op een track sleept moet die erop staan als je instrument erop
sleept moet het een instrument worden maar hou rekening met dat gebruiker ook instrument kan stoppen op track die al
instrument heeft ... meerdere instrumenten op 1 track ... met paar toetsen verschillende layers van synths bespelen ...
slepen naar lege ruimte kan track aanmaken met die instrument/plugin dr op." Gebouwd in app 0.240.0.

## Slepen uit de browser

Doelen: spoorkop, baan in Edit, strook in Mix, inspector, rack, Session-kolom (kop en vakken), de lege plek onder de
sporen en naast de stroken in Mix. Overal dezelfde twee functies in EditWindow:

- `deviceOver(e, spoor | null)` bij elke dragover: rekent met `planDrop` (`src/lib/deviceDrop.ts`, zonder DOM) wat
  loslaten doet, en zet het label naast de muis (`showDropHint`: één element buiten React, met transform, dus vloeiend).
  Mag het niet (een instrument op de master, iets op Click, een map of VCA), dan een grijs label en geen drop.
- `applyDevice(spoor | null, device, e, at?)` bij loslaten.

Tijdens het slepen geeft de browser de inhoud niet (alleen de soorten), daarom zet `Browser.tsx` bij dragstart wat er
gesleept wordt (`setDragDevice`).

| Wat | Waarop | Gebeurt |
|---|---|---|
| effect, effect-plug-in, chain, voice chain | spoor, groep, master | achteraan de inserts; op een insertvak (`data-ins`) of een plek in het rack: daar |
| instrument | spoor zonder instrument | wordt het instrument |
| instrument | spoor met instrument | klein menu: Replace ..., Add as layer, New track below (Esc breekt af) |
| instrument met Shift | spoor met instrument | meteen een laag |
| instrument met Alt | spoor met instrument | vervangt de eerste laag (de andere blijven) |
| iets | lege plek, rij "+ New track", liniaal, Click, Always recording, elke andere plek in Edit die zelf niets neemt | nieuw spoor ermee (een instrument geeft zijn naam) |
| sample, clip of bestand | lege plek (zoals hierboven) | nieuw spoor met een region op de maat onder de muis (op het raster, Alt vrij; boven de koppen de cursor); label "New track with <naam>", uit de Finder "New track" |
| sample, clip of bestand | spoor | region op die plek, label "Add <naam> to <spoor>" |
| effect | master-baan in Edit | in de master |
| instrument | master-baan in Edit | nieuw spoor (via de vangplek) |
| instrument | master, groep, map, VCA in de Mix | niet (grijs label) |

**De vangplek van Edit** (9-12-2026, Jasper: "als ik een plugin mn edit scherm insleep gebeurt er niks terwijl je zal
verwacht dat er een nieuwe track wordt gemaakt"): `emptyDrop` in EditWindow staat op `.edit` zelf. Elk doel dat een
sleep uit de browser behandelt roept `deviceOver` aan, en dat zet `claimDrop(e)` op het event; komt de dragover bij
`.edit` aan zonder claim, dan is het een nieuw spoor (`deviceOver(e, null)`), en een drop die niemand afhandelde
(`defaultPrevented`) ook. Een nieuw doel in Edit hoeft dus niets te doen om niet overschreven te worden, zolang het
`deviceOver` gebruikt. Geluid gaat via `audioOver` (zelfde claim en label); de naam zet de browser en de Clips-lijst bij
dragstart (`setDragName`), want tijdens het slepen geeft de browser de inhoud niet. Een doel dat zelf iets anders doet
(een sample op een spoorkop wordt een sampler) roept `preventDefault` aan; dat laat de vangplek ook met rust.

**Tauri's bestandssleep staat uit** (`dragDropEnabled: false` in `tauri.conf.json`, `winLink.ts`, `CarryOver.tsx`).
Met hem aan houdt wry op de Mac elke sleep in de webview voor zich (`draggingEntered`/`performDragOperation` gaan niet
naar WebKit, de handler van tauri-runtime-wry geeft altijd `true`) en krijgt WebView2 op Windows geen HTML-drop. De
app gebruikt die Tauri-events nergens: bestanden uit de Finder komen via `dataTransfer.files`. `verify-windows.ts`
(in `verify:native`) eist het voor elk venster.

Shift en Alt zijn handelingen in `mouseMods.ts` (`layerDrop`, `replaceDrop`), dus in te stellen onder Customize >
Mouse. Enter in de browser (geen muis) vervangt. De drumkit kan geen laag zijn (zijn geluid gaat als stem buiten de
motor om): op een spoor met een instrument biedt het menu dan alleen vervangen en een nieuw spoor; de kit kiezen
haalt de lagen weg (undo zet ze terug).

Gevonden bij het nalopen: `<html>` draagt `data-strip` (het uiterlijk van de spoorkop), dus `closest("[data-strip]")`
in de Mix gaf naast de stroken "thin" in plaats van niets en loslaten daar deed niets. Nu `.strip[data-strip]`.

## Lagen

Zoals de Instrument Rack van Ableton en de Summing Stack van Logic: meer instrumenten op één spoor die dezelfde noten
krijgen. `TrackSpec.instrument` blijft de eerste laag (zijn volume, pan, demp en bereik in `layerMain`),
`TrackSpec.layers` zijn de andere (`InstrumentLayer`: id, instrument, `db`, `pan`, `mute`, `lo`/`hi` toetsen,
`vlo`/`vhi` aanslag). Hooguit `MAX_LAYERS` (8). Rekenwerk in `src/lib/instLayers.ts`, controles in
`scripts/verify-layers.ts` (in verify:theory).

**Motor.** Elke laag (de eerste ook) wordt in `buildSpec` een sub-spoor `<spoor>:<laag>` met `layer: { of, instId,
keys }`: de fader en pan van de laag, de noten van het spoor gefilterd op het bereik, en zijn instrument. Het spoor zelf
speelt dan geen noten. In de motor (`arrange.rs`) speelt een laag in de ingang van zijn spoor (`bus_of`, `Routing`: een
laag mag in een gewoon spoor spelen, dat daarmee een bus wordt), dus opgeteld vóór de inserts. Een instrument-plug-in
van de eerste laag heet "inst:<spoor>" zoals zonder lagen (venster, toestand, lijnen blijven), die van een andere laag
"inst:<spoor>:<laag>" (`LayerSpec.inst_id`). Bundels, PDC, export, freeze en bounce gaan zo vanzelf mee; `tapSpec`
neemt de lagen van het spoor mee. Live: `rebuild_targets` maakt van elke laag een eigen doel met zijn bereik
(`LiveTarget.keys`, loslaten gaat altijd door); het volume van het eigen instrument live is laag maal spoor
(`ArrGains`, de pan van het spoor telt live niet mee).

**Scherm.** De instrumentknop en het instrumentvak in Mix tonen het aantal lagen; een klik opent het lagenvenster
(`InstrumentLayers.tsx`, `layers.css`, teksten `src/i18n/layers.ts`): per laag aan/uit, het instrument (klik opent een
plug-in of de sampler van de eerste laag, anders kiezen), volume, pan, toetsen (C4, f#2, of een getal) en aanslag, en
een menu met Replace…, Bounce layer to audio en Remove layer. Onderaan Add layer. Het instrumentmenu heeft Layers… en
Add layer…. Toestand van plug-in-lagen gaat het project in zoals die van inserts (`pluginInserts`, `storePluginState`).

**Bounce layer to audio** (alleen in de app): `bounceTrackInPlace(spoor, undefined, laag)` rekent het spoor met alleen
die laag (de andere even gedempt), legt het geluid op een nieuw spoor eronder en haalt de laag van het spoor (één undo).

## Testen

- `scripts/verify-layers.ts`: bereik, toetsnamen, erbij/weg/vervangen, `planDrop`, de spec (sub-sporen, gefilterde
  noten, demp, plug-in-namen), `tapSpec`, freeze-afdruk.
- Motor: `instrumentlagen_klinken_als_losse_sporen` (arrange.rs), `laag_speelt_alleen_zijn_bereik` (midiin.rs).
- `verify:parity` variant `layers`: eigen synth tot B3 plus een sampler vanaf C4 en aanslag 50 plus een gedempte laag,
  nagerekend als losse sporen (-96 dB, freeze tegen live bit voor bit).
- `tests/e2e/layers.mjs`: elk sleepdoel met het label, het keuzemenu en Esc, Shift en Alt, het lagenvenster, Undo, Mix,
  inspector, rack, Session, de vangplek van Edit (rij "+ New track", liniaal, Click, master-baan), een echte muissleep,
  en in de app een plug-in als laag en op de lege plek. Chromium en WebKit.

## Nog niet

- Automation van plug-in-lagen behalve de eerste (lijnen `fx:inst:` horen bij de eerste laag).
- Keyswitches van een expression map buiten het bereik van een laag vallen weg voor die laag.
- Een sampler als andere laag dan de eerste heeft geen eigen venster.
