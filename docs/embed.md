# De insluitbare opnemer

Een site zet met een paar regels code een OhMyDAW-opnemer op zijn pagina. De bezoeker neemt op, luistert
terug, snijdt bij, knipt een stuk eruit en drukt op Klaar; de pagina krijgt een mp3 (of wav) en stuurt die
zelf naar zijn eigen server. Eerste partner: Stemacteren, voor de thuisopdrachten van cursisten (die
moesten Audacity of Luna installeren, en de oude browseropnemer werkte alleen goed in Chrome).

Jasper, 9-12-2026: alleen een insluitbare opnemer, niet de hele studio in de browser. Dit is de enige
uitzondering op "de browserstudio krijgt geen nieuwe geluidsfuncties". Opnames van Stemacteren zijn mp3,
anders lopen hun servers vol.

**Het geluid gaat nooit via een server van ons.** Opnemen, bewerken en coderen gebeuren in de browser; het
bestand gaat met `postMessage` naar de pagina van de partner.

## Insluiten

```html
<div id="rec"></div>
<script src="https://ohmydaw.com/embed.js"></script>
<script>
  OhMyDAW.recorder({
    el: "#rec",
    partner: "stemacteren",
    id: "opdracht-12",          // optioneel: elke opdracht houdt zijn eigen opname bij herladen
    onDone(file, info) {
      // file: een File (audio/mpeg of audio/wav). Naar je eigen server:
      const body = new FormData();
      body.append("audio", file);
      fetch("/api/huiswerk", { method: "POST", body });
    },
  });
</script>
```

Of als element: `<ohmydaw-recorder partner="stemacteren" record-id="opdracht-12"></ohmydaw-recorder>` met
de events `done` (`detail: { file, info }`), `edit` en `reset` (plus `cancel`, de oude naam).

### Opties van `OhMyDAW.recorder`

| Optie | Wat | Standaard |
|---|---|---|
| `el` | element of selector | verplicht |
| `partner` | sleutel uit het register | verplicht |
| `format` | `"mp3"` of `"wav"` (16 bit) | van de partner |
| `bitrate` | kbps voor mp3: 64, 96, 128, 160, 192, 256, 320 | van de partner (128) |
| `maxSeconds` | langste opname (5 tot 3600) | van de partner (600) |
| `loudness` | LUFS-doel (-36 tot -6) of `false` om het niveau te laten | van de partner (-16) |
| `lang` | `"nl"` of `"en"` | van de partner |
| `theme` | `"light"` of `"dark"` | light |
| `id` | eigen id, zodat elke opdracht zijn eigen opname terugkrijgt | geen |
| `height` | vaste hoogte in px; zonder groeit het iframe mee | meegroeien |
| `onDone(file, info)` | het bestand is klaar | |
| `onReset()` | de bezoeker begint opnieuw (Nieuwe opname na Klaar, of Opnieuw opnemen); een bestand van `onDone` geldt niet meer, laat het los | |
| `onEdit()` | na Klaar terug naar Bewerken; het bestand van `onDone` kan nog veranderen, wacht met inleveren tot de volgende `onDone` | |
| `onCancel()` | oude naam van `onReset`, komt op hetzelfde moment; luister naar één van de twee | |
| `onReady(api)`, `onRecording()` | de opnemer staat klaar, de opname loopt | |

`info`: `{ name, type, duration, lufs, peak, sampleRate, format, bitrate, channels }` (duur in seconden,
`lufs` geïntegreerd, `peak` true peak in dBTP, altijd mono). `sampleRate` is die van het apparaat, meestal
48000, op sommige 44100; mp3 houdt 32, 44,1 en 48 kHz zoals ze zijn, alleen een andere samplerate (16 of 24
kHz op sommige telefoons) wordt eerst 44,1. De functie geeft `{ iframe, reset(), destroy() }`
terug; `reset()` maakt de opnemer leeg voor een nieuwe opname (dan komt er geen `onReset` terug).

### Na Klaar

De kaart toont "Klaar" (Engels "Done"): bij de partner is er dan nog niets ingeleverd, dat doet zijn eigen
pagina. Daaronder afspelen (precies het bestand dat de pagina kreeg), Bewerken (terug naar de bewerkstand,
stuurt `onEdit`) en Nieuwe opname. `onDone` kan dus vaker komen (Klaar, Bewerken, Klaar): het laatste bestand geldt. Nieuwe
opname stuurt `onReset`. De opname blijft na Klaar in IndexedDB, dus herladen zet hem terug in de
bewerkstand (de pagina was het bestand dan kwijt); pas Nieuwe opname of Opnieuw opnemen wist hem.

