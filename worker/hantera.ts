/**
 * Hanterar sidorna på gy25.se:
 *
 * - http skickas vidare till https.
 * - `/compare/*` renderas av Astro. Allt annat är förbyggda filer i dist/client/.
 * - Svaren från filerna rättas så att de blir som på Cloudflare Pages: 308, charset och cachning.
 * - Sidvisningar räknas i besöksstatistiken. Ingen IP-adress, inget id och inga kakor sparas.
 *
 * Adresserna i public/_redirects når inte hit, se `runWorkerFirst` i cloudflare.config.ts.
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
  const url = new URL(request.url);
  const { hostname, pathname } = url;
  // Pages skickade själv http till https. Workers gör det inte.
  if (hostname === DOMAN && url.protocol === 'http:') {
    url.protocol = 'https:';
    return new Response(null, { status: 301, headers: { Location: url.href } });
  }
  const renderas = pathname.startsWith('/compare/') && !FORBYGGDA.has(pathname);
  const svar = renderas ? await astro() : somPages(await env.ASSETS.fetch(request));
  if (hostname === DOMAN) raknaSida(env.BESOK, request, svar, SAJT);
  return svar;
}

/**
 * Rättar svaret från filerna så att det blir som på Pages:
 *
 * - 308 i stället för 307 på en adress utan snedstreck. 308 är permanent och bättre för sökmotorer.
 * - En 404 cachas inte.
 * - Textfiler har `charset=utf-8`. Workers utelämnar den i produktion, fast `pnpm worker` har med den.
 */
function somPages(svar: Response): Response {
  if (svar.status === 307) return new Response(null, { status: 308, headers: svar.headers });
  const typ = svar.headers.get('Content-Type') ?? '';
  const utanCharset = /^text\/(html|css|javascript|plain)$/i.test(typ.trim());
  if (svar.status !== 404 && !utanCharset) return svar;
  const ny = new Response(svar.body, svar);
  if (utanCharset) ny.headers.set('Content-Type', `${typ.trim()}; charset=utf-8`);
  if (svar.status === 404) ny.headers.set('Cache-Control', 'no-store');
  return ny;
}
