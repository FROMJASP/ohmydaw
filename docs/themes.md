# Thema's en uiterlijk per DAW

Jasper (5-12-2026): thema's die de gebruiker kiest, gebaseerd op de paletten van de DAW's die mensen
gewend zijn, in donker en licht; gebruikers maken zelf eenvoudig een thema; een thema is gewoon tekst
(op het account in de database); en ook de vorm (regions, MIDI-clips, piano roll, spoorkoppen) moet
kunnen lijken op wat iemand gewend is.

## Hoe het werkt

**Elke kleur is een token.** De studio-CSS (`studio.css`, `midi.css`, `src/components/studio/*.css`) bevat
geen enkele vaste kleur meer. De 1406 kleuren die er stonden zijn in één keer omgezet naar 208 tokens
(`src/lib/themeSlots.ts`): de naam is de soort plus de lichtheid in procent (HSL) in OhMyDAW Dark.

| Voorvoegsel | Soort | Voorbeeld |
|---|---|---|
| `--bg<L>` | vlak (achtergrond, verloop) | `--bg23` is het venstergrijs `#3a3a3c` |
| `--ln<L>` | lijn (rand, outline, schaduw, stroke) | `--ln7` is de donkere rand `#111` |
| `--tx<L>` | tekst (`color`, tekst-`fill`) | `--tx89` is de gewone tekst `#e4e4e4` |
| `--red<L>`, `--orange<L>`, ... | kleurfamilie (rood, oranje, geel, groen, cyaan, blauw, paars, roze) | `--green64` is de LCD-groen |
| `--ovl`, `--shd` | laagje licht en schaduw (`color-mix(in srgb, var(--ovl) 7%, transparent)`) | wit en zwart in donker |

Een vlak, lijn of tekst met dezelfde lichtheid krijgt hetzelfde token, ook als het een andere zweem had
(`#1d1d1f` en `#1d1d1d`). Het thema OhMyDAW Dark geeft toch precies de oude kleuren terug: elk token
onthoudt zijn kleur en het verschil met de schaal wordt bij elk thema opgeteld (`slotColor`).

**Een thema zet ankers, geen 208 kleuren.** `Theme = { v: 1, id, name, mode: "dark" | "light", tokens }`
(`src/lib/themeClean.ts`, zonder React, ook op de server). De tokens van een thema:

- **Vlakken** op de lichtheidsschaal: `shade` (0), `deep` (8), `well` (11), `timeline` (15), `panel` (18),
  `window` (23), `raised` (35), `bright` (59), `white` (100). Elk `--bg<L>` ligt tussen twee ankers.
- **Lijnen**: `lineDeep` (0), `line` (7), `line2` (15), `lineHi` (29), `lineBright` (100).
- **Tekst**: `inkDeep` (0), `inkOn` (12, donkere tekst op iets lichts), `inkDim` (33), `ink3` (54),
  `ink2` (71), `ink` (89), `inkHi` (100).
- **Families**: `red`, `orange`, ... Een andere basiskleur schuift elke kleur van die familie mee
  (tint, verzadiging en lichtheid).
- **Accent**: `accHi`, `accLo`, `accInk`, `sel`, `selbg`, `seltrk`, `accText`, `hl`, `hlInk`. Gelden
  alleen zolang je bij de indeling geen eigen accentkleur koos (`html:not([data-accent])`).
- **Rollen**, los van de familie: `rec`, `solo`, `mute`, `input` (knoppen die aan staan: licht boven,
  de kleur onder, tekst die leest), `meterLo`, `meterMid`, `meterHi`, `playhead`, `cursor`, `selRange`
  (tijdselectie), `gridBar`, `gridBeat`, `header` (spoorkop), `button` (knoppen in spoorkop en strook die uit staan:
  verloop en tekst volgen uit die ene kleur; zonder deze rol zoals altijd, met deze rol zet `themeCss` er een regel bij). In Logic is demp blauw, in Cubase geel,
  in Ableton is solo cyaan: daarom rollen en niet de familie (die kleurt ook waarschuwingen).

Wat een thema niet zet komt van het basisthema van zijn modus (`DARK` of `LIGHT`). In een licht thema
worden de donkerste vlakken het lichtst (de tijdlijn wit, panelen grijs), blijven lichte vlakken licht
(witte toetsen), worden lijnen donkerder dan hun vlak en `--ovl` zwart.

**Veilig.** Een thema van buiten (bestand, account) gaat door `cleanTheme`: alleen `#rgb` of `#rrggbb`
per bekend token, een id van `[a-z0-9-]`, een naam tot 60 tekens. In de CSS komt nooit iets anders dan
die kleuren (`themeCss`).

**Toepassen.** `<style id="omd-theme">` in `<head>` (`applyTheme` in `src/lib/theme.ts`). De
omgerekende CSS staat ook in localStorage (`ohmydaw-theme-css`), zodat `THEME_SCRIPT` in de root-layouts
hem zet vóór de eerste tekening. De studio-layouts hebben OhMyDAW Dark als stylesheet zonder gewicht
(`:where(:root)`) voor wie nog niets bewaarde. Canvassen (`LaneCanvas`) lezen hun kleuren met
`themeColor("--bg8")` (één keer per thema) en tekenen opnieuw bij `onThemeChange`.

**Bewaren.** Welk thema geldt staat in de indeling (`Layout.theme`), dus per workspace en met het account mee; eigen thema's in `ohmydaw-themes`,
weggegooide in `ohmydaw-themes-deleted`, en met een account in `users.prefs.themes` via `/api/prefs`
(`mergeThemes`: alles van beide behalve wat ergens is weggegooid, de nieuwste wint). Andere vensters
volgen via het `storage`-event. Als bestand: `.omdtheme` (de JSON), importeren geeft altijd een nieuw id.

**Delen (workspace-share).** Het formaat is het thema-object zelf; een gedeelde workspace kan het hele
object meenemen.

## Leesbaarheid (kwaliteitsronde 5-12-2026)

De sweep `tests/e2e/themesweep.mjs` vond in 14 van de 15 thema's tekst onder 2:1: de panwaarde, de faderschaal, de
randlabels van de panelen, het LCD-groen op een licht vlak, en de sectiekoppen in de mixer. Allemaal `--ink3` (of een
familiekleur als tekst) op een vlak waar die afleiding nooit naar keek. Opgelost in de afleiding zelf (`readable` in
`themeVars`), niet per element: elke tekst-token van lichtheid 50 en hoger wordt zo weinig mogelijk lichter (donker
thema) of donkerder (licht thema) tot hij op elk vlak waar tekst staat (de vlak-tokens van lichtheid 5 tot 30, de
spoorkop, de geselecteerde spoorkop en rij) 3:1 haalt, en vanaf lichtheid 65 (tweede en gewone tekst) 4,5:1. De
LCD-cijfers krijgen eigen rollen (`--lcd-1..3`) die op hun schermpje 4,5:1 halen; de rode minuten van Always recording
`--rec-text`. Ook OhMyDAW Dark verandert daardoor een fractie: de derde tekst ging van 2,7 naar 3:1 op een
geselecteerde spoorkop. Een eigen thema met slechte keuzes wordt net zo bijgesteld; de editor meldt welke kleuren
("Made readable: ..."). `verify-themes.ts` controleert het voor elk ingebouwd thema en een opzettelijk lelijk eigen
thema; `themesweep` (in `run.mjs`, dus in CI) faalt op tekst onder 3:1 in Edit, Mix, stemapparaat, Remote en een menu.

## De controle

`scripts/verify-themes.ts` (in `verify:theory`):

1. Geen vaste kleur (`#...`, `rgb(`, `hsl(`, `white`, `black`) in de CSS van de studio.
2. Elk `var(--bg..)`, `--ln..`, ... bestaat in `themeSlots.ts`; OhMyDAW Dark geeft elk token precies.
3. `cleanTheme` laat niets anders dan kleuren door; samenvoegen verliest niets.
4. Elk ingebouwd thema is leesbaar: tekst minstens 4,5 contrast op paneel, tijdlijn en venster (WCAG
   AA), tweede tekst 3, lijnen te onderscheiden.
5. TypeScript van de studio: per bestand niet meer vaste kleuren dan in `scripts/theme-baseline.json`
   (spoorkleuren en kleuren van de gebruiker mogen; zet ze dan in de baseline).
6. Ronde 5: de rollen `--hl-text`, `--count-text`, `--pre-text`, `--ll-text`, `--edge`, `--rec-off`, playhead, cursor,
   selectie en maatstreep halen hun drempel, en elke region (`clipColors.ts`) in elk thema, elke stijl en kleur.

**Een nieuwe kleur in de CSS**: neem een bestaand token van dezelfde soort en lichtheid. Past er echt
geen, zet er een in `themeSlots.ts` (de controle wijst het aan). Iets met een eigen betekenis (zoals
demp of de playhead) wordt een rol.

## Uiterlijk (stap 3)

Sinds 0.235.0 (docs/customize.md, ronde 3) staat alles van het uiterlijk over sporen en regions onder Customize > Tracks
(Edit tracks en Mixer tracks, met presets per DAW), Scrolling onder Preferences; Theme houdt alleen kleuren. Elke keuze is
een tegel met een getekend voorbeeld (`LookPreview.tsx`). Een DAW-thema kiezen zet de Tracks-preset van die DAW.

Naast de kleuren: `Layout.look` (`src/lib/look.ts`, `cleanLook`), dus per workspace en met het account mee,
gekozen in het themavenster onder Look. Op `<html>` als `data-clips`, `data-vel`, `data-density`,
`data-buttons`, `data-playhead`, `data-scroll`, `data-selection` (`applyLook`, en al in `ACCENT_SCRIPT` voor de eerste tekening); de CSS staat in
`src/components/studio/themes.css`.

| Keuze | Waarden | Wat het doet | Zoals |
|---|---|---|---|
| Clips | Filled, Title bar, Outline | Filled: de hele clip in de spoorkleur, golfvorm donker. Title bar: een donker vlak met de gekleurde naambalk, golfvorm en slagen in de spoorkleur. Outline: donker met een gekleurde rand en de naam in de kleur | Ableton, Cubase, Pro Tools; Logic en FL Studio; Bitwig-achtig |
| Velocity | Shade, Bar | Shade: een zachte aanslag is een lichtere noot. Bar: de noot vol, met een balkje onderin zo lang als de aanslag | Ableton, Logic; Cubase |
| Density | Compact, Normal, Roomy | Knoppen in de spoorkoppen en rijen in lijsten kleiner of groter | Ableton en REAPER compact; Studio One ruim |
| Buttons | Square, Round, Pill | De vorm van ●, I, S, M in de spoorkop | de meeste; FL Studio (lampjes) |
| Playhead | Line, Thick, With head | Een dunne of dikke lijn, of een lijn met een driehoek net onder de linialen (sticky, `--rulers-h`) | Pro Tools, Ableton; REAPER; Logic, Studio One |
| Scrolling | By page, Centered | Tijdens afspelen een pagina verder als de playhead de rand haalt, of de playhead in het midden en de tijdlijn schuift (`keepInView` in EditWindow). Of het beeld meegaat blijft Follow in het Play-menu | Pro Tools; Logic en Ableton met scrollen tijdens afspelen |
| Selection | Tint, Strong | Een tijdselectie als zachte tint, of als licht vlak met randen | de meeste; Ableton |
| Track names | Plain, Track color | Het naamveld in de spoorkop en het naambordje in de mixer gewoon, of gevuld met de spoorkleur (`--tc`, letters `--tci` via `inkOn`) | de meeste; Ableton, Cubase |

Jasper (5-12-2026): "hoe de playhead eruit ziet is trouwens ook een belangrijke voor veel mensen". De kleur van playhead,
cursor en selectie zijn rollen van het thema (`playhead`, `cursor`, `selRange`); de vorm hoort bij het uiterlijk.

Kleur naar aanslag of toonhoogte in de piano roll blijft een keuze van de piano roll zelf (het oogje),
niet van het uiterlijk: één handeling, één naam.

Tekenen: `LaneCanvas` leest `data-clips` (`clipLook`, opnieuw bij elke andere indeling) en tekent het vlak
(`clipFill`), de golfvorm en slagen (`inkInClip`) en de rand. De DOM-clips (MIDI-blokken, een stuk tijdens
slepen, staand bewerken) dragen `--tc` (de spoorkleur) en volgen met CSS. Een ingebouwd thema heeft een
eigen uiterlijk en **een ingebouwd thema kiezen neemt dat uiterlijk mee** (sinds 0.228.0; Jasper: Classic Pro Dark leek
"helemaal niet op pro tools", kleuren alleen zijn niet genoeg). Daarna is elke keuze onder Look vrij; "Also use its look"
zet het weer terug.

