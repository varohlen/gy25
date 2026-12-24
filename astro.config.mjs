// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import sitemap from '@astrojs/sitemap';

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
  integrations: [sitemap()],
  vite: {
    build: {
      // Samma webbläsare som med Astro 5. Standardvalet i Vite 8 skriver brytpunkter som
      // `(width >= 768px)`, och Safari före 16.4 visar då mobillayouten på iPad och dator.
      cssTarget: ['chrome87', 'edge88', 'firefox78', 'safari14'],
    },
  },
});
