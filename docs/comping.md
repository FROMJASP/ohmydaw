# Comping per stuk

Stap 4 van de lijst na `docs/gaten.md` (4-12-2026, app 0.194.0). Zoals Quick Swipe Comping in Logic: over een takebaan
vegen zet dat stuk van de take in de comp, los van maatgrenzen, met een korte crossfade op elke naad.

## Wat er al was

De takebanen (pijltje of "N takes" in de spoorkop) kozen per hele maat: slepen over maten legde een region uit die take
op het spoor (`place`), zonder fades. Meerdere comps per spoor (`src/lib/comps.ts`) en takes verbergen bestonden al en
blijven zoals ze waren.

## Gebruik

- **Vegen** over een take: het stuk volgt het raster (Grid); met Alt (de actie `free` uit Mouse, per DAW anders) vrij.
- **Klikken** zonder vegen: het hele stuk van de comp onder de muis wordt deze take (zonder comp: de maat).
- Op elke naad met een andere take een crossfade van 10 ms (`COMP_XFADE`) in de vorm van de laatst gekozen crossfade
  (`StudioState.xfadeKind`, standaard gelijk vermogen). Een stuk dat naadloos aansluit op hetzelfde stuk van dezelfde take
  wordt er één region mee, dus terugvegen geeft weer één region zonder fades.
- Wat uit een take klinkt licht op zijn baan op, per stuk; tijdens het vegen het geveegde stuk.
- Elke veeg is één undo-stap ("Comp").

## Hoe

`src/lib/compSwipe.ts`, zonder React:

1. Crossfades waarvan de naad binnen het nieuwe stuk ligt gaan eerst terug naar een naad zonder overlap
   (`crossfade(..., 0)`), anders bleven er snippers van 5 ms over.
2. `place` legt het stuk erin en snijdt bij wat eronder lag.
3. Links en rechts: hetzelfde bestand naadloos aansluitend (zelfde take, offset, volume, toon, niet elastisch, geen
   lijn of effecten) smelt samen.
4. Op een naad met een andere region: `crossfade` (de linker loopt door, de rechter begint eerder, elk de helft; wat de
   ene kant niet kan, aan het begin van een bestand bijvoorbeeld, neemt de andere over). Een gat krijgt niets.

`clickSpan` geeft het stuk voor een klik, `litSpans` wat oplicht. `pick` in EditWindow rekent de offset in het bestand
zoals vroeger (de maat van de opname, of de tempokaart).

## Testen

- `scripts/verify-compswipe.ts` (in `verify:theory`), met de hand uitgerekend op 120 tellen per minuut: een stuk in het
  midden met twee crossfades, hetzelfde stuk terug (de oude region), aansluiten op hetzelfde stuk, lege comp, een gat,
  het begin van een bestand, klikken, oplichten.
- `.qa-out/site/comping.mjs`: twee opnames op één spoor, vegen op het raster, Alt-vegen vrij, een klik, terugvegen,
  undo, met de verwachte regions tot op de microseconde. `DEVLOG=1` maakt `public/devlog/comping.jpg`.

## Per DAW (6-12-2026, app 0.236.0)

Jasper: "Comping is ook anders in iedere daw moeten we deze verschillende opties niet ook hebben?" Daarom een keuze
**Comping** per indeling (`Layout.comping`, dus per workspace): Customize, kaartje Takes (rij `layout.comping`, `CompingRow.tsx`)
of rechtsklik op de comp-balk boven de takebanen. De indelingen Pro Tools, Logic en Ableton nemen hun stijl mee. Het
model blijft één: regions per comp (`compSwipe`, `comps.ts`); een stijl bepaalt alleen weergave en bediening
(`src/lib/compStyle.ts`). Geen logo's of iconen van anderen.

### Onderzoek

Bronnen: Apple Logic Pro-handleiding (take folders, Quick Swipe Comping, Flatten and Merge), Avid Pro Tools User Guide
(playlists), Sound On Sound en Production Expert (Pro Tools-sneltoetsen), Steinberg-help en forum (Cubase lanes, Comp
tool), Ableton Live 12 manual hoofdstuk 21 (Comping), Fender Studio Pro / Studio One-handleiding (Track Layers, Comping),
REAPER 7-blog en tutorials (fixed item lanes). Wat met * is gemarkeerd kwam niet uit een officiële bron die we konden lezen.

