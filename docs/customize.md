# Customize

**Stand sinds 22-12-2026: zie "Ronde 7: geen venster meer" direct hieronder. De rondes daarna zijn geschiedenis.**

## Ronde 7: geen venster meer (22-12-2026)

Jasper: "je hebt in de sessie die je opend hebt geen takes, dan kun je niet goed zien wat je precies verandert ... Layout
moet te veranderen zijn door te slepen ... Eigenlijk zie ik het zo ontworpen dat het customize scherm rechts niet eens nodig
is om te customizen".

- **De stand** (`customizeLayout`, `openCustomize()`): de studio blijft waar hij is. Onderin een balk (`CustomizeBar`,
  `.czbar`, te verslepen): workspace, Takes, Theme, Mouse, Keys, Preferences, zoeken, Done.
- **Aanklikken wat je wilt veranderen**: `hit()` in EditWindow zegt wat het is, zijn keuzes staan in één kaartje ernaast
  (`CustomizeCard`, `.czwin[data-section]`).

| Klik op | Kaartje | Inhoud |
|---|---|---|
| een onderdeel van spoorkop, balk of strook | geen | aan of uit |
| spoorkop | `header` | Like (DAW), kant, onderdelen, dichtheid, knopvorm, naam, kleurstrook |
| region | `regions` | clipstijl, titel, golfvorm, hoeken, marge |
| tijdlijn, liniaal | `timeline` | raster, selectie, playhead |
| takebaan, comp-balk | `takes` | comping-stijl |
| piano roll | `roll` | aanslag |
| mixerstrook | `mixer` | Like (DAW), breedte, vakken |
| knop in de balk | `theme`, `mouse`, `keys`, `prefs` | kleuren; de rest |

- **Eén ding: de workspace** (23-12-2026, Jasper: "die layout kan toch gewoon weg? Fijn als we gewoon 1 ding hebben"): de knop en
  het kaartje Layout zijn weg. De keuzelijst heeft drie groepen: Yours, OhMyDAW (Default, Voice-over) en Like your DAW
  (`dawWorkspaces` in workspace.ts: panelen, sporen, mixer en thema van die DAW, uit `TRACK_PRESETS`; `Workspace.like`).
  Ingebouwd en eigen staan apart (Your workspaces boven, Built in, een lijn ertussen, Like your DAW als submenu:
  `<optgroup data-sub>` in Select.tsx); de gekozen ingebouwde draagt "Built in".
  Hernoemen: het potlood naast de lijst, typen in het veld zelf (`renameWorkspace`). De balk sleep je vanaf elke lege plek.
  Het View-menu toont die laatste alleen als ze gekozen zijn. Naast de lijst bewaren en ⋯ (Reset to, gedeelde bekijken, delen,
  exporteren, importeren, weggooien). **Eigen workspaces bewaren vanzelf** (Jasper, 23-12-2026): `keepActiveWorkspace` legt je
  stand vast vlak voor je wisselt (niet tijdens Try); Reset to gaat terug naar hoe je hem opende. `Workspace.updatedAt`: bij
  samenvoegen over computers wint de nieuwste.
- **Keys** (23-12-2026, Jasper: "mega overweldigend"): `KeysPanel.tsx` met categorieën links (`CAT_OF` in keyCategories.ts, de
  compiler eist een plek voor elk commando), zoeken op naam of toets, en één lijst. Korte namen in `src/i18n/keys.ts`, anders
  die van het menu. MIDI, radial menu en scripts zijn eigen pagina's. Test: `tests/e2e/keys.mjs`.
- **Slepen**: panelen (`PanelOverlay`, dezelfde `usePanelDrag` als aan hun kop; verborgen panelen aan de rand), blokken in de
  balk, en de hele balk aan zijn greep (`.czgrip`). De onderdelen Layout en Toolbar, de oude sleepstand (`LayoutBar`,
  `DropZone`) en de nagebootste voorbeelden (`RealPreview`, `ToolbarCustomizer`, `HeaderCustomizer`) zijn weg.
