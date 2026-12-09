// Opnemen in elke browser (docs/embed.md): getUserMedia zonder echo-onderdrukking, ruisonderdrukking
// en automatische versterking, en een AudioWorklet die de ruwe monsters (mono) doorgeeft. Geen
// MediaRecorder: die werkte alleen goed in Chrome en gaf op telefoons gaten en verkeerde formaten.

export type MicProblem = "denied" | "nomic" | "unsupported" | "failed";

const TAP = `
class OmdTap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(2048); this.n = 0; this.port.onmessage = () => this.flush(); }
  flush() { if (this.n) { const out = this.buf.slice(0, this.n); this.port.postMessage(out, [out.buffer]); this.n = 0; } }
  process(inputs) {
    const ins = inputs[0];
    if (ins && ins.length) {
      const k = ins.length, len = ins[0].length;
      for (let i = 0; i < len; i++) {
        let v = 0;
        for (let c = 0; c < k; c++) v += ins[c][i];
        this.buf[this.n++] = v / k;
        if (this.n === this.buf.length) this.flush();
      }
    }
    return true;
  }
}
registerProcessor("omd-tap", OmdTap);
`;

/** Waarom de microfoon niet lukte, uit de fout van getUserMedia. */
export function micProblem(e: unknown): MicProblem {
  const name = (e as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return "denied";
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") return "nomic";
  if (name === "TypeError" && !navigator.mediaDevices?.getUserMedia) return "unsupported";
  return "failed";
}

/** Welke uitleg bij een geweigerde microfoon past. */
export function browserKind(ua: string): "ios" | "safari" | "firefox" | "android" | "chrome" | "edge" | "other" {
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua))) return "ios";
  if (/Android/.test(ua)) return "android";
  if (/Firefox\//.test(ua)) return "firefox";
  if (/Edg\//.test(ua)) return "edge";
  if (/Chrome\//.test(ua)) return "chrome";
  if (/Safari\//.test(ua)) return "safari";
  return "other";
}

export function canRecord(): boolean {
  return typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && !!(window.AudioContext ?? (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext);
}

/** Een AudioContext op de samplerate van het apparaat. Maak hem in de tik zelf (iOS). */
export function newContext(): AudioContext {
  const C = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new C();
  void ctx.resume().catch(() => {});
  return ctx;
}

export interface Capture {
  sampleRate: number;
  stop(): Promise<void>;
}

/** Microfoon open en elk blok monsters (mono) aan `onBlock`. Gooit bij een probleem (zie micProblem). */
export async function startCapture(ctx: AudioContext, onBlock: (b: Float32Array) => void): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 1 } },
    video: false,
  });
  // Niet eindeloos wachten: sommige browsers beantwoorden resume pas na nog een tik.
  await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
  const src = ctx.createMediaStreamSource(stream);
  let stopNode: () => Promise<void>;
  if (ctx.audioWorklet) {
    const url = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }));
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const node = new AudioWorkletNode(ctx, "omd-tap", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    node.port.onmessage = (e) => onBlock(e.data as Float32Array);
    src.connect(node);
    // Sommige browsers rekenen een knoop pas als hij aan de uitgang hangt; hij geeft alleen stilte.
    node.connect(ctx.destination);
    stopNode = async () => {
      // Wat nog in de worklet zit eerst ophalen.
      await new Promise<void>((res) => {
        const prev = node.port.onmessage;
        const t = setTimeout(res, 120);
        node.port.onmessage = (e) => {
          prev?.call(node.port, e);
          clearTimeout(t);
          res();
        };
        node.port.postMessage("flush");
      });
      src.disconnect();
      node.disconnect();
    };
  } else {
    // Oude browsers zonder AudioWorklet.
    const sp = ctx.createScriptProcessor(2048, 1, 1);
    sp.onaudioprocess = (e) => onBlock(new Float32Array(e.inputBuffer.getChannelData(0)));
    src.connect(sp);
    sp.connect(ctx.destination);
    stopNode = async () => {
      src.disconnect();
      sp.disconnect();
    };
  }
  return {
    sampleRate: ctx.sampleRate,
    async stop() {
      await stopNode();
      for (const t of stream.getTracks()) t.stop();
    },
  };
}
