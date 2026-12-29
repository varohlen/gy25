import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createSandbox, list, mockApi, subject, type MockApi, type Subject } from "./sync-sandbox";

const GY11 = ["GYAA", "GYAB"];
const GY25 = ["AAAA", "BBBB", "CCCC", "DDDD", "EEEE", "FFFF", "GGGG"];
const subjects = (codes: string[]) => codes.map((code) => subject(code));
const validApi = () => mockApi(subjects(GY11), subjects(GY25));

// Ämnena i GY11 och GY25 finns redan lokalt.
function setup() {
  const env = createSandbox({ gy11: subjects(GY11), gy25: subjects(GY25) });
  const previousMetadata = { apiVersion: "old", apiReleased: "2026-01-01", apiStatus: "active" };
  env.writeJson("src/content/metadata/api-metadata.json", previousMetadata);
  const files = (version: "gy11" | "gy25") => readdirSync(path.join(env.cwd, `src/content/${version}-subjects`)).sort();
  const metadata = () => env.read("src/content/metadata/api-metadata.json");
  return { ...env, files, metadata, previousMetadata };
}

function assertUntouched(env: ReturnType<typeof setup>) {
  assert.deepEqual(env.files("gy11"), GY11.map((code) => `${code}.json`));
  assert.deepEqual(env.files("gy25"), GY25.map((code) => `${code}.json`));
}

const invalidGy25Lists: Array<[string, unknown, RegExp]> = [
  ["tom ämneslista (totalElements 0)", list([]), /contains no subjects/],
  ["svar utan subjects", { apiVersion: "test", apiReleased: "2026-10-01", apiStatus: "active", totalElements: 7 }, /missing the subjects array/],
  ["HTML-sida i stället för JSON", "<!doctype html><html><body>Underhåll</body></html>", /non-JSON response/],
  ["svar utan apiVersion", list(subjects(GY25), { apiVersion: undefined }), /missing apiVersion/],
  ["totalElements som inte stämmer", list(subjects(GY25), { totalElements: 500 }), /totalElements=500 but 7 subjects/],
];

for (const [name, gy25, message] of invalidGy25Lists) {
  test(`ogiltigt GY25-svar raderar inga ämnen: ${name}`, () => {
    const env = setup();
    try {
      const result = env.sync({ ...validApi(), gy25 });
      assert.notEqual(result.status, 0, "synken ska avslutas med fel");
      assert.match(result.stderr, message);
      assertUntouched(env);
      assert.equal(existsSync(path.join(env.cwd, "scripts/state/fetch-state.json")), false, "fetch-state får inte skrivas vid fel");
      assert.equal(existsSync(path.join(env.cwd, "scripts/state/content-changelog-history.json")), false);
    } finally {
      env.cleanup();
    }
  });
}

test("ogiltigt GY11-svar stoppar synken innan metadata eller ämnen skrivs", () => {
  for (const gy11 of ["<html>Fel</html>", list([]), list(subjects(GY11), { apiReleased: undefined })]) {
    const env = setup();
    try {
      const result = env.sync({ ...validApi(), gy11 });
      assert.notEqual(result.status, 0);
      assertUntouched(env);
      assert.deepEqual(env.metadata(), env.previousMetadata, "api-metadata.json får inte skrivas om");
      assert.equal(existsSync(path.join(env.cwd, "scripts/state/fetch-report-latest.json")), false);
    } finally {
      env.cleanup();
    }
  }
});

test("ett detaljsvar med ett annat ämne stoppar synken", () => {
  const env = setup();
  try {
    const api = validApi();
    const result = env.sync({
      ...api,
      gy25: list(subjects([...GY25, "HHHH"])),
      subjects: { ...api.subjects, HHHH: subject("ZZZZ") },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /HHHH.*ZZZZ/);
    assertUntouched(env);
  } finally {
    env.cleanup();
  }
});

test("borttagningar över taket kräver --allow-removals", () => {
  const env = setup();
  try {
    // Sex av sju lokala GY25-ämnen saknas i svaret. Taket är max(5, 2 %) = 5.
    const api: MockApi = { ...validApi(), gy25: list([subject("AAAA")]) };
    const blocked = env.sync(api);
    assert.notEqual(blocked.status, 0);
    assert.match(blocked.stderr, /refusing to remove 6 of 7 local subjects \(limit 5\)/);
    assert.match(blocked.stderr, /--allow-removals/);
    assertUntouched(env);

    const allowed = env.sync(api, ["--allow-removals"]);
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.deepEqual(env.files("gy25"), ["AAAA.json"]);
    assert.deepEqual(env.files("gy11"), GY11.map((code) => `${code}.json`));
  } finally {
    env.cleanup();
  }
});

test("borttagningar inom taket och giltig metadata skrivs som vanligt", () => {
  const env = setup();
  try {
    const kept = GY25.filter((code) => code !== "GGGG");
    const result = env.sync({ ...validApi(), gy25: list(subjects(kept)) });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(env.files("gy25"), kept.map((code) => `${code}.json`));
    assert.deepEqual(env.metadata(), { apiVersion: "test", apiReleased: "2026-10-01", apiStatus: "active" });
  } finally {
    env.cleanup();
  }
});

test("GY11-ämnen som löper ut ligger kvar, även med --allow-removals", () => {
  const gy11 = ["GYAA", "GYAB", "GYAC", "GYAD", "GYAE", "GYAF", "GYAG"];
  const env = createSandbox({ gy11: subjects(gy11), gy25: subjects(GY25) });
  try {
    // Sex av sju saknas i svaret, alltså fler än taket för borttagningar.
    const api: MockApi = { ...validApi(), gy11: list([subject("GYAA")]) };
    for (const args of [[], ["--allow-removals"]]) {
      const result = env.sync(api, args);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Behålls som historik.*GYAB, GYAC, GYAD, GYAE, GYAF, GYAG/);
      for (const code of gy11) {
        assert.deepEqual(env.read(`src/content/gy11-subjects/${code}.json`), subject(code));
      }
      const report = env.read("scripts/state/fetch-report-latest.json");
      assert.deepEqual(report.versions.gy11.removedCodes, []);
      assert.equal(report.hadChanges, false, "ett utgånget GY11-ämne är ingen innehållsändring");
    }
  } finally {
    env.cleanup();
  }
});

