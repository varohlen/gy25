// @ts-check
import { readdirSync, statSync } from 'node:fs';
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import sitemap from '@astrojs/sitemap';

/**
 * Stoppar bygget om Workern har fått med läroplansdatan. Då läses alla ämnen in vid första visningen
 * av en jämförelse. Workern är 0,5 MB, och minst 10 MB om bara GY11 eller GY25 följer med.
 */
const MAX_WORKER_MB = 2;
/** @type {URL} */
let serverDir;
/** @type {import('astro').AstroIntegration} */
const workerSize = {
  name: 'worker-size',
  hooks: {
    'astro:config:done': ({ config }) => {
      serverDir = config.build.server;
    },
    'astro:build:done': () => {
      const files = readdirSync(serverDir, { recursive: true, withFileTypes: true }).filter((file) => file.isFile());
      const mb = files.reduce((sum, file) => sum + statSync(`${file.parentPath}/${file.name}`).size, 0) / 1e6;
      if (mb > MAX_WORKER_MB) {
        throw new Error(
          `Workern är ${mb.toFixed(1)} MB, högst ${MAX_WORKER_MB} MB är tillåtet. Läser en sida med prerender = false, ` +
            'eller en komponent på den, in ämnena med getCollection? Se "Publicering" i AGENTS.md.',
        );
      }
    },
  },
};

// https://astro.build/config
export default defineConfig({
  site: 'https://gy25.se',
  output: 'static',
  // Alla sidor ligger under /sökväg/. Länkar utan snedstreck ger en 308 från Cloudflare (VIK-171).
  trailingSlash: 'always',
  // Behåll blanksteg mellan element. Astro 7 tar annars bort dem som i JSX.
  compressHTML: true,
  // Sajten har inga sessioner. Utan raden kopplar adaptern in ett KV-lager.
  session: false,
  adapter: cloudflare({
    // Sidorna byggs i Node, eftersom de läser rapporterna i scripts/state/ från disk.
    prerenderEnvironment: 'node',
    // Bilder optimeras vid bygget, inte av Cloudflare Images.
    imageService: 'compile',
  }),
  integrations: [sitemap(), workerSize],
  vite: {
    build: {
      // Samma webbläsare som med Astro 5. Standardvalet i Vite 8 skriver brytpunkter som
      // `(width >= 768px)`, och Safari före 16.4 visar då mobillayouten på iPad och dator.
      cssTarget: ['chrome87', 'edge88', 'firefox78', 'safari14'],
    },
  },
});