## Ingebouwde thema's

OhMyDAW Dark (standaard, precies zoals het was), OhMyDAW Light, en per DAW een thema "in de geest van",
met een eigen naam. De naam van de DAW staat alleen als uitleg in de kiezer ("feels like Pro Tools"),
net als bij de indelingen en sneltoetsen. We nemen geen logo's, iconen of tekenwerk over: alleen het
gevoel (kleuren, dichtheid, vorm), met onze eigen tekening.

| Thema | Lijkt op | Modus | Bron van de kleuren |
|---|---|---|---|
| Session Grey, Session Light | Ableton Live 12 | donker, licht | eigen themabestanden van Live (exact) |
| Workshop Dark, Workshop Light | REAPER 7, REAPER 5 | donker, licht | eigen themabestand van REAPER 7 (exact), 5 geschat |
| Classic Pro Dark, Classic Pro | Pro Tools (Dark, Classic) | donker, licht | geschat (ronde 2: middengrijs, zie Herkenbaarheid) |
| Aluminium | Logic Pro | donker | geschat (Logic heeft geen echt licht thema) |
| Console Dark | Cubase | donker | geschat (Cubase heeft geen licht thema) |
| Slate Dark, Slate Light | Studio One | donker, licht | geschat |
| Pattern Dark, Pattern Light | FL Studio | donker, licht | geschat |
| Modular Dark | Bitwig Studio | donker | geschat |

## Herkenbaarheid (ronde 2, 5-12-2026, app 0.228.0)

Jasper testte op Windows: "kies ik voor pro tools thema lijkt het helemaal niet op pro tools". Classic Pro Dark had vlakken
van `#232323` tot `#343434`, bijna gelijk aan OhMyDAW Dark, en het uiterlijk ging niet mee. Wat er veranderde:

- **Kiezen neemt het uiterlijk mee** (zie Uiterlijk), en het canvas van de tijdlijn let op `data-clips` zelf
  (`MutationObserver` in `LaneCanvas`), zodat clips meteen in de nieuwe vorm staan.
- **Rol `button`**: Pro Tools heeft lichtgrijze knoppen met donkere letters, Ableton en Cubase donkere. Geldt voor
  ●, I, S, M en Ø in spoorkop en strook die uit staan (`--btn-hi`, `--btn-lo`, `--btn-ink`).
- **Look `names`**: de spoornaam in de spoorkleur (Ableton, Cubase).
- **Palet-veld `deep`** (optioneel): de diepste vlakken (balk bovenin, linialen) los van `bg`, voor Pro Tools middengrijs.

Per DAW waar je hem aan herkent en wat het thema daarvoor zet (hex in `src/lib/themes.ts`, bron hieronder per DAW):

| Thema | Herken je aan | Belangrijkste keuzes |
|---|---|---|
| Classic Pro Dark (Pro Tools 2024 Dark) | middengrijs in plaats van bijna zwart, lichtgrijze S/M/I-knoppen met donkere letters, blauwige rasterlijnen, blauwe selectie, geel solo, oranje mute, groen/geel/rode meters | `bg #363636`, `timeline #4a4a4a`, `header #525252`, `button #a8a8a8`, `gridBar #6f8db8`, `selection #8fb3ee`, `solo #e3dc2b`, `mute #f2a531` |
| Classic Pro (Pro Tools Classic) | lichtgrijs, witte geselecteerde spoorkop, knoppen bijna wit, donkerblauwe selectie | `timeline #d0d0d0`, `button #e2e2e2`, `selection #4b6aa8` (sterk), `gridBar #5f82b8` |
| Session Grey/Light (Ableton Live 12) | naam in de spoorkleur, lichtblauwe sterke tijdselectie, oranje "aan", cyaan solo, compact | exact uit de .ask-bestanden; `names: color`, `selection: strong` |
| Workshop (REAPER 7) | grijze banen, gouden playhead (dik), teal edit-cursor en accent | exact uit Default_7.0; `cursor #339887`, `playhead #efc852`, `playhead: thick` |
| Aluminium (Logic Pro 11) | heel donker, regions met naambalk, ronde knopjes, playhead met kop, gele solo en blauwe mute | `clips: bar`, `buttons: pill`, `playhead: head` |
| Console Dark (Cubase 13/14) | zwarte rand, gekleurde spoornaam, gele mute en rode solo, aanslag als balkje | `names: color`, `velocity: bar`, `solo = rec #e2352d`, `mute #e8c034` |
| Slate (Studio One 6/7) | koel blauwgrijs, ruim, ronde knoppen, playhead met kop | `bg #232830`, `header #343c47`, `density: roomy`, `buttons: round` |
| Pattern (FL Studio 21/24) | groengrijs met een blauwe zweem, naambalk-clips, ronde lampjes, groene dikke playhead, rode selectie | `timeline #3a474e`, `clips: bar`, `buttons: round`, `playhead #9be564` |
| Modular Dark (Bitwig 5) | donkere panelen om een lichtere grijze arranger, oranje accent, zilveren geselecteerde spoorkop | `timeline #454545` boven `panel #262626`, `accent #ff8a1f` |

Bronnen: Ableton en REAPER exact uit hun themabestanden (links verderop). De andere zes zijn geschat: geen openbaar
themabestand. Pro Tools: Dark is "charcoal, not black" (postaudiotips), UI Theme Classic/Dark (pcaudiolabs), de rest uit
schermafdrukken van de Edit- en Mix-vensters van Pro Tools 2023 tot 2025 en de beschrijving hieronder; elke hex daar is
"approx.". Voor/na-beelden per thema (Edit en Mix): `.qa-out/designs/themes/voor` en `.../na`, gemaakt met
`node .qa-out/site/themeshots.mjs` (`E2E_BASE`, `OUT`, `ONLY`).

## Ronde 3: gemeten (5-12-2026, app 0.232.0)

Jasper na 0.228.0: Classic Pro Dark is beter maar "moet nog meer lijken", en hoe bepaal je dit? Vanaf nu zo: recente
schermafdrukken van de huidige versies (officiële productpagina's, handleidingen, What's New-pdf's van Avid; Sound On
Sound en Production Expert waar de maker niets plats publiceert), lokaal in `.qa-out/designs/daw-ref/<daw>/` met de bron
per bestand in `sources.json` (niet in de repo, niet publiceren buiten het bord voor Jasper), en de kleuren **gemeten**
met `node .qa-out/designs/daw-ref/sample.mjs <beeld> x,y,w,h=naam ...` (mediaan per kanaal en de meest voorkomende kleuren
in een vak). JPEG's van 1000 px (Cubase, REAPER, Studio One, FL) zijn over een vlak gemiddeld.

### Gemeten waarden

| | Pro Tools 2026 Dark | Logic Pro 11 | Ableton Live 12 | Cubase 14 | REAPER 7 | Studio Pro 8 / Studio One 7 | FL Studio 2025 | Bitwig 6 |
|---|---|---|---|---|---|---|---|---|
| Tijdlijn (banen) | `#b4b4b4` | `#141414` | `#303030`/`#343434` | `#242c38` | `#454545` (thema) | `#909498` | `#30444c` | `#242424` |
| Spoorkop | `#383838` | `#242424` | in de spoorkleur | getint, links een strook | getint | `#4c5054` | sterk getint | `#484848` |
| Gekozen spoor | naambordje `#fcfcfc` | `#404040` | lichtblauw | `#707074` | `#818989` | `#687078` | lichter | `#585858` |
| Maatlijn / tel | `#6880a0` / lichter | `#262626` | `#1c1c1c` | | `#151515` | `#84888c` / `#8c9094` | `#22343a` / `#283c44` | |
| Liniaal / balk | `#747c84` / `#404040` | `#141414` / `#2c2c2c` | `#363636` / `#2a2a2a` | `#1c1c20` / `#c4c4c8` | `#333333` | `#40484c` / `#303034` | `#3c4848` | `#303030` / `#606060` |
| Region vulling | pastel: `#b0d8b4`, `#acc8e4`, `#cca0c8` | vol: `#346ca8`, `#18a030` | vol: `#90a4fc`, `#5cfce8` | vol: `#fc5860`, `#fcd448` | vol | vol: `#fc2c2c`, `#f4fc34` | donker lijf `#403c48` | vol: `#fcfc24`, `#34c4fc` |
| Golfvorm | donkere spoorkleur `#702060`, `#30649c` | licht `#cce4fc` | bijna zwart `#1c2024` | bijna zwart `#183034` | licht | donkere tint `#680c0c` | licht | donkere tint `#58580c` |
| Naam van de region | donker label linksboven, wit | witte tekst, geen balk | balk in dezelfde kleur, zwart | balk, zwart | balk | in de kleur | gekleurde kopbalk | balk in dezelfde kleur |
| Selectie | clip `#84a8e4` | | `#b0ddeb` | | | `#3c7dd0` | rood | |
| Playhead | donker op licht | `#fcfcfc` met kop | `#edffae` | wit | `#efc852` | wit met kop | groen `#709464` | wit |
| Knoppen uit | lichtgrijs, donkere letters | `#343434` | `#1c1c1c` | `#4c6070` | `#4a4a4a` | `#5a5e62` | rond | `#606060` |
| Rec aan | | `#ec6064` | `#ff5559` | | | | | `#f01400` |
| Fader-kap | grijs | zilver `#9c9c9c` | driehoek | donker `#202024` | `#6c686a` | wit `#fcfcfc` | zilver | |
| Meter | groen op olijf | groen | `#00f758` | cyaan `#00e4e0` | `#00fc94` | groen | groen/geel | groen |
| Naambordje mixer | | spoorkleur `#1870b0` | spoorkleur | spoorkleur `#00acf0` | spoorkleur | spoorkleur `#0060e4` | | spoorkleur |

### Regions per DAW en wat ons uiterlijk ervoor doet

| DAW | Vulling | Golfvorm t.o.v. vulling | Naam | Look in OhMyDAW |
|---|---|---|---|---|
| Pro Tools | licht (pastel) | donkerder, in de spoorkleur | donker label linksboven | **Pastel** (nieuw) |
| Logic | vol verzadigd | lichter | witte tekst op de kleur, geen balk | **Bright** (nieuw) |
| REAPER | vol | lichter | balk | **Bright** |
| Ableton, Cubase | vol | bijna zwart | balk in dezelfde kleur | **Solid** (nieuw) |
| Studio One, Bitwig | vol | donkere tint van de kleur | balk / in de kleur | **Solid** |
| FL Studio | donker lijf | licht | gekleurde kopbalk | **Title bar** |

Geselecteerd: alle looks lichten op (`lit`); gedempt: doorschijnend (zoals Pro Tools en Logic). Randen: één donkere lijn
van 1 px, Outline 1,5 px in de kleur.

Nieuw in deze ronde (code): `Look.clips` heeft `solid`, `bright`, `pastel` (LaneCanvas `clipFill`, `inkInClip`, het
naamlabel in `body`; DOM-clips in `themes.css`); `Look.names` heeft `plates` (alleen de mixer, Logic) en `header` (hele
spoorkop getint, Cubase, REAPER, FL); rol `lanes` (de banen los van de schaal: de lichte tijdlijn van Pro Tools en Studio
One in een donker thema) en `cap` (fader-kap, regel via `themeCss`).

### Wat nog afwijkt (bord `ba ?set=themes-daw-3`)

- **Pro Tools**: spoorkoppen staan bij ons rechts (indeling; de indeling Pro Tools zet ze links), hun naambordje is groot en
  gecentreerd, de spoorkleur is een brede strook links, de linialen Key en Markers hebben hun eigen kleur (oker, groen),
  insert- en send-vakken staan in de kop. De mixer-afbeelding is zwak (geen goede bron).
- **Logic**: de spoorkop heeft een gekleurde nummerkolom en een icoon per spoor, de knoppen zijn kleine rechthoekjes met
  een verloop; onze kop toont ingang en takes.
- **Ableton**: Ableton kleurt de hele spoorkop, wij het naamveld; zijn fader is een driehoekje naast een smalle meter.
- **Cubase**: de projectzone is blauwer dan het venster eromheen, de koppen hebben links een felle kleurstrook; de
  MixConsole-stroken zijn zelf getint.
- **REAPER**: de koppen zijn bitmap-panelen met eigen vormen; wij tinten alleen.
- **Studio One**: de spoorkoppen zijn heel compact (Tiny) met de kleur in de nummerkolom; ons naamveld in de kleur is
  sterker dan bij hen.
