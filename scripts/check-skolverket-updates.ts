/**
 * Läser Skolverkets ämneslistor och jämför dem med lokala ämnesfiler utan att
 * skriva något. Används av den schemalagda påminnelsen för att avgöra om
 * `pnpm fetch-data` behöver köras.
 *
 * Exitkoder:
 *   0  inga ändringar
 *   2  ändringar finns hos Skolverket (kör `pnpm fetch-data`)
 *   1  kontrollen misslyckades (nätverk, oväntat svar, lokalt läsfel)
 *
 * Flaggor:
 *   --json   skriv resultatet som JSON i stället för text
 */
import type { VersionKey } from '../src/utils/changelog';
import { diffSubjects, fetchSubjectList, loadLocalSubjects } from './lib/skolverket-api';

interface VersionCheck {
  version: VersionKey;
  liveCount: number;
  localCount: number;
  added: Array<{ code: string; name?: string }>;
  changed: Array<{ code: string; name?: string; localModifiedDate: string; liveModifiedDate: string }>;
  removed: Array<{ code: string }>;
  /** GY11-ämnen som ligger kvar som historik. Räknas inte som en ändring. */
  kept: Array<{ code: string }>;
}

async function checkVersion(version: VersionKey): Promise<VersionCheck> {
  const { subjects } = await fetchSubjectList(version);
  const local = await loadLocalSubjects(version);
  if (local.size === 0) {
    throw new Error(`${version.toUpperCase()}: hittade inga lokala ämnen. Kör kommandot från repots rot.`);
  }
  const diff = diffSubjects(version, subjects, local);

  const byCode = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code);
  return {
    version,
    liveCount: subjects.length,
    localCount: local.size,
    added: diff.added.map(({ code, name }) => ({ code, name })).sort(byCode),
    changed: diff.changed
      .map(({ code, name, modifiedDate }) => ({
        code,
        name,
        localModifiedDate: local.get(code)?.modifiedDate ?? '',
        liveModifiedDate: modifiedDate ?? '',
      }))
      .sort(byCode),
    removed: diff.removed.map(({ code }) => ({ code })).sort(byCode),
    kept: diff.kept.map(({ code }) => ({ code })).sort(byCode),
  };
}

function formatText(results: VersionCheck[], hasUpdates: boolean): string {
  const lines: string[] = [];
  for (const result of results) {
    const label = result.version.toUpperCase();
    const total = result.added.length + result.changed.length + result.removed.length;
    lines.push(`${label}: ${total === 0 ? 'inga ändringar' : `${total} ändring(ar)`} (${result.liveCount} ämnen hos Skolverket, ${result.localCount} lokalt)`);
    for (const item of result.added) {
      lines.push(`  + ${item.code}${item.name ? ` ${item.name}` : ''} (nytt)`);
    }
    for (const item of result.changed) {
      lines.push(`  ~ ${item.code}${item.name ? ` ${item.name}` : ''} (modifiedDate ${item.localModifiedDate || '–'} → ${item.liveModifiedDate || '–'})`);
    }
    for (const item of result.removed) {
      lines.push(`  - ${item.code} (finns inte längre i API-listan)`);
    }
    if (result.kept.length > 0) {
      lines.push(`  Behålls som historik: ${result.kept.map(item => item.code).join(', ')}`);
    }
  }
  lines.push('');
  lines.push(hasUpdates
    ? 'Uppdatering finns. Kör `pnpm fetch-data` och `pnpm analyze-changes` och granska ändringarna.'
    : 'Datan är aktuell.');
  return lines.join('\n');
}

async function main() {
  const asJson = process.argv.includes('--json');
  try {
    const results = [await checkVersion('gy11'), await checkVersion('gy25')];
    const hasUpdates = results.some(r => r.added.length + r.changed.length + r.removed.length > 0);

    if (asJson) {
      console.log(JSON.stringify({ checkedAt: new Date().toISOString(), hasUpdates, versions: results }, null, 2));
    } else {
      console.log(formatText(results, hasUpdates));
    }
    process.exit(hasUpdates ? 2 : 0);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (asJson) {
      console.log(JSON.stringify({ checkedAt: new Date().toISOString(), error: message }, null, 2));
    } else {
      console.error(`Kontrollen misslyckades: ${message}`);
    }
    process.exit(1);
  }
}

main();
