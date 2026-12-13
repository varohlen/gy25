/**
 * Workern för gy25.se. Ingången kopplar ihop Astros byggda server med hanteringen i hantera.ts.
 * `dist/` måste vara byggd (`pnpm build`) innan wrangler körs.
 */
import astro from '../dist/_worker.js/index.js';
import { hantera, type Env } from './hantera.ts';

export default {
  fetch(request: Request, env: Env, ctx: unknown): Promise<Response> {
    return hantera(request, env, () => astro.fetch(request, env, ctx));
  },
};
