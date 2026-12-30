import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getViteConfig } from "astro/config";
import { hashTargetId } from "../../src/scripts/open-hash-target";
import { selectionDetails } from "../../src/scripts/selection-details";
import { buildDescription } from "../../src/utils/seo";

test("metabeskrivningen behåller å, ä och ö som är skrivna som entiteter", () => {
  assert.equal(
    buildDescription("VVS:", "<p>&Auml;mnet &auml;r p&aring; v&auml;g. &Aring;r och &Ouml;ar &ndash; milj&ouml;.</p>"),
    "VVS: Ämnet är på väg. År och Öar – miljö.",
  );
});

test("valpanelen i jämförelsen böjer kurs och nivå efter antal", () => {
  assert.equal(selectionDetails("gy11", { count: "1" }), "1 kurs");
  assert.equal(selectionDetails("gy11", { count: "3" }), "3 kurser");
  assert.equal(selectionDetails("gy25", { count: "1" }), "1 nivå");
  assert.equal(selectionDetails("gy25", { points: "100" }), "100p");
});

test("ett ankare med trasig procentkodning ignoreras", () => {
  assert.equal(hashTargetId("#betyg-e"), "betyg-e");
  assert.equal(hashTargetId("#%C3%A4mne"), "ämne");
  assert.equal(hashTargetId(""), "");
  assert.equal(hashTargetId("#100%"), "");
});

// Komponenterna renderas med Astro, utan att bygga sajten.
let render: (component: string, props: object) => Promise<string>;
let stop: () => Promise<void>;

before(async () => {
  // Vite är Astros beroende, inte sajtens.
  const vite = await import(pathToFileURL(createRequire(import.meta.resolve("astro/config")).resolve("vite")).href);
  const inline: object = { configFile: false, logLevel: "error" };
  const config = await getViteConfig({}, inline)({ mode: "test", command: "serve" });
  const server = await vite.createServer({
    ...config,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    // Utan Astros utvecklingsserver, som annars startar i onödan.
    plugins: (config.plugins ?? []).flat(9).filter((plugin) => plugin && (plugin as { name: string }).name !== "astro:server"),
  });
  stop = () => server.close();
  const { experimental_AstroContainer } = await server.ssrLoadModule("astro/container");
  const container = await experimental_AstroContainer.create();
  render = async (component, props) =>
    container.renderToString((await server.ssrLoadModule(`/src/components/${component}.astro`)).default, { props });
});
after(() => stop?.());

const level = (n: number) => ({ code: `TEST${n}000X`, name: `Nivå ${n}`, points: "100", centralContent: { text: "<p>Innehåll</p>" } });
const subject = (courses: object[]) => ({
  data: {
    code: "TEST",
    name: "Test",
    purpose: "<p>Syfte</p><h3>Nivåer i ämnet test</h3><ul><li>Nivå 1, 100 poäng.</li></ul>",
    knowledgeRequirements: [{ gradeStep: "E", text: "<p>Kriterium</p>" }],
    courses,
  },
});

test("nivåsidan lovar inte fler nivåer när ämnet bara har en", async () => {
  const page = await render("gy25course", { course: level(1), subject: subject([level(1)]) });
  assert.doesNotMatch(page, /Fler nivåer/);
  assert.match(page, /Nivåer i ämnet/);
  // Nivåns kod visas bara här, så listan ska finnas även med en enda nivå.
  assert.match(page, />TEST1000X</);
});

test("punkterna i nivåöversikten ligger direkt i listan", async () => {
  assert.match(await render("gy25subject", { subject: subject([level(1)]) }), /<ul><li>Nivå 1, 100 poäng\.<\/li><\/ul>/);
});

test("blått används bara för GY11 och grönt bara för GY25", () => {
  const src = fileURLToPath(new URL("../../src/", import.meta.url));
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => /\.(astro|ts)$/.test(file));
  const blue = /-(blue|sky|indigo|cyan)-\d/;
  const green = /-(emerald|green|teal|lime)-\d/;
  // Sidor och delar som visar båda läroplanerna. Resten är GY11, GY25 eller neutrala.
  const both = ["utils/version-colors.ts", "layouts/Layout.astro", "layouts/CompareLayout.astro", "components/WhichCurriculum.astro", "pages/index.astro", "pages/compare/"];
  for (const file of files.filter((name) => !both.some((part) => name.startsWith(part)))) {
    const text = readFileSync(path.join(src, file), "utf8");
    if (!/gy11/i.test(file)) assert.doesNotMatch(text, blue, `${file} är inte GY11 men har blå färg`);
    // Ändringsloggen för innehåll visar bara GY25.
    if (!/gy25/i.test(file) && file !== "pages/andringar/innehall.astro") assert.doesNotMatch(text, green, `${file} är inte GY25 men har grön färg`);
  }
});
