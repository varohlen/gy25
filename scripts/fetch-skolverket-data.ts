/**
 * Synkar Skolverkets Syllabus API v1 till src/content.
 *
 * Användning:
 *   pnpm fetch-data                        # vanlig synk
 *   pnpm fetch-data --allow-removals       # tillåt fler borttagningar än taket
 *   pnpm fetch-data --skip=NATV            # behåll den lokala versionen av ämnet, synka resten
 *   pnpm fetch-data --allow-content-loss=NATV  # godkänn att ämnet har förlorat innehåll
 *
 * --skip och --allow-content-loss tar flera ämneskoder med komma emellan.
 *
 * Skydd mot trasiga API-svar: ämneslistan valideras innan något skrivs, och en
 * version får som mest ta bort max(5, 2 % av de lokala ämnena) per körning.
 * Fler borttagningar avbryter versionen med fel, om inte --allow-removals anges.
 * Synken stannar också om syfte, centralt innehåll, betygskriterier eller en nivå
 * försvinner eller krymper kraftigt i ett ämne, se lib/content-loss.ts.
 * Vid fel sparas inga ämnen, och rapporten som sajten läser "Senast hämtad" från ändras inte.
 */
import axios from 'axios';
import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import { parseArgs } from 'util';
import type { FetchHistoryEntry, VersionKey } from '../src/utils/changelog';
import { archivePreviousChangeImpactReport } from './lib/change-report-history';
import { findContentLosses } from './lib/content-loss';
import { sanitizeHtml } from '../src/utils/sanitize-html';

const ROOT_DIR = process.cwd();
const CONTENT_DIR = path.join(ROOT_DIR, 'src', 'content');
const METADATA_DIR = path.join(CONTENT_DIR, 'metadata');
const REPORTS_DIR = path.join(ROOT_DIR, 'scripts', 'state');
const FETCH_STATE_PATH = path.join(REPORTS_DIR, 'fetch-state.json');
const FETCH_REPORT_PATH = path.join(REPORTS_DIR, 'fetch-report-latest.json');
const CHANGELOG_HISTORY_PATH = path.join(REPORTS_DIR, 'content-changelog-history.json');
const API_METADATA_PATH = path.join(METADATA_DIR, 'api-metadata.json');

const GY25_DATE_OVERRIDE = process.env.SKOLVERKET_GY25_DATE?.trim();
const REQUEST_DELAY_MS = 60;
const FETCH_MAX_ATTEMPTS = 4;
const FETCH_BASE_DELAY_MS = 500;
// `pnpm fetch-data -- --flagga` skickar med `--`, som annars skulle göra flaggorna till vanliga ord.
const { values: ARGS } = parseArgs({
  args: process.argv.slice(2).filter(arg => arg !== '--'),
  options: {
    'allow-removals': { type: 'boolean', default: false },
    'allow-content-loss': { type: 'string', multiple: true, default: [] },
    skip: { type: 'string', multiple: true, default: [] },
  },
});
const toCodes = (values: string[]) =>
  new Set(values.flatMap(value => value.split(',')).map(code => code.trim().toUpperCase()).filter(Boolean));
const ALLOW_REMOVALS = ARGS['allow-removals'];
const ALLOW_CONTENT_LOSS = toCodes(ARGS['allow-content-loss']);
const SKIP = toCodes(ARGS.skip);
const REMOVAL_LIMIT_MIN = 5;
const REMOVAL_LIMIT_SHARE = 0.02;

const API_BASE = 'https://api.skolverket.se/syllabus/v1';

const ENDPOINTS: Record<VersionKey, { subjectsList: string; subject: (code: string) => string }> = {
  gy11: {
    subjectsList: `${API_BASE}/subjects?schooltype=GY&timespan=LATEST&typeOfSyllabus=SUBJECT_SYLLABUS`,
    subject: (code: string) => `${API_BASE}/subjects/${code}`,
  },
  gy25: {
    subjectsList: GY25_DATE_OVERRIDE
      ? `${API_BASE}/subjects?schooltype=GY&date=${encodeURIComponent(GY25_DATE_OVERRIDE)}&typeOfSyllabus=GRADE_SUBJECT_SYLLABUS`
      : `${API_BASE}/subjects?schooltype=GY&timespan=LATEST&typeOfSyllabus=GRADE_SUBJECT_SYLLABUS`,
    subject: (code: string) => {
      const base = `${API_BASE}/subjects/${code}`;
      return GY25_DATE_OVERRIDE ? `${base}?date=${encodeURIComponent(GY25_DATE_OVERRIDE)}` : base;
    },
  },
};

