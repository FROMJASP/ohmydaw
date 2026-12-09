// De worker van de insluitbare opnemer: bijsnijden, luidheid en coderen buiten de hoofdthread,
// zodat het scherm op een telefoon niet hapert (docs/embed.md).
import { finishRecording, type FinishJob } from "./embedEdit";

self.onmessage = async (e: MessageEvent<FinishJob>) => {
  try {
    const r = await finishRecording(e.data);
    (self as unknown as Worker).postMessage({ ok: true, r }, [r.bytes.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: String((err as Error)?.message ?? err) });
  }
};
