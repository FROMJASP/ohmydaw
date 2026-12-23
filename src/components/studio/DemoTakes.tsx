"use client";

// Een voorbeeldspoor met takes in de Customize-stand (22-12-2026, Jasper: "als je geen takes hebt kun je niet goed zien
// wat je precies verandert"). Staat onder je sporen zolang het kaartje Takes open is en er geen eigen takes open zijn, nooit in het project: geen
// data, geen geluid, alleen beeld. Dezelfde onderdelen als echte takes (TakeClip, DemoLane, compStyle), dus wat je kiest
// ziet er straks precies zo uit.

import { useCustomizeCard } from "./useCustomizeMode";
import type { Take } from "@/db/schema";
import type { StudioDict } from "@/i18n/studio";
import { CZ } from "@/i18n/customize";
import { compLetter, compNameFor, compStyle, laneName, laneOrder, takeColor } from "@/lib/compStyle";
import { inkOn } from "@/lib/ink";
import { plainTime, type Region } from "@/lib/regions";
import { constantMap } from "@/lib/tempoMap";
import { DEMO_TAKE, DemoLane, type LaneItem } from "./LaneCanvas";
import { useLayout } from "./LayoutUI";
import { Select } from "./Select";
import { Clip } from "./TakeClip";

const BPM = 120;
const RT = plainTime(constantMap(BPM));
const BARS = 8;
const TAKES = [1, 2, 3].map((n) => ({ id: `${DEMO_TAKE}take-${n}`, name: `Take ${n}`, startBar: 0, bars: BARS, offsetMs: 0, bpm: BPM }) as unknown as Take);
/** De comp: welke take waar klinkt (maten). */
const COMP: [number, number, number][] = [[0, 2, 0], [2, 5, 2], [5, 8, 1]];
const COLOR = 0;

interface DemoProps { s: StudioDict; barW: number; width: number; grid: string; palette: readonly string[] }

/** Alleen zolang het kaartje Takes open is (23-12-2026, Jasper: meteen een takevoorbeeld zien is verwarrend). */
export function DemoTakes(p: DemoProps) {
  return useCustomizeCard() === "takes" ? <Demo {...p} /> : null;
}

function Demo({ s, barW, width, grid, palette }: DemoProps) {
  const layout = useLayout();
  const st = compStyle(layout.comping);
  const cs = `cs-${layout.comping ?? "ohmydaw"}`;
  const color = palette[COLOR];
  const col = (k: number) => (st.takeColors ? takeColor(palette, COLOR, k) : color);
  const items = COMP.map(([a, b, k]): LaneItem => {
    const region: Region = { id: `demo-${a}`, takeId: TAKES[k].id, start: a, offset: a * 2, length: (b - a) * 2, fadeIn: 0, fadeOut: 0 };
    return { kind: "region", id: region.id, region, rt: RT, take: TAKES[k], selected: false, follow: 0, ...(st.takeColors ? { tint: col(k) } : {}) };
  });
  const back = <div className="grid" style={{ background: grid }} />;
  return (
    <div className="czdemo" data-cz-demo aria-hidden>
      <div className="lane trk" style={{ "--tc": color, "--tci": inkOn(color) } as React.CSSProperties}>
        <div className="hd th s-s" style={{ height: 48 }}>
          <span className="cb" style={{ background: color }} />
          <div className="th-main one"><div className="th-r"><div className="name"><span className="nm">{CZ.demoTrack}</span></div></div></div>
        </div>
        <div className="tl" style={{ width, height: 48 }}>
          {back}
          <div className="czcomp" style={{ width: BARS * barW }}>
            <DemoLane items={items} color={color} barW={barW} height={48} width={BARS * barW} scale={layout.waveform ?? "db"} />
          </div>
        </div>
      </div>
      <div className={`lane trk take compbar ${cs}`}>
        <div className="hd">
          <span className="cb" style={{ background: color, opacity: 0.45 }} />
          {st.letters && <span className="cletter">{compLetter(0)}</span>}
          <Select className="compsel" value="0" onChange={() => {}}><option value="0">{compNameFor(st, 1, s.compName ?? ((n: number) => `Comp ${n}`))}</option></Select>
        </div>
        <div className="tl" style={{ width }} />
      </div>
      {laneOrder(TAKES, st.newestFirst).map((tk) => {
        const k = TAKES.indexOf(tk);
        const lit = COMP.filter((c) => c[2] === k).map(([a, b]): [number, number] => [a, b]);
        return (
          <div key={tk.id} className={`lane trk take ${cs}`}>
            <div className="hd">
              <span className="cb" style={{ background: col(k), opacity: st.takeColors ? 1 : 0.45 }} />
              {st.arrow && <span className="b promote"><svg className="ico" viewBox="0 0 12 12"><path d="M6 1.5l4.5 5H7.5v4h-3v-4H1.5z" fill="currentColor" /></svg></span>}
              <div className={`tname ${st.label === "tag" ? "tag" : ""}`} style={st.label === "tag" ? { background: col(k), color: inkOn(col(k)) } : undefined}>{laneName(st, k, tk.name, "Vocal")}</div>
            </div>
            <div className="tl" style={{ width }}>
              {back}
              <Clip take={tk} from={0} to={BARS - 1} color={col(k)} barW={barW} bpm={BPM} away="" lit={st.unused === "none" ? undefined : lit} grey={st.unused === "grey"} chosen={st.apply === "promote" && k === 2 ? [2, 5] : null} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
