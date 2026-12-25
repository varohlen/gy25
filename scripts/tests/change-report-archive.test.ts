import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createSandbox, mockApi, subject, type Subject } from "./sync-sandbox";

// Ett git-repo med ämnena incheckade, så att analysen har något att jämföra med.
function setup(local: { gy11: Subject[]; gy25: Subject[] }) {
  const env = createSandbox(local);
  env.commit("Baseline");
  const archives = () => {
    const dir = path.join(env.cwd, "scripts/state/change-reports");
    return existsSync(dir) ? readdirSync(dir) : [];
  };
  const history = () => env.read("scripts/state/content-changelog-history.json").entries;
  return { ...env, archives, history };
}

const gy11Old = subject("GYAA", "2026-09-01", { purpose: "Ett tidigare syfte för GY11-ämnet." });
const gy11New = subject("GYAA", "2026-10-01", { purpose: "Ett nytt syfte för GY11-ämnet." });
const gy25Old = subject("AAAA", "2026-09-01", { purpose: "Ett tidigare syfte för GY25-ämnet." });
const gy25New = subject("AAAA", "2026-10-01", { purpose: "Ett nytt syfte för GY25-ämnet." });

test("en synk utan ändringar före analysen hindrar inte arkivering av föregående synk", () => {
  const env = setup({ gy11: [gy11Old], gy25: [gy25Old] });
  try {
    const api = mockApi([gy11Old], [gy25New]);
    assert.equal(env.sync(api).status, 0);
    assert.equal(env.sync(api).status, 0, "andra synken ska lyckas utan ändringar");
    assert.equal(env.read("scripts/state/fetch-report-latest.json").hadChanges, false);
    assert.equal(env.history().length, 1);

    env.analyze();
    assert.equal(env.archives().length, 1, "rapporten ska arkiveras mot history.entries[0]");
    const archive = env.read(`scripts/state/change-reports/${env.archives()[0]}`);
    assert.equal(archive.entry.id, env.history()[0].id);
    assert.deepEqual(archive.report.gy25.entries.map((entry: { code: string }) => entry.code), ["AAAA"]);
  } finally {
    env.cleanup();
  }
});

test("en analys utan ändringar arkiveras inte", () => {
  const env = setup({ gy11: [gy11Old], gy25: [gy25Old] });
  try {
    assert.equal(env.sync(mockApi([gy11Old], [gy25Old])).status, 0);
    env.analyze();
    assert.equal(env.archives().length, 0);
  } finally {
    env.cleanup();
  }
});

test("ett fel i GY25 skriver inga GY11-filer, och nästa synk får fullständiga kodlistor", () => {
  const env = setup({ gy11: [gy11Old], gy25: [gy25Old] });
  try {
    const failed = env.sync({ ...mockApi([gy11New], [gy25New]), subjects: { GYAA: gy11New } });
    assert.notEqual(failed.status, 0, "synken ska avslutas med fel");
    assert.deepEqual(env.read("src/content/gy11-subjects/GYAA.json"), gy11Old, "GY11 får inte skrivas när GY25 faller");
    assert.equal(env.run("git", ["status", "--porcelain", "--", "src/content/gy11-subjects", "src/content/gy25-subjects"]), "");

    assert.equal(env.sync(mockApi([gy11New], [gy25New])).status, 0);
    const [entry] = env.history();
    assert.deepEqual(entry.versions.gy11.changedCodes, ["GYAA"]);
    assert.deepEqual(entry.versions.gy25.changedCodes, ["AAAA"]);

    env.analyze();
    assert.equal(env.archives().length, 1, "kodlistorna ska stämma med analysen så att rapporten arkiveras");
  } finally {
    env.cleanup();
  }
});
