/**
 * Säkerhetsheaders för svar från _worker.js. Cloudflare Pages lägger bara public/_headers på filer som
 * serveras direkt, inte på svar från workern. Håll listan i synk med public/_headers.
 */
export const SECURITY_HEADERS: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
