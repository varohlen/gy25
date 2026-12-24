import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { hantera, SAJT } from "../../worker/hantera";
import { rensaHtml, skillnader, tolka } from "../compare-sites";

const root = fileURLToPath(new URL("../..", import.meta.url));
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

type Punkt = { indexes?: string[]; blobs?: string[]; doubles?: number[] };

const html = (status = 200) => new Response("<p>hej</p>", { status, headers: { "content-type": "text/html; charset=utf-8" } });

/** Kör Workern med påhittade filer och påhittad Astro. Säger vem som svarade och vad som räknades. */
async function kor(adress: string, { fil = html(), astro = html(), headers = {}, bas = "https://gy25.se" }: { fil?: Response; astro?: Response; headers?: Record<string, string>; bas?: string } = {}) {
  const punkter: Punkt[] = [];
  let fran = "";
  const request = new Request(bas + adress, {
    headers: { "user-agent": UA, "sec-fetch-dest": "document", "sec-fetch-site": "none", accept: "text/html", ...headers },
  });
  const svar = await hantera(
    request,
    { ASSETS: { fetch: async () => ((fran = "fil"), fil) }, BESOK: { writeDataPoint: (p) => void punkter.push(p) } },
    async () => ((fran = "astro"), astro),
  );
  return { svar, fran, punkter };
}

test("bara jämförelser renderas av Astro", async () => {
  for (const s of ["/compare/mat/mate/", "/compare/MAT/mate", "/compare/finns-inte/"]) assert.equal((await kor(s)).fran, "astro", s);
  for (const s of ["/", "/gy25/fysk/", "/compare", "/compare/", "/compare/courses", "/compare/courses/"]) assert.equal((await kor(s)).fran, "fil", s);
});

test("en tillfällig omdirigering från filerna blir permanent", async () => {
  const fil = new Response(null, { status: 307, headers: { location: "/om/?x=1", "x-frame-options": "DENY" } });
  const { svar, punkter } = await kor("/om?x=1", { fil });
  assert.equal(svar.status, 308);
  assert.equal(svar.headers.get("location"), "/om/?x=1");
  assert.equal(svar.headers.get("x-frame-options"), "DENY");
  assert.equal(punkter.length, 0);
});

test("en fil som saknas ger 404 som inte cachas och inte räknas", async () => {
  const fil = new Response("<p>404</p>", { status: 404, headers: { "content-type": "text/html", "cache-control": "public, max-age=31536000, immutable" } });
  const { svar, punkter } = await kor("/_astro/finns-inte.js", { fil });
  assert.equal(svar.status, 404);
  assert.equal(svar.headers.get("cache-control"), "no-store");
  assert.equal(await svar.text(), "<p>404</p>");
  assert.equal(punkter.length, 0);
});

test("http på gy25.se skickas till https med sökväg och frågedel, men inte lokalt", async () => {
  const { svar, fran, punkter } = await kor("/om?x=1", { bas: "http://gy25.se" });
  assert.equal(svar.status, 301);
  assert.equal(svar.headers.get("location"), "https://gy25.se/om?x=1");
  assert.equal(fran, "");
  assert.equal(punkter.length, 0);
  assert.equal((await kor("/om/", { bas: "http://localhost:8787" })).svar.status, 200);
});

test("textfiler får charset, andra filer lämnas orörda", async () => {
  const typ = async (t: string) => (await kor("/fil", { fil: new Response("å", { headers: { "content-type": t } }) })).svar.headers.get("content-type");
  assert.equal(await typ("text/html"), "text/html; charset=utf-8");
  assert.equal(await typ("text/plain"), "text/plain; charset=utf-8");
  assert.equal(await typ("text/html; charset=utf-8"), "text/html; charset=utf-8");
  assert.equal(await typ("font/woff2"), "font/woff2");
});