- **FL Studio**: clips zijn patronen met een smalle kopbalk, de playlist heeft afwisselende maatvlakken; de mixer is een
  rij smalle stroken met LED's.
- **Bitwig**: zijn launcher-kolom tussen koppen en arranger hebben wij niet; de koppen zijn lichter grijs dan bij ons.

`fromDaw` in `src/lib/themes.ts` zet een palet uit het onderzoek om naar onze ankers en rollen. Tekst
wordt zo weinig mogelijk lichter of donkerder gemaakt tot hij leest (Ableton en REAPER hebben van
zichzelf minder contrast dan WCAG AA), een te donkere lichte tijdlijn (Ableton Light) iets lichter, en
een lichte geselecteerde spoorkop (Pro Tools, Bitwig) wordt een zweem als onze tekst er niet op leest.


## Ronde 4: sporen en regions (6-12-2026, app 0.233.0)

Jasper (6-12-2026): "Hoe de tracks en regions er qua ui/ux uitzien kunnen we dat ook overnemen?" Ronde 3 deed de kleuren
en de vulling van een clip; deze ronde de vorm. Bekeken in de beelden van `.qa-out/designs/daw-ref/` en het bord
`ba ?set=themes-daw-3` (DAW links, OhMyDAW rechts).

### Wat elke DAW doet

| DAW | Naam van een region | Golfvorm | Hoeken en randen | Marge in de baan | Spoorkop | Raster en banen |
|---|---|---|---|---|---|---|
| Pro Tools | donker label linksboven, wit, alleen zo breed als de naam | gevuld, donkere spoorkleur op pastel | recht, 1 px donkere rand | ja, 1 tot 2 px | brede kleurstrook links, groot naambordje, R I S M in een rij | lichte tijdlijn, dikke donkere lijn tussen sporen, blauwe maatlijnen |
| Logic | witte tekst op de kleur, geen balk | gevuld, licht op verzadigd | rond, ongeveer 5 px | ja, een paar px | gekleurde kolom met het spoornummer, icoon, M S R I, liggende fader | bijna zwart, zachte maatlijnen |
| Ableton | balk in dezelfde kleur met zwarte tekst, een lijn eronder | gevuld, bijna zwart | recht | nee, tegen de randen | hele kop in de spoorkleur, rechts van de banen | om de maat een iets donkerder vlak (`ArrangerGridTiles`) |
| Cubase | balk, iets donkerder dan het event | gevuld, bijna zwart | licht afgerond | nee | felle kleurstrook links, getinte kop | blauwgrijze projectzone |
| REAPER | balk bovenin het item | gevuld, licht | recht | nee | spoornummer in een kolom, getinte kop (bitmap) | grijze banen, lijn tussen sporen |
| Studio One | naam op de kleur, geen balk | gevuld met een donkere omtrek | rond | ja, klein | kleur in de nummerkolom, compact | lichte koel-grijze arrangement |
| FL Studio | gekleurde kopbalk op een donker lijf | dunne lijn, licht | recht | nee, tegen de randen | sterk getinte kop met de naam | om de maat afwisselende vlakken |
| Bitwig | balk in dezelfde kleur | gevuld, donkere tint | licht afgerond | nee, bijna | smalle kleurstreep links, lichte kop | donker, zachte maatlijnen |

Fades tekenen alle acht als een lijn van stil naar vol met de stilte donkerder; dat doen wij al. Een geselecteerde region
licht op of krijgt een rand; ook dat hebben we (`lit`).

### Wat ons uiterlijk ervoor doet

Zes nieuwe keuzes in `Look` (`src/lib/look.ts`), onder Customize > Theme, als `data-*` op html. Het canvas
(`LaneCanvas.tsx`: `R`, `PAD`, `titleOf`, `waveLook`, gelezen in `readLook` met dezelfde MutationObserver als de clips)
en de DOM-clips en spoorkoppen (`themes.css`, blok "ronde 4") lezen ze.

| Keuze | Waarden | Wat |
|---|---|---|
| `corners` | soft (3 px, OhMyDAW), square, round (6 px) | hoeken van regions en clips |
| `title` | auto (volgt de clips, zoals tot 0.232.0), bar, label, text | waar de naam staat; een balk op een volle vulling krijgt een donkere lijn eronder |
| `wave` | fill, outline | outline: zachte vulling plus de omtrek als lijn |
| `inset` | gap (2 px), flush (0,5 px) | marge boven en onder in de baan |
| `strip` | thin (6 px), wide (12 px), number (24 px met het spoornummer) | de kleur in de spoorkop; het nummer is een CSS-teller over `.lane.trk[data-track]`, dus de volgorde op het scherm |
| `grid` | lines, tiles | tiles: om de maat een vlak in `--grid-tile` (laag in `gridBg` van EditWindow, doorzichtig zonder tiles) |

| Thema | corners | title | wave | inset | strip | grid |
|---|---|---|---|---|---|---|
| Classic Pro (Pro Tools) | square | label | fill | gap | wide | lines |
| Session (Ableton) | square | bar | fill | flush | thin | tiles |
| Aluminium (Logic) | round | text | fill | gap | number | lines |
| Console (Cubase) | soft | bar | fill | flush | wide | lines |
| Workshop (REAPER) | square | bar | fill | flush | number | lines |
| Slate (Studio One) | round | text | outline | gap | number | lines |
| Pattern (FL Studio) | square | bar | outline | flush | thin | tiles |
| Modular (Bitwig) | soft | bar | fill | flush | thin | lines |

OhMyDAW Dark en Light blijven precies zoals ze waren (alle nieuwe velden op hun standaard). Een oude bewaarde look zonder
deze velden krijgt de standaard (`cleanLook`). `verify-themes.ts` eist dat elk DAW-thema geldige waarden heeft en dat geen
twee DAW's precies dezelfde vorm hebben; `tests/e2e/tracklook.mjs` kiest elk DAW-thema en controleert de attributen, de
breedte en het nummer van de kleurstrook, de rasterlaag, en op het canvas de hoek en de bovenrand van een region (dekking
van de pixel).

Voor/na: bord `ba ?set=tracks-regions-4` (de DAW, OhMyDAW 0.232.0, OhMyDAW nu). Beelden maken:
`E2E_BASE=http://localhost:4027 OUT=<map> node .qa-out/site/themeshots.mjs`.

### Wat nog afwijkt

- Ableton kleurt de hele spoorkop; wij het naamveld (`names: color`). Een hele gekleurde kop met al zijn knoppen leest niet
  in elke kleur.
- Logic en Pro Tools hebben een icoon per spoor; wij niet (geen eigen iconen van anderen).
- De dikke lijn tussen sporen van Pro Tools en de rijen van Logic: nog de gewone lijn.
- FL Studio tekent audio als dunne lijn; wij met `outline` een zachte vulling met omtrek.
- MIDI-blokken op de tijdlijn zijn DOM (`MidiClip.tsx`): hoeken, marge en naam volgen via `themes.css`, de noten niet.

## Ronde 5: leesbaarheid (6-12-2026)

Jasper: "Veel themas kloppen nog niet en vaak 2 kleuren op elkaar die niet passen waardoor leesbaarheid slecht wordt."
Ronde 3 en 4 maten alleen tekst. Deze ronde meet alles wat je moet kunnen zien, in elk ingebouwd thema, en lost het op bij
de bron (de afleiding in `themeClean.ts`, de rollen, of een verkeerde token in de CSS), nooit per thema per element.

**Gemeten** met `tests/e2e/contrast.mjs` (drempels met uitleg in `LIMITS`):

| Wat | Drempel |
|---|---|
| Tekst | 3:1 (de afleiding mikt op 4,5 voor gewone tekst) |
| Iconen (SVG fill/stroke, het sterkste deel) | 3:1, WCAG 1.4.11 |
| Rand van knop en invoerveld tegen zijn achtergrond | 1,5:1, of 0,075 in OKLab (dicht bij zwart rekent WCAG alles klein: #1a1a1a op #2a2a2c is 1,2:1 en goed te zien) |
| Aan tegen uit (zelfde knop, ook rand, ring, icoon en onderdelen) | 1,3:1 of 0,12 in OKLab (geel op grijs is wel anders) |
| Gekozen tegen niet gekozen (spoorkop, strook) | 1,15:1 of 0,06 in OKLab |
| Vloekende paren: twee verzadigde kleuren (chroma > 0,08) met meer dan 50 graden tintverschil | dan 4,5:1 |

Regions staan op een canvas en worden in Node nagerekend: `src/lib/clipColors.ts` is het rekenwerk dat LaneCanvas tekent
(vulling, golfvorm, naam, gekozen), en `verify-themes.ts` loopt 14.040 gevallen af: elk thema, elke clipstijl, elke plek
van de naam, elke spoorkleur van het palet, gekozen en niet. Naam 4,5:1 (`NAME_MIN`), golfvorm en slagen 2,5:1
(`WAVE_MIN`, een grote gevulde vorm; met 3 werd de lichte golfvorm van Logic donker), gekozen 1,25:1 tegen niet gekozen (`SEL_MIN`). Elke stijl kiest eerst zijn eigen kleur (de look van zijn
DAW) en schuift alleen als dat niet leest zo weinig mogelijk naar wit of zwart, eerst naar de kant die hij al op gaat.

`tests/e2e/themesweep.mjs` (CI) meet zo Edit met solo, demp, scherp, meeluisteren en Count In aan, een menu, Mix,
Session, stemapparaat, Remote, Export en Customize > Theme in elk thema. `.qa-out/site/themeaudit.mjs` doet alle 23
plekken (ook piano roll, partituur, Browser, analyzer, palette, dialoog, Undo History en elk onderdeel van Customize) met
een schermafdruk per plek. Gemeten in Chromium, met dezelfde meting voor en na: 0.240.0 (HEAD 3c7aafa) had 557 problemen
over de 15 thema's (343 randen, 160 tekst, 44 iconen, 9 aan/uit, 1 selectie; OhMyDAW Dark 14, Workshop Dark 56,
Pattern Light 54), nu 0 op alle 23 plekken. De CI-sweep is groen in Chromium en WebKit. Van de regions haalde met de
oude rekensom 7.231 van de 14.040 gevallen zijn drempel niet, nu alle.

### Wat in de afleiding veranderde (alle thema's)

- **Regions op het canvas** (`clipColors.ts`): de naam op een region zonder naambalk (Logic, Studio One) was altijd
  donker, want `inkOn` kreeg een `rgb(...)`-tekst en gaf dan zijn standaard terug. Een gekozen region in een lichte
  stijl (pastel van Pro Tools) werd niet lichter (al bijna wit) en dus niet te zien: is lichter maken te weinig, dan
  donkerder. De golfvorm haalt 3:1 op zijn vulling: in `bar` (FL Studio) stond een lichte golfvorm op een lichte
  vulling in Pattern Light, in `outline` een lichte naam op licht.
- **DOM-clips** (MIDI en drumblokken): de naam op een volle vulling is `--tci` (zwart of wit) in plaats van de lichte
  spoorkleur (Keys was roze op roze, 1,3:1, in Aluminium en Slate); noten en slagen gebruiken tekst-tokens in plaats van
  vlak-tokens (`--bg7`, `--bg96` keerden om in een licht thema: witte noten op een witte pastelclip in Classic Pro Dark).
- **Highlight als tekst** (`--hl-text`): `--hl` (groen of de accentkleur) stond op 35 plekken als tekst of icoon, in
  OhMyDAW Light 2,3:1. Nu een rol die `readable` op elk vlak naar 3:1 brengt; met een gekozen accentkleur mengt
  globals.css hem met de sterkste tekstkleur.
- **Count In, Pre-roll, LL** (`--count-text`, `--pre-text`, `--ll-text`): familiekleuren als tekst, nu rollen. In Session
  Light stond 1234 lila op lila (1,5:1).
- **Rand van bediening** (`--edge`, `EDGE_MIN`): keuzelijsten, invoervelden, zoekvelden en tags hadden een donkere lijn
  op een donker paneel (Aluminium 1,1:1) of een lichte op een licht paneel. `--edge` begint bij de lijnkleur van het
  thema en schuift tot hij op de panelen te zien is. Waar een vlak-token als rand stond (`--deep` in Export en het
  stemapparaat is in een licht thema het lichtste vlak, `--bg10` als rand van de balk) staat nu een lijn-token.
- **Op de banen** (`MARK_MIN`, `GRID_MIN`): playhead, cursor en de kleur van de tijdselectie 3:1 op de banen, maatstreep
  1,2:1. De selectie ligt er als tint van 14 of 34% overheen, dus de kleur zelf moet sterk zijn.
