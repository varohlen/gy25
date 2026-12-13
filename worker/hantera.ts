/**
 * Hanterar sidorna på gy25.se:
 *
 * - `/compare/*` renderas av Astro. Allt annat är förbyggda filer i dist/.
 * - Svaren från filerna rättas så att de blir som på Cloudflare Pages: 308 i stället för 307, och 404 cachas inte.
 * - Sidvisningar räknas i besöksstatistiken. Ingen IP-adress, inget id och inga kakor sparas.
 *
 * Bilder, robots.txt, sitemap och /about når inte hit, se `run_worker_first` i wrangler.jsonc.
 * Modulen besok.ts är en kopia från repot besok: ändra den där, inte här.
 */
import { raknaSida, type Dataset } from './besok.ts';

/** Namnet i datasetet. Samma som i panelens lista över sajter. */
export const SAJT = 'gy25';

/** Bara den riktiga domänen räknas, inte workers.dev, förhandsvisningar eller localhost. */
const DOMAN = 'gy25.se';

/** Förbyggda sidor under /compare/. Nya sidor fungerar utan att stå här: Astro hämtar då filen själv. */
const FORBYGGDA = new Set(['/compare/', '/compare/courses', '/compare/courses/']);

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  BESOK?: Dataset;
}

export async function hantera(request: Request, env: Env, astro: () => Promise<Response>): Promise<Response> {
  const { hostname, pathname } = new URL(request.url);
  const renderas = pathname.startsWith('/compare/') && !FORBYGGDA.has(pathname);
  const svar = renderas ? await astro() : somPages(await env.ASSETS.fetch(request));
  if (hostname === DOMAN) raknaSida(env.BESOK, request, svar, SAJT);
  return svar;
}

/** Workers svarar 307 på en adress utan snedstreck. Pages svarade 308, som är permanent och bättre för sökmotorer. */
function somPages(svar: Response): Response {
  if (svar.status === 307) return new Response(null, { status: 308, headers: svar.headers });
  if (svar.status === 404) {
    const ny = new Response(svar.body, svar);
    ny.headers.set('Cache-Control', 'no-store');
    return ny;
  }
  return svar;
}
