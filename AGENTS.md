# AGENTS.md: Projektinstruktioner för gy25.se

gy25.se är en statisk webbplats som gör Skolverkets läroplansdata lättare att läsa,
med GY25-ämnen och nivåer, GY11-kurser och jämförelser mellan systemen.
Produktionsdomänen är https://gy25.se. Sajten körs som en Cloudflare Worker,
se "Publicering".

## Arbetsplats

Den aktiva arbetskopian finns på **server1** i
`/home/varohlen/utveckling/gy25.se`. Gör allt nytt arbete där via T3 Connect
eller, från laptopen, `ssh server1-ts`. Laptopens klon är avvecklad.

## Verktyg

Använd pnpm enligt `packageManager` i `package.json` och `pnpm-lock.yaml`. Node.js måste vara
`^22.23.4 || >=24.15.0` (krav från Astro 7 och pnpm 12). `.node-version` anger Node 24.
Kör kommandona från repots rot eftersom dataskripten använder `process.cwd()`.

```bash
pnpm install --frozen-lockfile                       # Installera från låsfilen
pnpm dev                                         # Lokal utveckling
pnpm build                                       # Bygge: filer till dist/client/, Workern till dist/server/
pnpm preview                                     # Förhandsvisa bygget
pnpm worker                                      # Kör Workern lokalt (bygg först), http://localhost:8787
pnpm compare-sites                               # Jämför gy25.se med den lokala Workern, adress för adress
pnpm check                                       # Typkontroll (astro check)
pnpm test                                        # Enhetstester i scripts/tests/
pnpm check-updates                               # Kolla om Skolverket ändrat något (skriver inget)
pnpm fetch-data                                  # Synka Skolverkets data
pnpm analyze-changes                             # Skriv ändringsrapport
pnpm subject-list -- --version gy25 --level high  # Lista stor påverkan
pnpm subject-diff -- --version gy25 --code FYSK   # Skriv ämnesdiff
```

Kör `pnpm build` och `pnpm test` före PR. Byggkommandot kör inte `astro check`;
kör `pnpm check` separat. GitHub Actions kör alla tre på varje PR och på `main`
(`.github/workflows/ci.yml`). Det finns inget lint-skript.

## Stack

- Astro 7 med `output: 'static'`, `@astrojs/cloudflare` och automatisk sitemap.
- TypeScript med `astro/tsconfigs/strict`; aliaset `@/*` pekar på `src/*`.
- Tailwind CSS 3 via `postcss.config.mjs` och `src/styles/tailwind.css`. Rubriker använder Lexend och brödtext Inter.
- Läroplansdata lagras som JSON i Astro content collections med Zod-scheman.

## Struktur

```text
src/
├── pages/{gy25,gy11,compare}/    Ämnen, nivåer/kurser och jämförelser
├── pages/andringar/             Innehålls- och webbplatschangelog
├── pages/compare-data/          Underlag för jämförelserna, en JSON-fil per kod
├── components/                 Ämnes-/kursvyer och jämförelsekomponenter
├── layouts/                    Sidramar: hela sajten, listsidorna och jämförelseväljaren
├── content.config.ts           Scheman för collections
├── content/{gy25-subjects,gy11-subjects}/  Hämtad läroplansdata
├── content/metadata/            API-version och status
├── content/site-changelog/      Webbplatsens changelog-poster i JSON
└── utils/changelog.ts           Läser rapporter/historik vid byggtid
scripts/
├── check-skolverket-updates.ts  Läsande kontroll av ändringar (för påminnelsen)
├── fetch-skolverket-data.ts     Synk från Syllabus API v1
├── lib/skolverket-api.ts        Hämtning, validering och jämförelse som de två ovan delar
├── analyze-curriculum-changes.ts  Analys mot git HEAD
├── compare-sites.ts             Jämför två upplagor av sajten, adress för adress
└── state/                      Versionshanterade rapporter och historik
worker/
├── index.ts                     Workerns ingång, kopplar ihop Astros server och hantera.ts
├── hantera.ts                   Filer eller Astro, 308 och 404 som på Pages, räkning
└── besok.ts                     Kopia från repot besok. Ändra den inte här.
wrangler.jsonc                   Workerns inställningar
docs/                           Planer för API v2 och AI-interoperabilitet
```

## Arbetsflöde och konventioner

- Bevara URL-strukturen. Ämnes- och kurskoder blir gemener i genererade URL:er.
- GY25-nivåer använder fortfarande fältet `courses` och parametern `[courseCode]`.
- Uppdatera läroplansdata via `fetch-data`; synken hämtar nya ämnen och ämnen med
  ändrat `modifiedDate`, och tar bort lokala GY25-filer som saknas i API-listan.
- GY11-ämnen tas aldrig bort av synken, inte ens med `--allow-removals`. De löper ut i juni 2030 och ligger sedan
  kvar som historik (beslut i VIK-173).
- Synken stannar utan att spara något om syfte, centralt innehåll, betygskriterier eller en nivå försvinner eller
  krymper till under hälften. Det har varit fel i API:t båda gångerna det hänt (ATVO, NATV). Visa användaren vad som
  saknas. Kör om med `pnpm fetch-data --skip=NATV` för att behålla den lokala versionen och synka resten, eller med
  `--allow-content-loss=NATV` om användaren bekräftar att ändringen är riktig.
- Kör `analyze-changes` efter datasynk och före commit. Rapporten jämför
  arbetskatalogen med `HEAD` och skriver till `scripts/state/`.