const LONG = "En punkt i det centrala innehållet som beskriver vad undervisningen ska behandla. ".repeat(10);
const full = (code: string, date?: string): Subject => ({
  ...subject(code, date),
  courses: [{ code: `${code}1000X`, name: "Nivå 1", centralContent: { text: `<p>${LONG}</p>` } }],
  knowledgeRequirements: [{ gradeStep: "E", text: `<p>${LONG}</p>` }],
});

// AAAA finns lokalt med fullt innehåll. Skolverket skickar en ny version av AAAA och en riktig ändring av BBBB.
function setupLoss(after: Subject) {
  const env = setup();
  const file = (code: string) => path.join(env.cwd, `src/content/gy25-subjects/${code}.json`);
  const reportPath = path.join(env.cwd, "scripts/state/fetch-report-latest.json");
  writeFileSync(file("AAAA"), JSON.stringify(full("AAAA")));
  mkdirSync(path.dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, JSON.stringify({ generatedAt: "2026-01-01T00:00:00.000Z" }));
  const changed = { ...subject("BBBB", "2026-11-11"), name: "Nytt namn" };
  const live = [after, changed, ...subjects(GY25.slice(2))];
  const api: MockApi = { ...validApi(), gy25: list(live), subjects: { AAAA: after, BBBB: changed } };
  return {
    ...env,
    run: (...args: string[]) => env.sync(api, args),
    local: (code: string) => JSON.parse(readFileSync(file(code), "utf8")),
    generatedAt: () => JSON.parse(readFileSync(reportPath, "utf8")).generatedAt as string,
  };
}

const NEW = "2026-11-11";
const losses: Array<[string, Subject, RegExp]> = [
  ["tomt centralt innehåll (NATV)", { ...full("AAAA", NEW), courses: [{ code: "AAAA1000X", name: "Nivå 1", centralContent: { text: "<p> </p>" } }] }, /AAAA: AAAA1000X: centralt innehåll saknas/],
  ["bara inledningsmeningen kvar (ATVO)", { ...full("AAAA", NEW), courses: [{ code: "AAAA1000X", name: "Nivå 1", centralContent: { text: "Undervisningen ska behandla följande:" } }] }, /centralt innehåll har krympt från \d+ till \d+ tecken/],
  ["betygskriterierna borta", { ...full("AAAA", NEW), knowledgeRequirements: [] }, /AAAA: betygskriterierna saknas/],
  ["syftet borta", { ...full("AAAA", NEW), purpose: "" }, /AAAA: syftet saknas/],
  ["en nivå borta", { ...full("AAAA", NEW), courses: [] }, /AAAA1000X: finns inte längre/],
];

for (const [name, after, message] of losses) {
  test(`synken stannar när innehåll försvinner: ${name}`, () => {
    const env = setupLoss(after);
    try {
      const result = env.run();
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, message);
      assert.equal(env.local("AAAA").modifiedDate, "2026-09-01");
      assert.equal(env.local("BBBB").modifiedDate, "2026-09-01", "inget annat ämne får sparas");
      assert.deepEqual(env.metadata(), env.previousMetadata);
      assert.equal(env.generatedAt(), "2026-01-01T00:00:00.000Z", "Senast hämtad får inte flyttas fram");
    } finally {
      env.cleanup();
    }
  });
}

test("--skip behåller den lokala versionen och synkar resten", () => {
  const env = setupLoss(losses[0][1]);
  try {
    const typo = env.run("--skip=AAAX,AAAA");
    assert.notEqual(typo.status, 0);
    assert.match(typo.stderr, /Okänd ämneskod i --skip: AAAX/);
    assert.equal(env.local("BBBB").modifiedDate, "2026-09-01");

    // Med `--` före flaggan, som `pnpm fetch-data -- --skip=AAAA` ger.
    const result = env.run("--", "--skip=AAAA");
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(env.local("AAAA"), full("AAAA"), "filen är orörd, så nästa kontroll flaggar ämnet igen");
    assert.equal(env.local("BBBB").modifiedDate, NEW);
    assert.notEqual(env.generatedAt(), "2026-01-01T00:00:00.000Z");
  } finally {
    env.cleanup();
  }
});

test("--allow-content-loss godkänner bara det angivna ämnet", () => {
  const env = setupLoss(losses[0][1]);
  try {
    assert.notEqual(env.run("--allow-content-loss=BBBB").status, 0);
    const result = env.run("--allow-content-loss=AAAA");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(env.local("AAAA").modifiedDate, NEW);
  } finally {
    env.cleanup();
  }
});

test("ändrad HTML och en kortare text stoppar inte synken", () => {
  const after = full("AAAA", NEW);
  after.courses[0].centralContent.text = `<ul><li>${LONG.slice(0, 600)}</li></ul>`;
  const env = setupLoss(after);
  try {
    const result = env.run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(env.local("AAAA").modifiedDate, NEW);
  } finally {
    env.cleanup();
  }
});
