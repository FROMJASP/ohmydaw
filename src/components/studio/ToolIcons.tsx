// Iconen van de knoppen boven de spoorkoppen, gedeeld door het Edit-venster en Customize toolbar.

/** Verborgen sporen tonen: een oog. */
export function EyeIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
      <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8Z" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="8" cy="8" r="2" fill="currentColor" />
    </svg>
  );
}

/** Automation: een lijn met punten. */
export function AutoIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
      <path d="M1.5 11.5 5.5 5l4 4.5 5-6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <circle cx="5.5" cy="5" r="1.6" fill="currentColor" />
      <circle cx="9.5" cy="9.5" r="1.6" fill="currentColor" />
    </svg>
  );
}

/** Een spoor erbij: een plus. */
export function PlusIcon() {
  return (
    <svg viewBox="0 0 10 10" width="11" height="11" aria-hidden><path d="M5 1v8M1 5h8" stroke="currentColor" strokeWidth="1.6" /></svg>
  );
}

/** Low Latency Mode: een bliksem (snel, direct). */
export function LowLatencyIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
      <path d="M8.2 1 3 8h3.6l-1 5L11 5.8H7.4L8.2 1Z" fill="currentColor" />
    </svg>
  );
}

/** Het stemapparaat: een stemvork. */
export function TunerIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
      <path d="M4.5 1.5v4.2a2.5 2.5 0 0 0 5 0V1.5M7 8.2v4.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Patterns: een raster van stappen, een paar aan (de stappensequencer). */
export function PatternsIcon() {
  const on = new Set([0, 4, 6, 9, 10, 12, 14]);
  return (
    <svg className="ico" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
      {Array.from({ length: 16 }, (_, i) => (
        <rect key={i} x={1 + (i % 4) * 3.2} y={1 + Math.floor(i / 4) * 3.2} width="2.4" height="2.4" rx="0.5" fill="currentColor" opacity={on.has(i) ? 1 : 0.32} />
      ))}
    </svg>
  );
}

/** Remote: een telefoon. */
export function PhoneIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
      <rect x="3.75" y="1" width="6.5" height="12" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6 10.9h2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}
