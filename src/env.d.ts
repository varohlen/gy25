/// <reference path="../.astro/types.d.ts" />

declare module 'cloudflare:workers' {
  /** Bindningarna i cloudflare.config.ts som Astros sidor använder. */
  export const env: { ASSETS: { fetch(request: Request): Promise<Response> } };
}
