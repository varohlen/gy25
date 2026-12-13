/** Astros byggda server. Den finns bara efter `pnpm build`, så typen skrivs här. */
declare module '*/_worker.js/index.js' {
  const server: { fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> };
  export default server;
}
