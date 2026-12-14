/**
 * Jämför två upplagor av sajten, adress för adress: status, Location, canonical, robots, headers och innehåll.
 * Alla adresser i facitets sitemap prövas, med och utan snedstreck, plus särskilda adresser.
 *
 *   pnpm build && pnpm worker                        (i en egen terminal)
 *   pnpm compare-sites                               gy25.se mot http://localhost:8787
 *   pnpm compare-sites --ny https://gy25.se --sparat facit.json
 *
 *   --facit <adress>   upplagan som är rätt (https://gy25.se)
 *   --ny <adress>      upplagan som prövas (http://localhost:8787)
 *   --sparat <fil>     läser facit från filen om den finns, annars hämtas facit och sparas dit
 *   --paus <ms>        paus mellan hämtningar från en sajt på nätet (200)
 *   --max <antal>      bara så många adresser ur sitemap, jämnt spridda
 *
 * En adress i taget hämtas. Avslutar med 1 om något skiljer sig.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

export interface Svar {
  status: number;
  headers: Record<string, string>;
  canonical: string;
  robots: string;
  /** Hash av innehållet, utan det som Cloudflares zon ändrar. */
  innehall: string;
}

/** ETag och Vary jämförs inte: de beror på komprimering och på zonens skydd av e-postadresser. */
const HEADERS = [
  "location",
  "content-type",
  "cache-control",
  "strict-transport-security",
  "x-frame-options",
  "content-security-policy",
  "permissions-policy",
  "referrer-policy",
  "x-content-type-options",
  "access-control-allow-origin",
  "x-robots-tag",
  "link",
  "set-cookie",
];

const SARSKILDA = [
  "/about",
  "/about/",
  "/om?x=1",
  "/om/?x=1",
  "/index.html",
  "/om/index.html",
  "/om.html",
  "/finns-inte",
  "/finns-inte/",
  "/gy25/finns-inte/",
  "/gy25/FYSK/",
  "/404",
  "/404.html",
  "/_astro/finns-inte.js",
  "/_routes.json",
  "/_worker.js/index.js",
  "/_headers",
  "/robots.txt",
  "/sitemap-index.xml",
  "/sitemap-0.xml",
  "/favicon.svg",
  "/og-image.png",
  // Renderas på servern: ämne, kurs mot nivå, versaler, utan snedstreck, frågedel, å/ä/ö och okända.
  "/compare/mat/mate/",
  "/compare/mat/mate",
  "/compare/MAT/MATE/",
  "/compare/mat/mate/?x=1",
  "/compare/mat/mate?x=1",
  "/compare/fysfys01a/fysk1a10x/",
  "/compare/matmat01c/mate1c00x",
  "/compare/anlan%C3%A40/mate1c00x/",
  "/compare/anlan%c3%a40/mate1c00x",
  "/compare/finns/inte/",
  "/compare/finns/inte",
  "/compare/finns-inte/",
];

/**
 * Tar bort det som skiljer utan att betyda något: slumpade id:n från bygget, och det som zonen gy25.se
 * skriver om i HTML (e-postadresser och skriptet som visar dem).
 */
export function rensaHtml(html: string): string {
  return html
    .replace(/\bgradereq-[a-z0-9]+/g, "gradereq-ID")
    .replace(/<script data-cfasync="false" src="\/cdn-cgi\/[^>]*><\/script>/g, "")
    .replace(/href="(?:mailto:|\/cdn-cgi\/l\/email-protection)[^"]*"/g, 'href="E-POST"')
    .replace(/<span class="__cf_email__"[^>]*>.*?<\/span>/g, "E-POST")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "E-POST");
}

export function tolka(status: number, headers: Headers, kropp: Buffer, bas: string): Svar {
  const omdirigerar = status >= 300 && status < 400;
  const valda: Record<string, string> = {};
  for (const namn of HEADERS) {
    // De här två beskriver innehållet, och en omdirigering har inget.
    if (omdirigerar && (namn === "content-type" || namn === "x-content-type-options")) continue;
    const varde = headers.get(namn);
    if (varde === null) continue;
    // Samma mål ska räknas lika, om det står som sökväg eller som hel adress.
    valda[namn] = namn === "location" && varde.startsWith(`${bas}/`) ? varde.slice(bas.length) : varde.replace(/;\s*charset=/i, "; charset=").replace(/utf-8/i, "utf-8");
  }
  const arHtml = (headers.get("content-type") ?? "").includes("text/html");
  const text = arHtml ? rensaHtml(kropp.toString("utf8")) : "";
  return {
    status,
    headers: valda,
    canonical: text.match(/<link rel="canonical" href="([^"]*)"/)?.[1] ?? "",
    robots: text.match(/<meta name="robots" content="([^"]*)"/)?.[1] ?? "",
    innehall: omdirigerar ? "" : createHash("sha256").update(arHtml ? text : kropp).digest("hex").slice(0, 16),
  };
}

