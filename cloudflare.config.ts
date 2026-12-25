import { bindings, defineConfig } from 'cf/config';

/** Cloudflare-Workern för gy25.se. Se "Publicering" i AGENTS.md. */
export default defineConfig({
  worker: {
    name: 'gy25',
    compatibilityDate: '2026-12-01',
    entrypoint: 'worker/index.ts',
    // Cloudflare sköter DNS-posten för gy25.se själv.
    domains: ['gy25.se'],
    workersDev: false,
    assets: {
      htmlHandling: 'auto-trailing-slash',
      notFoundHandling: '404-page',
      // Workern körs för allt utom /about (public/_redirects). Den skickar http till https och rättar
      // filernas svar, till exempel så att en fil som saknas under /_astro/ inte cachas i ett år.
      runWorkerFirst: ['/*', '!/about', '!/about/'],
    },
    env: {
      ASSETS: bindings.assets(),
      // Besöksstatistiken, gemensam för Viktors projekt. Se repot besok.
      BESOK: bindings.analyticsEngineDataset({ name: 'besok' }),
    },
  },
});