- **Opname-stip op een knop die uit staat** (`--rec-off`): rood op de grijze knoppen van een thema met eigen knoppen.
- **Always recording** las zijn kleuren één keer en hield die van het vorige thema (een lichtgrijze baan in Session Grey,
  een zwarte in Session Light). Nu opnieuw bij elk thema (`onThemeChange`).
- **Verkeerde tokens**: Undo History zette witte tekst op `--sel` (licht in OhMyDAW Dark): nu `--acc-ink`; rijnummers,
  de oude naam in Rename en het + in de Browser stonden op een gedimde token (onder 50): nu `--tx54`; het zoekveld van
  Customize had een schaduw als vlak (`--shd` is in een licht thema grijs): nu `--bg12`. De gekozen tab, plek en
  workspace in Customize krijgen het selectievlak (`--selbg`) in plaats van een laagje van 7 tot 10%.

### Per thema

| Thema | Wat er mis was | Opgelost |
|---|---|---|
| OhMyDAW Dark | Undo History: witte tekst op lichtgrijze selectie (1,5:1); rijnummers 2,4:1; keuzelijsten in Session onzichtbaar | `--acc-ink`, `--tx54`, `--edge`; verder ongewijzigd |
| OhMyDAW Light | groen als tekst 2,3:1 (Export, tags); gekozen spoorkop gelijk aan de rest (1,01:1); invoervelden zonder rand; drumslagen en noten wit op licht | `--hl-text`, `seltrk` #b4c9f0 (thema), `--edge`, tekst-tokens voor noten |
| Session Grey (Ableton) | Always recording lichtgrijs; Undo History wit op oranje 1,8:1; rijnummers | cache, `--acc-ink`, `--tx54` |
| Session Light (Ableton) | 1234 lila op lila; cursor blauw op grijs 1,4:1; Keys roze op roze | `--count-text`, `MARK_MIN`, `--tci` |
| Workshop Dark (REAPER) | cursor 2,7:1; Undo History wit op teal 2:1; + in de Browser 1,9:1 | `MARK_MIN`, `--acc-ink`, `--tx54` |
| Workshop Light (REAPER 5) | cursor 2,9:1; 1234 1,7:1; tags 2,4:1 | `MARK_MIN`, `--count-text`, `--hl-text` |
| Classic Pro Dark (Pro Tools) | tijdselectie op de lichtgrijze banen 1,16:1; gekozen pastel region bijna wit; witte MIDI-noten op pastel; pan-wijzer blauw op grijs | `MARK_MIN`, `selectedFill`, noten donker op pastel, wijzer `--hl-text` |
| Classic Pro | gekozen icoon 1,4:1; 1234 1,5:1; tags 2,8:1 | `--hl-text`, `--count-text` |
| Aluminium (Logic) | naam op een gekozen region onzichtbaar; Keys roze op roze 1,3:1; Always recording lichtgrijs; maatstreep 1,22:1 | `clipColors.ts`, `--tci`, cache, `GRID_MIN` |
| Console Dark (Cubase) | Undo History wit op cyaan 2,4:1; rijnummers | `--acc-ink`, `--tx54` |
| Slate Dark (Studio One) | cursor 1,9:1 en maatstreep 1,17:1 op de lichte banen; rode stip op grijze knop 1,7:1; blauw accent als tekst 2,2:1 | `MARK_MIN`, `GRID_MIN`, `--rec-off`, `--hl-text` |
| Slate Light (Studio One) | Keys roze op roze; knoppen zonder rand | `--tci`, `--edge` |
| Pattern Dark (FL Studio) | keuzelijsten en tags zonder rand | `--edge` |
| Pattern Light (FL Studio) | playhead groen 2,7:1; lichte golfvorm op lichte `bar`-clip; Always recording zwart | `MARK_MIN`, `clipColors.ts`, cache |
| Modular Dark (Bitwig) | tags en keuzelijsten zonder rand; rode stip 1,5:1 | `--edge`, `--rec-off` |

Elk DAW-thema houdt zijn gemeten kleuren uit ronde 3; alleen de paren hierboven schuiven, zo weinig als nodig. Voor/na:
bord `ba ?set=themes-readable-8`.

---

Research date: 5-12-2026. Goal: recreate the general feel (colors, density, clip and button style) of eight DAWs with our own drawing. No logos, no artwork, no brand names in theme names.


## Ronde 6: spoorkop en kleuren per DAW (23-12-2026)

Jasper: "kan je niet onze eigen versie maken en dan precies zoals ze zijn in andere daws?" en "het gaat echt om alles wat de
kleur maakt, opacity rgb etc". Goedgekeurd op bord heads-3.

- **`Look.head`** (`HEADS` in look.ts): `signal` (onze eigen), `pro` Pro Tools, `aluminium` Logic, `session` Ableton, `modular`
  Bitwig, `console` Cubase, `workshop` REAPER, `slate` Studio One, `pattern` FL Studio. Opbouw per stijl in `TrackHeadBody`
  (TrackHead.tsx), uiterlijk in `heads.css`. Zit in de presets en de thema's, geen losse rij in Customize.
- **Meter los van de fader**: `HeadMeter` (MeterFader.tsx). In `signal` is hij de kleurstreep; in `aluminium` loopt hij door de
  schuif. Rechtsklik op een fader > Meter in track headers geldt ook hiervoor.
- **Kleuren zijn rollen** van het thema: `row`, `rowSel` (tweede vlak van de kop), `field` (keuzevelden), `level` (volume),
  `tile` (om de maat). heads.css staat overal onder `html:root[data-head]`, zodat de volgorde van de CSS-bestanden niet uitmaakt.
- **Spoorkleuren** (`trackColors.ts`): elke stijl zijn eigen palet. In het project staat de basiskleur (of niets); `trackColor`
  tekent de kleur op die plek in het palet van nu. Een zelfgekozen kleur blijft. Nieuwe code: nooit `tr.color ?? ...`.
- **Regions** (clipColors.ts), vulling en golf gemeten met `.qa-out/designs/daw-ref/measure.mjs`:

| Stijl | Vulling | Golfvorm |
|---|---|---|
| `line` (OhMyDAW) | 24% kleur over de baan, 2 px lijn | de kleur |
| `pastel` (Pro Tools) | 38% kleur op wit | de kleur; naam wit vet op 43% zwart |
| `bright` (Logic) | de kleur | 26% kleur op wit, 1,6x verzadigd |
| `ink` (Ableton) | de kleur | #1e1f23; naam 24% van de kleur |
| `solid` (Bitwig, Cubase, Studio One, REAPER) | de kleur | 36% van de kleur; REAPER met `plate` als naambalk |
| `bar` (FL Studio) | 48% kleur over de donkere bodem | 25% kleur op wit, 2x verzadigd |

`verify-themes.ts` vergelijkt 18 gemeten paren (hoogstens 28 van 255 per kanaal anders). De Cubase-waarden komen uit een klein
beeld en zijn dus minder zeker. Een indeling van voor deze ronde wordt herkend aan zijn vorm (`upgradeLook`). Tests:
`tests/e2e/headfit.mjs` (elke stijl op vier hoogtes, niets over elkaar), `tracklook.mjs`; beelden `.qa-out/site/headshots.mjs`.

## How reliable is this

| DAW | Source of hex values | Confidence |
|---|---|---|
| Ableton Live 12 | The real default theme files `Default Dark Neutral Medium.ask` and `Default Light Neutral Medium.ask` (Live 12), copied in public GitHub repos | High: exact values, named keys |
| REAPER 7 | The real `Default_7.0_unpacked.ReaperTheme` (color section), converted from Windows COLORREF (0x00BBGGRR) to hex, with the official key descriptions from ReaTeam | High for arrange/MIDI/meters/cursors; TCP/MCP panels and M/S/R buttons are bitmap images in REAPER, so those are approx. |
| REAPER 5 classic (light) | Two real keys from `Default_5.0_unpacked.ReaperTheme`, rest approx. | Medium |
| Pro Tools, Logic, Cubase, Studio One, FL Studio, Bitwig | No public theme files with defaults; estimated from screenshots, manuals and forum facts | Medium for structure and button colors, "approx." for every hex |

Facts confirmed in text sources (not only from memory):
- Cubase: Mute is yellow/amber, Solo is red (same red as Record Enable). Steinberg forum thread, users asking for a swap option (still none in Cubase 16).
- Logic: Solo turns yellow, Mute turns blue/teal, Record red, Input monitoring orange. Apple Logic Pro help + same thread.
- Pro Tools: built-in "Dark" theme is charcoal, not black; switch is Preferences > Display > UI Theme (Classic or Dark). With Solo In Place, other tracks' mute buttons turn dark orange ("implied mute").
- Bitwig: unselected track header is charcoal with light text and icon; a selected header switches to a light silver background with dark text. No official theme system, only contrast controls.
- Studio One: Preferences > Appearance has Hue Shift, Saturation, Luminance, Contrast; arrangement background can be set apart from the main background; Luminance to 100% gives a white UI.
- FL Studio: Options > Theme (F10): Hue, Saturation, Brightness, Contrast, plus a "Light mode" option; themes are saved as files.
- Cubase: no light theme; colors limited on purpose to a range of greys; top menu bar stays black.
- Logic: no full light UI; the Piano Roll has a "Bright Background" option and the Tracks area background can be changed in View settings.

---

## 1. Ableton Live 12 (Default Dark Neutral Medium / Default Light Neutral Medium)

Live ships theme files per Appearance (Dark/Light/...) and Tone (Neutral/Warm/Cool) and contrast (Medium/High). Below: Neutral Medium. All values exact from the `.ask` files.

### Palette (dark | light)

| Purpose | .ask key | Dark | Light |
|---|---|---|---|
| App background behind panels | Desktop | #2a2a2a | #818181 |
| Panels, track headers, browser | SurfaceBackground | #363636 | #a5a5a5 |
| Hover / highlighted surface, take lane highlighted | SurfaceHighlight | #464646 | #bcbcbc |
| Recessed areas (arrangement empty area, mixer area) | SurfaceArea | #242424 | #6e6e6e |
| Detail view (clip/device) background | DetailViewBackground | #3e3e3e | #c6c6c6 |
| Control (button, field) background | ControlBackground | #1e1e1e | #cfcfcf |
| Text primary | ControlForeground | #b5b5b5 | #121212 |
| Text disabled | TextDisabled | #757575 | #6e6e6e |
| Text on lit buttons | ControlOnForeground | #070707 | #121212 |
| Accent (lit buttons, "chosen", progress) | ChosenDefault | #ffad56 (orange) | #ffb901 (amber) |
| Secondary accent (alt, ranges, bipolar) | ChosenAlternative / RangeDefault | #03c3d5 (cyan) | #00eeff |
| Selection background (time range, selected item) | SelectionBackground | #b0ddeb | #cdf8ff |
| Selection, view not focused | StandbySelectionBackground | #637e86 | #abc6cb |
| Selection frame | SelectionFrame | #757575 | #3d3d3d |
| Record / arm | ChosenRecord | #ff5559 | #ff595f |
| Play / launch | ChosenPlay | #00d38d | #00faa3 |
| Cue / prelisten (blue) | ChosenPreListen | #3c6ab6 | #1a7df1 |
| Alert | ChosenAlert | #e76942 | #ff7d43 |
| Automation line | AutomationColor | #ff4d47 | #ea3c3c |
| Loop brace, ruler marks | LoopColor / ArrangementRulerMarkings | #919191 | #3d3d3d |
| Grid line (base, with alpha) | GridLineBase | #06060654 | #1010103f |
| Grid "tiles" (alternate bar shading, with alpha) | ArrangerGridTiles | #0a0a0a19 | #0f0f0f11 |
| Grid guide line (snap guide) | GridGuideline | #b5b5b5 | #121212 |
| Waveform | WaveformColor | #171717ef (near black) | #222222ef |
| Clip text | ClipText | #000000 | #000000 |
| Clip border | ClipBorder | #2a2a2a | #000000 |
| Velocity (max) / note max velocity | VelocityColor / MidiNoteMaxVelocity | #e95449 | #e95449 |
| Velocity selected/hover | VelocitySelectedOrHovered | #5b8cff | #5b8cff |
| Piano black key | PianoBlackKey | #464646 | #5a5a5a |
| Piano white key | PianoWhiteKey | #868686 | #f1f1f1 |
| Piano key separator | PianoKeySeparator | #464646 | #a5a5a5 |
| MIDI editor black-key row (alpha) | MidiEditorBlackKeyBackground | #07070726 | #22222226 |
| White-key row separator | MidiEditorBackgroundWhiteKeySeparator | #0a0a0a19 | #3d3d3d19 |
| Scale awareness (in-key highlight) | ScaleAwareness | #b595fc | #be98ff |
| Freeze | FreezeColor | #4391e6 | #4391e6 |
| Meter background | MeterBackground | #181818 | #242424 |
| Meter low / mid / hot / clip | Minimum, BelowZeroDecibel1, ZeroDecibel | #00f758 / #ffd100 / #ff0a0a | same |
| Scrollbar handle | ScrollbarInnerHandle | #696969 | #5b5b5b |

