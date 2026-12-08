# Gaten: wat de grote DAW's hebben en wij nog niet

Stand: 4-12-2026 (app 0.163). Coördinator (namens Jasper): "Wat Pro Tools, Logic, Cubase, Ableton en REAPER hebben dat
wij nog missen, gesorteerd op hoe vaak een gewone gebruiker het nodig heeft. Bouw nog niets."

Alleen een lijst om uit te kiezen. Wat we hebben komt uit CLAUDE.md en `docs/`, nagelopen in de code; wat de anderen
hebben uit hun handleidingen (niet zelf getest). "Gewone gebruiker" is iemand die thuis opneemt en mixt: zanger, gitarist,
bandje, podcaster, de cursisten van Stemacteren. De volgorde is een schatting, geen meting.

Legenda kolommen: **Wie** = welke van de vijf het hebben (PT Pro Tools, L Logic, C Cubase, A Ableton, R REAPER).
**Maat** = grofweg hoeveel werk (S een dag, M een paar dagen, L een week of meer).

## 1. Bijna elke sessie

| Gat | Wat het is | Wie | Maat | Opmerking |
|---|---|---|---|---|
| **Punch in/out** | Opnemen alleen tussen twee punten terwijl het afspelen eerder begint (auto-punch, ook "quick punch" tijdens afspelen). | PT L C A R | M | Nu neem je op over de selectie met pre-roll; een vaste punch-range met in- en uitgaan tijdens doorspelen ontbreekt. Grootste gat voor wie zingt of inspeelt. |
| **Markers als eigen liniaal** | Losse markers (naam, kleur, sneltoets "ga naar marker 3"), los van de delen. | PT L C A R | S | Onze Markers-liniaal zijn de delen (sections). Pro Tools en REAPER werken de hele dag met genummerde markers. |
| **Meer eigen effecten** | Chorus, flanger, phaser, saturatie/distortie, multiband-compressor (gebouwd 7-12-2026, docs/multiband.md), gitaarversterker (gebouwd 8-12-2026, docs/amp.md), tremolo, filter. | L C A R (PT met AIR) | M per stuk | Wij hebben EQ, compressor, reverb, delay, limiter, de-esser, gate, ruisonderdrukking, Tune. Wie geen plug-ins heeft komt snel kleur tekort. De EQ heeft maar drie banden: een parametrische EQ met meer banden en een spectrum erin is het eerste. |
| **Analyzer** | Spectrum op de master en in de EQ, plus correlatie/stereobeeld. | L C A R (PT via plug-in) | S tot M | De luidheidsmeter is er al (zit niet meer in de balk). |
| **Presets voor effecten en stroken** | Een instelling van een effect of een hele strook bewaren en terugzetten (channel strip / track preset). | PT L C A R | M | Templates bewaren een heel project; per effect of per spoor bestaat niets. |
| **Automation: Trim en Off** | Trim schuift een bestaande lijn relatief; Off negeert de lijn. | PT L C R | S | Staat al als "Nog niet" in CLAUDE.md. |
| **Automation van plug-ins van anderen** | Knoppen van een CLAP/VST3/AU-plug-in als automation-lijn. | PT L C A R | M | Eigen effecten kunnen het al; plug-ins niet. Voor wie met plug-ins mixt een groot gat. |

## 2. Wekelijks