- **Volgorde slepen** (23-12-2026, Jasper: "gewoon dat je kunt klik-draggen"): de knoppen ● I S M Ø in de spoorkop en de vakken
  van een mixerstrook sleep je op hun plek (`src/lib/dragOrder.ts`, `down()` in EditWindow); de rest schuift live opzij, op
  alle sporen, Esc zet terug, een klik blijft aan of uit. De pijltjeslijsten "Button order" en "Sections" zijn weg; de
  kaartjes tonen alleen nog aan en uit (Show). **Nooit pijltjes voor een volgorde: slepen op het ding zelf.**
- **Voorbeeldtakes** (`DemoTakes.tsx`): kies je Takes in de balk (of via zoeken) en heeft geen spoor zijn takes open,
  dan staat er een voorbeeldspoor onder je sporen zolang dat kaartje open is; niet meer meteen bij het openen (23-12-2026,
  Jasper: "heel verwarrend"). Alleen beeld, met dezelfde `Clip` (`TakeClip.tsx`) en `compStyle` als echte takes; nooit in `data`, dus niet
  bewaard, niet te horen, niet in de export.
- **Theme, Mouse, Keys en Preferences** openen ook los (menu, sneltoets) en zetten de stand dan niet aan (`CZ_TOOLS`,
  `nextCustomize` in customize.ts).
- Esc sluit eerst het kaartje, dan de stand. Een kaartje uit een menu of zoekresultaat (`reveal`) haalt het ding in beeld.
- Reset per kaartje: `CARD_KEYS` en `resetCard` in trackPresets.ts.
- **Een nieuwe instelling**: `data-setting` in precies één kaartje, een regel in `settingsIndex`, en bij `Look` ook in
  `CARD_KEYS`. **Een nieuw ding op het scherm** met eigen keuzes: een plek in `CZ_PLACES`, `hit()` en `CustomizeCard`.
- Takebanen hadden een kop van 56 px en een tijdlijn van 34 (gat ertussen); gelijk gemaakt, test in compstyles.mjs.
- Testen: `tests/e2e/customize.mjs`, `czmode.mjs`, `compstyles.mjs`.

## Ronde 1: één venster

5-12-2026, app 0.224.0. Jasper: "We hebben nu verschillende soorten customise schermen maar ik stel voor dat we dit in 1
scherm maken." "Workspace" is het geheel van al je aanpassingen; zo heet het overkoepelend.

## Wat het is

Een zwevend venster (`CustomizeWindow.tsx`, stijl `customize.css`, teksten `src/i18n/customize.ts`), niet modaal en te
verslepen (`useDragWindow("customize")`), zodat je de studio ernaast ziet veranderen. Esc sluit (`useEscClose`). StudioMenus
tekent het, dus het werkt in Edit, Mix, Projects en elk los venster. Links de onderdelen, rechts hun instellingen:

