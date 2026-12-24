import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { comparisonDataPath, comparisonItems, type ComparisonCourse } from "../../src/utils/comparison-data";

type Subjects = Parameters<typeof comparisonItems>[0];

const subject = (fields: object) =>
  ({
    name: "Matematik",
    typeOfSyllabus: "",
    startDate: "",
    modifiedDate: "",
    lastUpdated: "",
    purpose: "<p>Syfte</p>",
    knowledgeRequirements: [{ gradeStep: "E", text: "<p>ämnets</p>" }],
    ...fields,
  }) as unknown as Subjects[number];

const course = (code: string) => ({
  code,
  name: "1c",
  points: "100",
  centralContent: { text: "<p>Innehåll</p>" },
  knowledgeRequirements: [{ gradeStep: "E", text: "<p>kursens</p>" }],
});

test("ämnen och kurser får varsin post med gemen kod", () => {
  const items = comparisonItems([subject({ version: "gy11", code: "MAT", courses: [course("MATMAT01c")] })]);
  assert.deepEqual([...items.keys()], ["mat", "matmat01c"]);
  assert.deepEqual(items.get("mat"), {
    kind: "subject",
    code: "MAT",
    name: "Matematik",
    description: undefined,
    purpose: "<p>Syfte</p>",
    courses: [{ code: "MATMAT01c", name: "1c", points: "100" }],
  });
});

test("betygskriterierna kommer från kursen i GY11 och från ämnet i GY25", () => {
  const criteria = (version: string) =>
    (comparisonItems([subject({ version, code: "MAT", courses: [course("X")] })]).get("x") as ComparisonCourse)
      .knowledgeRequirements?.[0].text;
  assert.equal(criteria("gy11"), "<p>kursens</p>");
  assert.equal(criteria("gy25"), "<p>ämnets</p>");
});

test("samma kod två gånger stoppar bygget", () => {
  assert.throws(
    () => comparisonItems([subject({ version: "gy25", code: "MAT", courses: [course("mat")] })]),
    /Koden mat används/,
  );
});

test("adressen till en post klarar å, ä, ö och går inte att ta sig ur", () => {
  assert.equal(comparisonDataPath("gy11", "ANLANÄ0"), "/compare-data/gy11/anlan%C3%A40.json");
  for (const code of ["../../index", "a/b", "a?b", "a#b", "%2e%2e"]) {
    const url = new URL(comparisonDataPath("gy25", code), "https://gy25.se");
    assert.match(url.pathname, /^\/compare-data\/gy25\/[^/]+\.json$/, code);
    assert.equal(url.search + url.hash, "", code);
  }
});

test("varje ämne, kurs och nivå i läroplansdatan får en post", () => {
  for (const version of ["gy11", "gy25"]) {
    const dir = path.join(process.cwd(), "src/content", `${version}-subjects`);
    const subjects: Subjects = readdirSync(dir)
      .filter((file) => file.endsWith(".json"))
      .map((file) => JSON.parse(readFileSync(path.join(dir, file), "utf8")));
    const items = comparisonItems(subjects);
    assert.ok(subjects.length > 0);
    assert.equal(items.size, subjects.reduce((sum, s) => sum + 1 + (s.courses?.length ?? 0), 0));
  }
});

test("sidor som renderas i Workern läser inte in alla ämnen", () => {
  const pages = path.join(process.cwd(), "src/pages");
  const rendered = readdirSync(pages, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(astro|ts)$/.test(file))
    .map((file) => ({ file, source: readFileSync(path.join(pages, file), "utf8") }))
    .filter(({ source }) => /prerender\s*=\s*false/.test(source));
  assert.ok(rendered.length > 0);
  for (const { file, source } of rendered) assert.doesNotMatch(source, /from ['"]astro:content['"]/, file);
});
