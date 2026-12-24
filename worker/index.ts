/**
 * Workern för gy25.se. Ingången kopplar ihop Astros server med hanteringen i hantera.ts.
 * `pnpm build` bygger in filen i .cloudflare/output/, och det är den byggda versionen som körs.
 */
import { handle } from '@astrojs/cloudflare/handler';
import { hantera, type Env } from './hantera.ts';

export default {
  fetch(request: Request, env: Env, ctx: unknown): Promise<Response> {
    return hantera(request, env, () => handle(request, env, ctx));
  },
};
