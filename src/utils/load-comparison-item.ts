import { comparisonDataPath, comparisonItems, type ComparisonItem, type Version } from './comparison-data';

/** Hämtar underlaget för en kod. Ger null om koden inte finns. */
export async function loadComparisonItem(version: Version, code: string, origin: string): Promise<ComparisonItem | null> {
  if (import.meta.env.DEV) {
    // `pnpm dev` har inga byggda filer att hämta. Grenen följer inte med i bygget.
    const { getCollection } = await import('astro:content');
    const subjects = await getCollection(`${version}-subjects`);
    return comparisonItems(subjects.map((subject) => subject.data)).get(code.toLowerCase()) ?? null;
  }

  // Importeras här, eftersom modulen bara finns i Workern och bygget kör sidorna i Node.
  const { env } = await import('cloudflare:workers');
  const path = comparisonDataPath(version, code);
  const response = await env.ASSETS.fetch(new Request(new URL(path, origin)));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${path} gav status ${response.status}`);
  return response.json();
}