interface APIMetadata {
  apiVersion: string;
  apiReleased: string;
  apiStatus: string;
}

interface SubjectSummary {
  code: string;
  name?: string;
  modifiedDate?: string;
}

interface SubjectsListResponse extends APIMetadata {
  subjects: SubjectSummary[];
  totalElements?: number;
}

interface LocalSubjectEntry {
  code: string;
  modifiedDate: string;
  filePath: string;
}

interface VersionState {
  updatedAt: string;
}

interface FetchState {
  apiVersion: string;
  apiReleased: string;
  apiStatus: string;
  updatedAt: string;
  versions: Record<VersionKey, VersionState>;
}

interface VersionReport {
  version: VersionKey;
  status: 'ok';
  subjectCount: number;
  toFetchCount: number;
  fetchedCount: number;
  removedCount: number;
  unchangedCount: number;
  addedSample: string[];
  removedSample: string[];
  changedSample: string[];
  addedCodes?: string[];
  removedCodes?: string[];
  changedCodes?: string[];
}

interface FetchReport {
  generatedAt: string;
  apiMetadata: APIMetadata;
  gy25DateOverride: string | null;
  versions: Record<VersionKey, VersionReport>;
  hadChanges: boolean;
}

interface HistoryVersionEntry {
  subjectCount: number;
  fetchedCount: number;
  removedCount: number;
  unchangedCount: number;
  addedCodes: string[];
  removedCodes: string[];
  changedCodes: string[];
}

interface FetchHistoryFile {
  schemaVersion: 1;
  entries: FetchHistoryEntry[];
}

async function ensureDirectoryExists(dir: string) {
  await fs.mkdir(dir, { recursive: true });
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const tmpPath = `${filePath}.tmp`;
  await ensureDirectoryExists(path.dirname(filePath));
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  await fs.rename(tmpPath, filePath);
}

function jitter(ms: number): number {
  return Math.floor(Math.random() * Math.max(1, ms * 0.2));
}

function isRetryableError(error: unknown): boolean {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    if (!status) return true;
    if (status >= 500) return true;
    if (status === 408 || status === 429) return true;
    return false;
  }
  return false;
}

async function fetchData<T>(url: string): Promise<T> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= FETCH_MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await axios.get<T>(url, {
        headers: {
          Accept: 'application/json',
        },
        timeout: 25000,
      });
      // Axios returnerar t.ex. en HTML-sida som sträng i stället för att kasta fel.
      if (!response.data || typeof response.data !== 'object') {
        const contentType = String(response.headers?.['content-type'] ?? 'okänd');
        throw new Error(`Unexpected non-JSON response from ${url} (content-type: ${contentType})`);
      }
      return response.data;
    } catch (error) {
      lastError = error;
      const retryable = isRetryableError(error);
      if (!retryable || attempt >= FETCH_MAX_ATTEMPTS) {
        break;
      }

      const waitMs = FETCH_BASE_DELAY_MS * 2 ** (attempt - 1) + jitter(FETCH_BASE_DELAY_MS);
      console.warn(`Request failed (attempt ${attempt}/${FETCH_MAX_ATTEMPTS}) for ${url}. Retrying in ${waitMs}ms...`);
      await sleep(waitMs);
    }
  }

  throw lastError;
}

async function sleep(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms));
}

async function loadLocalSubjects(version: VersionKey): Promise<Map<string, LocalSubjectEntry>> {
  const dir = path.join(CONTENT_DIR, `${version}-subjects`);
  const result = new Map<string, LocalSubjectEntry>();

  try {
    const files = await fs.readdir(dir);
    for (const file of files) {
      if (!file.endsWith('.json')) {
        continue;
      }

      const filePath = path.join(dir, file);
      try {
        const raw = await fs.readFile(filePath, 'utf8');
        const parsed = JSON.parse(raw) as { code?: string; modifiedDate?: string };
        if (!parsed.code) {
          continue;
        }

        result.set(parsed.code, {
          code: parsed.code,
          modifiedDate: parsed.modifiedDate ?? '',
          filePath,
        });
      } catch (error) {
        console.warn(`Skipping unreadable local file ${filePath}:`, error);
      }
    }
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      return result;
    }
    throw new Error(`Failed to read local subjects for ${version} in ${dir}: ${err.message}`);
  }

  return result;
}

