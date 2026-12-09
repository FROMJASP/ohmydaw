// Controles voor spectraal bewerken aan de schermkant (docs/spectral.md, src/lib/spectral.ts). Draait in
// `pnpm verify:theory`. De verwachte waarden zijn met de hand uitgerekend (10 octaven van 20 tot 20480 Hz maakt het
// rekenen makkelijk: elke tiende van de hoogte is een octaaf).

import {
  brushDab, brushStroke, cleanAreas, hzOfY, lutFrom, paint, readSpectrum, rectArea, rowOfHz, scrollTime, secOfX, spanOf,
  xOfSec, yOfHz, zoomFreq, zoomTime, type SpecView,
} from "../src/lib/spectral";
import { fitsEdited, onEditedTake } from "../src/lib/editedRegion";
import type { Region } from "../src/lib/regions";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures++;
    console.log(`FOUT  ${name}\n      verwacht: ${e}\n      gekregen: ${a}`);
  }
}
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const r3s = (l: number[]) => l.map(r3);

const v: SpecView = { t0: 0, t1: 2, f0: 20, f1: 20480 };
check("x van 1 s", xOfSec(1, v, 1000), 500);
check("s van x 250", secOfX(250, v, 1000), 0.5);
check("20 Hz onderaan", r3(yOfHz(20, v, 100)), 100);
check("20480 Hz bovenaan", r3(yOfHz(20480, v, 100)), 0);
check("640 Hz (5 octaven) in het midden", r3(yOfHz(640, v, 100)), 50);
check("Hz van y 50", r3(hzOfY(50, v, 100)), 640);
check("Hz van y 10 (9 octaven)", r3(hzOfY(10, v, 100)), 10240);
check("rij van 640 Hz", r3(rowOfHz(640, { rows: 256, fmin: 20, fmax: 20480 })), 128);
check("rij van 40 Hz", r3(rowOfHz(40, { rows: 256, fmin: 20, fmax: 20480 })), 25.6);

check("rechthoek in volgorde", rectArea([1, 500], [0.5, 100]), [0.5, 1, 100, 500]);
// Penseel van 10 px om (500, 50): tijd 0.98 tot 1.02, y 60 is 4 octaven (320 Hz), y 40 is 6 octaven (1280 Hz).
check("penseeltik", r3s(brushDab(500, 50, 10, v, 1000, 100)), [0.98, 1.02, 320, 1280]);
// Een streek van 20 px met straal 10: om de 5 px een tik, dus 4 tikken; de eerste om x 5.
const stroke = brushStroke([0, 50], [20, 50], 10, v, 1000, 100);
check("streek: aantal tikken", stroke.length, 4);
check("streek: eerste tik", r3s(stroke[0]).slice(0, 2), [-0.01, 0.03]);
check("streek: stilstaan is één tik", brushStroke([5, 5], [5, 5], 10, v, 1000, 100).length, 1);

check(
  "opschonen: binnen de region en het spectrum, lege en kapotte weg",
  cleanAreas([[-1, 0.5, -10, 30000], [1, 1, 0, 100], [0.2, 0.1, 500, 400], [NaN, 1, 2, 3]], 1, 24000),
  [[0, 0.5, 0, 24000], [0.1, 0.2, 400, 500]],
);
check("span", spanOf([[0.2, 0.3, 1, 2], [0.1, 0.25, 1, 2]]), [0.1, 0.3]);
check("span leeg", spanOf([]), null);

check("inzoomen om 1 s", zoomTime(v, 0.5, 1, 2), { ...v, t0: 0.5, t1: 1.5 });
check("inzoomen om 0 s", zoomTime(v, 0.5, 0, 2), { ...v, t0: 0, t1: 1 });
check("uitzoomen niet voorbij de region", zoomTime(v, 4, 1, 2), { ...v, t0: 0, t1: 2 });
check("niet korter dan 20 ms", r3(zoomTime(v, 0.0001, 1, 2).t1 - zoomTime(v, 0.0001, 1, 2).t0), 0.02);
// Frequentie: 10 octaven naar 5 om 640 Hz (het midden): van 2,5 tot 7,5 octaven boven 20 Hz.
const fz = zoomFreq(v, 0.5, 640, 20, 20480);
check("frequentie inzoomen", [r3(fz.f0), r3(fz.f1)], [r3(20 * 2 ** 2.5), r3(20 * 2 ** 7.5)]);
const f1 = zoomFreq(v, 0.01, 640, 20, 20480);
check("minstens een octaaf", r3(Math.log2(f1.f1 / f1.f0)), 1);
check("schuiven", scrollTime({ ...v, t0: 0.5, t1: 1.5 }, 1, 2), { ...v, t0: 1, t1: 2 });
check("schuiven niet voorbij het eind", scrollTime({ ...v, t0: 0.5, t1: 1.5 }, 5, 2), { ...v, t0: 1, t1: 2 });
check("schuiven niet voor het begin", scrollTime({ ...v, t0: 0.5, t1: 1.5 }, -5, 2), { ...v, t0: 0, t1: 1 });