- Detaljrapporter per innehållsuppdatering sparas i `scripts/state/change-reports/`
  och ska följa med i commit. Bevara befintliga arkivfiler; webbplatsens historik
  använder dem för att visa äldre ändringar även efter nästa datasynk.
- Vid manuella datauppdateringar: visa ändringarna och invänta användarens
  godkännande före commit och push. När uppdateringen är godkänd ska den även
  mergas till `main`, som publiceras på https://gy25.se via Cloudflare.
  Kontrollera produktionsbygget och att uppdateringen syns på gy25.se;
  en branch-preview räcker inte som slutförd publicering.
- Korten i de långa listorna har klassen `list-card` eller `list-row` (`src/styles/tailwind.css`), så att webbläsaren hoppar
  över dem utanför skärmen. Mät om höjden där om korten ändras, annars hamnar tillbakaknappen fel.
- Färger: blått betyder GY11 och grönt betyder GY25 (`src/utils/version-colors.ts`). Allt annat är grått, även länkar och
  knappar på sidor som gäller båda. Skriv alltid ut GY11 eller GY25 också, så att skillnaden inte bara syns genom färgen.
  Ämneskategorier visas som text. Ett test vaktar färgerna.
- Webbplatsändringar dokumenteras i `src/content/site-changelog/` enligt schemat
  i `src/content.config.ts`. API-historik kommer från datasynkens tillståndsfiler.
- Det finns ingen automatisk datasynk. En schemalagd T3-uppgift på server1 kör
  `pnpm check-updates` och frågar användaren om en uppdatering ska köras när
  Skolverket har ändrat något. Synken körs sedan manuellt enligt punkterna ovan.

## Publicering

- Sedan 2026-12-14 ligger gy25.se på Workern `gy25`. En push till `main` bygger och driftsätter den (Workers Builds).
- Backa en trasig version: `wrangler rollback`, eller välj en tidigare version under Workern `gy25` i Cloudflare.
- Pages-projektet `gy25` (gy25.pages.dev) används inte. De automatiska byggena är avstängda sedan 2026-12-24, eftersom
  Pages inte klarar Astro 7: alla vanliga adresser ger 404. Den sista fungerande versionen är byggd från den sista
  commiten på `main` före Astro 7.
- `wrangler.jsonc` är källan för Workerns inställningar. Lägg inte in `pages_build_output_dir`, för då läser Pages filen.
- Workern skickar http till https. Pages gjorde det själv.
- `/compare/*` renderas av Astro i Workern. Allt annat är filer i `dist/client/`.
- Jämförelsesidan hämtar bara de två ämnen, eller den kurs och nivå, som jämförs, från `/compare-data/<version>/<kod>.json`.
  Använd inte `getCollection` på en sida med `prerender = false`: då följer alla ämnen (16 MB) med i Workern och läses in
  vid första visningen. Bygget stoppas om Workern blir större än 2 MB, se `astro.config.mjs`. Filerna är interna och
  länkas inte från sajten.
- `pnpm build` bygger in `worker/` och `wrangler.jsonc` i `dist/server/`. Wrangler läser den byggda versionen, så bygg om efter
  ändringar i dem.
- `@astrojs/cloudflare` ligger kvar på version 14. Version 15 ersätter `wrangler.jsonc` och Wrangler med `cloudflare.config.ts` och `cf`.
- Headers för filer står i `public/_headers`, för renderade sidor i `src/middleware.ts`.
  De fyra säkerhetshuvudena ska stå i båda, och ett test vaktar det. Övriga tre gäller bara filer, som på Pages.
- Adresser i `public/_redirects` ska också stå som undantag i `run_worker_first`. Ett test vaktar det.
- Workers svarar 307 på en adress utan snedstreck. `worker/hantera.ts` gör den till 308. Behåll det.
- Kör `pnpm compare-sites` före ändringar i `wrangler.jsonc`, `worker/` eller `public/_headers` går ut.
  Hela körningen hämtar över 6 000 adresser från produktionen. Använd `--max 50` för ett stickprov och `--sparat`
  för att slippa hämta om.

## Besöksstatistik

Sajten är inkopplad i Viktors besöksstatistik (repot `besok`, sajt-id `gy25`). Designen står i `besok/DESIGN.md`.

- Workern räknar HTML-sidor med status 200. Ingen IP-adress, inget id, inga kakor och inget skript i webbläsaren.
- Bara domänen gy25.se räknas, inte workers.dev, förhandsvisningar eller localhost.
- Ingen signal från sidan behövs: sajten har ingen service worker och inga sidbyten i webbläsaren.
- `worker/besok.ts` är en kopia. Ändra i repot `besok` och kör `pnpm kopiera` där.

## Gotchas

- `subject-list` läser befintlig rapport om den finns; standardfilter är
  `--version gy25 --level medium`. Kör analysen igen för att få aktuell rapport.
- `SKOLVERKET_GY25_DATE` styr datumurval för GY25 vid hämtning. Utan variabeln
  används `timespan=LATEST`. API v2 i `docs/` är en plan, inte nuvarande datakälla.
- `scripts/state/` används även av webbplatsen vid byggtid, inte bara av CLI-verktyg.

## Linear

Ärenden för detta repo ligger i Linear-teamet VIK, projektet "gy25.se". Använd befintliga etiketter (t.ex. Innehåll, Bug, Feature, Improvement, Interaktivitet, Bedömning, Bilder/R2, Källor, Beslut, Plattform). Skapa inte nya projekt eller etiketter utan att fråga.