function sanitizeSubjectHtml(subject: Record<string, unknown>): Record<string, unknown> {
  const copy = JSON.parse(JSON.stringify(subject)) as Record<string, unknown>;

  const sanitizeField = (obj: Record<string, unknown>, key: string) => {
    if (typeof obj[key] === 'string') {
      obj[key] = sanitizeHtml(obj[key] as string);
    }
  };

  sanitizeField(copy, 'description');
  sanitizeField(copy, 'purpose');

  const topCentral = copy.centralContent as Record<string, unknown> | undefined;
  if (topCentral && typeof topCentral.text === 'string') {
    topCentral.text = sanitizeHtml(topCentral.text);
  }

  if (Array.isArray(copy.knowledgeRequirements)) {
    for (const req of copy.knowledgeRequirements as Array<Record<string, unknown>>) {
      sanitizeField(req, 'text');
    }
  }

  if (Array.isArray(copy.courses)) {
    for (const course of copy.courses as Array<Record<string, unknown>>) {
      sanitizeField(course, 'description');
      const courseCentral = course.centralContent as Record<string, unknown> | undefined;
      if (courseCentral && typeof courseCentral.text === 'string') {
        courseCentral.text = sanitizeHtml(courseCentral.text);
      }
      if (Array.isArray(course.knowledgeRequirements)) {
        for (const req of course.knowledgeRequirements as Array<Record<string, unknown>>) {
          sanitizeField(req, 'text');
        }
      }
    }
  }

  return copy;
}

async function saveSubject(version: VersionKey, subject: Record<string, unknown>, now: string): Promise<void> {
  const code = String(subject.code || '').trim();
  if (!code) {
    throw new Error(`Cannot save ${version} subject without code`);
  }

  const filePath = path.join(CONTENT_DIR, `${version}-subjects`, `${code}.json`);
  const content = {
    ...subject,
    version,
    lastUpdated: now,
  };

  await writeJsonAtomic(filePath, content);
}

async function removeSubjectFile(filePath: string): Promise<void> {
  await fs.unlink(filePath);
}

async function fetchSubjectDetails(code: string, version: VersionKey): Promise<Record<string, unknown>> {
  const url = ENDPOINTS[version].subject(code);
  const response = await fetchData<{ subject?: Record<string, unknown> }>(url);

  if (!response.subject) {
    throw new Error(`No subject field in response for ${version}/${code}`);
  }

  return response.subject;
}

function createVersionReport(version: VersionKey): VersionReport {
  return {
    version,
    status: 'ok',
    subjectCount: 0,
    toFetchCount: 0,
    fetchedCount: 0,
    removedCount: 0,
    unchangedCount: 0,
    addedSample: [],
    removedSample: [],
    changedSample: [],
  };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

// Ett tomt, ofullständigt eller felaktigt svar får aldrig tolkas som att alla ämnen har tagits bort.
function validateSubjectsListResponse(data: unknown, version: VersionKey): SubjectsListResponse {
  const label = version.toUpperCase();
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`${label}: subject list response is not a JSON object`);
  }
  const response = data as Partial<SubjectsListResponse>;
  if (!isNonEmptyString(response.apiVersion)) {
    throw new Error(`${label}: subject list response is missing apiVersion`);
  }
  if (!Array.isArray(response.subjects)) {
    throw new Error(`${label}: subject list response is missing the subjects array`);
  }
  if (response.subjects.length === 0) {
    throw new Error(`${label}: subject list response contains no subjects`);
  }
  if (response.subjects.some(subject => !subject || !isNonEmptyString(subject.code))) {
    throw new Error(`${label}: subject list response contains a subject without code`);
  }
  if (response.totalElements !== undefined && response.totalElements !== response.subjects.length) {
    throw new Error(
      `${label}: subject list response has totalElements=${String(response.totalElements)} but ${response.subjects.length} subjects`,
    );
  }
  return response as SubjectsListResponse;
}

