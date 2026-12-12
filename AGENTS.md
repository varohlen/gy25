# AGENTS.md: Projektinstruktioner för gy25.se

gy25.se är en statisk webbplats som gör Skolverkets läroplansdata lättare att läsa,
med GY25-ämnen och nivåer, GY11-kurser och jämförelser mellan systemen.
Produktionsdomänen är https://gy25.se. Bygget använder Cloudflare-adapter och
publiceras som Cloudflare Pages-projektet `gy25` (Git-integration, inget deploy-skript).
`wrangler.jsonc` är källan för projektets inställningar och bindningar, inte kontrollpanelen.

## Arbetsplats

Den aktiva arbetskopian finns på **server1** i
`/home/varohlen/utveckling/gy25.se`. Gör allt nytt arbete där via T3 Connect
eller, från laptopen, `ssh server1-ts`. Laptopens klon är avvecklad.

## Verktyg

Använd pnpm enligt `packageManager` i `package.json` och `pnpm-lock.yaml`. Node.js måste vara
`^22.22.2 || >=24.15.0` (krav från pnpm 12). `.node-version` anger Node 24.
Kör kommandona från repots rot eftersom dataskripten använder `process.cwd()`.

```bash
pnpm install --frozen-lockfile                       # Installera från låsfilen
pnpm dev                                         # Lokal utveckling
pnpm build                                       # Statiskt bygge till dist/
pnpm preview                                     # Förhandsvisa bygget
pnpm check                                       # Typkontroll (astro check)
pnpm test                                        # Enhetstester i scripts/tests/
pnpm check-updates                               # Kolla om Skolverket ändrat något (skriver inget)
pnpm fetch-data                                  # Synka Skolverkets data
pnpm analyze-changes                             # Skriv ändringsrapport
pnpm subject-list -- --version gy25 --level high  # Lista stor påverkan
pnpm subject-diff -- --version gy25 --code FYSK   # Skriv ämnesdiff
```

Kör `pnpm build` och `pnpm test` före PR. Byggkommandot kör inte `astro check`;
kör `pnpm check` separat. Det finns inget lint-skript.

## Stack

- Astro 5 med `output: 'static'`, `@astrojs/cloudflare` och automatisk sitemap.
- TypeScript med `astro/tsconfigs/strict`; aliaset `@/*` pekar på `src/*`.
- Tailwind CSS 3. Rubriker använder Lexend och brödtext Inter.
- Läroplansdata lagras som JSON i Astro content collections med Zod-scheman.

## Struktur

```text
src/
├── pages/{gy25,gy11,compare}/    Ämnen, nivåer/kurser och jämförelser
├── pages/andringar/             Innehålls- och webbplatschangelog
├── components/                 Ämnes-/kursvyer och jämförelsekomponenter
├── layouts/                    Gemensamma och versionsspecifika layouter
├── content/config.ts           Scheman för collections
├── content/{gy25-subjects,gy11-subjects}/  Hämtad läroplansdata
├── content/metadata/            API-version och status
├── content/site-changelog/      Webbplatsens changelog-poster i JSON
└── utils/changelog.ts           Läser rapporter/historik vid byggtid
scripts/
├── check-skolverket-updates.ts  Läsande kontroll av ändringar (för påminnelsen)
├── fetch-skolverket-data.ts     Synk från Syllabus API v1
├── analyze-curriculum-changes.ts  Analys mot git HEAD
└── state/                      Versionshanterade rapporter och historik
docs/                           Planer för API v2 och AI-interoperabilitet
```

## Arbetsflöde och konventioner

- Bevara URL-strukturen. Ämnes- och kurskoder blir gemener i genererade URL:er.
- GY25-nivåer använder fortfarande fältet `courses` och parametern `[courseCode]`.
- Uppdatera läroplansdata via `fetch-data`; synken hämtar nya ämnen och ämnen med
  ändrat `modifiedDate`, och tar bort lokala ämnesfiler som saknas i API-listan.
- Kör `analyze-changes` efter datasynk och före commit. Rapporten jämför
  arbetskatalogen med `HEAD` och skriver till `scripts/state/`.
- Detaljrapporter per innehållsuppdatering sparas i `scripts/state/change-reports/`
  och ska följa med i commit. Bevara befintliga arkivfiler; webbplatsens historik
  använder dem för att visa äldre ändringar även efter nästa datasynk.
- Vid manuella datauppdateringar: visa ändringarna och invänta användarens
  godkännande före commit och push. När uppdateringen är godkänd ska den även
  mergas till `main`, som publiceras på https://gy25.se via Cloudflare Pages.
  Kontrollera produktionsbygget och att uppdateringen syns på gy25.se;
  en branch-preview räcker inte som slutförd publicering.
- Webbplatsändringar dokumenteras i `src/content/site-changelog/` enligt schemat
  i `src/content/config.ts`. API-historik kommer från datasynkens tillståndsfiler.
- Det finns ingen automatisk datasynk. En schemalagd T3-uppgift på server1 kör
  `pnpm check-updates` och frågar användaren om en uppdatering ska köras när
  Skolverket har ändrat något. Synken körs sedan manuellt enligt punkterna ovan.

## Besöksstatistik

gy25.se är inkopplad i Viktors besöksstatistik (repot `besok`, sajt-id `gy25`). Designen står i `besok/DESIGN.md`.

- **Inget om besökaren.** Ingen IP-adress, hel user agent, hash, id eller kaka. Inget skript i webbläsaren.
  Om-sidan säger vad som räknas.
- Workern räknar varje HTML-sida (status 200) när svaret lämnar den och skriver en rad till Analytics Engine
  (`src/worker/raknare.ts`, ingång i `src/worker/index.ts` via `workerEntryPoint`).
- Därför går alla sidor, också de förrenderade, genom `_worker.js` (`public/_routes.json`). Byggfiler och bilder
  går direkt till filerna. Svar från workern får inte `_headers` eller `_redirects`: säkerhetsheaders sätts i
  workern (`src/utils/security-headers.ts`), och adresser i `public/_redirects` måste stå i `exclude`. Ett test vaktar båda.
- Bindningen `BESOK` finns bara i `env.production` i `wrangler.jsonc`. Lokalt och i förhandsvisningar räknas inget.
- Inga händelser och ingen signal från sidan: sajten har ingen service worker och inga sidbyten i webbläsaren.
- `src/worker/besok.ts` är en kopia från `besok/modul/besok.ts`. Ändra den där och kopiera med `pnpm kopiera`.

## Gotchas

- `subject-list` läser befintlig rapport om den finns; standardfilter är
  `--version gy25 --level medium`. Kör analysen igen för att få aktuell rapport.
- `SKOLVERKET_GY25_DATE` styr datumurval för GY25 vid hämtning. Utan variabeln
  används `timespan=LATEST`. API v2 i `docs/` är en plan, inte nuvarande datakälla.
- `scripts/state/` används även av webbplatsen vid byggtid, inte bara av CLI-verktyg.

## Linear

Ärenden för detta repo ligger i Linear-teamet VIK, projektet "gy25.se". Använd befintliga etiketter (t.ex. Innehåll, Bug, Feature, Improvement, Interaktivitet, Bedömning, Bilder/R2, Källor, Beslut, Plattform). Skapa inte nya projekt eller etiketter utan att fråga.