| Onderdeel | Inhoud | Was |
|---|---|---|
| Workspace | workspaces kiezen, bewaren, weggooien (rode vraag), delen en gedeelde bekijken (`openSharedWorkspaces`) | View > Workspace (alleen nog snel wisselen; bewaren en delen staan sinds 0.227.0 alleen hier, in het macOS-menu blijven `ws:*`) |
| Layout | template ("Start from"), export/import, panelen links/rechts/verborgen, "Drag panels…" (sinds 0.234.0 zonder kant, accent en onderdelen van de kop) | View > Customize layout (de sleepstand bestaat nog, via de knop) |
| Toolbar | de balk op ware grootte (`ToolbarCustomizerBody`) | Customize toolbar, een los venster |
| Track headers | het spoor op vier hoogtes (`HeaderCustomizerBody`) | Customize track headers, een los venster |
| Mouse | `MouseMappings` | onderaan het sneltoetsenvenster |
| Keys | `HotkeysPanel noMouse` (sets, alle commando's, MIDI, scripts) | het sneltoetsenvenster |
| Theme | `ThemeSection` in `ThemeWindow.tsx`: thema-kaarten per DAW, accent, Clips, Timeline, Piano roll | nieuw |
| Preferences | uitlegvak aan/uit, updates, cursor, broncode (AGPL) | Setup > Preferences |

## Ronde 2: één plek per instelling, zien wat je verandert (6-12-2026, app 0.234.0)

Jasper: "De look bij theme is totaal niet goed ontworpen je kan helemaal niet zien wat je precies veranderd. In customize
staat hij layout dingen als track header aanpassen maar daar hebben we track headers voor toch?" Regel: één handeling, één
naam, één plek. Elke instelling draagt `data-setting="<id>"` in precies één onderdeel; `settingsIndex` in
CustomizeWindow.tsx is de lijst (zoeken gebruikt hem, de test controleert hem).

| Instelling | Was | Nu |
|---|---|---|
| Spoorkoppen links/rechts | Layout | Track headers > Side |
| Onderdelen van de spoorkop (●, I, S, M ...) | Layout (knoppenrij) en Track headers | alleen Track headers (de vier hoogtes) |
| Density, Buttons | Theme > Look | Track headers > Look |
| Track names, Track color (kleurstrook) | Theme > Look | Track headers > Look |
| Accentkleur | Layout | Theme > Accent |
| Scrolling (per pagina of gecentreerd) | Theme > Look | Preferences |
| Clips, Clip names, Waveform, Corners | Theme > Look | Theme > Clips |
| Clip edges, Grid, Selection, Playhead | Theme > Look | Theme > Timeline |
| Velocity | Theme > Look | Theme > Piano roll |
| Reset van de toolbar en de spoorkop | knop onderaan het onderdeel | Reset naast de titel van het onderdeel |

Layout houdt "Start from" (een template zet panelen, kant en look samen: dat is een startpunt, geen tweede plek),
de panelen en Export/Import. De sleepstand ("Drag panels…", `LayoutBar`) toont dezelfde regels. Het View-menu wisselt
alleen dingen (golfvorm, panelen tonen) en verwijst naar Customize; het is geen tweede plek met andere namen.

**Zien wat je verandert**: elke keuze is een rij tegels (`LookRow` in `LookControls.tsx`); een tegel is een getekend stukje
studio (`MiniStudio` in `LookPreview.tsx`, SVG) in de kleuren van het actieve thema (`useActivePalette`, ook de accentkleur)
met precies die ene waarde anders, ingezoomd op waar het om gaat (`Focus`: clip, lanes, head). Aanwijzen of focus zet het
attribuut op html, de studio erachter toont het meteen; weggaan of het venster sluiten zet het terug (`previewAttr`).
Thema's zijn kaarten met de hele mini-studio in hun eigen kleuren en look, per DAW een groep met Dark en Light naast elkaar
(`dawOf`). Boven Look staat of de look van het thema in gebruik is ("Classic Pro Dark look") of een knop "Use the ... look".

**Zoeken** bovenin de lijst links: over naam, onderdeel en trefwoorden van elke instelling, Enter of klik springt erheen en
laat de rij even oplichten (`cz-flash`). **Reset** naast de titel voor Layout (panelen), Toolbar, Track headers (onderdelen,
kant, Density, Buttons, namen, kleurstrook) en Theme (OhMyDAW Dark, geen accent, Clips/Timeline/Piano roll); grijs als
alles al standaard is (`RESETS`).

Bord: hub `ba ?set=customize-5` (0.233 en nu).

## Ronde 3: Tracks met Edit tracks en Mixer tracks (6-12-2026, app 0.235.0)

Jasper: "kunnen we trouwens niet beter gewoon TRACKS maken in customize met EDIT TRACKS en MIXER TRACKS en dan kan je daar
bepalen hoe je wil dat die eruit zien en heb je ook opties om ze er precies zo uit te laten zien als dat je gewend bent in
andere daws? In ableton ziet een track er in je edit window bijv heel anders uit dan in pro tools". Track headers heet nu
Tracks (id blijft `headers`, dus rechtsklik > Customize… en oude sneltoetsen werken), `TracksCustomizer.tsx`. Theme houdt
alleen kleuren (thema's en accent).

| Instelling | Was (0.234.0) | Nu |
|---|---|---|
| Clips, Clip names, Waveform, Corners, Clip edges | Theme > Clips/Timeline | Tracks > Edit tracks > Regions |
| Grid, Selection, Playhead | Theme > Timeline | Tracks > Edit tracks > Timeline |
| Velocity | Theme > Piano roll | Tracks > Edit tracks > Piano roll |
| Side, Density, Button shape, Track names, Track color | Track headers | Tracks > Edit tracks > Track header |
| Onderdelen van de spoorkop (vier hoogtes) | Track headers | Tracks > Edit tracks > Parts |
| Volgorde van ● I S M Ø (nieuw, `Look.btnOrder`) | niet | Tracks > Edit tracks > Button order |
| Breedte van een mixerstrook (nieuw, `Look.mixWidth`) | niet | Tracks > Mixer tracks > Width |
| Vakken van de strook, volgorde en verbergen (nieuw, `Look.mixOrder`, `Look.mixHide`) | niet | Tracks > Mixer tracks > Sections |
| "Use the ... look" | Theme | Theme: "Use Pro Tools tracks" (zet de Tracks-preset van die DAW) |

**Presets** (`src/lib/trackPresets.ts`): OhMyDAW, Pro Tools, Logic Pro, Ableton Live, Cubase, Studio One, REAPER, FL Studio,
Bitwig Studio. Per tab een rij kaarten met een getekend voorbeeld; klikken zet alleen die tab (`applyPreset(p, tab)`). Edit
komt uit het uiterlijk van het DAW-thema (gemeten in docs/themes.md, ronde 3 en 4) plus knopvolgorde, onderdelen en kant;
Mixer is breedte, volgorde en verborgen vakken:

| DAW | Knoppen | Kop | Mixerstrook (boven naar onder) |
|---|---|---|---|
| Pro Tools | R I S M | links, geen fader | inserts, sends, I/O, pan, knoppen, fader |
| Logic Pro | M S R I | links | smal: I/O, inserts, sends, pan, fader, knoppen |
| Ableton Live | M S R | rechts, volume en pan | smal: I/O, sends, pan, knoppen, fader (geen inserts) |
| Cubase | M S R I | links | I/O, inserts, sends, pan, knoppen, fader |
| Studio One | M S R I | links, volume | inserts, sends, pan, knoppen, fader, I/O |
| REAPER | R I Ø M S | links, alles | smal: inserts, sends, I/O, pan, fader, knoppen |
| FL Studio | M S | links, volume en pan | smal: pan, knoppen, fader (rest verborgen) |
| Bitwig Studio | M S R I | links, volume | smal: sends, pan, knoppen, fader, I/O (geen inserts) |

Een ingebouwd thema kiezen zet de preset van zijn DAW in beide tabs (`withPreset(..., "both", thema.look)`, met de vormen
van dat thema zelf). Rechts in Tracks een levend voorbeeld (`MiniStudio` of `MiniMixer`) van je huidige keuzes in je thema.
In de studio: `applyLook` zet `--o-<knop>` (CSS `order` in `.th-btns` en in de rijen van `.sec.bt`), `--mo-<vak>`,
`data-mixw`, `data-mixhide` (themes.css). Reset bij Tracks zet beide tabs op OhMyDAW.

## Ronde 4: rustig en eerlijk (8-12-2026)

Jasper over Tracks met zes rijen grote tegels, negen preset-kaarten en een groot voorbeeld: "dit is nu echt 1 grote chaos
en de voorbeelden lijken volgens mij nog niet eens op hoe het er echt uit ziet". Maatstaf, zoals de voorkeurvensters van
Logic en Ableton: één kolom per onderdeel, groepen met een kopje (`Group` in TracksCustomizer.tsx), rijen met de naam links
en een compacte keuze rechts (`Field`, `Seg` in LookControls.tsx). Beeld staat op één plek, en dat beeld is echt.

**Het voorbeeld is de studio zelf** (`RealPreview.tsx`): `TracksPreview` zet drie nepsporen neer met de echte onderdelen
(`.lane.trk`, `.hd.th` met `TrackHeadBody`, de knoppen, `MeterFader`, `Knob`, het raster en de regions via `DemoLane` in
LaneCanvas.tsx, dezelfde `drawRegion`), `MixerPreview` het echte `MixWindow` met drie stroken en de master (verkleind met
`zoom`, zodat de verhoudingen van een echt mixvenster blijven). De look staat op `<html>`, dus wat je aanwijst (een knop van
`Seg` zet het attribuut even) of kiest, toont het voorbeeld precies zoals de studio erachter. Een take met een id die begint
met `DEMO_TAKE` heeft een uitgerekende golfvorm en telt als aanwezig. Het voorbeeld is `inert` (een plaatje, geen
bediening). Een nieuwe look-keuze: een `LookRow` erbij is genoeg; tekent de studio hem met nieuwe klassen of een nieuw
canvas, zet dat dan ook in het voorbeeld.

| Onderdeel | Nu |
|---|---|
| Tracks | tabs, rij "Like" met de negen DAW's als knoppen, links de groepen Track header (Side, Button order, Parts als aan/uit-knoppen in plaats van het spoor op vier hoogtes), Regions, Timeline, Piano roll; rechts het echte voorbeeld |
| Theme | per DAW één rij met de thema's als knoppen (naam plus vijf vlakjes in de eigen kleuren); aanwijzen zet het thema op de studio en het voorbeeld (`previewTheme`), weggaan zet terug; Accent eronder; rechts het echte voorbeeld |
| Layout | groepen General (Start from, export, import), Panels (Left/Right/Hidden als `Seg`), Takes (comping) |
| Preferences | groepen General (uitleg, Audio), Playback (Scrolling), dan het radiale menu en updates |
| Mouse | dezelfde rijen (naam links, keuze rechts) |
| Workspace, Toolbar, Keys | ongewijzigd (lijst, de echte balk, de sneltoetsen) |

Weg: `MiniStudio`, `MiniMixer`, `MiniScroll`, `MiniVelocity` (LookPreview.tsx houdt alleen `paletteOf` voor de vlakjes) en
`HeaderCustomizerBody`. Beelden voor en na (donker en licht, elk onderdeel): `.qa-out/designs/customize-6/voor` en `na`,
gemaakt met `node .qa-out/site/czshots.mjs` (`OUT=<map>`, `E2E_BASE` zoals de e2e-tests).

## Ronde 5: de Customize-stand (9-12-2026)

Jasper: "het moet niet in een scherm zijn maar het moet gewoon een soort mode zijn waarin je gaat als je customize
ergens klikt en in die mode kan je in realtime customisen zoals jij het wil dan kan je ook gelijk echt ervaren wat de
impact van iets is". En over het nagebootste toolbar-voorbeeld: "logischer om toch te tonen hoe het in de toolbar
werkelijk is" (pre-roll stond daar op 2 s, in de studio op 1 s).

- Customize open is een stand: `setCustomizeMode` (src/lib/customize.ts, `useCustomizeMode`), gezet door StudioMenus
  zolang het paneel open is; `html.cz-mode`.
- Het paneel zit vast aan de rechterkant (`.czwin.docked`, breedte `--czw`), de studio schuift opzij (`.studio
  { right: var(--czw) }`) en blijft gewoon werken. Onderdelen als een rij knoppen bovenin, zoeken erboven, Done sluit
  (Esc ook). Geen nagebootste voorbeelden meer in het paneel (RealPreview en de nep-balk zijn in de stand verborgen):
  de echte studio ernaast is het voorbeeld.
- De echte balk is in de stand aan te passen (EditWindow `czDown`, `czSwallow`): elk blok omlijnd (`.czb`), wat uit staat
  wordt toch getekend, gedimd en gestreept (`data-off`), een klik zet een onderdeel aan of uit (`data-tbi` voor
  onderdelen binnen een blok: Edit/Mix, Session, tempo, TAP, opnemen, lus; anders het blok zelf), slepen verplaatst een
  blok tussen zones (streep `.czdrop`). Klikken doen in de stand niets anders: geen afspelen, tikken of menu. Ook de
  knoppen boven de spoorkoppen (`.hdtools`).
- Een nieuw onderdeel in de balk: `data-tbi` als het binnen een blok zit, en `tb()` geeft in de stand altijd true.
- Test: `tests/e2e/czmode.mjs`.
- Spoorkoppen en mixerstroken (10-12-2026, Jasper: "Ja, doe dat"): in de stand staat elk onderdeel in de echte spoorkop
  (`parts` is dan alles aan; `czPart` pakt elk slot in een `.czp` met `display: contents`, `data-thp`, `data-off` als het
  uit staat), en verborgen vakken van de mixerstroken staan er gedimd (`html:not(.cz-mode)` op de verberg-regels in
  themes.css). Een klik zet het onderdeel (`Layout.parts`) of het vak (`Look.mixHide`, niet de fader) aan of uit; die klik
  doet verder niets (een window-capture in EditWindow slikt pointerdown, click en contextmenu). `czMode` staat in
  `laneGen` en `headGen`. Een nieuw onderdeel van de spoorkop: ook via `czPart`.

## Openen

`openCustomize(onderdeel?, toggle?)` (`src/lib/customize.ts`, event `studio:customize`). Zonder onderdeel: waar je het
laatst was (`ohmydaw-customize`). Commando's: `customizeLayout` heet nu "Customize" (zelfde id, dus bestaande toetsen
blijven; nog eens drukken sluit), `preferences` opent Preferences, `hotkeys` opent Keys. Rechtsklik > "Customize…" opent op
het juiste onderdeel: lege plek in de balk (Toolbar), spoorkop (Track headers). View-menu en het macOS-menu hebben één
regel "Customize…". `studio:open` met `hotkeys` of `prefs` (oude aanroepen) gaat ook naar dit venster.

Wat alleen het Edit-venster kan (een workspace op het project zetten, de sleepstand van de panelen) meldt EditWindow via
`setCustomizeHost`; op Projects geldt alleen de indeling.

## Testen

`tests/e2e/customize.mjs` (in `pnpm test:e2e`): ook dat elke `data-setting` in één onderdeel staat en alles uit
`settingsIndex` daar ook echt staat, zoeken, Reset, dat het voorbeeld uit echte sporen en een echt mengpaneel bestaat en
meeverandert bij aanwijzen (kleurstrook, regions op het canvas, breedte van de strook, een thema).

## Edit-menu in de kopbalk

Sinds 0.227.0 (`EditMenu.tsx`): Undo, Redo en Undo History, in Edit en Mix gelijk, roept `cmdRun` aan.

## Comping (andere sessie, 6-12-2026)

Customize > Layout heeft één rij `layout.comping` (`CompingRow.tsx`): hoe takebanen eruitzien en werken per DAW
(`Layout.comping`, docs/comping.md "Per DAW"). Hoort bij de indeling, niet bij Tracks (Edit tracks/Mixer tracks gaan over
spoorkoppen en stroken); de sessie van de Tracks-presets laat deze rij staan en zet hem niet in een preset.

## Ronde 6: de workspace bovenin (10-12-2026)

Jasper: "we hebben layout nu nog als apart ding maar behoort die indeling niet gewoon tot 'Workspace' anders wordt het
misschien te verwarrend voor mensen?" Alles in Customize hoort bij de workspace, niet alleen de indeling. Daarom geen
onderdeel Workspace meer naast Layout, maar een vaste balk bovenin, boven de zoekbalk en de onderdelen (`WorkspaceBar` in
CustomizeWindow.tsx, `.cz-wsbar`): de actieve workspace als keuzelijst, en iconen voor bewaren onder een naam, delen,
gedeelde bekijken en (bij een eigen workspace) weggooien. De onderdelen zijn nu Layout, Toolbar, Tracks, Mouse, Keys,
Theme, Preferences; Customize opent standaard op Layout. De zoeklijst kent `workspace` nog (sectie "workspace" in
`settingsIndex`): een treffer laat het onderdeel staan, de balk is altijd te zien. Test: `tests/e2e/customize.mjs`,
`sessionbar.mjs`.