function extractAPIMetadata(response: Partial<APIMetadata>): APIMetadata {
  const missing = (['apiVersion', 'apiReleased', 'apiStatus'] as const).filter(field => !isNonEmptyString(response[field]));
  if (missing.length > 0) {
    throw new Error(`API metadata is missing ${missing.join(', ')}`);
  }
  return {
    apiVersion: response.apiVersion as string,
    apiReleased: response.apiReleased as string,
    apiStatus: response.apiStatus as string,
  };
}

function getRemovalLimit(localCount: number): number {
  return Math.max(REMOVAL_LIMIT_MIN, Math.floor(localCount * REMOVAL_LIMIT_SHARE));
}

async function processVersion(
  version: VersionKey,
  now: string,
  listResponseOverride?: SubjectsListResponse,
): Promise<{
  report: VersionReport;
  state: VersionState;
  hadChanges: boolean;
  skippedCodes: string[];
  changedCodes: string[];
  addedCodes: string[];
  removedCodes: string[];
  // Writes and removes the files. Called only after every version has been fetched successfully.
  apply: () => Promise<void>;
}> {
  const report = createVersionReport(version);

  const listResponse = validateSubjectsListResponse(
    listResponseOverride ?? await fetchData<unknown>(ENDPOINTS[version].subjectsList),
    version,
  );
  const liveSubjects = listResponse.subjects;

  report.subjectCount = liveSubjects.length;

  const localSubjects = await loadLocalSubjects(version);
  const liveCodes = new Set(liveSubjects.map(subject => subject.code));

  const toFetch: SubjectSummary[] = [];
  const changedCodes: string[] = [];
  const addedCodes: string[] = [];

  for (const subject of liveSubjects) {
    if (SKIP.has(subject.code)) continue;
    const local = localSubjects.get(subject.code);
    if (!local) {
      toFetch.push(subject);
      addedCodes.push(subject.code);
      continue;
    }

    const liveModifiedDate = subject.modifiedDate ?? '';
    if (liveModifiedDate !== local.modifiedDate) {
      toFetch.push(subject);
      changedCodes.push(subject.code);
    }
  }

  const toRemove = [...localSubjects.entries()]
    .filter(([code]) => !liveCodes.has(code) && !SKIP.has(code))
    .map(([, local]) => local);

  const removalLimit = getRemovalLimit(localSubjects.size);
  if (toRemove.length > removalLimit && !ALLOW_REMOVALS) {
    throw new Error(
      `${version.toUpperCase()}: refusing to remove ${toRemove.length} of ${localSubjects.size} local subjects ` +
        `(limit ${removalLimit}). Verify the API response and rerun with --allow-removals if the removals are expected.`,
    );
  }

  report.toFetchCount = toFetch.length;
  report.removedCount = toRemove.length;
  report.unchangedCount = liveSubjects.length - toFetch.length;
  report.addedSample = addedCodes.slice(0, 10);
  report.changedSample = changedCodes.slice(0, 10);
  report.removedSample = toRemove.map(entry => entry.code).slice(0, 10);
  report.addedCodes = [...addedCodes].sort();
  report.changedCodes = [...changedCodes].sort();
  report.removedCodes = toRemove.map(entry => entry.code).sort();

  const fetchedSubjects: Array<{ code: string; detail: Record<string, unknown> }> = [];
  const losses: string[] = [];

  for (let index = 0; index < toFetch.length; index += 1) {
    const subject = toFetch[index];
    const detail = sanitizeSubjectHtml(await fetchSubjectDetails(subject.code, version));
    const local = localSubjects.get(subject.code);
    if (!ALLOW_CONTENT_LOSS.has(subject.code)) {
      const before = local ? JSON.parse(await fs.readFile(local.filePath, 'utf8')) : null;
      losses.push(...findContentLosses(before, detail).map(loss => `  ${subject.code}: ${loss}`));
    }
    fetchedSubjects.push({ code: subject.code, detail });

    if (index < toFetch.length - 1) {
      await sleep(REQUEST_DELAY_MS);
    }
  }

  if (losses.length > 0) {
    throw new Error(
      `${version.toUpperCase()}: innehåll saknas i Skolverkets svar:\n${losses.join('\n')}\n` +
        'Kontrollera ämnena hos Skolverket. Kör sedan om med --skip=<kod> för att behålla den lokala versionen, ' +
        'eller --allow-content-loss=<kod> om ändringen är riktig.',
    );
  }

  const apply = async () => {
    for (const entry of fetchedSubjects) {
      await saveSubject(version, entry.detail, now);
      report.fetchedCount += 1;
    }

    for (const removed of toRemove) {
      await removeSubjectFile(removed.filePath);
    }
  };

  const state: VersionState = { updatedAt: now };

  const hadChanges = toFetch.length > 0 || toRemove.length > 0;

  return {
    report,
    state,
    hadChanges,
    skippedCodes: [...SKIP].filter(code => liveCodes.has(code) || localSubjects.has(code)),
    changedCodes: [...changedCodes].sort(),
    addedCodes: [...addedCodes].sort(),
    removedCodes: toRemove.map(entry => entry.code).sort(),
    apply,
  };
}