| DAW | Hoe het eruitziet | Hoe je kiest | Sneltoetsen (Mac) | Verder |
|---|---|---|---|---|
| Logic Pro 11 | Take folder: bovenaan de comp-region, daaronder de takes; gebruikte stukken helder, de rest gedimd; elke take een eigen kleur*, comps "Comp A"* | Quick Swipe: vegen zet meteen; tijdens vegen Position en Length | Option-Q swipe aan/uit | Duplicate/New comp, Flatten, Flatten and Merge, Export active comp to new track |
| Pro Tools | Playlists-weergave: main boven, alternatieven eronder (Track.01, .02), per baan solo en een pijltje omhoog | Eerst een tijdselectie in een baan, dan het pijltje of de toets (Copy selection to main playlist) | Option+Shift+Up promoten, Option+Cmd+Shift+Up/Down versies van een clip doorlopen, Ctrl+\ nieuwe playlist | Loop record naar playlists, waardering 1 tot 5, filteren |
| Cubase 14 | Show Lanes: een baan per take, de laatste opname speelt; ongebruikt grijs* | Comp tool: klik of veeg op een baan, meteen | geen standaard | Cleanup lanes, lanes naar track versions |
| Ableton Live 12 | Take lanes onder de hoofdbaan; gebruikt in de spoorkleur, ongebruikt zonder kleur; luisterknop per baan | Bereik kiezen en Enter (Copy selection to main lane), of vegen in Draw mode | Enter, Cmd+Up/Down andere take voor de selectie, Cmd+Option+U lanes tonen, T luisteren | Delete unused take lanes |
| Studio One 7 | Lagen onder het spoor, Layer 1, 2 ... van boven naar onder | Over een laag slepen zet meteen (Range tool), of kiezen en het pijltje "Copy ranges to track"; Activate zet een hele laag | Option+wiel of G/D een andere laag voor een stuk | Record takes to layers, Unpack layer to track |
| REAPER 7 | Fixed item lanes met knop per baan; comp-banen met letters* | Comp-baan aanmaken, dan comp areas trekken op de bronbanen, meteen | T/Shift+T takes (oude takes) | Meerdere comp-banen |

### Wat wij hadden (0.194.0) en wat elke stijl doet

Wij hadden één stijl: takebanen onder het spoor, nieuwste boven, vegen zet meteen, gedimd wat niet klinkt (OhMyDAW).
Nu (`COMP_STYLE` in compStyle.ts):

| Stijl | Volgorde | Kiezen | Weergave |
|---|---|---|---|
| OhMyDAW | nieuwste boven | vegen | gedimd wat niet klinkt |
| Logic Pro | nieuwste boven | vegen, vakje met Position/Length (zoals Logic: 1 3 3 157, ticks van 240 per zestiende) | letter van de comp, namen "Comp A", elke take een eigen kleur (op zijn baan en op de comp in het spoor, `tint` in LaneCanvas, niet bewaard), naam in een gekleurd label |
| Pro Tools | nieuwste boven | slepen of klikken kiest (licht op), pijltje of `compPromote` zet; pijltje zonder keuze zet de hele take | namen Spoor.01, .02; niets gedimd |
| Cubase | oudste boven | vegen | ongebruikt zonder kleur |
| Ableton Live | oudste boven | kiezen, dan `compPromote` (Enter in de Ableton-set) | namen in labels, ongebruikt gedimd |
| Studio One | oudste boven | vegen, of het pijltje: de hele laag | namen Layer 1, 2 |
| REAPER | oudste boven | vegen | letters, ongebruikt zonder kleur |

Commando's (TEMPLATE_REV 32, Edit in het macOS-menu): `compPromote` (OhMyDAW Mod+Alt+Up, Pro Tools Alt+Shift+Up,
Ableton Enter), `compPrevTake`/`compNextTake` (het stuk van de comp onder de cursor of de gekozen region uit de take
erboven of eronder, in de volgorde van het scherm; een take die het stuk niet helemaal heeft slaat hij over; OhMyDAW en
Pro Tools Mod+Alt+Shift+Up/Down, Ableton Mod+Up/Down). Niet gedaan: Flatten (de comp is al gewone regions), solo per baan
(luisteren per take bestond al), waarderingen.

Testen: `scripts/verify-compstyle.ts` (in `verify:theory`: letters, kleuren, volgorde, namen, promoten, take per stuk,
Position/Length uit het beeld van Logic), `tests/e2e/compstyles.mjs` (elke stijl, Chromium en WebKit). Beelden:
`.qa-out/designs/hub/ba/comping-7/`.
