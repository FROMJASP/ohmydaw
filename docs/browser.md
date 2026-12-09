# De browser

3-12-2026, app 0.69.0. Jasper: "Kan je files browser als apart ding hebben ipv als onderdeel van panel en kan je m
ontwerpen zoals in ableton?" Ontwerpbord `browser-1` (`.qa-out/designs/browser/`).

## Wat het is

Een eigen paneel (`PanelId` `browser`), los van het zijpaneel. Standaard dicht, links (`PANEL_HOME`), te slepen naar
een kant en breder of smaller (`PANEL_WIDTHS.browser`, 240 tot 640). Het staat in Edit en in Mix: in Edit tussen de
andere panelen in `.main`, in Mix in `.main.mixmain` naast het mengpaneel, met alleen de rand van de browser
(`PanelRail only`). Een indeling van voor 0.69.0 kent de browser niet en opent zonder (`cleanLayout` laat onbekende
panelen weg en neemt geen nieuwe op). Het template Ableton zet de browser links.

## Plekken

| Plek | Inhoud | Erin zetten |
|---|---|---|
| Collections | de zeven labels met hun kleur (zie Favorieten); een lege staat er gedimd | zoals de plek waar het vandaan kwam |
| Clips | de hele Clips-lijst (`ClipsList`): hernoemen, voorluisteren, filter "niet op de tijdlijn", stand "stukken", Capture-clips, meer kiezen | `placeTakeAt` op het gekozen spoor bij de cursor |
| Instruments | de eigen synth-presets en de drumkit | `setInstrument` / `takeKit` |
| Audio Effects | EQ, Compressor, Reverb, Delay, Limiter, en onder Voice de-esser, gate, ruisonderdrukking, stemketen | `editInserts` |
| Plug-ins | plug-ins van anderen per maker (`groupPlugins`), alleen in de app met plug-ins | `pickPlugin` (instrument of effect, het gekozen formaat) |
| mappen | samplemappen van deze computer | `importFiles` (kopie in het project) |

Zoeken (vanaf twee tekens) kijkt overal tegelijk en toont kopjes per bron. Een letter typen in de lijst of bij de
plekken begint het zoeken.

**Indeling zoals Ableton** (9-12-2026, Jasper: "als ik nu een clip rood label geef komt die clip als tab bovenaan maar het is
me niet duidelijk waarom"): de plekkenlijst heeft kopjes Collections (alle zeven, met hun kleur), Categories (Clips,
Instruments, Audio Effects, Plug-ins, Chains) en Places (de mappen en "Add folder"). Het zoekveld staat in de kop van het
paneel (`head` van `Browser`, klasse `bph`). Een rij van een clip heet `bclip`, nooit `clip`: `.studio .clip` is een region
op de tijdlijn (`position: absolute`) en zette de rij als zwevend chipje in de kop, waardoor een collectie leeg leek.

**De speler staat er altijd** (Jasper: "soms wel onderaan waveform speler en soms niet"): op elke plek even hoog, ook bij
Clips (de Clips-lijst meldt haar keuze met `onSel`) en bij een instrument of effect (dan een leeg vak met naam en soort).
Hij toont wat gekozen is en speelt het als het geluid is.

## Clips (sinds 0.210.0 alleen hier)

Jasper (5-12-2026): "we hebben in sectie panel clips zitten maar kunnen we dat niet gewoon tonen in browser". De tab CLIPS
in het zijpaneel is weg; de plek Clips toont `ClipsList` zelf, met het zoekveld van de browser (`query`, geen eigen
veld) en een letter in de lijst begint dat zoeken (`onType`). Een project dat met de tab Clips open bewaard was, opent de
browser op Clips (`browserGoTo`, eenmalig bij openen in EditWindow). Zoeken (twee tekens of meer) toont clips als gewone
rijen tussen de rest.

## Favorieten (labels)

