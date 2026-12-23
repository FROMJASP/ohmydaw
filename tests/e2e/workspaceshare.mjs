// Gedeelde workspaces in de studio (docs/workspace-share.md), tegen een server met database (niet in run.mjs):
//   E2E_BASE=http://localhost:4041 ENGINE=chromium node tests/e2e/workspaceshare.mjs
// A deelt zijn workspace (spoorkoppen links) via Customize > Workspace > Share this workspace…; B ziet hem in de galerij, ziet een
// reactie met HTML als tekst, probeert hem (koppen links), zet terug (koppen rechts, de standaard) en bewaart hem.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { BASE, ENGINE, ok, open, done } from "./lib.mjs";

const url = process.env.DATABASE_URL ?? readFileSync(".env.local", "utf8").match(/^DATABASE_URL=(.*)$/m)?.[1];
const sql = postgres(url, { max: 2 });
async function account(name) {
  const id = randomUUID();
  await sql`insert into users (id, email, name) values (${id}, ${`wsshare-${id}@test.invalid`}, ${name})`;
  const token = randomBytes(32).toString("base64url");
  await sql`insert into sessions (id, user_id, expires_at) values (${createHash("sha256").update(token).digest("hex")}, ${id}, now() + interval '1 hour')`;
  return { id, token };
}