test("sidor räknas som gy25, både filer och jämförelser", async () => {
  for (const [adress, sokvag] of [["/gy25/fysk/?niva=1", "/gy25/fysk"], ["/compare/mat/mate/", "/compare/mat/mate"]]) {
    const { punkter } = await kor(adress);
    assert.equal(punkter.length, 1);
    assert.equal(SAJT, "gy25");
    assert.deepEqual(punkter[0].indexes, [SAJT]);
    assert.equal(punkter[0].blobs?.[2], sokvag);
  }
});

test("inget sparat innehåller IP-adress, user agent eller hela referensen", async () => {
  const { punkter } = await kor("/om/", {
    headers: { "cf-connecting-ip": "203.0.113.7", "sec-fetch-site": "cross-site", referer: "https://www.google.com/search?q=hemligt" },
  });
  const text = JSON.stringify(punkter);
  assert.equal(punkter[0].blobs?.[4], "google.com");
  for (const ord of ["203.0.113.7", "Chrome", "hemligt"]) assert.ok(!text.includes(ord), ord);
});

test("förhandsladdningar, 404 och andra domäner än gy25.se räknas inte", async () => {
  assert.equal((await kor("/om/", { headers: { "sec-purpose": "prefetch" } })).punkter.length, 0);
  assert.equal((await kor("/compare/finns/inte/", { astro: html(404) })).punkter.length, 0);
  for (const bas of ["https://gy25.exempel.workers.dev", "http://localhost:8787"]) assert.equal((await kor("/om/", { bas })).punkter.length, 0, bas);
});

test("utan bindning svarar sidan ändå", async () => {
  const svar = await hantera(new Request("https://gy25.se/"), { ASSETS: { fetch: async () => html() } }, async () => html());
  assert.equal(svar.status, 200);
});

test("adresserna i _redirects går förbi Workern", () => {
  const config = readFileSync(`${root}/cloudflare.config.ts`, "utf8");
  const rader = readFileSync(`${root}/public/_redirects`, "utf8").split("\n").filter((r) => r.trim() && !r.startsWith("#"));
  assert.ok(rader.length);
  for (const rad of rader) assert.ok(config.includes(`'!${rad.split(/\s+/)[0]}'`), rad);
});

test("middleware och _headers har samma säkerhetsheaders", () => {
  const headers = readFileSync(`${root}/public/_headers`, "utf8");
  const lista = readFileSync(`${root}/src/middleware.ts`, "utf8").match(/SECURITY_HEADERS[^{]*\{([^}]*)\}/)![1];
  const par = [...lista.matchAll(/'([^']+)': (?:'([^']+)'|"([^"]+)")/g)];
  assert.equal(par.length, 4);
  for (const [, namn, a, b] of par) assert.ok(headers.includes(`${namn}: ${a ?? b}`), namn);
});

test("jämförelsen bortser från zonens ändringar men ser riktiga skillnader", () => {
  const sida = (kropp: string) => tolka(200, new Headers({ "content-type": "text/html" }), Buffer.from(kropp), "https://gy25.se");
  const fore = '<link rel="canonical" href="https://gy25.se/om/"><a href="/cdn-cgi/l/email-protection#ab"><span class="__cf_email__" data-cfemail="ab">[email&#160;protected]</span></a>';
  const efter = '<link rel="canonical" href="https://gy25.se/om/"><a href="mailto:nagon@example.com">nagon@example.com</a>';
  assert.equal(rensaHtml(fore), rensaHtml(efter));
  assert.deepEqual(skillnader(sida(fore), sida(efter)), []);
  assert.match(skillnader(sida(fore), sida(efter.replace("/om/", "/fel/"))).join(), /canonical/);
  const omd = (status: number, location: string) => tolka(status, new Headers({ location }), Buffer.from(""), "https://gy25.se");
  assert.deepEqual(skillnader(omd(308, "/om/"), omd(308, "https://gy25.se/om/")), []);
  assert.deepEqual(skillnader(omd(308, "/om/"), omd(307, "/om/")), ["status: 308 -> 307"]);
});
