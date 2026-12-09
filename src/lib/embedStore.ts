// Een opname van de insluitbare opnemer in stukken in IndexedDB (docs/embed.md), zodat herladen,
// een crash of een telefoon die de tab weggooit hem niet kwijtmaakt. Eén lopende opname per plek
// (`scope`: partner, oorsprong van de pagina en de id die de pagina meegeeft). Alleen op deze
// computer; nooit naar een server.

const DB = "ohmydaw-embed";

export interface EmbedSession {
  scope: string;
  sr: number;
  /** recording: liep nog toen de pagina wegging; recorded: klaar met opnemen, aan het bewerken. */
  state: "recording" | "recorded";
  chunks: number;
  at: number;
  /** Begin en eind van het bijgesneden stuk in seconden (bewerkstand), zodat herladen ook dat teruggeeft. */
  trim?: [number, number];
}

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("sessions", { keyPath: "scope" });
      r.result.createObjectStore("chunks");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return opening;
}

function tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  return db().then(
    (d) =>
      new Promise((res, rej) => {
        const t = d.transaction(stores, mode);
        const r = fn(t);
        t.oncomplete = () => res(r ? r.result : undefined);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error);
      }),
  );
}

const key = (scope: string, i: number) => `${scope}#${String(i).padStart(6, "0")}`;

/** Een nieuwe opname: wat er voor deze plek lag gaat weg. */
export async function startSession(scope: string, sr: number) {
  await clearSession(scope);
  await tx(["sessions"], "readwrite", (t) => t.objectStore("sessions").put({ scope, sr, state: "recording", chunks: 0, at: Date.now() } satisfies EmbedSession));
}

/** Stuk `i` (monsters, mono). De sessie onthoudt hoeveel stukken er zijn. */
export async function putChunk(scope: string, i: number, data: Float32Array) {
  await tx(["sessions", "chunks"], "readwrite", (t) => {
    t.objectStore("chunks").put(data, key(scope, i));
    const s = t.objectStore("sessions");
    const g = s.get(scope);
    g.onsuccess = () => {
      const v = g.result as EmbedSession | undefined;
      if (v) s.put({ ...v, chunks: Math.max(v.chunks, i + 1), at: Date.now() });
    };
  });
}

/** De hele opname opnieuw bewaren (na knippen), als stukken van een minuut bij 48 kHz. */
export async function saveWhole(scope: string, sr: number, audio: Float32Array, trim?: [number, number]) {
  const STEP = 48000 * 60;
  const n = Math.ceil(audio.length / STEP);
  await clearSession(scope);
  await tx(["sessions", "chunks"], "readwrite", (t) => {
    for (let i = 0; i < n; i++) t.objectStore("chunks").put(audio.slice(i * STEP, (i + 1) * STEP), key(scope, i));
    t.objectStore("sessions").put({ scope, sr, state: "recorded", chunks: n, at: Date.now(), trim } satisfies EmbedSession);
  });
}

/** Begin en eind van het bijgesneden stuk bewaren (alleen als er een opname ligt). */
export async function saveTrim(scope: string, trim: [number, number]) {
  await tx(["sessions"], "readwrite", (t) => {
    const s = t.objectStore("sessions");
    const g = s.get(scope);
    g.onsuccess = () => g.result && s.put({ ...g.result, trim });
  });
}

export async function markRecorded(scope: string) {
  await tx(["sessions"], "readwrite", (t) => {
    const s = t.objectStore("sessions");
    const g = s.get(scope);
    g.onsuccess = () => g.result && s.put({ ...g.result, state: "recorded" });
  });
}

/** De opname van deze plek terug, of null. */
export async function loadSession(scope: string): Promise<{ session: EmbedSession; audio: Float32Array } | null> {
  const session = (await tx(["sessions"], "readonly", (t) => t.objectStore("sessions").get(scope))) as EmbedSession | undefined;
  if (!session || !session.chunks) return null;
  const parts = (await tx(["chunks"], "readonly", (t) =>
    t.objectStore("chunks").getAll(IDBKeyRange.bound(key(scope, 0), key(scope, 999999))),
  )) as Float32Array[] | undefined;
  if (!parts?.length) return null;
  const audio = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    audio.set(p, at);
    at += p.length;
  }
  return { session, audio };
}

export async function clearSession(scope: string) {
  await tx(["sessions", "chunks"], "readwrite", (t) => {
    t.objectStore("sessions").delete(scope);
    t.objectStore("chunks").delete(IDBKeyRange.bound(key(scope, 0), key(scope, 999999)));
  });
}
