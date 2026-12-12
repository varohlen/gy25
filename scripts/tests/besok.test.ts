import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { lamnaSvar, SAJT } from "../../src/worker/raknare";
import { SECURITY_HEADERS } from "../../src/utils/security-headers";

const root = fileURLToPath(new URL("../..", import.meta.url));
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

type Punkt = { indexes?: string[]; blobs?: string[]; doubles?: number[] };

function dataset() {
  const punkter: Punkt[] = [];
  return { punkter, writeDataPoint: (p: Punkt) => void punkter.push(p) };
}

function sidladdning(adress: string, huvuden: Record<string, string> = {}) {
  return new Request(`https://gy25.se${adress}`, {
    headers: { "user-agent": UA, "sec-fetch-dest": "document", "sec-fetch-site": "none", accept: "text/html", ...huvuden },
  });
}

function html(status = 200, huvuden: Record<string, string> = {}) {
  return new Response("<!doctype html><p>hej</p>", {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...huvuden },
  });
}

test("en sida räknas som gy25, utan frågedel och avslutande snedstreck", () => {
  const ds = dataset();
  lamnaSvar(sidladdning("/gy25/fysk/?niva=1"), html(), { BESOK: ds });
  assert.equal(ds.punkter.length, 1);
  const [p] = ds.punkter;
  assert.deepEqual(p.indexes, [SAJT]);
  assert.equal(SAJT, "gy25");
  assert.equal(p.blobs?.[1], "sida");
  assert.equal(p.blobs?.[2], "/gy25/fysk");
  assert.equal(p.blobs?.[7], "server");
  // En inskriven adress är en ingång utan källa.
  assert.equal(p.doubles?.[1], 1);
  assert.equal(p.blobs?.[4], "direkt");
});

test("källan sparas bara som domän", () => {
  const ds = dataset();
  lamnaSvar(
    sidladdning("/compare/fys/fysk/", { "sec-fetch-site": "cross-site", referer: "https://www.google.com/search?q=gy25" }),
    html(),
    { BESOK: ds },
  );
  assert.equal(ds.punkter[0].blobs?.[4], "google.com");
});

test("inget sparat innehåller IP-adress eller user agent", () => {
  const ds = dataset();
  lamnaSvar(sidladdning("/om/", { "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "203.0.113.7" }), html(), { BESOK: ds });
  const text = JSON.stringify(ds.punkter);
  assert.ok(!text.includes("203.0.113.7"));
  assert.ok(!text.includes("Chrome"));
});

test("404, omdirigeringar, filer och förhandsladdningar räknas inte", () => {
  const ds = dataset();
  lamnaSvar(sidladdning("/finns-inte/"), html(404), { BESOK: ds });
  lamnaSvar(sidladdning("/om"), new Response(null, { status: 308, headers: { location: "/om/" } }), { BESOK: ds });
  lamnaSvar(
    new Request("https://gy25.se/og-image.png", { headers: { "user-agent": UA, "sec-fetch-dest": "image" } }),
    new Response("png", { headers: { "content-type": "image/png" } }),
    { BESOK: ds },
  );
  lamnaSvar(sidladdning("/gy25/", { "sec-purpose": "prefetch" }), html(), { BESOK: ds });
  assert.equal(ds.punkter.length, 0);
});

test("utan bindning räknas inget, och svaret går ändå fram", async () => {
  const svar = lamnaSvar(sidladdning("/"), html(), {});
  assert.equal(svar.status, 200);
  assert.match(await svar.text(), /hej/);
});

test("ett fel i datasetet fäller aldrig sidan", () => {
  const trasig = { writeDataPoint: () => { throw new Error("nere"); } };
  assert.equal(lamnaSvar(sidladdning("/"), html(), { BESOK: trasig }).status, 200);
});

test("säkerhetsheaders sätts på svar med låsta headers, och befintliga värden behålls", () => {
  const svar = html(200, { "x-frame-options": "SAMEORIGIN" });
  // Svar från ASSETS har låsta headers, som Response.redirect.
  const last = Response.redirect("https://gy25.se/om/", 308);
  assert.throws(() => last.headers.set("x", "y"));
  const ut = lamnaSvar(sidladdning("/om"), last, {});
  assert.equal(ut.status, 308);
  assert.equal(ut.headers.get("location"), "https://gy25.se/om/");
  for (const [namn, varde] of Object.entries(SECURITY_HEADERS)) assert.equal(ut.headers.get(namn), varde);
  assert.equal(lamnaSvar(sidladdning("/"), svar, {}).headers.get("x-frame-options"), "SAMEORIGIN");
});

test("_headers och SECURITY_HEADERS har samma värden", () => {
  const headers = readFileSync(`${root}/public/_headers`, "utf8");
  for (const [namn, varde] of Object.entries(SECURITY_HEADERS)) {
    assert.ok(headers.includes(`${namn}: ${varde}`), `${namn} saknas eller skiljer sig i public/_headers`);
  }
});

test("_routes.json skickar sidorna genom workern men inte /about eller byggfiler", () => {
  const routes = JSON.parse(readFileSync(`${root}/public/_routes.json`, "utf8"));
  assert.deepEqual(routes.include, ["/*"]);
  // _redirects gäller inte svar från workern, så /about måste gå direkt till filerna.
  const redirects = readFileSync(`${root}/public/_redirects`, "utf8");
  for (const rad of redirects.split("\n").filter((r) => r.trim() && !r.startsWith("#"))) {
    assert.ok(routes.exclude.includes(rad.split(/\s+/)[0]), `${rad.split(/\s+/)[0]} saknas i exclude`);
  }
  assert.ok(routes.exclude.includes("/_astro/*"));
  assert.ok(routes.exclude.length + routes.include.length <= 100);
});

test("wrangler.jsonc har bindningen BESOK i produktion men inte i förhandsvisningar", () => {
  const text = readFileSync(`${root}/wrangler.jsonc`, "utf8").replace(/^\s*\/\/.*$/gm, "");
  const config = JSON.parse(text);
  assert.equal(config.name, "gy25");
  assert.deepEqual(config.env.production.analytics_engine_datasets, [{ binding: "BESOK", dataset: "besok" }]);
  assert.equal(config.analytics_engine_datasets, undefined);
});
