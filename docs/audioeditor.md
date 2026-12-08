# De audio-editor

8-12-2026. Jasper: "als je een audiofile in edit dubbel aanklikt dan gebeurt er niks, in meeste daws kan je dan audio
bewerken toch? Of met markers audio warpen om bijv timing aan te passen? Soms wil je dit ook doen bij meerdere tracks
tegelijk bijv zoals bij drum editing". Zoals de Audio Track Editor van Logic, de Clip View van Ableton, Flex in groepen
(Logic) en Beat Detective (Pro Tools).

## Wat het doet

- **Dubbelklik op een region** (of regionmenu > Audio editor…) opent de editor op de plek van de piano roll: onderin het
  Edit-venster of los zwevend, met dezelfde knop (⧉ / ▁) en dezelfde bewaarde plek (`StudioState.midiFloat`). Er staat er
  één tegelijk: de piano roll openen sluit de audio-editor en andersom. In Mix alleen als hij los zweeft.
- **Meer regions tegelijk**: met meer gekozen regions (Shift/Cmd-klik) dubbelklik je op een van hen, of je dubbelklikt op een
  region van een spoor in een groep met "Edit together" (docs/regions-ux.md stap 6): dan staan de regions van de andere
  leden die op dezelfde tijd liggen eronder. Alles op één tijdas (kwartnoten van het stuk), elk met de naam van het spoor.
- **Aanslagen**: streepjes per region bovenin zijn baan, en die van alle regions samen onderin de liniaal (binnen 15 ms is
  één plek, de vroegste telt; dezelfde regel als gekoppeld kwantiseren). Gevoeligheid zoals het laatst bij Quantize audio.
- **Warp-markers**:
  - een aanslag pakken en slepen zet er een marker en verschuift hem meteen (zoals Flex in Logic);
  - een marker slepen (de groene grepen in de liniaal) verschuift wat daar klinkt, op het raster (1/4 tot 1/32 in de kop),
    Alt los van het raster; een label toont hoeveel ms;
  - dubbelklik op een lege plek zet een marker (op de aanslag als die binnen 10 px ligt), dubbelklik op een marker haalt
    hem weg, net als Delete met een gekozen marker en de regel in het rechtsklikmenu;
  - de motor rekt het stuk tussen twee markers (docs/stretch.md); niets anders schuift mee.
- **Fasevast**: een marker verschuiven verschuift hem in elke region die er een heeft even ver in de tijd. Een overhead die
  de klap 3 ms later hoort dan de kick blijft 3 ms later (op de rekfactor na, die voor alle regions gelijk is).
- **Kop**: raster, Q (opent Quantize audio… op dezelfde regions), markers weg (Remove warp markers), Follow tempo,
  Polyphonic/Rhythmic, Transpose en Gain (voor alle regions; een leeg veld betekent dat ze verschillen), en Edit pitch en
  Edit spectrum voor de bovenste region. Dezelfde namen als in het regionmenu.
- Ctrl/Cmd + wiel zoomt rond de muis, scrollen gaat met de balk of het touchpad. De playhead loopt mee.

Elke handeling is één stap voor ongedaan maken ("Add warp marker", "Move warp marker", "Remove warp marker", "Transpose",
"Gain", ...). Vergrendelde regions doen niet mee.

## Hoe

`src/lib/audioEditor.ts` (zonder React, in `verify:theory` via `scripts/verify-audioeditor.ts`):

- `qOf`/`fileAt`: van seconde in het bestand naar kwartnoot van het stuk en terug, elastisch (via de markers) of niet.
- `markerPlaces`, `transientPlaces`: de plekken van alle regions samen (`cluster`, `LINK_SECONDS` uit audioQuantize.ts).
- `addMarker`: maakt de region elastisch zonder iets te verschuiven (`setElastic`), zet ankers op de randen (`anchored`, zodat
  het nulpunt en de lengte blijven) en voegt een pin toe `(f, warp(f))`: er verschuift niets.
- `moveRange`: per region tussen zijn buren, de stukken niet sneller of trager dan `MIN_STRETCH`/`MAX_STRETCH` en minstens
  4 ms; de plek mag alleen zo ver dat het voor elke region klopt.
- `moveMarker`: in elke region met een marker bij die plek dezelfde verschuiving in kwartnoten (fasevast), begrensd.
- `removeMarker`: blijven alleen ankers over die niets verschuiven, dan gaan de markers weg.

Scherm: `AudioEditor.tsx` (`audioeditor.css`, teksten `src/i18n/audioEditor.ts`). Eén canvas zo breed als het beeld, sticky
in een scrollvlak, getekend buiten React; tijdens slepen tekent het venster zelf (`live.drag`), loslaten stuurt één
wijziging. Golfvormen via `rangePeaks` (de motor, of de browser), getekend zoals het klinkt: per pixel de kwartnoot, dan de
seconde in het bestand. EditWindow: `openAudioEditor` (gekozen regions; de eerste klik van een dubbelklik maakt de keuze
één, dus `lastMulti` onthoudt die van vlak ervoor), `audioRows`, `editAudioRows` (één `update`).

Motor en export: niets nieuws. De markers zijn dezelfde als die van kwantiseren (`Region.elastic.markers`), de motor rekent
ze al (`elasticWarp`, verify:parity variant `warp`).

## Testen

- `pnpm verify:theory` (`scripts/verify-audioeditor.ts`): twee microfoons, de een links bijgesneden en 3 ms later; samen
  één plek per aanslag, een marker zetten verschuift niets, hoe ver (met de hand uitgerekend), verschuiven geeft dezelfde knik
  op de tijdlijn voor de motor, het 3 ms-verschil blijft, begrenzen, weghalen, een gewone region, vergrendeld, al
  gekwantiseerde markers.
- `tests/e2e/audioeditor.mjs` (nagebootste app met aanslagen, Chromium en WebKit): dubbelklik opent, twee gekozen regions
  onder elkaar, een aanslag slepen geeft op beide dezelfde marker, dubbelklik haalt hem weg, undo, transponeren, Q, los en
  terug, Mix. `SHOT=<map>` voor beelden, `DEVLOG=1` voor `public/devlog/audio-editor.jpg`.

## Nog niet

- Een marker op een plek waar niet elke region er een heeft, verschuift alleen in de regions met een marker daar.
- Slices (Beat Detective "separate") en kwantiseren van alleen een stuk in de editor.
- Meer markers tegelijk kiezen en verschuiven.
