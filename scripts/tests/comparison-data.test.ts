import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import ts from "typescript";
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

/** Det en fil läser in när Workern startar. Typer och grenen för `pnpm dev` räknas inte, de följer inte med i bygget. */
function importsOf(file: string): string[] {
  const text = readFileSync(file, "utf8");
  // I en Astro-fil körs koden mellan strecken i Workern. Skript längre ner körs i webbläsaren.
  const code = file.endsWith(".astro") ? (text.match(/^\s*---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "") : text;
  const names: string[] = [];
  const add = (node?: ts.Node) => {
    if (node && ts.isStringLiteralLike(node)) names.push(node.text);
    else if (node && ts.isArrayLiteralExpression(node)) node.elements.forEach(add);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isIfStatement(node) && node.expression.getText() === "import.meta.env.DEV") {
      if (node.elseStatement) visit(node.elseStatement);
      return;
    }
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) add(node.moduleSpecifier);
    if (ts.isExportDeclaration(node) && !node.isTypeOnly) add(node.moduleSpecifier);
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText() === "import.meta.glob")) {
      add(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
  return names;
}

/** Filen som en import pekar på, eller null om det är ett paket. */
function resolveImport(from: string, name: string): string | null {
  const relative = name.startsWith(".");
  const alias = name.startsWith("@/");
  const target = relative ? path.resolve(path.dirname(from), name) : path.resolve(alias ? name.replace("@", "src") : name);
  const found = [target, ...["ts", "js", "mjs"].map((ext) => `${target}.${ext}`), path.join(target, "index.ts")]
    .find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  assert.ok(found || !(relative || alias), `Hittar inte ${name} från ${from}`);
  return found ?? null;
}

test("sidor som renderas i Workern läser inte in alla ämnen, inte heller via en komponent", () => {
  const rendered = readdirSync("src/pages", { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(astro|ts)$/.test(file))
    .map((file) => path.resolve("src/pages", file))
    .filter((file) => /prerender\s*=\s*false/.test(readFileSync(file, "utf8")));
  assert.ok(rendered.length > 0);

  // Vägen dit skrivs ut i felet, så att det syns vilken import som ska bort.
  const queue = [...rendered, path.resolve("src/middleware.ts"), path.resolve("worker/index.ts")].map((file) => [file]);
  const seen = new Set<string>();
  while (queue.length > 0) {
    const chain = queue.pop()!;
    const file = chain.at(-1)!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const name of importsOf(file)) {
      const route = [...chain.map((step) => path.relative("", step)), name].join(" → ");
      // Ämnena kommer från astro:content eller direkt från filerna i src/content/.
      assert.doesNotMatch(name, /^astro:content$|(^|\/)content\//, route);
      if (name.includes("*")) continue;
      const found = resolveImport(file, name.replace(/\?.*$/, ""));
      if (found && !name.includes("?") && /\.(astro|ts|js|mjs)$/.test(found)) queue.push([...chain, found]);
    }
  }
  assert.ok(seen.has(path.resolve("src/utils/load-comparison-item.ts")), "importerna ska följas");
});