/** Een studio met een nieuw project, ingelogd als `who`, met een eigen indeling vooraf. */
async function studio(who, layout, themes = []) {
  const s = await open({
    init: `(() => { if (!sessionStorage.getItem("wsinit")) { sessionStorage.setItem("wsinit", "1"); localStorage.removeItem("ohmydaw-ws-try"); localStorage.setItem("ohmydaw-themes", ${JSON.stringify(JSON.stringify(themes))}); ${layout ? `localStorage.setItem("ohmydaw-layout", ${JSON.stringify(JSON.stringify(layout))});` : `localStorage.removeItem("ohmydaw-layout");`} } })()`,
  });
  const u = new URL(BASE);
  await s.ctx.addCookies([{ name: "mm_session", value: who.token, domain: u.hostname, path: "/" }]);
  // Geen voorkeuren van de server die de indeling van de test overschrijven.
  await s.ctx.route(/\/api\/prefs/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  const { p } = s;
  await p.goto(`${BASE}/studio/`, { waitUntil: "networkidle" });
  const nw = p.getByRole("button", { name: /new project/i }).first();
  if (!(await p.getByRole("button", { name: /create/i }).count()) && (await nw.count())) await nw.click().catch(() => {});
  await p.getByRole("button", { name: /create/i }).first().click();
  await p.waitForURL(/studio\/(local|project|[0-9a-f-]{36})/);
  await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await p.waitForSelector(".edit", { timeout: 30000 });
  await p.waitForTimeout(1500);
  return s;
}

async function viewItem(p, name) {
  // Sinds 0.227.0 in Customize (één plek), niet meer in het View-menu.
  await p.locator(".mw > button.m", { hasText: /^View$/ }).first().click();
  await p.locator(".viewdrop button", { hasText: /^Customize/ }).first().click();
  // Sinds 10-12-2026 bovenin Customize, als icoonknop.
  await p.locator(".czbar [data-ws-more]").click();
  await p.locator(".ctxmenu").getByText(name.startsWith("Share") ? /^Share this workspace/ : /^Browse shared/).click();
}

const a = await account("Alice");
const b = await account("Bob");
const errors = [];
try {
  // ---- A deelt
  const NACHT = { v: 1, id: "nacht-test", name: "Nacht", mode: "light", tokens: { panel: "#d0e0f0" } };
  const A = await studio(a, { v: 1, rev: 3, left: ["tracks"], right: [], headers: "left", theme: "nacht-test" }, [NACHT]);
  errors.push(...A.errors);
  ok(!(await A.p.locator(".edit.hdr-right").count()), "A: spoorkoppen links");
  await viewItem(A.p, "Share this workspace…");
  await A.p.locator(".sws .swsform input.field").fill("Koppen <b>links</b>");
  await A.p.locator(".sws .swsform textarea").fill("Voor wie van Ableton komt");
  await A.p.locator(".sws .swsform > .b", { hasText: "Share" }).click();
  await A.p.waitForSelector(".sws .swsdetail h3", { timeout: 10000 });
  ok((await A.p.locator(".sws .swsdetail h3").textContent()) === "Koppen links", "A: gedeeld, naam zonder tags", await A.p.locator(".sws .swsdetail h3").textContent());
  const [row] = await sql`select id, data from shared_workspaces where user_id = ${a.id}`;
  ok(row?.data?.workspace?.layout?.headers === "left", "A: bewaard met koppen links");
  ok(row?.data?.keys?.template, "A: sneltoetsen mee");
  ok(row?.data?.theme?.id === "nacht-test" && row?.data?.workspace?.layout?.theme === "nacht-test", "A: eigen thema mee", JSON.stringify(row?.data?.theme));
  await A.ctx.close();

  // Een reactie met HTML van iemand anders (via de API).
  await fetch(`${BASE}/api/shared-workspaces/${row.id}/comments`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${b.token}` }, body: JSON.stringify({ body: 'Top! <img src=x onerror="window.__xss=1"> <b>vet</b>' }) });

  // ---- B kijkt, probeert, zet terug en bewaart
  const B = await studio(b, null);
  ok(await B.p.locator(".edit.hdr-right").count(), "B: spoorkoppen rechts (de standaard)");
  await viewItem(B.p, "Browse shared workspaces…");
  await B.p.locator(".sws .xseg button", { hasText: "New" }).click();
  const card = B.p.locator(".sws .swscard", { hasText: "Koppen links" }).first();
  await card.waitFor({ timeout: 10000 });
  ok(await card.locator("svg.wsprev rect").count() > 5, "B: kaart met tekening");
  ok((await card.textContent()).includes("by Alice"), "B: weergavenaam, geen e-mail");
  await card.click();
  await B.p.waitForSelector(".sws .swscom", { timeout: 10000 });
  ok((await B.p.locator(".sws .swscomb").first().textContent()) === "Top! vet", "B: reactie als platte tekst", await B.p.locator(".sws .swscomb").first().textContent());
  ok(!(await B.p.locator(".sws .swscomb img, .sws .swscomb b").count()), "B: geen HTML in de reactie");
  ok(!(await B.p.evaluate(() => window.__xss)), "B: geen script uitgevoerd");

  await B.p.locator(".sws .swsvote").click();
  await B.p.waitForSelector(".sws .swsvote.on", { timeout: 10000 }).catch(() => {});
  ok((await B.p.locator(".sws .swsvote").textContent()).includes("1"), "B: gestemd");

  await B.p.locator(".sws .b", { hasText: /^Try$/ }).click();
  await B.p.waitForTimeout(800);
  ok(!(await B.p.locator(".edit.hdr-right").count()), "B: Try zet de koppen links");
  ok(await B.p.locator(".swsbar").count(), "B: balk met Keep en Revert");
  const themesB = () => B.p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-themes") ?? "[]").map((t) => t.id));
  ok((await themesB()).includes("nacht-test"), "B: Try zet het thema bij de eigen thema's");
  ok((await B.p.evaluate(() => document.documentElement.dataset.theme)) === "light", "B: en het thema staat aan");
  await B.p.reload({ waitUntil: "networkidle" });
  await B.p.waitForSelector(".edit", { timeout: 30000 });
  await B.p.waitForSelector(".swsbar", { timeout: 5000 }).catch(() => {});
  ok(await B.p.locator(".swsbar").count(), "B: na herladen nog steeds te proberen");
  await B.p.locator(".swsbar .b", { hasText: "Revert" }).click();
  await B.p.waitForTimeout(800);
  ok(await B.p.locator(".edit.hdr-right").count(), "B: Revert zet de koppen terug");
  ok(!(await B.p.locator(".swsbar").count()), "B: balk weg");
  ok(!(await themesB()).includes("nacht-test"), "B: Revert haalt het thema weer weg");
  ok((await B.p.evaluate(() => document.documentElement.dataset.theme)) !== "light", "B: en het oude thema staat weer aan");

  await viewItem(B.p, "Browse shared workspaces…");
  await B.p.locator(".sws .xseg button", { hasText: "New" }).click();
  await B.p.locator(".sws .swscard", { hasText: "Koppen links" }).first().click();
  await B.p.locator(".sws .b", { hasText: "Save as my workspace" }).click();
  await B.p.waitForTimeout(500);
  const own = await B.p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-workspaces") ?? "[]").map((w) => w.name));
  ok(own.includes("Koppen links"), "B: bewaard als eigen workspace", JSON.stringify(own));
  ok(!(await B.p.locator(".edit.hdr-right").count()), "B: en meteen in gebruik");
  await B.p.keyboard.press("Escape");
  await B.p.keyboard.press("Escape");
  await B.p.waitForTimeout(300);
  ok(!(await B.p.locator(".sws").count()), "B: Esc sluit het venster");
  errors.push(...B.errors);
  await B.ctx.close();
} finally {
  await sql`delete from users where id in (${a.id}, ${b.id})`;
  await sql.end();
}
const { ctx } = await open();
await done(ctx, errors.filter((e) => !/hydrat/i.test(e)));
void ENGINE;