export function skillnader(facit: Svar, ny: Svar): string[] {
  const ut: string[] = [];
  const jamfor = (namn: string, a: string | number = "(saknas)", b: string | number = "(saknas)") => {
    if (a !== b) ut.push(`${namn}: ${a} -> ${b}`);
  };
  jamfor("status", facit.status, ny.status);
  for (const namn of HEADERS) jamfor(namn, facit.headers[namn], ny.headers[namn]);
  jamfor("canonical", facit.canonical, ny.canonical);
  jamfor("robots", facit.robots, ny.robots);
  jamfor("innehåll", facit.innehall, ny.innehall);
  return ut;
}

const vanta = (ms: number) => new Promise((klar) => setTimeout(klar, ms));

async function hamta(bas: string, sokvag: string, paus: number): Promise<Svar> {
  if (!/^http:\/\/(localhost|127\.)/.test(bas)) await vanta(paus);
  for (let forsok = 1; ; forsok++) {
    try {
      const svar = await fetch(bas + sokvag, { redirect: "manual", headers: { "user-agent": "gy25-jamforelse/1.0", accept: "text/html,*/*" } });
      const kropp = Buffer.from(await svar.arrayBuffer());
      if ((svar.status === 429 || svar.status >= 500) && forsok < 3) throw new Error(`status ${svar.status}`);
      return tolka(svar.status, svar.headers, kropp, bas);
    } catch (fel) {
      if (forsok >= 3) throw new Error(`${bas}${sokvag}: ${fel}`);
      await vanta(5000 * forsok);
    }
  }
}

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== "--"),
    options: {
      facit: { type: "string", default: "https://gy25.se" },
      ny: { type: "string", default: "http://localhost:8787" },
      sparat: { type: "string" },
      paus: { type: "string", default: "200" },
      max: { type: "string" },
    },
  });
  const bas = { facit: values.facit.replace(/\/$/, ""), ny: values.ny.replace(/\/$/, "") };
  const paus = Number(values.paus);

  let facit: Record<string, Svar> = {};
  const harSparat = Boolean(values.sparat && existsSync(values.sparat));
  let adresser: string[];
  if (harSparat) {
    facit = JSON.parse(readFileSync(values.sparat!, "utf8"));
    adresser = Object.keys(facit);
  } else {
    const karta = await (await fetch(`${bas.facit}/sitemap-0.xml`)).text();
    let sidor = [...karta.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
    if (!sidor.length) throw new Error("Sitemapen är tom");
    if (values.max) {
      const steg = Math.max(1, sidor.length / Number(values.max));
      sidor = sidor.filter((_, i) => Math.floor(i / steg) !== Math.floor((i - 1) / steg));
    }
    adresser = [...new Set([...sidor, ...sidor.filter((s) => s !== "/").map((s) => s.replace(/\/$/, "")), ...SARSKILDA])];
  }

  const statusar: Record<string, number> = {};
  let olika = 0;
  for (const [i, sokvag] of adresser.entries()) {
    if (!harSparat) facit[sokvag] = await hamta(bas.facit, sokvag, paus);
    const skiljer = skillnader(facit[sokvag], await hamta(bas.ny, sokvag, paus));
    statusar[facit[sokvag].status] = (statusar[facit[sokvag].status] ?? 0) + 1;
    if (skiljer.length) {
      olika++;
      console.log(`${sokvag}\n  ${skiljer.join("\n  ")}`);
    }
    if ((i + 1) % 500 === 0) console.error(`${i + 1} av ${adresser.length}`);
  }
  if (values.sparat && !harSparat) writeFileSync(values.sparat, JSON.stringify(facit));

  console.log(`\n${adresser.length} adresser jämförda (${bas.facit} mot ${bas.ny}). ${olika} skiljer sig.`);
  console.log(`Status i facit: ${Object.entries(statusar).map(([s, n]) => `${s}: ${n}`).join(", ")}`);
  process.exitCode = olika ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