const grey = lutFrom([[0, 0, 0], [255, 255, 255]]);
check("kleurschaal grijs", [grey[0], grey[51 * 4], grey[128 * 4], grey[255 * 4], grey[255 * 4 + 3]], [0, 51, 128, 255, 255]);
const three = lutFrom([[0, 0, 0], [200, 0, 0], [200, 200, 0]]);
check("kleurschaal drie kleuren: eind", Array.from(three.slice(255 * 4, 255 * 4 + 3)), [200, 200, 0]);
check("kleurschaal drie kleuren: midden", Array.from(three.slice(128 * 4, 128 * 4 + 3)), [200, 1, 0]);

// Antwoord van de motor: 2 rijen, 2 kolommen, kolom 0 = 10, 20 en kolom 1 = 30, 40 (laag naar hoog).
const buf = new ArrayBuffer(24);
const dv = new DataView(buf);
dv.setUint32(0, 2, true);
dv.setUint32(4, 2, true);
dv.setFloat32(8, 20, true);
dv.setFloat32(12, 20480, true);
dv.setFloat32(16, -120, true);
new Uint8Array(buf, 20).set([10, 20, 30, 40]);
const s = readSpectrum(buf);
check("lezen", [s.rows, s.cols, s.fmin, s.fmax, s.floor, Array.from(s.data)], [2, 2, 20, 20480, -120, [10, 20, 30, 40]]);
let bad = false;
try {
  readSpectrum(buf.slice(0, 22));
} catch {
  bad = true;
}
check("te kort antwoord", bad, true);
// Tekenen: twee pixelrijen; de bovenste (midden op 7,5 octaaf, rij 1,5) neemt rij 1, de onderste rij 0.
const out = new Uint8ClampedArray(2 * 2 * 4);
paint(s, v, 2, grey, out);
check("tekenen", [out[0], out[4], out[8], out[12]], [20, 40, 10, 30]);
// Onder fmin is het stil.
const low = new Uint8ClampedArray(2 * 2 * 4);
paint(s, { ...v, f0: 1, f1: 10 }, 2, grey, low);
check("onder fmin stil", [low[0], low[8]], [0, 0]);

// Apply na bijsnijden (bugjacht 9-12-2026): het venster rekende region `base` (bestand 1 tot 4 s); de region van nu is
// links 1,5 s ingekort (bestand 2,5 tot 4 s). Op de nieuwe take (die bij 1 s begint) wordt dat offset 1,5, niet 0.
const base = { id: "r", takeId: "t", start: 1, offset: 1, length: 3 } as Region;
const trimmed = { ...base, start: 1.75, offset: 2.5, length: 1.5 };
check("bijgesneden past", fitsEdited(base, trimmed), true);
check("weggegooid past niet", fitsEdited(base, undefined), false);
check("verder uitgerekt past niet", fitsEdited(base, { ...base, offset: 0.5, length: 3.5 }), false);
check("andere take past niet", fitsEdited(base, { ...base, takeId: "u" }), false);
const moved = onEditedTake(base, trimmed, "new");
check("bijgesneden op de nieuwe take", [moved.takeId, moved.offset, moved.length, moved.start], ["new", 1.5, 1.5, 1.75]);
check("ongewijzigd: offset 0", onEditedTake(base, base, "new").offset, 0);
// Een volumelijn in seconden van het oude bestand: punt op 3 s komt op 2 s van de nieuwe take.
const withLine = onEditedTake(base, { ...trimmed, gainLine: [{ at: 3, db: -6 }] }, "new");
check("volumelijn verschoven", withLine.gainLine?.map((p) => [Math.round(p.at * 1e6) / 1e6, p.db]), [[0, -6], [2, -6], [3, -6]]);

if (failures) {
  console.log(`\n${failures} controle(s) mislukt (spectraal bewerken).`);
  process.exit(1);
}
console.log("Spectraal bewerken: alle controles kloppen.");