### In een iframe van een ander (twee iframes diep)

Staat de pagina van de partner zelf in een iframe (Stemacteren in de 1plek-hub), dan geldt:

- `frame-ancestors` toetst **elke** voorouder. De oorsprongen boven de pagina van de partner staan in
  `ancestors` van de partner (alleen voor frame-ancestors; berichten gaan er nooit heen).
- De microfoon werkt alleen als **elk** iframe op de weg naar beneden `allow="microphone"` heeft. `embed.js`
  zet het op zijn eigen iframe; het iframe rond de pagina van de partner moet het zelf hebben:
  `<iframe src="https://x.stemacteren.nl/..." allow="microphone"></iframe>`. Zonder dat geeft de browser
  "geweigerd" en toont de opnemer het microfoonscherm.
- Onze eigen controle kijkt alleen naar de directe ouder: `origin` van `embed.js`, `ancestorOrigins[0]` en
  `postMessage` naar die oorsprong. Hogere voorouders spelen daar geen rol.

## Een partner toevoegen

`src/lib/embedPartners.ts`, een regel in `EMBED_PARTNERS`:

- `key`: wat de pagina als `partner` meegeeft.
- `origins`: elke oorsprong die hem mag insluiten, precies (`https://www.x.nl`), plus `http://localhost:*`
  (en bij Stemacteren `http://127.0.0.1:*`) voor ontwikkelen. Elk subdomein apart: een joker op het domein
  bestaat niet, met opzet.
- `ancestors` (optioneel): oorsprongen die hoger in de keten mogen staan, zie "In een iframe van een ander".
- `defaults`: formaat, bitrate, maximale lengte, luidheid, accentkleur (nooit oranje), taal.

Daarna deployen. Geen databasetabel nodig.

## Hoe het veilig blijft

- `src/proxy.ts` zet op `/embed/*` `Content-Security-Policy: frame-ancestors <origins en ancestors van de partner>`
  (onbekende partner: `'none'`). Een andere site krijgt het iframe dus niet eens te zien.
- `embed.js` geeft de eigen oorsprong mee (`origin`). De opnemer controleert die tegen de partner en, waar de
  browser het kent, tegen `location.ancestorOrigins`; berichten gaan alleen met die oorsprong als
  `targetOrigin`. Wie een andere oorsprong opgeeft dan hij heeft, krijgt niets.
- Andersom luistert `embed.js` alleen naar zijn eigen iframe (`e.source`) en de oorsprong van het script
  (`e.origin`). De opnemer luistert alleen naar de ouder en zijn oorsprong (`reset`).
- Geen cookies, geen account, geen verzoek met geluid. `Referrer-Policy: strict-origin`.

## Opnemen in elke browser

`src/lib/embedCapture.ts`. Geen MediaRecorder (alleen Chrome deed dat goed, telefoons gaven gaten en
vreemde formaten). `getUserMedia` met echo-onderdrukking, ruisonderdrukking en automatische versterking
uit, dan een AudioWorklet (als tekst in een blob) die de ruwe monsters mono in blokken van 2048 doorgeeft;
zonder AudioWorklet een ScriptProcessor. De AudioContext wordt in de tik zelf gemaakt (iOS) en draait op de
samplerate van het apparaat (Firefox weigert een andere). `resume` wordt niet eindeloos afgewacht.

Elke seconde gaat een stuk naar IndexedDB (`src/lib/embedStore.ts`, database `ohmydaw-embed`, per plek:
partner, oorsprong en `id`). Herladen, een crash of een telefoon die de tab weggooit: bij het openen staat
de opname er weer, in de bewerkstand, met "Je vorige opname is teruggezet" (ook na Klaar). Na knippen wordt de hele
opname opnieuw bewaard; begin en eind van het bijsnijden staan in de sessie (`trim`, `saveTrim`, 400 ms na
de laatste beweging). Na Nieuwe opname of Opnieuw opnemen gaat hij weg.

Een geweigerde microfoon geeft een eigen scherm met stappen voor de browser waarin je zit (iOS, Safari,
Firefox, Android, Chrome, Edge; `browserKind`), en Probeer opnieuw. Geen microfoon of een browser zonder
`getUserMedia` hebben hun eigen tekst.

## Bewerken en het bestand

`src/lib/embedEdit.ts`, zonder React en zonder browser (de worker en `scripts/verify-embed.ts` gebruiken
hetzelfde):

