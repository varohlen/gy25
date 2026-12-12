import { defineMiddleware } from 'astro:middleware';
import { SECURITY_HEADERS } from './utils/security-headers';

/**
 * Säkerhetsheaders för sidor som renderas av _worker.js (/compare/*).
 * Cloudflare Pages applicerar inte public/_headers på svar från workern.
 * Workern (src/worker/raknare.ts) sätter samma lista på övriga svar.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const response = await next();
  if (context.isPrerendered) {
    return response;
  }
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(name, value);
  }
  return response;
});
