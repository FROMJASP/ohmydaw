// Controles voor gedeelde workspaces (src/lib/workspaceShare.ts, docs/workspace-share.md): wat iemand uploadt wordt
// schoongemaakt; HTML, scripts, onbekende velden en te grote objecten komen er niet door. Draait in `pnpm verify:theory`.
// De verwachte waarden zijn met de hand uitgeschreven.

import { cleanBindings, cleanSharedPayload, cleanShareMeta, comboValid, decodeCursor, displayName, encodeCursor, plainText, previewOf } from "../src/lib/workspaceShare";
import { defaultLayout } from "../src/lib/layout";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures++;
    console.log(`FOUT  ${name}\n      verwacht: ${e}\n      gekregen: ${a}`);
  }
}

// ---------------------------------------------------------------- platte tekst
check("tags weg", plainText("<b>Mooi</b> <script>alert(1)</script>werk", 60), "Mooi alert(1)werk");
check("losse haken weg", plainText("a < b > c", 60), "a b c");
check("img met onerror weg", plainText('hoi <img src=x onerror="alert(1)">', 60), "hoi");
check("markdown-link wordt tekst", plainText("zie [mijn site](https://evil.example)", 60), "zie mijn site");
check("markdown-plaatje wordt tekst", plainText("![x](javascript:alert(1))", 60), "x");
check("kaal adres wordt [link]", plainText("kijk op https://spam.example/x?y=1 nu", 60), "kijk op [link] nu");
check("www wordt [link]", plainText("www.spam.example", 60), "[link]");
check("javascript: wordt [link]", plainText("javascript:alert(1)", 60), "[link]");
check("stuurtekens weg, één regel", plainText("a\u0000b\nc\td", 60), "ab c d");
check("richtingstekens weg", plainText("abc‮def", 60), "abcdef");
check("regels blijven bij reacties", plainText("een\n\n\n\ntwee", 100, true), "een\n\ntwee");
check("lengte in tekens, emoji telt als één", plainText("🎛️🎚️abc", 3), "🎛️🎚️a");
check("geen tekst", plainText(42, 10), "");
check("ingekort en bijgesneden", plainText("abcde fgh", 6), "abcde");

// ---------------------------------------------------------------- toetsen
check("goede toets", comboValid("Mod+Alt+G"), true);
check("functietoets", comboValid("F12"), true);
check("numpad", comboValid("Num4"), true);
check("dubbele modifier", comboValid("Alt+Alt+G"), false);
check("onbekende modifier", comboValid("Hyper+G"), false);
check("tekst als toets", comboValid("<script>"), false);
check("kleine letter is geen toets", comboValid("g"), false);
check(
  "toetsen: onbekend commando en rommel weg, hoogstens 4",
  cleanBindings({ play: ["Space", "Space", "<b>", "Alt+P"], nietBestaand: ["A"], undo: "Mod+Z", redo: ["A", "B", "C", "D", "E"] }),
  { play: ["Space", "Alt+P"], undo: ["Mod+Z"], redo: ["A", "B", "C", "D"] },
);

// ---------------------------------------------------------------- het geheel
const layout = defaultLayout();
const good = {
  workspace: {
    layout,
    studio: { rulers: { bars: true, minsec: true, key: false, chords: false, markers: false, tempo: false, meter: false }, grid: 1, click: true, hideClick: false, hideMaster: false, armFollows: false },
    capture: { seconds: 600, visible: true },
    starter: [{ name: "VO" }],
  },
  keys: { template: "protools", bindings: { play: ["Space"] } },
  mouse: { free: "Alt", slip: "Alt+Mod", stretch: "Mod", razor: "Alt+Shift", razorAdd: "Mod", scrub: "Ctrl" },
};
const cleaned = cleanSharedPayload(good);
check("een goede workspace komt erdoor", !!cleaned, true);
check("accentkleur gaat niet mee", cleaned && "accent" in cleaned.workspace.layout, false);
check("startspoor blijft", cleaned?.workspace.starter, [{ name: "VO" }]);
check("toetsen blijven", cleaned?.keys, { template: "protools", bindings: { play: ["Space"] } });
check("muis blijft", cleaned?.mouse?.scrub, "Ctrl");
check("twee keer schoonmaken verandert niets", JSON.stringify(cleanSharedPayload(cleaned)), JSON.stringify(cleaned));