- **Knippen** (`cutRange`): een stuk eruit, de naad 10 ms overvloeiend met gelijk vermogen. Ongedaan maken
  kan (knop en Cmd/Ctrl+Z). Er moet van het bijgesneden stuk minstens 0,1 s overblijven (`canCut`), anders
  staat de knop uit.
- **Bijsnijden**: twee grepen, niet-destructief tot Klaar.
- **Fades** (`trimFade`): altijd 30 ms (`EDGE_FADE`), kwart sinus, aan begin en eind, zodat er nergens een
  klik is. Geen keuze in de kaart (Jasper, 9-12-2026: "niet nodig"); de naad van een knip heeft al zijn eigen
  crossfade van 10 ms.
- **Klaar** (`finishRecording`, in `embedEncode.worker.ts`): bijsnijden en fades, de samplerate van het
  apparaat (meestal 48 kHz) blijft; alleen mp3 op iets anders dan 32, 44,1 of 48 kHz gaat eerst naar 44,1 (`resampleTo` uit audioOut.ts), luidheid met `loudnessTo` (loudness.ts, dezelfde rekensom als de
  export; `limitPeaks` staat daar nu ook) en daarna het laatste stukje naar het doel als het plafond dat
  toelaat, dan coderen met `mp3File` of `wavFile` uit audioOut.ts.
- **LAME zet bij een vaste bitrate het geluid zachter** (de kolom `scale` van zijn presets: tot 160 kbps
  0,95, 192 0,97, 224 0,98; gemeten met een sinus, gelijk voor elk niveau en elke frequentie). Daardoor kwam
  een mp3 op -16,45 in plaats van -16. `mp3File(..., keepLevel)` heft dat vooraf op (`lameScale`); de
  opnemer gebruikt het, de export (nog) niet.

Gemeten (e2e, ffmpeg ebur128): Chromium -16,2 LUFS, WebKit -16,0; mono, 128 kbps, lengte gelijk aan
`info.duration` binnen 0,1 s (mp3 heeft een paar ms extra van de encoder).

## De app aanprijzen zonder te duwen

Onderin: "Gemaakt met OhMyDAW" met een link (blijft staan, ook vanwege de AGPL) en een rustige regel "Meer
kunnen? Download de app" met een ×; weg blijft weg (`ohmydaw-embed-more` in localStorage van het iframe).

## Testen

- `tsx scripts/verify-embed.ts` (in `verify:theory`): partners en oorsprongen, instellingen, knippen,
  fades, de luidheid van wav en mp3 (96, 128, 192 kbps) door ffmpeg.
- `tests/e2e/embed.mjs` tegen een Next-server (de statische studio heeft geen `/embed`):
  `E2E_BASE=http://127.0.0.1:4131 node tests/e2e/embed.mjs`, `ENGINE=chromium|webkit`, `SHOT=<map>` voor
  schermafdrukken op telefoon- en desktopmaat. De ouderpagina staat op `http://localhost:4141` (andere
  oorsprong), een vreemde op `http://127.0.0.1:4142`. Chromium neemt op uit een wav
  (`--use-file-for-fake-audio-capture`), WebKit krijgt een nagebootste `getUserMedia` (op
  `MediaDevices.prototype`: WebKit maakt `navigator.mediaDevices` opnieuw aan). Controleert: opnemen,
  knippen, ongedaan, bijsnijden, mp3 in de ouderpagina met ffprobe/ffmpeg, herladen midden in een opname,
  geweigerde microfoon, opnieuw opnemen zonder browserdialoog, vreemde oorsprong en onbekende partner; na
  Klaar terugluisteren, Bewerken en nog eens Klaar (twee keer `onDone`), Nieuwe opname geeft `onReset` (en
  `onCancel`); twee iframes diep met een toegestane voorouder (microfoon werkt) en met een voorouder buiten
  de lijst (`[::1]:4143`, geblokkeerd). De vreemde pagina op 127.0.0.1 vraagt partner `demo`.
- Dev-server in een worktree: `next dev --webpack` (Turbopack weigert een gelinkte node_modules);
  `127.0.0.1` staat daarvoor in `allowedDevOrigins`.
- Voorbeeldpagina: `/embed-demo.html` (partner `demo`).

## Nog niet

- Verder bewerken dan knippen en bijsnijden (geen volume per stuk, geen ruisonderdrukking).
- Een stereo-opname (alles is mono; voor stemwerk is dat de bedoeling).
