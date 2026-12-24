/// <reference path="../.astro/types.d.ts" />

declare module '*.svg' {
  const content: string;
  export default content;
}

declare module 'cloudflare:workers' {
  /** Bindningarna i wrangler.jsonc som Astros sidor använder. */
  export const env: { ASSETS: { fetch(request: Request): Promise<Response> } };
}
