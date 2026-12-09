// Teksten van de insluitbare opnemer (docs/embed.md). De studio is alleen Engels; deze opnemer staat
// op de site van een partner (Stemacteren: Nederlandse cursisten) en kent daarom ook Nederlands.
import type { EmbedLang } from "@/lib/embedPartners";

export interface EmbedText {
  record: string;
  stop: string;
  recording: string;
  tapToRecord: string;
  play: string;
  pause: string;
  cut: string;
  undo: string;
  redo: string;
  fade: string;
  fadeOff: string;
  fadeShort: string;
  fadeLong: string;
  again: string;
  againTitle: string;
  againText: string;
  againYes: string;
  cancel: string;
  done: string;
  working: string;
  finished: string;
  editAgain: string;
  newOne: string;
  restored: string;
  maxReached: string;
  tooShort: string;
  micTitle: string;
  micText: string;
  micRetry: string;
  micSteps: Record<"ios" | "safari" | "firefox" | "android" | "chrome" | "edge" | "other", string[]>;
  noMicTitle: string;
  noMicText: string;
  unsupportedTitle: string;
  unsupportedText: string;
  failed: string;
  badPartner: string;
  madeWith: string;
  more: string;
  moreLink: string;
  hide: string;
}

const NL: EmbedText = {
  record: "Opnemen",
  stop: "Stop",
  recording: "Opname loopt",
  tapToRecord: "Tik om op te nemen",
  play: "Afspelen",
  pause: "Pauze",
  cut: "Knip eruit",
  undo: "Ongedaan maken",
  redo: "Opnieuw",
  fade: "Fade",
  fadeOff: "Uit",
  fadeShort: "Kort",
  fadeLong: "Lang",
  again: "Opnieuw opnemen",
  againTitle: "Opnieuw opnemen?",
  againText: "Je huidige opname gaat weg.",
  againYes: "Opnieuw",
  cancel: "Annuleren",
  done: "Klaar",
  working: "Bezig…",
  finished: "Klaar",
  editAgain: "Bewerken",
  newOne: "Nieuwe opname",
  restored: "Je vorige opname is teruggezet.",
  maxReached: "Maximale lengte bereikt.",
  tooShort: "Er is nog niets opgenomen.",
  micTitle: "Geen toegang tot de microfoon",
  micText: "Geef deze pagina toestemming voor je microfoon en probeer het opnieuw.",
  micRetry: "Probeer opnieuw",
  micSteps: {
    ios: ["Open Instellingen > Safari > Microfoon en kies Vraag of Sta toe.", "Of tik op aA in de adresbalk > Website-instellingen > Microfoon."],
    safari: ["Kies Safari > Instellingen > Websites > Microfoon.", "Zet deze site op Sta toe."],
    firefox: ["Klik op het microfoontje of slotje links in de adresbalk.", "Haal de blokkade voor de microfoon weg."],
    android: ["Tik op het slotje naast het adres > Rechten > Microfoon > Toestaan.", "Staat het nog uit? Instellingen > Apps > je browser > Rechten > Microfoon."],
    chrome: ["Klik op het slotje of het camera-icoontje in de adresbalk.", "Zet Microfoon op Toestaan en laad de pagina opnieuw."],
    edge: ["Klik op het slotje in de adresbalk > Machtigingen voor deze site.", "Zet Microfoon op Toestaan."],
    other: ["Sta de microfoon toe in de instellingen van je browser."],
  },
  noMicTitle: "Geen microfoon gevonden",
  noMicText: "Sluit een microfoon of headset aan en probeer het opnieuw.",
  unsupportedTitle: "Deze browser kan niet opnemen",
  unsupportedText: "Open deze pagina in een recente versie van Safari, Chrome, Firefox of Edge.",
  failed: "Er ging iets mis. Probeer het opnieuw.",
  badPartner: "Deze opnemer is niet goed ingesteld.",
  madeWith: "Gemaakt met OhMyDAW",
  more: "Meer kunnen?",
  moreLink: "Download de app",
  hide: "Verbergen",
};

const EN: EmbedText = {
  record: "Record",
  stop: "Stop",
  recording: "Recording",
  tapToRecord: "Tap to record",
  play: "Play",
  pause: "Pause",
  cut: "Cut out",
  undo: "Undo",
  redo: "Redo",
  fade: "Fade",
  fadeOff: "Off",
  fadeShort: "Short",
  fadeLong: "Long",
  again: "Record again",
  againTitle: "Record again?",
  againText: "Your current recording will be removed.",
  againYes: "Record again",
  cancel: "Cancel",
  done: "Done",
  working: "Working…",
  finished: "Done",
  editAgain: "Edit",
  newOne: "New recording",
  restored: "Your previous recording was restored.",
  maxReached: "Maximum length reached.",
  tooShort: "Nothing recorded yet.",
  micTitle: "No access to the microphone",
  micText: "Allow this page to use your microphone and try again.",
  micRetry: "Try again",
  micSteps: {
    ios: ["Open Settings > Safari > Microphone and choose Ask or Allow.", "Or tap aA in the address bar > Website Settings > Microphone."],
    safari: ["Choose Safari > Settings > Websites > Microphone.", "Set this site to Allow."],
    firefox: ["Click the microphone or lock icon left of the address.", "Remove the block for the microphone."],
    android: ["Tap the lock next to the address > Permissions > Microphone > Allow.", "Still off? Settings > Apps > your browser > Permissions > Microphone."],
    chrome: ["Click the lock or camera icon in the address bar.", "Set Microphone to Allow and reload the page."],
    edge: ["Click the lock in the address bar > Permissions for this site.", "Set Microphone to Allow."],
    other: ["Allow the microphone in your browser settings."],
  },
  noMicTitle: "No microphone found",
  noMicText: "Connect a microphone or headset and try again.",
  unsupportedTitle: "This browser cannot record",
  unsupportedText: "Open this page in a recent version of Safari, Chrome, Firefox or Edge.",
  failed: "Something went wrong. Please try again.",
  badPartner: "This recorder is not set up correctly.",
  madeWith: "Made with OhMyDAW",
  more: "Want to do more?",
  moreLink: "Download the app",
  hide: "Hide",
};

export const EMBED_TEXT: Record<EmbedLang, EmbedText> = { nl: NL, en: EN };