async function loadLastAPIMetadata(): Promise<APIMetadata | null> {
  try {
    const data = await fs.readFile(API_METADATA_PATH, 'utf-8');
    const parsed = JSON.parse(data) as APIMetadata;
    if (!parsed.apiVersion || !parsed.apiReleased || !parsed.apiStatus) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function saveAPIMetadata(metadata: APIMetadata): Promise<void> {
  await writeJsonAtomic(API_METADATA_PATH, extractAPIMetadata(metadata));
}

async function saveFetchState(state: FetchState): Promise<void> {
  await writeJsonAtomic(FETCH_STATE_PATH, state);
}

async function saveFetchReport(report: FetchReport): Promise<void> {
  await writeJsonAtomic(FETCH_REPORT_PATH, report);
}

async function loadFetchState(): Promise<FetchState | null> {
  try {
    const raw = await fs.readFile(FETCH_STATE_PATH, 'utf8');
    return JSON.parse(raw) as FetchState;
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      return null;
    }
    throw new Error(`Failed to read fetch state at ${FETCH_STATE_PATH}: ${err.message}`);
  }
}

async function loadHistory(): Promise<FetchHistoryFile> {
  try {
    const raw = await fs.readFile(CHANGELOG_HISTORY_PATH, 'utf8');
    const parsed = JSON.parse(raw) as FetchHistoryFile;
    if (!Array.isArray(parsed.entries)) {
      return { schemaVersion: 1, entries: [] };
    }
    return parsed;
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      return { schemaVersion: 1, entries: [] };
    }
    throw new Error(`Failed to read content changelog history at ${CHANGELOG_HISTORY_PATH}: ${err.message}`);
  }
}

function createHistoryEntry(params: {
  now: string;
  previousState: FetchState | null;
  apiMetadata: APIMetadata;
  versionReports: Record<VersionKey, VersionReport>;
}): FetchHistoryEntry {
  const { now, previousState, apiMetadata, versionReports } = params;
  const fromUpdatedAt = previousState?.updatedAt ?? null;
  const initialResync = !fromUpdatedAt;

  let longGapDays: number | null = null;
  if (fromUpdatedAt) {
    const fromMs = new Date(fromUpdatedAt).getTime();
    const toMs = new Date(now).getTime();
    if (Number.isFinite(fromMs) && Number.isFinite(toMs) && toMs > fromMs) {
      const days = Math.floor((toMs - fromMs) / (1000 * 60 * 60 * 24));
      longGapDays = days >= 90 ? days : null;
    }
  }

  const baselineLabel = fromUpdatedAt
    ? `Diff from previous sync (${fromUpdatedAt} -> ${now})`
    : `Initial resync (${now})`;

  const makeVersionEntry = (version: VersionKey): HistoryVersionEntry => {
    const report = versionReports[version];
    return {
      subjectCount: report.subjectCount,
      fetchedCount: report.fetchedCount,
      removedCount: report.removedCount,
      unchangedCount: report.unchangedCount,
      addedCodes: report.addedCodes ?? [],
      removedCodes: report.removedCodes ?? [],
      changedCodes: report.changedCodes ?? [],
    };
  };

  return {
    id: `${now}-${randomUUID()}`,
    recordedAt: now,
    fromUpdatedAt,
    toUpdatedAt: now,
    baselineLabel,
    edgeCase: {
      initialResync,
      longGapDays,
    },
    apiMetadata,
    versions: {
      gy11: makeVersionEntry('gy11'),
      gy25: makeVersionEntry('gy25'),
    },
  };
}

async function appendHistoryEntry(entry: FetchHistoryEntry): Promise<void> {
  const history = await loadHistory();
  const nextEntries = [entry, ...history.entries.filter(existing => existing.id !== entry.id)];
  await writeJsonAtomic(CHANGELOG_HISTORY_PATH, {
    schemaVersion: 1,
    entries: nextEntries,
  });
}