const bad = cleanSharedPayload({
  evil: "<script>alert(1)</script>",
  __proto__: { polluted: true },
  workspace: {
    layout: { ...layout, left: ["inspector", "<img onerror=x>"], extra: "<script>" },
    studio: { rulers: { bars: true, "<script>": true, constructor: true }, grid: 1e9, click: "ja", video: "javascript:x" },
    capture: { seconds: 123456, visible: true },
    starter: [{ name: "<b>Gitaar</b>", audio: "data:audio/wav;base64,AAAA" }, { name: "" }, null, "x"],
    loudness: { lufs: -1000, ceiling: 50 },
    takes: [{ file: "/etc/passwd" }],
    email: "iemand@example.com",
  },
  keys: { template: "<script>", bindings: { play: ["<script>"] } },
  mouse: { free: "<img>", slip: "Alt" },
});
check("onbekende velden bovenaan weg", bad && Object.keys(bad), ["v", "workspace", "keys", "mouse"]);
check("onbekende velden in de workspace weg", bad && Object.keys(bad.workspace), ["layout", "studio", "capture", "starter", "loudness"]);
check("onbekend paneel weg", bad?.workspace.layout.left, ["inspector"]);
check("onbekend veld in de indeling weg", bad && "extra" in bad.workspace.layout, false);
check("onbekende linialen weg", bad && Object.keys(bad.workspace.studio.rulers), ["bars", "minsec", "tc", "key", "chords", "markers", "tempo", "meter"]);
check("raster begrensd", bad?.workspace.studio.grid, 16);
check("video met rommel valt weg", bad && "video" in bad.workspace.studio, false);
check("onbekende capture wordt de standaard", bad?.workspace.capture.seconds, 600);
check("startsporen: alleen tekst, geen geluid", bad?.workspace.starter, [{ name: "Gitaar" }]);
check("luidheid begrensd", bad?.workspace.loudness, { lufs: -40, ceiling: 0 });
check("onbekend template wordt OhMyDAW", bad?.keys, { template: "makemusic", bindings: {} });
check("rommel in de muis wordt de standaard", bad?.mouse?.free, "Alt");
check("prototype niet vervuild", ({} as Record<string, unknown>).polluted, undefined);

check("geen workspace", cleanSharedPayload({ keys: {} }), null);
check("een lijst is geen workspace", cleanSharedPayload([good]), null);
check("tekst is geen workspace", cleanSharedPayload("<script>"), null);
// Heel veel toetsen per commando: na het schoonmaken klein. Te groot kan alleen met veel commando's, en dat begrenst
// de lijst van commando's; daarom de grens zelf: een object van meer dan 32 KB na schoonmaken wordt geweigerd.
const huge = { ...good, workspace: { ...good.workspace, starter: Array.from({ length: 5000 }, (_, i) => ({ name: "x".repeat(200) + i })) } };
check("5000 startsporen worden er 16", cleanSharedPayload(huge)?.workspace.starter?.length, 16);

// ---------------------------------------------------------------- thema (docs/themes.md)
const themed = cleanSharedPayload({
  ...good,
  workspace: { ...good.workspace, layout: { ...layout, theme: "iets-anders" } },
  theme: { v: 1, id: "mijn-thema", name: "<b>Nacht</b>", mode: "light", builtIn: true, tokens: { panel: "#112233", ink: "red", accent: "url(javascript:x)", onbekend: "#ffffff" } },
});
check("thema mee, naam platte tekst, alleen kleuren als #hex", themed?.theme, { v: 1, id: "mijn-thema", name: "Nacht", mode: "light", tokens: { panel: "#112233" } });
check("de indeling wijst naar het meegegeven thema", themed?.workspace.layout.theme, "mijn-thema");
check("thema met een slecht id valt weg", cleanSharedPayload({ ...good, theme: { v: 1, id: "../x", name: "a", mode: "dark", tokens: {} } })?.theme, undefined);
check("ingebouwd thema alleen als id", cleanSharedPayload({ ...good, workspace: { ...good.workspace, layout: { ...layout, theme: "ohmydaw-dark" } } })?.workspace.layout.theme, "ohmydaw-dark");
check("onzin als thema-id in de indeling valt weg", cleanSharedPayload({ ...good, workspace: { ...good.workspace, layout: { ...layout, theme: "<script>" } } })?.workspace.layout.theme, undefined);

// ---------------------------------------------------------------- naam, uitleg, preview
check("naam en uitleg schoon", cleanShareMeta({ name: " <i>Mijn</i> setup ", about: "Voor [VO](http://x)\nmet links", looksLike: "protools" }), { name: "Mijn setup", about: "Voor VO\nmet links", looksLike: "protools" });
check("lege naam geweigerd", cleanShareMeta({ name: "<b></b>" }), null);
check("onbekend lijkt-op wordt leeg", cleanShareMeta({ name: "a", looksLike: "fl" })?.looksLike, "");
check("preview", cleaned && previewOf(cleaned), { left: layout.left, right: layout.right, headers: layout.headers, toolbar: "top", vertical: false, timeBottom: true, rulers: ["bars", "minsec"], keys: "protools", mouse: true });

check("cursor heen en terug", decodeCursor(encodeCursor({ votes: 12, at: "2026-12-05T10:11:12.345Z", id: "0b6f3c1e-8a33-4b1d-9a4e-0c7e7c2f9b11" })), { votes: 12, at: "2026-12-05T10:11:12.345Z", id: "0b6f3c1e-8a33-4b1d-9a4e-0c7e7c2f9b11" });
check("rommel is geen cursor", decodeCursor("1_x'; drop table users;--_y"), null);

check("weergavenaam", displayName("Jasper"), "Jasper");
check("geen naam", displayName(""), "Someone");
check("e-mailadres als naam wordt nooit getoond", displayName("iemand@example.com"), "Someone");

if (failures) {
  console.log(`\n${failures} controle(s) van gedeelde workspaces fout`);
  process.exit(1);
}
console.log("Gedeelde workspaces: alle controles kloppen");
