/**
 * Egen ingång för _worker.js (`workerEntryPoint` i astro.config.mjs). Astro sköter allt som förut:
 * förrenderade sidor kommer från filerna och /compare/* renderas på servern. Här läggs bara
 * besöksstatistiken till, när svaret lämnar workern (raknare.ts).
 *
 * Workern körs för sidorna men inte för byggfiler och bilder, se public/_routes.json. /about och /about/
 * måste stå kvar bland undantagen där, eftersom public/_redirects inte gäller svar från workern.
 */
import type { SSRManifest } from 'astro';
import { App } from 'astro/app';
import { handle } from '@astrojs/cloudflare/handler';
import { lamnaSvar, type BesokEnv } from './raknare.ts';

type Hantera = typeof handle;

export function createExports(manifest: SSRManifest) {
  const app = new App(manifest);
  return {
    default: {
      async fetch(
        request: Parameters<Hantera>[2],
        env: Parameters<Hantera>[3] & BesokEnv,
        ctx: Parameters<Hantera>[4],
      ): Promise<Response> {
        const svar = await handle(manifest, app, request, env, ctx);
        // Cloudflares Request är samma objekt som webbens, men typerna skiljer sig.
        return lamnaSvar(request as unknown as Request, svar, env);
      },
    },
  };
}
