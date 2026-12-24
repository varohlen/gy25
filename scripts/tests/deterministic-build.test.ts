import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const src = fileURLToPath(new URL("../../src", import.meta.url));
const files = readdirSync(src, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.(astro|ts)$/.test(file))
  .map((file) => ({ file, code: readFileSync(path.join(src, file), "utf8") }));

test("namn sorteras på svenska, inte efter byggdatorns språk", () => {
  assert.ok(files.length > 0);
  for (const { file, code } of files) {
    // Ett anrop utan språk: name.localeCompare(b.name) i stället för name.localeCompare(b.name, 'sv-SE')
    assert.doesNotMatch(code, /name\)?\.localeCompare\([^,()]*\)/i, file);
  }
});

test("sidorna innehåller inget slumpat, så att samma innehåll ger samma bygge", () => {
  for (const { file, code } of files) assert.doesNotMatch(code, /Math\.random|randomUUID/, file);
});
