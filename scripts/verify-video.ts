// Het rekenwerk van het videospoor (docs/video.md): timecode (ook drop-frame), welk
// beeld op een plek staat, de mp4/mov-lezer en de piepjes. De verwachte waarden zijn
// met de hand uitgeschreven, niet overgenomen van wat de code geeft.

import { beepPcm, exactFps, frameAt, timecode, timecodeAt, type VideoRef } from "../src/lib/video";
import { parseMoov, roundFps } from "../src/lib/mp4info";
import { framesOf, projectTc, rateId, secOfTc, snapFrame, spotToSource, tcAt, tcSteps } from "../src/lib/timecode";
import { TimeMap } from "../src/lib/tempoMap";
import { moveSnap } from "../src/lib/editMode";

let fails = 0;
const ok = (c: boolean, m: string) => {
  if (!c) fails++;
  console.log(c ? "OK  " : "FOUT", m);
};
const eq = (a: unknown, b: unknown, m: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} (verwacht ${JSON.stringify(b)})`);

// ---- timecode
eq(timecode(0, 25), "00:00:00:00", "begin");
eq(timecode(25 * 3600 + 25 * 61 + 7, 25), "01:01:01:07", "1 uur, 1 minuut, 1 seconde, 7 beelden op 25");
eq(timecode(-1, 25), "-00:00:00:01", "een beeld voor het begin");
eq(timecode(23, 24), "00:00:00:23", "laatste beeld van de eerste seconde op 24");
// 29.97 drop-frame: elke minuut vallen ;00 en ;01 weg, behalve elke tiende minuut.
eq(timecode(1799, 30, true), "00:00:59;29", "DF: laatste beeld van minuut 0");
eq(timecode(1800, 30, true), "00:01:00;02", "DF: eerste beeld van minuut 1 heet ;02");
eq(timecode(17982, 30, true), "00:10:00;00", "DF: minuut 10 begint weer op ;00");
eq(timecode(107892, 30, true), "01:00:00;00", "DF: precies een uur (107892 beelden)");

// ---- welk beeld
eq(frameAt({ start: 2, fps: 25 }, 2.04), 1, "0,04 s na het begin is beeld 1 op 25");
eq(frameAt({ start: 2, fps: 25 }, 2.0399), 0, "net daarvoor nog beeld 0");
eq(frameAt({ start: 2, fps: 25 }, 1.99), -1, "voor het begin: negatief");
const v: VideoRef = { id: "v", name: "v", mime: "video/quicktime", duration: 6, fps: exactFps(29.97), width: 320, height: 180, start: 0, tcFrames: 108300, tcFps: 30 };
eq(timecodeAt(v, 1.001), "01:00:11:00", "tmcd 01:00:10:00 plus 30 beelden (1,001 s op 29.97)");
// Een seconde voor het eerste beeld: floor(-29,97) = -30 beelden, 108300 - 30 = 108270 = 1 u 0 m 9 s.
eq(timecodeAt({ ...v, start: 1 }, 0), "01:00:09:00", "tmcd, een seconde voor het eerste beeld");
ok(exactFps(23.976) === 24000 / 1001 && exactFps(25) === 25, "23.976 wordt 24000/1001, 25 blijft 25");
ok(roundFps(29.97002997) === 30000 / 1001 && roundFps(25.0004) === 25 && roundFps(59.94006) === 60000 / 1001, "framerates uit een bestand afronden");

// ---- mp4/mov: een moov met de hand opgebouwd
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const tag = (t: string) => [...t].map((c) => c.charCodeAt(0));
const box = (t: string, ...body: number[][]) => {
  const b = body.flat();
  return [...u32(8 + b.length), ...tag(t), ...b];
};
const zeros = (n: number) => new Array(n).fill(0);
const mdhd = (ts: number, dur: number) => box("mdhd", zeros(4), zeros(8), u32(ts), u32(dur), zeros(4));
const hdlr = (h: string) => box("hdlr", zeros(4), zeros(4), tag(h), zeros(12), [0]);
// Beeld: 30000 per seconde, 250 beelden van 1001: 29.97 en 8,3417 s.
const vide = box(
  "trak",
  box("tkhd", zeros(76), u32(1920 * 65536), u32(1080 * 65536)),
  box("mdia", mdhd(30000, 250 * 1001), hdlr("vide"), box("minf", box("stbl", box("stts", zeros(4), u32(1), u32(250), u32(1001))))),
);
// Timecode: drop-frame (vlag 1), 30000/1001, 30 nominaal; de eerste sample staat op 5000.
const tmcdEntry = [...u32(34), ...tag("tmcd"), ...zeros(6), 0, 1, ...zeros(4), ...u32(1), ...u32(30000), ...u32(1001), 30, 0];
const tmcd = box(
  "trak",
  box("tkhd", zeros(84)),
  box("mdia", mdhd(30000, 1001), hdlr("tmcd"), box("minf", box("stbl", box("stsd", zeros(4), u32(1), tmcdEntry), box("stco", zeros(4), u32(1), u32(5000))))),
);
const moov = new Uint8Array(box("moov", box("mvhd", zeros(4), zeros(8), u32(1000), u32(8342)), vide, tmcd));
const info = parseMoov(moov, (at) => (at === 5000 ? 107892 : null));
ok(info.fps === 30000 / 1001, `fps uit stts: ${info.fps}`);
eq([info.width, info.height], [1920, 1080], "maat uit tkhd");
ok(Math.abs((info.duration ?? 0) - (250 * 1001) / 30000) < 1e-9, `lengte uit het beeldspoor: ${info.duration}`);
eq([info.tcFrames, info.tcFps, info.tcDrop], [107892, 30, true], "tmcd: eerste beeld, nominaal, drop-frame");

// ---- piepjes: drie tonen op 0, 1 en 2 s, daartussen stil
const sr = 48000;
const pcm = beepPcm(sr);
ok(pcm.length === 3 * sr, "drie seconden");
const peak = (a: number, b: number) => pcm.subarray(Math.round(a * sr), Math.round(b * sr)).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
ok(peak(0, 0.08) > 0.3 && peak(1, 1.08) > 0.3 && peak(2, 2.08) > 0.3, "een toon op 0, 1 en 2 s");
ok(peak(0.1, 0.99) === 0 && peak(1.1, 1.99) === 0 && peak(2.1, 3) === 0, "stil tussen de tonen en na de laatste");

// ---- timecode van het project (src/lib/timecode.ts)
const t25 = projectTc({ fps: 25, start: 90000 }, null); // 01:00:00:00 op 25
eq(tcAt(t25, 0), "01:00:00:00", "begin van de tijdlijn is de starttimecode");
eq(tcAt(t25, 61.08), "01:01:01:02", "61,08 s later: 1 minuut, 1 seconde, 2 beelden");
eq(tcAt(t25, -0.04), "00:59:59:24", "een beeld voor het begin");
eq(framesOf("01:00:00:00", 25), 90000, "uur op 25");
eq(framesOf("10:00", 25), 250, "zonder voorste delen: 10 seconden");
eq(framesOf("01000012", 25), 90012, "acht cijfers zonder scheiding");
eq(framesOf("00:00:00:25", 25), null, "beeld 25 bestaat niet op 25");
eq(framesOf("00:61:00:00", 25), null, "minuut 61 bestaat niet");
// 29.97 DF: 00:01:00;02 is beeld 1800, 00:10:00;00 beeld 17982 (zie boven), ;00 in minuut 1 bestaat niet.
eq(framesOf("00:01:00;02", 30, true), 1800, "DF terug: 00:01:00;02");
eq(framesOf("00:10:00;00", 30, true), 17982, "DF terug: minuut 10");
eq(framesOf("01:00:00;00", 30, true), 107892, "DF terug: een uur");
eq(framesOf("00:01:00;00", 30, true), 1800, "DF: een label dat niet bestaat wordt het eerste dat wel bestaat");
eq(secOfTc(t25, "01:00:02:00"), 2, "timecode naar seconde op de tijdlijn");
eq(secOfTc(t25, "00:59:59:00"), -1, "voor het begin: negatief");
const tdf = projectTc({ fps: 29.97, drop: true }, null);
eq([tdf.nominal, tdf.drop, rateId(tdf.fps, tdf.drop)], [30, true, "29.97 DF"], "29.97 DF");
eq(rateId(25, true), "25", "25 kent geen drop frame");
eq(projectTc(null, { ...v, fps: exactFps(23.976) }).nominal, 24, "zonder instelling: de framerate van de video");
eq(projectTc(null, null).fps, 25, "zonder instelling en zonder video: 25");
eq(snapFrame(1.019, 25), 1.0, "op een heel beeld: 1,019 s wordt 1,00");
eq(snapFrame(1.021, 25), 1.04, "1,021 s wordt 1,04");
// Raster op beelden in de tempokaart: 120 bpm, 4/4 is 2 s per maat; een beeld op 25 is 0,02 maat.
const m120 = new TimeMap({ bpm: 120 } as never);
eq(Math.round(m120.snap(0.513, -25) * 1000) / 1000, 0.52, "raster op beelden: 1,026 s wordt beeld 26 (1,04 s = 0,52 maat)");
eq(Math.round(moveSnap(0.51, 0.033, -25, m120, true) * 1e6) / 1e6, 0.55, "relatief op beelden: 0,066 s is 2 beelden (0,08 s), van 1,02 naar 1,10 s");
eq(tcSteps(1000, t25), { label: 5, tick: 1 }, "ver ingezoomd: label om de 5 beelden, streepje per beeld");
eq(tcSteps(100, t25), { label: 25, tick: 5 }, "100 px per seconde: label per seconde, streepje om de 5 beelden");
eq(tcSteps(10, t25), { label: 250, tick: 125 }, "10 px per seconde: label om de 10 s");
eq(spotToSource(t25, { ...v, fps: 25, tcFrames: 90250, tcFps: 25, tcDrop: false }), 10, "video met tmcd 01:00:10:00 staat 10 s na het begin");

if (fails) {
  console.log(`\n${fails} fout(en)`);
  process.exit(1);
}
console.log("\nvideo: alles klopt");