| Gat | Wat het is | Wie | Maat | Opmerking |
|---|---|---|---|---|
| **Uitgangen per spoor en cue-mixen** | Een spoor of send naar een hardware-uitgang (koptelefoonmix voor de muzikant). | PT L C A R | M | Sends gaan naar sporen binnen de mix; een aparte koptelefoonmix via een tweede uitgang ontbreekt. |
| **VCA-faders** | Een fader die het volume van een groep stuurt zonder dat het geluid erdoorheen gaat. | PT L C R (A niet) | M | Onze groepen zijn bussen. |
| **Stem-scheiding** | Een mix opsplitsen in zang, drums, bas, rest. | L (Stem Splitter), A (12.3), FL; bij PT, C en R niet zeker ingebouwd | L | Model zoals Demucs, net als whisper bij ons op de computer en niet in git. Veel gevraagd door wie covers of remixes maakt. |
| **Tempo uit audio** | Het tempo en de maatstrepen van een opname halen (Smart Tempo, Beat Detective, Warp-markers vanzelf). | PT L C A R | M | De aanslagen hebben we al (`transients.rs`); de tempokaart eruit niet. |
| **Comping in Logic-stijl per stuk** | Over takes vegen om stukjes te kiezen, los van maatgrenzen. | L C A(12) R | M | Ons kiezen gaat per maat; regions heffen dat deels op. Kijk eerst of de huidige takebanen genoeg zijn. |
| ~~**Spectraal bewerken**~~ | Een klik of hoest wegpoetsen in een spectrogram. | C (SpectraLayers), R (spectrale weergave); PT en L via ARA | L | **Gebouwd** (8-12-2026, app 0.249.0, `docs/spectral.md`): Edit spectrum… in het regionmenu, rechthoek en penseel, dempen, weghalen en heal. Nog niet: lasso, toverstaf, lagen. |
| **Track folders los van bussen** | Sporen in een map zetten om in te klappen, zonder dat het een bus is. | L C A R | S | Groepen zijn altijd bussen. |
| **Zoeken in alle commando's** | Command palette / actielijst zoals REAPER's Actions en Logic's Key Commands-zoekveld. | L R (C deels) | S | Sneltoetsen zijn instelbaar, een zoekbare lijst om te *doen* ontbreekt. |

## 3. Af en toe

| Gat | Wat het is | Wie | Maat | Opmerking |
|---|---|---|---|---|
| **Mastering-assistent** | Een automatische eerste master (EQ, compressie, luidheid naar een doel). | L (Mastering Assistant); bij C, A, PT, R niet ingebouwd | M | Luidheidsdoel bij export hebben we; een keten die zich instelt niet. |
| **Sessiedrummer / begeleiding** | Een drummer of bassist die meespeelt en zich aanpast (Drummer in Logic). | L (C deels) | L | Drum-patronen en generators zijn er; een "speler" niet. |
| **Meegeleverde klanken** | Loops, one-shots, een paar sampled instrumenten (piano, drums). | PT L C A (R niet) | M | De sampler is er, maar zonder samples. Licenties kosten geld of tijd; eigen opnames of CC0. |
| **Surround en Atmos** | 5.1, 7.1.4, objecten, binauraal. | PT L C (A en R deels) | L | Voor film en ADR (we hebben al het videospoor). Pas als iemand erom vraagt. |
| **Hardware-insert** | Een extern effect in een insert met latentiemeting. | PT L C R | M | Extern MIDI-instrument bestaat al. |
| **Versies van het project terugzetten** | Automatische versies met een lijst om terug te gaan (REAPER backup, Logic alternatives). | L R (PT en C via bestanden) | S | Projectmappen kennen versies in de crate; een lijst in het scherm zou kunnen ontbreken (nalopen). |
| **Video-export** | Beeld plus de mix als één bestand. | PT L C R | M | Export is nu alleen geluid. |
| **Notatie printen** | Een partituur als PDF met paginering. | L C (Dorico) | M | Notatie, tab, MusicXML en Guitar Pro zijn er; afdrukken niet. |
| **Polyfone aftertouch, velocity-lagen in de sampler** | Meer samples per noot en per aanslag. | L C A | M | Gebouwd: aanslaglagen in 0.197.0, polyfone aftertouch in 0.251.0 (opnemen, piano roll, .mid, plug-ins, extern, sampler op filter of volume; docs/sampler.md). |

## Wat we hebben wat sommigen niet hebben

Kort, zodat het gesprek ook de andere kant ziet: alles instelbaar (indeling, spoorkoppen, sneltoetssets van vijf DAW's),
altijd meeopnemen, telefoon en tablet als bediening zonder app uit een winkel, DAWproject, ARA 2, notatie met tab en Guitar
Pro, Session View naast de tijdlijn, scripts in JavaScript, open source zonder licentie.

## Voorstel voor de volgorde

1. Punch in/out en echte markers (dagelijks, klein tot middel).
2. Parametrische EQ met spectrum, plus chorus en saturatie (dagelijks, middel).
3. Presets voor effecten en stroken.
4. Automation van plug-ins, Trim en Off.
5. Cue-mixen naar hardware-uitgangen.

Stem-scheiding is het grootste "wauw"-punt, maar groot werk en een model van ~80 MB; apart beslissen.