Zoals de Collections van Ableton: zeven gekleurde labels (Red, Yellow, Green, Teal, Blue, Purple, Gray), te hernoemen met
rechtsklik op hun plek. Op samples, instrumenten, effecten, plug-ins en clips: rechtsklik op een rij (bolletjes in het
menu) of de toetsen 1 tot 7 in de lijst (0 haalt alles weg). Een label met iets erin krijgt bovenaan een eigen plek.
Regels zonder React in `src/lib/collectionClean.ts` (ook op de server), opslag in `src/lib/collections.ts`: per computer
in `ohmydaw-collections`, met een account in `users.prefs.collections` (`/api/prefs`). Samenvoegen zonder verlies: per
label en per ding wint de nieuwste stand (`t`); weghalen laat een merkteken zonder labels staan, zodat het ook op een
andere computer telt. Hoogstens 5000 dingen. Clips horen bij een project: in een ander project staan ze niet in de plek.
Test: `scripts/verify-collections.ts` (in `verify:theory`), `tests/e2e/browser.mjs`.

## Mappen

`src/lib/sampleLibrary.ts` kent drie bronnen met dezelfde vorm naar buiten:

- `disk` (de app vanaf 0.69.0): de app opent zelf een venster (`samples_pick`), onthoudt de map in `sample-roots.json` in
  de datamap van de app en leest alleen binnen gekozen mappen (`Roots::allows`, zoals de projectmappen):
  `samples_roots`, `samples_list`, `samples_read` (ruwe bytes), `samples_forget`. Code: `src-tauri/src/samples.rs`.
- `handle` (Chrome, Edge): File System Access, de handle in IndexedDB (`folders`); na herladen eenmaal "Allow access".
- `list` (andere browsers): een gewoon mapvenster, alleen deze sessie.

Geen kruisje bij een map meer (Jasper: "per ongeluk kwijt"). Rechtsklik op een map: Show in Finder/Explorer (alleen een
map van schijf, `samples_reveal`), Rescan (`forgetIndex` en de geladen inhoud weg), Remove from Browser. Weghalen
verbergt eerst (`hideRoot`, `ohmydaw-sample-roots-removed`), de melding rechtsboven heeft Undo; na 12 s, of bij de
volgende start, wordt hij echt vergeten (`finishRemovals`). De map op schijf blijft altijd staan.

## Slepen

Drie soorten: `SAMPLE_DRAG` (pad in de bibliotheek), `TAKE_DRAG` (take-id), `DEVICE_DRAG` (json `BrowserDevice` uit
`src/lib/browserItems.ts`). Het sleepbeeld is een eigen pil (`dragImage`). Neerzetten:

- op een spoor: een lijn op het raster waar het geluid komt (`dropBar`, Alt vrij); een instrument of effect geldt het
  hele spoor;
- op de lege plek onder de sporen: een nieuw spoor met dat geluid of instrument (`dropOnNewTrack`);
- in Mix op een strook (licht op), of naast de stroken voor een nieuw spoor (`MixWindow` `canDrop`/`onDropOn`).

Een instrument of effect (sinds 0.240.0, alles in `docs/layers.md`): op de spoorkop, de baan, een strook in Mix, de
inspector, het rack, een Session-kolom of de lege plek. Een label naast de muis zegt wat loslaten doet (`deviceDrop.ts`);
een instrument op een spoor met een instrument vraagt Replace / Add as layer / New track below.

## Toetsen

Pijltjes kiezen (met Auto luister je meteen), rechts opent een map, links sluit hem of gaat naar de ouder en daarna naar
de plekken; bij de plekken kiezen pijltjes een plek en rechts of Enter gaat de lijst in. Enter zet erin, spatie
luistert of stopt, Esc stopt of wist het zoeken. Tonen en verbergen: commando `toggleBrowser`.

## Testen

`tests/e2e/browser.mjs` controleert ook dat een collectierij in de lijst staat, de zeven collecties en de kopjes, de
speler op elke plek even hoog en het zoekveld in de kop. Beelden voor en na: `.qa-out/site/brwshots.mjs` (`OUT=<map>`),
bord `ba ?set=browser-2`.

`.qa-out/site/browser.mjs` (32 controles: oude indeling, View-menu, Clips, toetsenbord, zoeken, slepen naar spoor,
lege plek en strook, Mix, sneltoets, rand, map, plekken, paneel verslepen, herladen). `BASE=http://localhost:4031` voor
een andere server.
