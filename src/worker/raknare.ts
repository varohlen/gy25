/**
 * Besöksstatistiken för gy25.se. Allt räknas på servern, när svaret lämnar workern.
 *
 * Bara antal sparas: sökväg, land, källans domän, grov enhetstyp och om det är en bot.
 * Ingen IP-adress, ingen hel user agent, inget hashvärde, inget id och inga kakor.
 * Sajten har ingen service worker och inga sidbyten i webbläsaren, så det behövs ingen signal från sidan.
 *
 * `besok.ts` är en kopia från repot besok. Ändra den där, inte här.
 */
import { raknaSida, type Dataset } from './besok.ts';
import { SECURITY_HEADERS } from '../utils/security-headers.ts';

/** Namnet i datasetet. Samma som i panelens lista över sajter. */
export const SAJT = 'gy25';

/** Det vi använder av miljön. `BESOK` saknas lokalt och i förhandsvisningar. Då räknas inget. */
export interface BesokEnv {
  BESOK?: Dataset;
}

/**
 * Lämnar svaret vidare, räknar det om det är en sida och sätter säkerhetsheaders.
 * Svaret från filerna (`ASSETS`) har låsta headers, så det kopieras först.
 */
export function lamnaSvar(request: Request, svar: Response, env: BesokEnv): Response {
  raknaSida(env.BESOK, request, svar, SAJT);
  // 101 och liknande går inte att kopiera. Låt dem vara som de är.
  if (svar.status < 200) return svar;
  try {
    const ut = new Response(svar.body, svar);
    for (const [namn, varde] of Object.entries(SECURITY_HEADERS)) {
      if (!ut.headers.has(namn)) ut.headers.set(namn, varde);
    }
    return ut;
  } catch {
    return svar;
  }
}