Default clip colors (Clip1 to Clip16, same in dark and light; this is the top row of Live's 70-swatch picker):
#8b7936, #999565, #b8ce93, #afb95b, #52ba46, #81d24c, #6baace, #4881aa, #954eb2, #ff5f80, #dc4848, #d66b18, #e0aa2a, #ffec75, #e7e6e6, #a0a0a0.
Note: Live draws these through blend factors (ClipBlendFactor 0.758), so on screen they look slightly muted.

Track buttons: track activator (numbered square, lit orange #ffad56 = playing, grey = muted), Solo (lit cyan/blue, ChosenAlternative), Arm (round-ish record button, lit #ff5559), monitor In/Auto/Off (segmented, lit orange).

### Look and layout
- Track headers on the right side of the arrangement (Live default), compact: about 22 px tall when folded (default ~ 1 line), grows with lane height. Name bar in the track color (full color fill on the name), then a row of small square buttons: number (activator), S, arm circle. Button shape: small square/rectangular, sharp-ish corners (1 to 2 px radius), text inside (number, "S", "C" for cue).
- Arrangement clips: body filled with a lighter/blended tint of the clip color, waveform drawn dark (#171717), a thin title bar on top in the full clip color with the name in black text. Clip style: fill (color body, dark waveform). Selected clip: inverted look (body turns selection light blue #b0ddeb).
- MIDI clips in arrangement: same fill, notes drawn as small dark bars (mini piano roll), scaled to the used pitch range.
- Piano roll (MIDI Note Editor): white-key rows plain, black-key rows slightly darker (#07070726 overlay), keyboard drawn with grey keys (#868686 white, #464646 black in dark). Notes are filled in the clip color; velocity shown by color saturation/opacity (low velocity notes fade toward grey, MinVelocityNoteBlendFactor 0.264, max velocity = full red-ish tint in Velocity view). Velocity lane below with stems. No note names on notes by default (pitch name shows on hover/selection). Grid lines low contrast, alternate bar tiles shading.
- Mixer (Session View): narrow strips (~60 to 70 px), meters thin, fader is a thin line with a small triangular cap; sends as small round knobs.
- Rulers: beat-time ruler on top, time ruler at the bottom of the arrangement, markings #919191.
- Fonts: Ableton Sans (since Live 11/12), small (about 11 px), very compact, flat, no gradients, no shadows.

Sources:
- Default Live 12 theme files: https://github.com/amydevs/AbletonLiveThemeConverter/tree/main/test_themes/live12 (also in https://github.com/phixion/ableton-themes)
- Theme folders and the Appearance/Tone mapping: https://cdm.link/live-12-themes-free/

---

## 2. REAPER 7 (Default 7.0 theme) and REAPER 5 classic

REAPER themes have a `[color theme]` section with named keys; the v7 default values below are exact (converted COLORREF to hex). Draw modes (alpha) given where they matter. The TCP/MCP panels themselves are images (WALTER), so panel and button colors are approx.

### Palette, v7 dark (exact unless marked)

| Purpose | Key | Value |
|---|---|---|
| Main window / transport bg | col_main_bg2 | #333333 |
| Main window text | col_main_text2 | #8c8c8c |
| Empty track list area | col_tracklistbg | #333333 |
| Empty mixer area | col_mixerbg | #333333 |
| Empty arrange area | col_arrangebg | #454545 |
| Track lane bg, odd / even | col_tr1_bg / col_tr2_bg | #424242 / #454545 |
| Selected track lane bg, odd / even | selcol_tr1_bg / selcol_tr2_bg | #515151 / #4f4f4f |
| Selected track control panel bg | col_seltrack | #818989 |
| Track panel text | col_tcp_text | #121a1d (dark text on the lighter panel images) |
| Timeline bg / fg / secondary | col_tl_bg / col_tl_fg / col_tl_fg2 | #333333 / #848484 / #6f6f6f |
| Time selection | col_tl_bgsel | #ffffff at low alpha (timesel_drawmode) |
| Loop area in timeline | col_tl_bgsel2 | #828888 |
| Edit cursor | col_cursor | #339887 (teal) |
| Play cursor | playcursor_color | #efc852 (gold) |
| Grid: measure / beat / between | col_gridlines2 / 3 / 1 | #000000 at ~75% / ~33% / ~35% alpha |
| Toolbar button "on" text (the accent) | col_toolbar_text_on | #1abc98 (teal-green) |
| Toolbar armed | toolbararmed_color | #14a08c |
| Media item bg (uncolored tracks) | col_mi_bg | #818989 |
| Media item bg selected | col_tr1_itembgsel | #b1b4b4 |
| Item peaks (waveform) | col_tr1_peaks | #1a1a1a |
| Item label text | col_mi_label | #2c2c2c |
| Razor edit fill / outline | areasel_fill / areasel_outline | #1fe9c0 / #00fbc9 |
| Markers / regions | marker / region | #a00000 / #508585 |
| VU bottom / mid / top / clip | col_vubot / vumid / vutop / vuclip | #00bfbf / #00daad / #00fe95 / #bb2500 |
| VU MIDI activity | col_vumidi | #ffc400 |
| Fader bg while automation records | col_fadearm | #c6113c |
| MIDI editor rows: naturals / sharps | midi_trackbg1 / midi_trackbg2 | #464646 / #3e3e3e |
| MIDI octave line | midioct | #2e2e2e |
| MIDI measure line | midi_grid2 | #ffffff at low alpha |
| MIDI selected pitch row | midi_selpitch1 | #42645e |
| MIDI piano keys | midi_pkey1 / pkey2 | #ffffff / #000000 |
| MIDI piano pane bg | midi_leftbg | #abb1b1 |
| MIDI ruler | midi_rulerbg | #444444 |
| MIDI note unselected / selected (outline) | midi_notebg / midi_notefg | #000000 / #ffffff |
| Muted note | midi_notemute | #800000 |
| MIDI editor cursor / end marker | midi_editcurs / midi_endpt | #339887 / #13bd99 |
| Docker tab selected / unselected | docker_selface / docker_unselface | #7d8989 / #2a2a2a |
| Envelope volume / pan | col_env2 / col_env4 | #40ffb3 / #ffaa2b |
| Record arm (button image) | n/a | approx. #d23c3c |
| Mute lit (button image) | n/a | approx. #d24b3c (red) |
| Solo lit (button image) | n/a | approx. #e0c341 (yellow) |
| Input monitor lit | n/a | approx. #5cb85c |

Default track colors: REAPER tracks have no color by default (items grey #818989, lanes grey). Its "random colors" / SWS palettes vary; a sensible REAPER-like set is approx.: #4e7fa8, #4fa37a, #a3a34f, #a3744f, #a34f4f, #8a4fa3, #4f9ea3, #7a8a99, #b35a7a, #6aa34f, #c08a3e, #5a6ab3.

### Look and layout
- Track control panel (TCP) on the left, default ~ 64 to 90 px tall per track with the v7 layouts (A/B/C), name field, then square buttons in a row: record arm (round red dot icon), mute "M", solo "S", FX, phase, I/O; a small horizontal volume and pan slider; meter vertical on the right edge of the TCP. Buttons are small squares with 2 px corners, text letters. v7 has a Theme Adjuster with "tint" for panels by track color and brightness/contrast controls.
- Items (clips): filled body. Uncolored: grey body #818989 with near-black peaks. Colored tracks tint the item body with the track color, peaks stay dark. Label (name) in a top strip inside the item (dark text), with take bar optional. Clip style: fill.
- MIDI items in arrange: notes as small bars in a contrasting color on the item body.
- MIDI editor: alternating naturals/sharps row shading (#464646 / #3e3e3e), octave lines, measure lines lighter. Notes default colored by velocity (blue = soft through to red = hard, the "velocity" color map), with a dark outline; option to show note names and velocity as text on notes. Velocity lane with bars below. Piano keyboard on the left in white/black.
- Mixer (MCP): strips ~ 70 to 90 px, inserts list on top, meters teal-green (bottom #00bfbf to top #00fe95), fader cap a small rectangular handle.
- Ruler: dark #333333 with grey numbers, region and marker lanes above.
- Density: compact; system UI font (Segoe UI / Helvetica/SF), ~11 to 12 px.

### REAPER 5 classic (light grey look)
Exact: col_arrangebg #bec0c0, col_tr1_bg #c4c6c6. Approx.: track panels light grey #b8bcbc, text near black #202424, selected track panel #e6e8e8, items grey-blue #9aa3a8 with dark peaks, cursor red-ish, play cursor near black. Very flat, light grey "spreadsheet" feel.

Sources:
- v7 default theme file (color section): https://github.com/nablaone/labs/blob/main/reaper-brut-theme/original/extracted/Default_7.0_unpacked.ReaperTheme (same file in https://github.com/inglar/reaper-v7-theme-inglar)
- Key descriptions: https://github.com/ReaTeam/ReaScripts-Templates/blob/master/Theme/theme%20variable%20descriptions%20table.lua
- v5 defaults: https://github.com/actondev/Reaper-Scripts/blob/master/legacy/deps/Default_5.0_unpacked.ReaperTheme
- Theme format: https://www.reaper.fm/sdk/walter/images.php , https://www.reaper.fm/sdk/advtheme/

---

## 3. Pro Tools (Dark theme 2020.3+ through 2025, and Classic)

All hex approx. from screenshots. Round 2 (5-12-2026): the first estimate below (charcoal `#232323` to `#343434`) was too
dark and read as OhMyDAW Dark. The current Dark values: window `#363636`, deepest bars `#2e2e2e`, panels `#424242`,
playlist `#4a4a4a`, track header `#525252` (selected `#6c6c6c`), track buttons light grey `#a8a8a8` with dark letters,
grid bar lines blue-grey `#6f8db8`, beat lines `#57616e`, edit selection blue `#8fb3ee`. Classic: playlist `#d0d0d0`,
buttons `#e2e2e2`. The table below is the first estimate, kept for reference.

### Palette

| Purpose | Dark (approx.) | Classic (approx.) |
|---|---|---|
| App background | #232323 | #a9a9a9 |
| Panels (rulers area, edit window frame) | #2c2c2c | #bdbdbd |
| Raised (buttons, fields) | #3a3a3a | #d4d4d4 |
| Edit window track area (playlist bg) | #343434 | #b9b9b9 (light grey) |
| Track header (name area) | #2b2b2b | #c4c4c4 |
| Selected track name plate | #d6d6d6 with dark text | #ffffff with black text |
| Lines / dividers | #1a1a1a | #8c8c8c |
| Text primary / secondary / disabled | #d8d8d8 / #9a9a9a / #5e5e5e | #111111 / #4a4a4a / #8a8a8a |
| Accent (focus, Grid/Nudge, edit tool on) | #4a8fe0 (blue) | #2f6fc9 |
| Edit selection (time range) | dark blue-ish overlay, approx. #3f6fb5 at ~45% | inverted area, approx. #4a5f8a at ~40% |
| Playback cursor | #f2f2f2 (thin line) | #000000 |
| Edit insertion cursor | blinking, #e0e0e0 | #000000 |
| Grid lines, bar / beat | #5a5a5a / #444444 (grid lines blue-tinted when Grid on: approx. #4f6f9a) | #7a7a7a / #9a9a9a, blue grid #6f8fbf |
| Record red (record-enable, transport) | #e0383c | #d82b2b |
| Solo lit | #d8e03a (yellow-green) | #e0e83c |
| Mute lit | #f0a030 (orange) | #f09a28 |
| Implied mute (Solo In Place) | dark orange #8a5a1e | #b07a3a |
| Input monitor "I" lit | #5cc95c (green) | #4dbb4d |
| Meters low / mid / hot | #34c934 / #e6d22e / #e53030 (green to yellow around -12 dB, red top) | same |

Default track/clip colors (Pro Tools palette is a large grid; default color coding assigns by track): approx. #6f6fd6 (blue-violet), #4f8fdc, #3fb6c9, #3fb37f, #6fc24a, #c7c43f, #e0a23a, #e06a3a, #d94c4c, #d14f9a, #a85ad1, #8a8a8a.

### Look and layout
- Track headers on the left; normal height ~ 64 px, "small" ~ 32 px, "mini" ~ 20 px, "jumbo/extreme" larger. A rounded name plate (pill-ish, selected = white), below it a row of small rounded-rectangle buttons with letters: record (round red dot), "I" (TrackInput), "S", "M"; plus playlist/timebase/automation popups. Buttons: small rounded rectangles (radius ~3 px). Track color as a narrow vertical bar on the left of the header.
- Clips: filled with the track color (when Color Coding: Clips "Tracks and MIDI channels"), waveform drawn dark (near black) in classic, in the 2020+ dark theme clip bodies are saturated color with dark waveform; clip name in a strip at the bottom of the clip (PT shows name at the bottom by default). Fades drawn as diagonal lines. Clip style: fill.
- MIDI clips in arrangement: notes drawn as small solid bars in a darker shade of the clip color.
- Piano roll (MIDI Editor): alternating row shading by black/white keys, keyboard on the left with realistic light/dark keys, notes filled with clip color; velocity as "velocity stalks" in a lane below and note shade gets darker/lighter with velocity (approx. "opacity"). Grid lines medium contrast, bars brighter.
- Mixer: classic narrow strips (~ 90 px "narrow" mode ~60 px), long fader with a grey rectangular cap with a center line, tall meters next to the fader (green/yellow/red), inserts A-E and F-J and sends as list slots on top.
- Rulers: stacked rulers (Bars|Beats, Min:Sec, Tempo, Meter, Markers) each with a label on the left; markers yellow.
- Fonts/density: compact, small sans (Helvetica/Arial-like ~10 to 11 px), information dense, many thin borders. Dark theme is charcoal, not black.

Sources:
- UI Theme switch (Classic/Dark): https://pcaudiolabs.com/dark-mode-in-pro-tools/
- Dark is charcoal: https://postaudiotips.beehiiv.com/p/protools-dark-mode-makeover
- Implied mute dark orange: https://www.soundonsound.com/techniques/pro-tools-solo-modes

---

## 4. Logic Pro (10.x / 11 / 12)

Logic has one dark UI (the old light "bright" set is gone since Logic X). The Tracks area background and the Piano Roll ("Bright Background") can be lightened, so the "light" variant below is a derived look, not an Apple theme. All hex approx.

### Palette

| Purpose | Dark (approx.) | Light-ish (bright tracks/editor, approx.) |
|---|---|---|
| App background | #1c1c1e | #2a2a2c (window chrome stays dark) |
| Panels (inspector, library) | #2a2a2c | #3a3a3c |
| Raised (buttons, fields) | #3c3c3e | #4a4a4c |
| Tracks area background | #2b2b2b | #c9c9c9 |
| Track header | #3a3a3a | #e2e2e2 |
| Selected track header | #575757 (lighter grey, light text) | #f4f4f4 with dark text |
| Lines | #151515 | #9e9e9e |
| Text primary / secondary / disabled | #e6e6e6 / #a0a0a0 / #636363 | #1d1d1f / #555555 / #9a9a9a |
| Accent (focus, on-state, LCD) | #3b9bff (blue, macOS) | #0a6fe0 |
| Cycle (loop) area | #e6c13c (yellow strip in ruler) | same |
| Marquee / time selection | white at ~20% over the regions | dark at ~15% |
| Playhead | #ffffff | #000000 |
| Grid bar / beat | #3f3f3f / #333333 | #ababab / #bdbdbd |
| Record | #ff3b30 | #ff3b30 |
| Solo | #f5c400 (yellow) | #f5c400 |
| Mute | #3aa0f0 (blue/teal) | #2f8ee0 |
| Input monitoring | #f39a1c (orange) | #f39a1c |
| Meters | #3fd04a green, #f2d33a yellow from about -6 dB, #ff3b30 red | same |

Default track colors (Logic assigns by track type, e.g. audio blue, software instrument green, drummer yellow, plus a 72+ swatch palette): approx. #3fa0ef, #55c271, #f2c94c, #f29e38, #ef6b4f, #e0508f, #a56be0, #5b6ff0, #33c4c4, #8bc34a, #c79a6b, #9aa0a6.

### Look and layout
- Track headers on the left, default height ~ 44 px, roomy; icon + name, then small rounded-rectangle buttons M, S, R (record, round dot), I (input monitor); a small horizontal volume and pan knob optional. Buttons: rounded rectangles (radius ~4 px), letters inside, lit with a solid color.
- Regions: body filled with the region color, name in a slightly darker title bar on top (white text), waveform drawn dark/black on the colored body by default (there is a setting for tinted waveforms). Clip style: fill (with header bar). Corners rounded ~3 px.
- MIDI regions: notes as thin dark lines (piano-roll miniature) on the colored body.
- Piano Roll: dark grey background with alternating black-key rows slightly darker, white keys lighter; option "Bright Background" (light grey). Keyboard on the left, realistic white/black keys. Notes are colored by velocity (cool blue for soft, green, yellow, orange, red for hard) and each note has a horizontal velocity line inside it, so "velocity: color" with a bar. Note names optional on notes.
- Mixer: channel strips ~ 70 px, top: settings, EQ thumbnail, inserts slots, sends; fader cap is a small grey rounded rectangle; meters thin green/yellow/red; pan knob round.
- Rulers: one ruler with bars/beats, yellow cycle strip, marker/tempo/signature global tracks above tracks.
- Fonts/density: SF Pro (system), ~11 to 12 px, normal/roomy, soft dark greys, subtle gradients gone since 10.x, macOS look.

Sources:
- Mute blue / Solo yellow: https://help.apple.com/logicpro/mac/10.1/en.lproj/lgcpbc21a09d.html
- Input monitoring orange, record red (user summary): https://forums.steinberg.net/t/who-wants-the-ability-to-switch-round-the-solo-mute-colours/746583
- Piano Roll Bright Background, Tracks background in View settings: https://support.apple.com/guide/logicpro/lgcp8e0207b2/mac

---

## 5. Cubase (12, 13, 14)

Cubase has no light theme; colors are a narrow range of greys by design (Preferences > Appearance / User Interface > Color Schemes, with "Basic Color" brightness sliders). Cubase 13/14 is notably darker and flatter. All hex approx.

### Palette

| Purpose | Dark (approx.) |
|---|---|
| App background / menu bar | #121212 (menu bar black) |
| Panels (inspector, zones) | #252525 |
| Raised | #363636 |
| Event display (project area) | #2c2c2c, alternating bar shading slightly lighter |
| Track list (header) | #2f2f2f |
| Selected track | #4a4f57 (light grey-blue) with white text |
| Lines | #1a1a1a |
| Text primary / secondary / disabled | #e0e0e0 / #9a9a9a / #5e5e5e |
| Accent (focus, on-state, selection highlight) | #3c8fe0 (blue) |
| Range selection | #4f7fbf at ~35% |
| Project cursor (playhead) | #ffffff (thin), handle on ruler |
| Locators range (cycle) on ruler | #4a78b5 band |
| Grid bar / beat | #4a4a4a / #363636 |
| Record enable | #e2352d |
| Solo | #e2352d (red, same as record) |
| Mute | #e8c034 (yellow/amber) |
| Monitor | #f08a24 (orange) |
| Meters | #35c14c green, #e8d23a yellow, #e5352d red (Cubase allows custom meter colors) |

Default event colors: Cubase default events use a neutral blue-grey (approx. #8597ad) until you color them; the 16-swatch project palette approx.: #d74b4b, #e57b33, #e0b734, #b8d23a, #5ac24f, #34b48a, #33b3c9, #3f86d8, #5b5fd6, #8a56d1, #c24fb8, #d4508a, #8c7a5a, #6e8a5a, #6a7a8c, #9a9a9a.

### Look and layout
- Track list on the left: default track height ~ 40 to 45 px; name, then small square buttons with icons/letters: Mute "M", Solo "S", Record enable (round dot), Monitor (speaker), Read/Write automation "R"/"W". Buttons: square with small radius (~2 px). Track color as a strip at the left edge and optional tint of the track header.
- Events: body filled with event color (light/medium tint), waveform drawn darker (near black/dark grey), name in a header strip at the top of the event. Clip style: fill.
- MIDI parts: colored body, notes drawn as small dark bars.
- Key Editor: alternating black/white key rows, grid lines low contrast, bar lines stronger. Notes colored by velocity by default (blue/green for soft through orange/red for loud), velocity lane below with bars; note names can show on notes at higher zoom.
- MixConsole: channel strips ~ 80 px, flat fader cap (small grey rectangle), meters thin with peak, racks (inserts, EQ, sends) above. Cubase 13 redesigned MixConsole with larger channel name and color.
- Rulers: dark, bars|beats, locators band in blue.
- Fonts/density: compact, Steinberg UI font (sans, ~11 px), many icons, dense toolbar.

Sources:
- Mute yellow / Solo red like record: https://forums.steinberg.net/t/who-wants-the-ability-to-switch-round-the-solo-mute-colours/746583
- Limited grey range, black menu bar, no light theme: https://forums.steinberg.net/t/cubase-14-top-menu-bar-in-black/984110 , https://forums.steinberg.net/t/how-do-i-make-cubase-colors-lighter/1002036

---

## 6. Studio One (6 / 7, now "Fender Studio Pro")

Appearance: Hue Shift, Saturation, Luminance, Contrast for the main background, and separate controls for the Arrangement (background, and since v4/v5 a separate arrangement brightness). Default has a cool blue-grey cast. All hex approx.

### Palette

| Purpose | Dark default (approx.) | Light (Luminance high, approx.) |
|---|---|---|
| App background | #24272b | #c9ccd0 |
| Panels | #2e3237 | #d7dade |
| Raised | #3b4047 | #e6e8eb |
| Arrangement background | #2a2e33 | #dfe2e6 |
| Track header | #33383e | #e1e4e8 |
| Selected track | #4a5462 (blue-grey) | #b9c6d8 |
| Lines | #1b1e21 | #a9aeb5 |
| Text primary / secondary / disabled | #e3e6ea / #9aa3ad / #5f666e | #15181b / #4c535b / #8f959c |
| Accent (selection, on-state) | #2f8fea (blue) | #1f7ad6 |
| Range selection | #3c7dd0 at ~30% | #3c7dd0 at ~25% |
| Playhead (cursor) | #ffffff | #111111 |
| Loop range | #3f7fcf band | same |
| Grid bar / beat | #41474e / #33383e | #b5bac0 / #c8ccd1 |
| Record | #e63b3b | #e63b3b |
| Solo | #f2c230 (yellow) | #e6b31e |
| Mute | #3b8ee6 (blue) | #2f80d8 |
| Monitor | #3fb3e3 (light blue) | #2aa2d6 |
| Meters | #38c45a green, #e8d03a yellow, #e8443a red | same |

Default track colors (Studio One assigns a new color per track from its palette): approx. #3f7fd6, #4fb3d9, #45b48a, #7cc24a, #d6c445, #e09a3a, #e06a45, #d9534f, #c75aa8, #8a62d6, #5f6fd6, #9aa3ad.

### Look and layout
- Track headers left, default ~ 44 px; name, then square/rounded small buttons with icons: Mute (M), Solo (S), Record arm (dot), Monitor (speaker icon); track color as strip on the left. Buttons: rounded rectangles.
- Events: filled with track color at medium luminance, name in a top strip, waveform drawn darker than the body (option for light waveforms). Clip style: fill. v6/v7 flattened the look, rounded corners small.
- MIDI parts: notes as small bars.
- Piano view: alternating key rows, keyboard left, notes colored with part color and velocity shown as brightness (lighter = louder) plus a velocity lane; note names on notes at higher zoom.
- Console: strips ~ 70 px (small/large modes), flat fader cap, meters green/yellow/red, inserts/sends at top.
- Fonts/density: normal, clean sans (~11 to 12 px), cool blue-grey tint is the signature.

Sources:
- Appearance controls (Hue, Saturation, Luminance, Contrast, arrangement separate, white at 100%): https://promixacademy.com/blog/customizing-studio-ones-appearance-and-theme/ , https://www.pressreader.com/australia/computer-music/20180808/283025465451269 , https://fenderstudiopromanual.fender.com/en/Content/Setup_Topics/General_Options.htm
- Global solo lights yellow: https://pcaudiolabs.com/how-to-use-global-solo-mute-in-studio-one-4/

---

## 7. FL Studio (21, 2024, 2025)

Theme editor: Hue, Saturation, Brightness, Contrast, Light mode; grid color and playlist background are saved with the theme. Default is a dark slate with a slight blue/green cast and orange/green highlights. All hex approx.

### Palette

| Purpose | Dark default (approx.) | Light mode (approx.) |
|---|---|---|
| App background | #262c31 | #c5cad0 |
| Panels (browser, channel rack) | #313940 | #d3d8dd |
| Raised (buttons) | #434c55 | #e3e7eb |
| Playlist background | #343e45, alternate bars #2e373e | #d9dee3 / #ced4d9 |
| Track header (playlist track) | #3b444c | #dfe3e7 |
| Selected track / selected | #56626d | #b7c3ce |
| Lines | #1f2529 | #a4acb3 |
| Text primary / secondary / disabled | #dfe6ec / #93a0aa / #5d6870 | #1b2025 / #4f5a63 / #8e979f |
| Accent (hint, on state) | #f2932e (orange) and LED green #8ddc4a | #e07f19 / #6fbf2f |
| Time selection (playlist) | #e2584f band in timeline, #ffffff at ~12% over clips | similar |
| Playhead (song position) | #9be564 (green line) with orange marker | #3a9a2a |
| Grid bar / beat | #4b565f / #3c464e | #aab3bb / #bfc6cc |
| Record | #e8453c | #e8453c |
| Solo | #8ddc4a (solo makes others' LEDs go off) | #6fbf2f |
| Mute (LED off state) | #3a4248 (unlit LED) | #9aa3aa |
| Input / armed | #e8453c (mixer record arm) | same |
| Meters (mixer) | #4fd04f green, #e6d23a yellow, #e8453c red | same |

Default pattern/clip colors (FL's default channel/pattern palette is muted and pastel): approx. #6b8fb3, #7fb36b, #b3a76b, #b3866b, #b36b6b, #a06bb3, #6bb3a8, #8a96a1, #c48a5a, #5a8ac4, #9ac45a, #c45a8a.

### Look and layout
- Playlist "track" headers on the left: narrow name bar with a round green LED (mute switch: lit = playing) and the name; height ~ 40 px by default (zoomable). Buttons: round LEDs, little text.
- Clips: colored body with a title strip at the top (name), audio waveform or pattern notes drawn in a lighter/darker tone of the clip color; selected clips get a highlight. Clip style: fill with bar.
- Piano roll: the signature FL look: dark bluish background, alternating rows by black/white keys, a big keyboard on the left, notes as rounded green-ish (default note color approx. #7fdf8f, color groups available) blocks with the note name written on each note; velocity shown by note brightness/opacity (low velocity notes darker), and in the event editor lane as bars. Bright bar lines, softer beat/step lines; ghost notes from other channels.
- Mixer: insert tracks ~ 50 to 60 px, a small rounded fader cap, peak meters green/yellow/red, routing cables/arrows at the bottom.
- Fonts/density: normal, its own sans (~11 to 12 px), rounded corners and glassy, slightly 3D buttons, more "playful" than other DAWs.

Sources:
- Theme settings and light mode: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/envsettings_themes.htm
- Clip color behavior: https://forum.image-line.com/viewtopic.php?p=1953075

---

## 8. Bitwig Studio (5 / 6)

One built-in look (dark), with contrast controls; community themes via the unofficial Bitwig Theme Editor (which shows that Bitwig colors are named keys in the jar). All hex approx. except Piano Roll keys (from the editor's default list).

### Palette

| Purpose | Dark (approx.) |
|---|---|
| App background | #1e1e1e |
| Panels (inspector, browser, device panel) | #262626 |
| Raised | #343434 |
| Arranger background | #3b3b3b (mid grey, brighter than most DAWs) with darker alternating bars |
| Track header (unselected) | #2e2e2e (charcoal), light text |
| Selected track header | #c8c8c8 (light silver) with dark text |
| Lines | #161616 |
| Text primary / secondary / disabled | #d0d0d0 / #8f8f8f / #5c5c5c |
| Accent (focus, selection outline, active) | #ff8a1f (orange) |
| Time selection | #ffffff at ~15% |
| Playhead | #ffffff with orange position marker |
| Grid bar / beat | #4a4a4a / #404040 |
| Record arm | #e8413a |
| Solo | #f5c400 (yellow) |
| Mute | #ff8a1f (orange) |
| Input monitor | #4ac0e8 (light blue) |
| Meters | #45d04a green, #e6d03a yellow, #ff3b30 red |
| Piano roll black / white key (keyboard) | #1a1a1a / #b3b3b3 (exact default, BTE list) |

Default track colors: Bitwig auto-assigns from its palette, approx.: #d9534f, #e8873a, #e8c63a, #a6cf43, #57c25f, #3fbfa2, #42b6d9, #4f86e0, #7a69e0, #b05fd6, #d65fae, #8a8a8a.

### Look and layout
- Track headers on the left, compact (~ 32 px default), color stripe on the left; small square buttons with icons/letters: mute, solo, arm (dot), monitor; selected header turns light silver.
- Clips: colored body with a thin header bar (name), waveform drawn darker on the colored body; clip corners slightly rounded. Clip style: fill.
- MIDI clips: notes as small bars, note expression lines possible.
- Piano roll: dark background, alternating key rows, notes in clip color with velocity shown by brightness (opacity), per-note expressions (velocity, gain, pan, timbre, pressure) as lanes; note names on notes when zoomed.
- Mixer: strips ~ 60 to 70 px, thin meters, small flat fader cap.
- Fonts/density: compact, Bitwig's own sans (~11 px), flat, grey with orange highlights. Users often call the arranger bright for long sessions.

Sources:
- Header colors (charcoal unselected, light silver selected): https://www.bitwig.com/userguide/latest/intro_to_tracks
- No official themes, contrast only: https://cdm.link/2024/07/bitwig-themes/
- Theme editor and default extended keys (Piano Roll keys): https://github.com/Berikai/bitwig-theme-editor , https://github.com/Berikai/bitwig-theme-editor/blob/master/COLORS.md

---

## Quick comparison for theme building

| DAW | Base grey | Accent | Clip look | Note velocity | Buttons | Density |
|---|---|---|---|---|---|---|
| Ableton | neutral #363636 | orange #ffad56 + cyan | fill, dark waveform, color title bar | opacity | square | compact |
| REAPER 7 | neutral #333/#454545 | teal #1abc98, gold play cursor | fill (grey or tinted), dark peaks | color map | square | compact |
| Pro Tools | charcoal #232323 / classic light grey | blue | fill, name at bottom | opacity + stalks | rounded rect (square) | compact |
| Logic | near black #1c1c1e | blue, yellow cycle | fill + darker header bar | color + inner line | rounded rect (square) | normal |
| Cubase | very dark #252525 | blue | fill, header strip | color | square | compact |
| Studio One | blue-grey #24272b | blue | fill, top strip | opacity | rounded rect | normal |
| FL Studio | slate #262c31 | orange + green LEDs | fill with title bar | opacity, names on notes | round (LEDs) | normal |
| Bitwig | #1e1e1e, arranger #3b3b3b | orange | fill + thin header | opacity | square | compact |

---

## JSON for themes

Notes: "headerSel" is the selected track header background. Alpha values are folded into solid colors where a solid is more useful (e.g. Ableton grid lines computed over the surface). Values marked approx. above stay approx. here.

```json themes
{
  "ableton-dark": {
    "bg": "#2a2a2a", "panel": "#363636", "raised": "#464646", "timeline": "#242424",
    "header": "#363636", "headerSel": "#b0ddeb", "line": "#1e1e1e",
    "ink": "#b5b5b5", "ink2": "#919191", "ink3": "#757575",
    "accent": "#ffad56", "selection": "#b0ddeb", "playhead": "#d0d0d0",
    "gridBar": "#1c1c1c", "gridBeat": "#2c2c2c",
    "rec": "#ff5559", "solo": "#03c3d5", "mute": "#ffad56", "input": "#ffad56",
    "meterLo": "#00f758", "meterMid": "#ffd100", "meterHi": "#ff0a0a",
    "trackColors": ["#8b7936", "#999565", "#b8ce93", "#afb95b", "#52ba46", "#81d24c", "#6baace", "#4881aa", "#954eb2", "#ff5f80", "#dc4848", "#d66b18", "#e0aa2a", "#ffec75", "#e7e6e6", "#a0a0a0"],
    "clipStyle": "fill", "velocity": "opacity", "density": "compact", "buttonShape": "square"
  },
  "ableton-light": {
    "bg": "#818181", "panel": "#a5a5a5", "raised": "#bcbcbc", "timeline": "#6e6e6e",
    "header": "#a5a5a5", "headerSel": "#cdf8ff", "line": "#5b5b5b",
    "ink": "#121212", "ink2": "#3d3d3d", "ink3": "#6e6e6e",
    "accent": "#ffb901", "selection": "#cdf8ff", "playhead": "#121212",
    "gridBar": "#5e5e5e", "gridBeat": "#676767",
    "rec": "#ff595f", "solo": "#00eeff", "mute": "#ffb901", "input": "#ffb901",
    "meterLo": "#00f758", "meterMid": "#ffd100", "meterHi": "#ff0a0a",
    "trackColors": ["#8b7936", "#999565", "#b8ce93", "#afb95b", "#52ba46", "#81d24c", "#6baace", "#4881aa", "#954eb2", "#ff5f80", "#dc4848", "#d66b18", "#e0aa2a", "#ffec75", "#e7e6e6", "#a0a0a0"],
    "clipStyle": "fill", "velocity": "opacity", "density": "compact", "buttonShape": "square"
  },
  "reaper-dark": {
    "bg": "#333333", "panel": "#3c3c3c", "raised": "#4a4a4a", "timeline": "#454545",
    "header": "#424242", "headerSel": "#818989", "line": "#2a2a2a",
    "ink": "#c8c8c8", "ink2": "#8c8c8c", "ink3": "#6f6f6f",
    "accent": "#1abc98", "selection": "#6a6a6a", "playhead": "#efc852",
    "gridBar": "#111111", "gridBeat": "#2e2e2e",
    "rec": "#d23c3c", "solo": "#e0c341", "mute": "#d24b3c", "input": "#5cb85c",
    "meterLo": "#00bfbf", "meterMid": "#00fe95", "meterHi": "#bb2500",
    "trackColors": ["#4e7fa8", "#4fa37a", "#a3a34f", "#a3744f", "#a34f4f", "#8a4fa3", "#4f9ea3", "#7a8a99", "#b35a7a", "#6aa34f", "#c08a3e", "#5a6ab3"],
    "clipStyle": "fill", "velocity": "color", "density": "compact", "buttonShape": "square"
  },
  "reaper-light": {
    "bg": "#b4b8b8", "panel": "#c4c6c6", "raised": "#d6d8d8", "timeline": "#bec0c0",
    "header": "#b8bcbc", "headerSel": "#e6e8e8", "line": "#8e9494",
    "ink": "#202424", "ink2": "#4a5050", "ink3": "#7e8484",
    "accent": "#2f8f7f", "selection": "#e8eaea", "playhead": "#101010",
    "gridBar": "#7a7e7e", "gridBeat": "#a4a8a8",
    "rec": "#c83030", "solo": "#d4b430", "mute": "#c84030", "input": "#3f9f3f",
    "meterLo": "#00a8a8", "meterMid": "#00d890", "meterHi": "#bb2500",
    "trackColors": ["#4e7fa8", "#4fa37a", "#a3a34f", "#a3744f", "#a34f4f", "#8a4fa3", "#4f9ea3", "#7a8a99", "#b35a7a", "#6aa34f", "#c08a3e", "#5a6ab3"],
    "clipStyle": "fill", "velocity": "color", "density": "compact", "buttonShape": "square"
  },
  "protools-dark": {
    "bg": "#232323", "panel": "#2c2c2c", "raised": "#3a3a3a", "timeline": "#343434",
    "header": "#2b2b2b", "headerSel": "#d6d6d6", "line": "#1a1a1a",
    "ink": "#d8d8d8", "ink2": "#9a9a9a", "ink3": "#5e5e5e",
    "accent": "#4a8fe0", "selection": "#3f6fb5", "playhead": "#f2f2f2",
    "gridBar": "#5a5a5a", "gridBeat": "#444444",
    "rec": "#e0383c", "solo": "#d8e03a", "mute": "#f0a030", "input": "#5cc95c",
    "meterLo": "#34c934", "meterMid": "#e6d22e", "meterHi": "#e53030",
    "trackColors": ["#6f6fd6", "#4f8fdc", "#3fb6c9", "#3fb37f", "#6fc24a", "#c7c43f", "#e0a23a", "#e06a3a", "#d94c4c", "#d14f9a", "#a85ad1", "#8a8a8a"],
    "clipStyle": "fill", "velocity": "opacity", "density": "compact", "buttonShape": "square"
  },
  "protools-light": {
    "bg": "#a9a9a9", "panel": "#bdbdbd", "raised": "#d4d4d4", "timeline": "#b9b9b9",
    "header": "#c4c4c4", "headerSel": "#ffffff", "line": "#8c8c8c",
    "ink": "#111111", "ink2": "#4a4a4a", "ink3": "#8a8a8a",
    "accent": "#2f6fc9", "selection": "#4a5f8a", "playhead": "#000000",
    "gridBar": "#7a7a7a", "gridBeat": "#9a9a9a",
    "rec": "#d82b2b", "solo": "#e0e83c", "mute": "#f09a28", "input": "#4dbb4d",
    "meterLo": "#34c934", "meterMid": "#e6d22e", "meterHi": "#e53030",
    "trackColors": ["#6f6fd6", "#4f8fdc", "#3fb6c9", "#3fb37f", "#6fc24a", "#c7c43f", "#e0a23a", "#e06a3a", "#d94c4c", "#d14f9a", "#a85ad1", "#8a8a8a"],
    "clipStyle": "fill", "velocity": "opacity", "density": "compact", "buttonShape": "square"
  },
  "logic-dark": {
    "bg": "#1c1c1e", "panel": "#2a2a2c", "raised": "#3c3c3e", "timeline": "#2b2b2b",
    "header": "#3a3a3a", "headerSel": "#575757", "line": "#151515",
    "ink": "#e6e6e6", "ink2": "#a0a0a0", "ink3": "#636363",
    "accent": "#3b9bff", "selection": "#5a5a5a", "playhead": "#ffffff",
    "gridBar": "#3f3f3f", "gridBeat": "#333333",
    "rec": "#ff3b30", "solo": "#f5c400", "mute": "#3aa0f0", "input": "#f39a1c",
    "meterLo": "#3fd04a", "meterMid": "#f2d33a", "meterHi": "#ff3b30",
    "trackColors": ["#3fa0ef", "#55c271", "#f2c94c", "#f29e38", "#ef6b4f", "#e0508f", "#a56be0", "#5b6ff0", "#33c4c4", "#8bc34a", "#c79a6b", "#9aa0a6"],
    "clipStyle": "bar", "velocity": "color", "density": "normal", "buttonShape": "square"
  },
  "logic-light": {
    "bg": "#2a2a2c", "panel": "#3a3a3c", "raised": "#4a4a4c", "timeline": "#c9c9c9",
    "header": "#e2e2e2", "headerSel": "#f4f4f4", "line": "#9e9e9e",
    "ink": "#1d1d1f", "ink2": "#555555", "ink3": "#9a9a9a",
    "accent": "#0a6fe0", "selection": "#a9a9a9", "playhead": "#000000",
    "gridBar": "#ababab", "gridBeat": "#bdbdbd",
    "rec": "#ff3b30", "solo": "#f5c400", "mute": "#2f8ee0", "input": "#f39a1c",
    "meterLo": "#3fd04a", "meterMid": "#f2d33a", "meterHi": "#ff3b30",
    "trackColors": ["#3fa0ef", "#55c271", "#f2c94c", "#f29e38", "#ef6b4f", "#e0508f", "#a56be0", "#5b6ff0", "#33c4c4", "#8bc34a", "#c79a6b", "#9aa0a6"],
    "clipStyle": "bar", "velocity": "color", "density": "normal", "buttonShape": "square"
  },
  "cubase-dark": {
    "bg": "#121212", "panel": "#252525", "raised": "#363636", "timeline": "#2c2c2c",
    "header": "#2f2f2f", "headerSel": "#4a4f57", "line": "#1a1a1a",
    "ink": "#e0e0e0", "ink2": "#9a9a9a", "ink3": "#5e5e5e",
    "accent": "#3c8fe0", "selection": "#4f7fbf", "playhead": "#ffffff",
    "gridBar": "#4a4a4a", "gridBeat": "#363636",
    "rec": "#e2352d", "solo": "#e2352d", "mute": "#e8c034", "input": "#f08a24",
    "meterLo": "#35c14c", "meterMid": "#e8d23a", "meterHi": "#e5352d",
    "trackColors": ["#d74b4b", "#e57b33", "#e0b734", "#b8d23a", "#5ac24f", "#34b48a", "#33b3c9", "#3f86d8", "#5b5fd6", "#8a56d1", "#c24fb8", "#d4508a", "#8c7a5a", "#6e8a5a", "#6a7a8c", "#9a9a9a"],
    "clipStyle": "fill", "velocity": "color", "density": "compact", "buttonShape": "square"
  },
  "studioone-dark": {
    "bg": "#24272b", "panel": "#2e3237", "raised": "#3b4047", "timeline": "#2a2e33",
    "header": "#33383e", "headerSel": "#4a5462", "line": "#1b1e21",
    "ink": "#e3e6ea", "ink2": "#9aa3ad", "ink3": "#5f666e",
    "accent": "#2f8fea", "selection": "#3c7dd0", "playhead": "#ffffff",
    "gridBar": "#41474e", "gridBeat": "#33383e",
    "rec": "#e63b3b", "solo": "#f2c230", "mute": "#3b8ee6", "input": "#3fb3e3",
    "meterLo": "#38c45a", "meterMid": "#e8d03a", "meterHi": "#e8443a",
    "trackColors": ["#3f7fd6", "#4fb3d9", "#45b48a", "#7cc24a", "#d6c445", "#e09a3a", "#e06a45", "#d9534f", "#c75aa8", "#8a62d6", "#5f6fd6", "#9aa3ad"],
    "clipStyle": "fill", "velocity": "opacity", "density": "normal", "buttonShape": "square"
  },
  "studioone-light": {
    "bg": "#c9ccd0", "panel": "#d7dade", "raised": "#e6e8eb", "timeline": "#dfe2e6",
    "header": "#e1e4e8", "headerSel": "#b9c6d8", "line": "#a9aeb5",
    "ink": "#15181b", "ink2": "#4c535b", "ink3": "#8f959c",
    "accent": "#1f7ad6", "selection": "#9fbde6", "playhead": "#111111",
    "gridBar": "#b5bac0", "gridBeat": "#c8ccd1",
    "rec": "#e63b3b", "solo": "#e6b31e", "mute": "#2f80d8", "input": "#2aa2d6",
    "meterLo": "#38c45a", "meterMid": "#e8d03a", "meterHi": "#e8443a",
    "trackColors": ["#3f7fd6", "#4fb3d9", "#45b48a", "#7cc24a", "#d6c445", "#e09a3a", "#e06a45", "#d9534f", "#c75aa8", "#8a62d6", "#5f6fd6", "#9aa3ad"],
    "clipStyle": "fill", "velocity": "opacity", "density": "normal", "buttonShape": "square"
  },
  "flstudio-dark": {
    "bg": "#262c31", "panel": "#313940", "raised": "#434c55", "timeline": "#343e45",
    "header": "#3b444c", "headerSel": "#56626d", "line": "#1f2529",
    "ink": "#dfe6ec", "ink2": "#93a0aa", "ink3": "#5d6870",
    "accent": "#f2932e", "selection": "#e2584f", "playhead": "#9be564",
    "gridBar": "#4b565f", "gridBeat": "#3c464e",
    "rec": "#e8453c", "solo": "#8ddc4a", "mute": "#3a4248", "input": "#e8453c",
    "meterLo": "#4fd04f", "meterMid": "#e6d23a", "meterHi": "#e8453c",
    "trackColors": ["#6b8fb3", "#7fb36b", "#b3a76b", "#b3866b", "#b36b6b", "#a06bb3", "#6bb3a8", "#8a96a1", "#c48a5a", "#5a8ac4", "#9ac45a", "#c45a8a"],
    "clipStyle": "bar", "velocity": "opacity", "density": "normal", "buttonShape": "round"
  },
  "flstudio-light": {
    "bg": "#c5cad0", "panel": "#d3d8dd", "raised": "#e3e7eb", "timeline": "#d9dee3",
    "header": "#dfe3e7", "headerSel": "#b7c3ce", "line": "#a4acb3",
    "ink": "#1b2025", "ink2": "#4f5a63", "ink3": "#8e979f",
    "accent": "#e07f19", "selection": "#e2584f", "playhead": "#3a9a2a",
    "gridBar": "#aab3bb", "gridBeat": "#bfc6cc",
    "rec": "#e8453c", "solo": "#6fbf2f", "mute": "#9aa3aa", "input": "#e8453c",
    "meterLo": "#4fd04f", "meterMid": "#e6d23a", "meterHi": "#e8453c",
    "trackColors": ["#6b8fb3", "#7fb36b", "#b3a76b", "#b3866b", "#b36b6b", "#a06bb3", "#6bb3a8", "#8a96a1", "#c48a5a", "#5a8ac4", "#9ac45a", "#c45a8a"],
    "clipStyle": "bar", "velocity": "opacity", "density": "normal", "buttonShape": "round"
  },
  "bitwig-dark": {
    "bg": "#1e1e1e", "panel": "#262626", "raised": "#343434", "timeline": "#3b3b3b",
    "header": "#2e2e2e", "headerSel": "#c8c8c8", "line": "#161616",
    "ink": "#d0d0d0", "ink2": "#8f8f8f", "ink3": "#5c5c5c",
    "accent": "#ff8a1f", "selection": "#5a5a5a", "playhead": "#ffffff",
    "gridBar": "#4a4a4a", "gridBeat": "#404040",
    "rec": "#e8413a", "solo": "#f5c400", "mute": "#ff8a1f", "input": "#4ac0e8",
    "meterLo": "#45d04a", "meterMid": "#e6d03a", "meterHi": "#ff3b30",
    "trackColors": ["#d9534f", "#e8873a", "#e8c63a", "#a6cf43", "#57c25f", "#3fbfa2", "#42b6d9", "#4f86e0", "#7a69e0", "#b05fd6", "#d65fae", "#8a8a8a"],
    "clipStyle": "fill", "velocity": "opacity", "density": "compact", "buttonShape": "square"
  }
}
```

Notes on the JSON:
- Ableton "mute" is the track activator (lit orange = playing, off = muted); for our M button use orange lit, or invert. Ableton "selection" #b0ddeb is a light fill with dark text on top (it is not a translucent overlay).
- REAPER "selection": real time selection is white at low alpha over #454545; #6a6a6a is the composited result. Grid values are black at 75% / 33% over the lane, composited.
- Pro Tools, Logic, Cubase, Studio One, FL Studio, Bitwig values are screenshot estimates; check them against a live screenshot before shipping.
- "logic-light" and "reaper-light" are not current official light themes: Logic only brightens the Tracks area and Piano Roll, REAPER's light grey look is the old v5 default.
- No official light theme exists for Cubase or Bitwig, so none is given.

## Ronde 7: de opbouw van de spoorkop (23-12-2026)

Ronde 6 mat de kleuren, maar de opbouw bleef te veel onze eigen kop. Nu per DAW:

| Stijl | Opbouw |
| --- | --- |
| pro (Pro Tools) | naam in een vak, losse ● I S M, freeze + wave + read; de meter; ingang, uitgang, vol en pan groen op zwart; + voor een insert |
| aluminium (Logic) | nummer, groot icoon in de spoorkleur, naam, M S en R I in paren, ronde schuif met de meter erin, panknop |
| session (Ableton) | gekleurd naamvak; rechts het spoornummer als aan-uit, S, ●, daaronder volume en pan als vakjes |
| console (Cubase) | hele kop in de spoorkleur; M S naam; ● I FX R W freeze |
| workshop (REAPER) | plaat met opnemen, naam en volumeknop (licht als gekozen); M S ROUTE FX pan; ingang; stand, wave, fase |
| slate (Studio One) | nummer, knoppen in een plaat, icoon, naam; dunne schuif; ingang en uitgang |
| pattern (FL Studio) | smal, naam linksboven; rechtsonder opnemen, icoon en het groene lampje |
| modular (Bitwig) | icoon en naam; ● S M, panbalkje, volume in oranje |

De onderdelen (`HeadParts.tsx`) werken echt: `HeadValue` sleep je (dubbelklik terug, automation en MIDI zoals de fader), de
uitgang kiest master, groep of uitgangspaar, wave kiest de automationlijn, read de automation-stand. Nieuwe onderdelen in
`TRACK_PARTS`: icon, output, auto, freeze, fx. Een bewaarde DAW-indeling van voor deze ronde krijgt ze erbij (`cleanLayout`).
Bewust weg: de klok en het commentaarknopje van Pro Tools, want daar zit bij ons niets achter.
