import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { fetchJson } from "../lib/skolverket-api";

const root = fileURLToPath(new URL("../..", import.meta.url));
const tsx = path.join(root, "node_modules/tsx/dist/loader.mjs");

/** Svarar med ett svar eller fel i taget och räknar anropen. */
async function hamta(...svar: Array<() => Response>) {
  const riktig = globalThis.fetch;
  const varna = console.warn;
  let anrop = 0;
  globalThis.fetch = async () => svar[Math.min(anrop++, svar.length - 1)]();
  console.warn = () => {};
  try {
    return { data: await fetchJson("https://api.example/x"), anrop };
  } catch (error) {
    return { error: error as Error, anrop };
  } finally {
    globalThis.fetch = riktig;
    console.warn = varna;
  }
}
const ok = () => Response.json({ hej: 1 });
const status = (kod: number) => () => new Response("fel", { status: kod });
const kasta = (error: Error) => () => { throw error; };

test("tillfälliga fel ger ett nytt försök", async () => {
  for (const fel of [status(503), status(429), kasta(new TypeError("fetch failed")), kasta(new DOMException("tog för lång tid", "TimeoutError"))]) {
    const { data, anrop } = await hamta(fel, ok);
    assert.deepEqual(data, { hej: 1 });
    assert.equal(anrop, 2);
  }
});

test("fel som inte går över ger inget nytt försök", async () => {
  for (const [fel, text] of [
    [status(404), /HTTP 404/],
    [() => new Response("<html>Underhåll</html>", { headers: { "content-type": "text/html" } }), /non-JSON response.*text\/html/],
    [() => Response.json([]), /non-JSON response/],
  ] as const) {
    const { error, anrop } = await hamta(fel, ok);
    assert.match(error?.message ?? "", text);
    assert.equal(anrop, 1);
  }
});

test("ett fel som består ger upp efter fyra försök", async () => {
  const { error, anrop } = await hamta(status(500));
  assert.match(error?.message ?? "", /HTTP 500/);
  assert.equal(anrop, 4);
});

type Amne = { code: string; name?: string; modifiedDate: string };
const amne = (code: string, modifiedDate = "2026-09-01"): Amne => ({ code, name: `Ämne ${code}`, modifiedDate });

/** Kör `check-updates --json` i en egen katalog. Hos Skolverket finns GY11-ämnet GYAA. */
function kontrollera(lokalt: Amne[], hosSkolverket: Amne[], extra: Record<string, unknown> = {}, lokaltGy11 = [amne("GYAA")]) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "gy25-check-updates-"));
  try {
    for (const [mapp, amnen] of [["gy11", lokaltGy11], ["gy25", lokalt]] as const) {
      const dir = path.join(cwd, `src/content/${mapp}-subjects`);
      mkdirSync(dir, { recursive: true });
      for (const a of amnen) writeFileSync(path.join(dir, `${a.code}.json`), JSON.stringify(a));
    }
    const lista = (subjects: Amne[]) => ({ apiVersion: "test", totalElements: subjects.length, subjects });
    const mock = path.join(cwd, "mock.mjs");
    writeFileSync(mock, `
      const gy11=${JSON.stringify(lista([amne("GYAA")]))}, gy25=${JSON.stringify({ ...lista(hosSkolverket), ...extra })};
      globalThis.fetch=async url=>Response.json(String(url).includes('GRADE_SUBJECT_SYLLABUS')?gy25:gy11);
    `);
    const { status: kod, stdout } = spawnSync(process.execPath, ["--import", tsx, "--import", mock, path.join(root, "scripts/check-skolverket-updates.ts"), "--json"], { cwd, encoding: "utf8" });
    return { kod, svar: JSON.parse(stdout) };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test("check-updates: inga ändringar ger 0, ändringar ger 2", () => {
  assert.equal(kontrollera([amne("AAAA")], [amne("AAAA")]).kod, 0);

  const { kod, svar } = kontrollera([amne("AAAA"), amne("BBBB")], [amne("AAAA", "2026-11-11"), amne("CCCC")]);
  assert.equal(kod, 2);
  const { added, changed, removed } = svar.versions[1];
  assert.deepEqual(added, [{ code: "CCCC", name: "Ämne CCCC" }]);
  assert.deepEqual(changed, [{ code: "AAAA", name: "Ämne AAAA", localModifiedDate: "2026-09-01", liveModifiedDate: "2026-11-11" }]);
  assert.deepEqual(removed, [{ code: "BBBB" }]);
});

test("check-updates: ett GY11-ämne som löpt ut är ingen ändring", () => {
  const { kod, svar } = kontrollera([amne("AAAA")], [amne("AAAA")], {}, [amne("GYAA"), amne("GYAB")]);
  assert.equal(kod, 0);
  assert.deepEqual(svar.versions[0].removed, []);
  assert.deepEqual(svar.versions[0].kept, [{ code: "GYAB" }]);
});

test("check-updates godkänner inte ett svar som synken stoppar", () => {
  for (const [extra, text] of [
    [{ totalElements: 500 }, /totalElements=500/],
    [{ apiVersion: "" }, /missing apiVersion/],
    [{ subjects: [], totalElements: 0 }, /contains no subjects/],
  ] as const) {
    const { kod, svar } = kontrollera([amne("AAAA")], [amne("AAAA")], extra);
    assert.equal(kod, 1);
    assert.match(svar.error, text);
  }
  assert.equal(kontrollera([], [amne("AAAA")]).kod, 1, "inga lokala ämnen är ett fel, inte en lista med nya");
});
