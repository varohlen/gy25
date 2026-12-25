import assert from "node:assert/strict";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { createSandbox, mockApi, root, subject, tsx, type Subject } from "./sync-sandbox";

test("syncs retain complete, immutable reports through no-change and subsequent updates", () => {
  const before = subject("AAAA", "2026-09-01", { name: "Äldre namn", purpose: "Tidigare syfte för undervisningen." });
  const removed = subject("CCCC", "2026-09-01", { name: "Ett borttaget ämne", purpose: "Ett tidigare ämnessyfte." });
  const gy11 = subject("GYAA", "2026-09-01", { name: "Ett GY11-ämne", purpose: "Ett oförändrat GY11-syfte." });
  const env = createSandbox({ gy11: [gy11], gy25: [before, removed] });
  const { cwd, read, analyze } = env;
  const sync = (gy25: Subject[]) => {
    const { status, stderr } = env.sync(mockApi([gy11], gy25));
    assert.equal(status, 0, stderr);
  };
  const archives = () => readdirSync(path.join(cwd, "scripts/state/change-reports"));
  const loadLatest = () => JSON.parse(env.run(process.execPath, ["--import", tsx, "--input-type=module", "-e",
    `import {loadChangeImpactReport} from ${JSON.stringify(pathToFileURL(path.join(root, "src/utils/changelog.ts")).href)}; console.log(JSON.stringify(loadChangeImpactReport()));`]));

  try {
    env.commit("Baseline");

    const changed = subject("AAAA", "2026-10-01", { name: "Namn vid första uppdateringen", purpose: "Ett nytt syfte för undervisningen." });
    const added = subject("BBBB", "2026-10-01", { name: "Nytt ämne", purpose: "Syftet för ett nytt ämne." });
    sync([changed, added]);
    analyze();
    assert.equal(archives().length, 1);
    const firstFile = path.join(cwd, "scripts/state/change-reports", archives()[0]);
    const firstBytes = readFileSync(firstFile, "utf8");
    const first = JSON.parse(firstBytes);
    assert.deepEqual(first.report.gy25.entries.map((entry: { code: string }) => entry.code), ["AAAA", "BBBB", "CCCC"]);
    assert.equal(first.report.gy25.entries[0].name, changed.name);
    assert.ok(first.report.gy25.entries[0].details.purpose.some((line: string) => line.includes("Ett nytt syfte")));
    assert.deepEqual(first.report.gy25.entries[1].summary.addedCourses, ["BBBB1000X"]);
    assert.equal(first.report.gy25.entries[2].name, removed.name);
    assert.deepEqual(first.report.gy25.entries[2].summary.removedCourses, ["CCCC1000X"]);

    // Protect installations where the last report has not been archived yet.
    rmSync(firstFile);
    sync([changed, added]);
    assert.equal(readFileSync(firstFile, "utf8"), firstBytes, "the previous report must be saved before fetch metadata is replaced");

    analyze();
    assert.equal(readFileSync(firstFile, "utf8"), firstBytes, "reanalysis must not overwrite an existing archive");
    env.commit("First update");

    sync([changed, added]);
    assert.equal(read("scripts/state/fetch-report-latest.json").hadChanges, false);
    assert.equal(read("scripts/state/content-changelog-history.json").entries.length, 1, "no-change syncs must not create empty history entries");
    analyze();
    assert.equal(read("scripts/state/change-impact-report.json").gy25.entries.length, 0);
    assert.equal(loadLatest().gy25.entries.length, 3, "the website must keep the last content update after an empty analysis");
    assert.equal(readFileSync(firstFile, "utf8"), firstBytes);

    const next = subject("AAAA", "2026-10-02", { name: "Senare namn", purpose: "Undervisningen har fått ännu ett nytt syfte." });
    sync([next, added]);
    analyze();
    assert.equal(archives().length, 2);
    assert.equal(read("scripts/state/content-changelog-history.json").entries.length, 2);
    assert.equal(loadLatest().gy25.entries[0].name, next.name);
    assert.equal(readFileSync(firstFile, "utf8"), firstBytes, "later syncs must retain the original names, metadata and details");
  } finally {
    env.cleanup();
  }
});