async function main() {
  const now = new Date().toISOString();
  const previousState = await loadFetchState();

  try {
    archivePreviousChangeImpactReport();
    console.log('Fetching API metadata...');
    const gy11List = validateSubjectsListResponse(await fetchData<unknown>(ENDPOINTS.gy11.subjectsList), 'gy11');
    const currentMetadata = extractAPIMetadata(gy11List);

    const previousMetadata = await loadLastAPIMetadata();
    if (previousMetadata) {
      console.log(
        `Previous API ${previousMetadata.apiVersion} (${previousMetadata.apiReleased}) -> Current API ${currentMetadata.apiVersion} (${currentMetadata.apiReleased})`,
      );
    } else {
      console.log(`Current API ${currentMetadata.apiVersion} (${currentMetadata.apiReleased})`);
    }

    const versionReports: Record<VersionKey, VersionReport> = {
      gy11: createVersionReport('gy11'),
      gy25: createVersionReport('gy25'),
    };

    const versionStates: Partial<Record<VersionKey, VersionState>> = {};
    let hadChanges = false;
    let hadErrors = false;

    // Fetch both versions before writing anything. A partial write (GY11 written, GY25 failed)
    // would make the next sync see GY11 as unchanged and record a history entry without its codes.
    const prepared: Array<Awaited<ReturnType<typeof processVersion>>> = [];

    for (const version of ['gy11', 'gy25'] as VersionKey[]) {
      console.log(`\nProcessing ${version.toUpperCase()}...`);
      try {
        const result = await processVersion(version, now, version === 'gy11' ? gy11List : undefined);
        versionReports[version] = result.report;
        versionStates[version] = result.state;
        prepared.push(result);
      } catch (error) {
        hadErrors = true;
        console.error(`${version.toUpperCase()} failed:`, error);
      }
    }

    const skipped = new Set(prepared.flatMap(result => result.skippedCodes));
    const unknownSkips = [...SKIP].filter(code => !skipped.has(code));
    if (!hadErrors && unknownSkips.length > 0) {
      hadErrors = true;
      console.error(`Okänd ämneskod i --skip: ${unknownSkips.join(', ')}`);
    }

    if (hadErrors) {
      console.error('\nNothing was written because of the errors above.');
      process.exit(1);
    }

    for (const result of prepared) {
      await result.apply();
      hadChanges = hadChanges || result.hadChanges;
      console.log(
        `${result.report.version.toUpperCase()}: ${result.report.fetchedCount} fetched, ${result.report.removedCount} removed, ${result.report.unchangedCount} unchanged`,
      );
    }
    if (SKIP.size > 0) {
      console.log(`Skipped, local version kept: ${[...SKIP].join(', ')}`);
    }

    const report: FetchReport = {
      generatedAt: now,
      apiMetadata: currentMetadata,
      gy25DateOverride: GY25_DATE_OVERRIDE || null,
      versions: versionReports,
      hadChanges,
    };

    await saveAPIMetadata(currentMetadata);
    await saveFetchReport(report);

    if (!versionStates.gy11 || !versionStates.gy25) {
      throw new Error('Missing version state after successful processing run.');
    }

    const fullVersionStates: Record<VersionKey, VersionState> = {
      gy11: versionStates.gy11,
      gy25: versionStates.gy25,
    };

    const state: FetchState = {
      apiVersion: currentMetadata.apiVersion,
      apiReleased: currentMetadata.apiReleased,
      apiStatus: currentMetadata.apiStatus,
      updatedAt: now,
      versions: fullVersionStates,
    };
    await saveFetchState(state);

    if (hadChanges) {
      const historyEntry = createHistoryEntry({
        now,
        previousState,
        apiMetadata: currentMetadata,
        versionReports,
      });
      await appendHistoryEntry(historyEntry);
    }

    if (hadChanges) {
      console.log('\nCompleted with content changes.');
    } else {
      console.log('\nNo content changes detected.');
    }

    console.log('Report:', FETCH_REPORT_PATH);
    console.log('History:', CHANGELOG_HISTORY_PATH);
  } catch (error) {
    console.error('Fatal error in fetch pipeline:', error);
    process.exit(1);
  }
}

main();
