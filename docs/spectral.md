# Spectraal bewerken

Stand: 8-12-2026 (app 0.249.0). Uit `docs/gaten.md` ("Spectraal bewerken", maat L):
een klik, hoest of piep wegpoetsen in een spectrogram, zoals SpectraLayers (Cubase) en RX, in het klein en ingebouwd.
ARA met RX werkte al; dit is voor wie geen RX heeft.

## Hoe anderen het doen

| | Hoe | Bediening |
|---|---|---|
| **SpectraLayers** | eigen editor, ook via ARA in Cubase | gereedschap rechthoek, lasso, penseel, toverstaf; dempen, weghalen, "heal", lagen uit elkaar halen |
| **iZotope RX** | los programma en plug-ins, ARA | spectrogram met golfvorm erover, rechthoek, lasso, penseel, frequentie- en tijdselectie; Attenuate, Spectral Repair (attenuate, replace, pattern, partials) |
| **REAPER** | spectrale weergave in een region, "spectral edits" | rechthoek per item met demping en zachte randen |
| **Audition** | spectrale weergave, Spot Healing Brush | penseel dat opvult uit de omgeving |

## Wat wij bouwen

Regionmenu > **Edit spectrum…** opent een zwevend venster (`SpectralEditor.tsx`, `spectral.css`, teksten
`src/i18n/spectral.ts`) met het spectrogram van die region.

- **Kijken**: frequentie logaritmisch (20 Hz tot de helft van de samplerate), kleur van stil naar luid uit tokens van het
  thema (`SPEC_TOKENS` in `src/lib/spectral.ts`: `--bg4`, `--purple31`, `--blue52`, `--cyan61`, `--yellow68`, `--tx98`;
  een ander thema tekent opnieuw via `onThemeChange`). Wiel schuift in tijd, Cmd/Ctrl+wiel zoomt in tijd om de muis,
  Alt+wiel in frequentie (minstens een octaaf), dubbelklik toont alles.
- **Kiezen**: Select (rechthoek slepen) of Brush (penseel met maat). Zonder Shift vervangt een nieuwe keuze de vorige,
  met Shift komt hij erbij. Een klik zonder slepen wist, Delete ook. De keuze is een lijst vlakken
  `[t0, t1, f0, f1]` (seconden vanaf het begin van de region, Hz); het penseel legt om de halve straal een vierkant neer.
- **Wat ermee**: Attenuate (met een veld in dB, standaard -12), Remove, Heal (opvullen uit wat ervoor en erna klinkt).
- **Voorluisteren** (▶ of spatie): het stuk van de keuze uit het origineel, via `playTake` (webaudio, zoals Clips). De
  motor heeft nog geen voorluisteren van een take; het resultaat hoor je na Apply (en Undo zet terug).
- **Apply** (of Enter): `EditOp` `spectral` via `editRegionAudio`, zoals PROCESS en Edit pitch: een nieuwe take, de region
  wijst ernaar, één undo-stap "Edit spectrum". Clip gain gaat mee (`lineFrom`).
  Het venster rekent met de region zoals hij bij openen was. Is hij intussen bijgesneden, dan houdt hij zijn stuk in de
  nieuwe take (`onEditedTake` in `src/lib/editedRegion.ts`, ook voor Edit pitch); is hij weggegooid, verplaatst naar een
  andere take of verder uitgerekt dan het stuk, dan doet Apply niets en zegt dat (`fitsEdited`; geen losse take, geen lege
  undo-stap). Bugjacht 9-12-2026: daarvoor speelde een bijgesneden region na Apply het begin van het bestand.

Alleen in de app (de motor rekent); in de browser zegt het menu dat.

## De motor (`engine/src/spectral.rs`)

**Spectrogram** (`get`, `analyze`, `columns`, `pack`; commando `engine_take_spectrum(take, from, to, cols)`): STFT met
Hann van 2048 en stap 512 over de hele take, vermogen gemiddeld over de kanalen, per venster 256 rijen logaritmisch van
`FMIN` (20 Hz) tot Nyquist (per rij het hoogste van zijn bins, een smalle rij onderin neemt de bin van zijn midden), in
dB van -120 tot 0 als u8 (0 dBFS-sinus = 255). Eén keer per take: bewaard als `<wav>.spec` naast een take op schijf, anders
in `<app cache>/spectra` (sleutel uit take, lengte, kanalen, samplerate en `VERSION`), plus de laatste vier in het
geheugen. Het scherm vraagt alleen de tijd die in beeld is, in zoveel kolommen als het venster breed is: per kolom het
hoogste van de vensters waarvan het midden erin valt, ingezoomd het dichtstbijzijnde venster. Antwoord: u32 rijen, u32
kolommen, f32 FMIN, f32 bovenkant, f32 vloer, dan per kolom de rijen van laag naar hoog (`readSpectrum`).

**Bewerken** (`apply_spectral`, `EditOp::Spectral { areas, mode, db }`):

1. Een masker per venster en bin: per vlak 1 binnen, daarbuiten een halve cosinus over `FEATHER_T` (20 ms) in tijd en
   `FEATHER_OCT` (1/6 octaaf) in frequentie; meer vlakken nemen het hoogste.
2. De STFT alleen over de vensters die het raakt (plus twee aan elke kant voor heal), in f64.
3. Wat elk venster moet worden: maal de demping (Remove is 0), of bij Heal per bin over elk aaneengesloten stuk
   gemaskeerde vensters de grootte recht tussen het gemiddelde van twee vensters ervoor en twee erna, met de fase van het
   origineel.
4. **Alleen het verschil** `masker x (doel - origineel)` terug met inverse STFT en Hann (overlap-add, som van w² is 1,5) en
   bij het origineel opgeteld. Waar niets gekozen is komt er niets bij: elk monster blijft bit voor bit gelijk, ook naast
   een vlak (verder dan een venster).

## Testen

- `cargo test -p ohmydaw-engine spectral` (`engine/src/spectral.rs`): niets gekozen of 0 dB is bit voor bit gelijk; een
  piep van 1000 Hz in een vlak weghalen laat de 200 Hz eronder staan (rest onder -60 dB) en de monsters ver van het vlak
  ongemoeid; -12 dB dempt precies; heal haalt een blip van 3000 Hz weg en laat een doorlopende toon staan; het
  spectrogram zet een toon in zijn rij; de cache op schijf; de bewerking uit JSON.
- `pnpm verify:theory` draait `scripts/verify-spectral.ts`: pixels en tijd/Hz heen en terug, rijen, rechthoek en penseel,
  opschonen, zoomen en schuiven, kleurschaal, het antwoord lezen en tekenen, met de hand uitgerekend.
- `tests/e2e/spectral.mjs` met een nagebootste motor: menu, spectrogram getekend, rechthoek, Delete, penseel met Shift,
  zoomen vraagt minder tijd, Heal en Apply sturen de vlakken, nieuwe take, Undo, Esc (`DEVLOG=1` maakt het devlog-beeld).

## Nog niet

- Lasso en toverstaf (een harmonische reeks kiezen), lagen uit elkaar halen (stem, drums), "pattern" of "partials" als
  bij RX.
- Het resultaat voorluisteren vóór Apply (de motor zou een take met een spectrale bewerking moeten kunnen voorspelen).
- De golfvorm over het spectrogram, een tijdliniaal.
