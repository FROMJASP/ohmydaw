# Radial menu (pie menu)

Jasper (5-12-2026): mensen hoeven niet alle handelingen en sneltoetsen te onthouden. Zoals het pie menu van
Blender: een toets vasthouden, de muis naar een vak bewegen, loslaten voert uit.

## Bediening

- **Toets**: standaard W vasthouden (sinds 8-12-2026, zoals Jasper het vroeg; bestaande sets krijgen W erbij als die vrij is, en met musical typing open blijft W van het klavier), en ook de toets links van de 1 (`` ` ``, en op een Mac met een ISO-toetsenbord `§`, dat is
  `KeyboardEvent.code` `IntlBackslash`). Het is het commando `radialMenu`, dus per sneltoetsenset in te stellen in
  het sneltoetsenvenster, zoals elke toets. W is een letter, maar geen akkoordletter (A tot G); met musical typing open speelt W een noot.
- **Vasthouden, bewegen, loslaten**: voert het vak uit waar de muis naar wijst (acht richtingen van 45 graden,
  een dode zone van 22 px in het midden). Loslaten in het midden na vasthouden: dicht, niets gedaan.
- **Kort tikken** (korter dan 260 ms, geen vak): het menu blijft open. Kiezen met de muis of de pijltjes, dan
  klik of Enter (spatie mag ook). Dezelfde toets nog eens, Esc of een klik ernaast sluit.
- **Tweede ring**: een vak "More" opent hem (loslaten erop, klikken, Enter, of even stil houden terwijl je de toets
  vasthoudt). Esc, Backspace of rechtsklik gaat terug naar de eerste ring.
- **Sneltoets in elk vak**, zodat je hem leert.
- **Uitzetten**: het vaste vak onderaan elke eerste ring ("Turn off radial menu"), of Setup > Preferences. Uit
  slikt de toets in (hij doet dan niets anders); View > Radial menu opent hem dan nog wel.

### Waarom niet de middelste muisknop

De middelste knop schuift het beeld al: vasthouden en slepen, of een klik voor automatisch schuiven (zoals Windows).
Om het menu te openen zou de studio eerst moeten wachten of je gaat slepen, en dat maakt schuiven trager. In
Preferences staat daarom de **zijknop van de muis** (knop 4, "terug") als keuze: vasthouden en loslaten zoals de
toets. Hij navigeert dan niet terug.

## Wat erin staat

De plek bepaalt de ring (`placeOf` in `src/lib/radial.ts`):

| Plek | Wanneer | Standaard |
|---|---|---|
| Piano roll | de muis staat op de piano roll | Quantize, Legato, Chord, Note up, Note down, Duplicate; More: octaaf, join, chop, mute, reverse, 7th, delete |
| Selection | er is een tijdselectie | Split, Capture, Trim to selection, Duplicate, Delete, Loop selection; More: join (consolideren), insert/remove time, quantize audio, bounce in place, punch range, copy, paste |
| Region | de muis staat op een region (die wordt gekozen), of er is een gekozen region | Fade in, Fade out, Normalize, Transpose up, To MIDI, Region FX; More: transpose down, reverse, gain, strip silence, capture, crossfade, duplicate, het hele regionmenu |
| Playhead | anders | Split, Add marker, Auto punch, Insert time, Paste, Loop; More: quick punch, markers, transiënten, Capture MIDI, new track |

Werkt in Edit, Mix en elk extra venster (elk venster heeft zijn eigen `EditWindow` en dus zijn eigen menu).

## Hoe het werkt

- `src/lib/radial.ts`: zuivere functies (`pickSlot`, `ringOf`, `arrowPick`, `placeCenter`, `placeOf`,
  `onRelease`, `cleanLayout`), de standaardindeling en de handelingen per plek. Gecontroleerd in
  `scripts/verify-radial.ts` (in `verify:theory`).
- Een vak is een id uit het menuregister (`src/lib/appMenu.ts`): `cmd:<commando>` (elk commando, EditWindow meldt
  ze al voor de menubalk van macOS), `region:*` (EditWindow, bij de menuhandlers: fades tot de cursor, PROCESS,
  To MIDI, Region FX, het regionmenu; doel `radialTarget()`), `roll:*` (PianoRoll.tsx, `setMenuOwner("roll")`). Een
  vak zonder handler is grijs. Een nieuwe handeling voor de ring: een handler in het register en een id in
  `PLACE_ACTIONS` met een naam in `src/i18n/radial.ts`.
- `src/components/studio/RadialMenu.tsx`: toetsen en muis (vangend op `window`, vóór de sneltoetsen van de studio),
  tekenen (`radial.css`, de vakken zoals `.ctxmenu`, gekozen in `--hl`). Niet open bij een tekstveld, de
  mapping-stand, een venster (`.win-overlay`), een vraag of een menu.
- `src/lib/radialStore.ts`: per computer in `ohmydaw-radial` (aan/uit, zijknop, per sneltoetsenset een indeling).
- `RadialSettings.tsx`: Preferences (`RadialPrefsRow`) en de sectie Radial menu in het sneltoetsenvenster
  (`RadialSection`): per plek zeven vakken en, voor een vak "More", acht vakken in de tweede ring.

## Testen

`scripts/verify-radial.ts`, `tests/e2e/radial.mjs` (Chromium en WebKit met de bevroren app; `DEVLOG=1` maakt
`public/devlog/radial.jpg`). `tests/e2e/commands.mjs` voert ook `radialMenu` uit (open, Esc sluit).
