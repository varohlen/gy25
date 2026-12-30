/**
 * Skolverkets Syllabus API v1 och jämförelsen med de lokala ämnesfilerna.
 * Används av både synken (fetch-skolverket-data.ts) och kontrollen (check-skolverket-updates.ts),
 * så att de alltid är överens om vad som är ett giltigt svar och vad som har ändrats.
 */
import * as fs from 'fs/promises';
import * as path from 'path';
import type { VersionKey } from '../../src/utils/changelog';

export const CONTENT_DIR = path.join(process.cwd(), 'src', 'content');
export const GY25_DATE_OVERRIDE = process.env.SKOLVERKET_GY25_DATE?.trim();

const API_BASE = 'https://api.skolverket.se/syllabus/v1';
const TIMEOUT_MS = 25_000;
const MAX_ATTEMPTS = 4;
const BASE_DELAY_MS = 500;

export interface SubjectSummary {
  code: string;
  name?: string;
  modifiedDate?: string;
}

export interface SubjectList {
  apiVersion: string;
  apiReleased?: string;
  apiStatus?: string;
  subjects: SubjectSummary[];
  totalElements?: number;
}

export interface LocalSubject {
  code: string;
  modifiedDate: string;
  filePath: string;
}

export interface SubjectDiff {
  added: SubjectSummary[];
  changed: SubjectSummary[];
  removed: LocalSubject[];
  /** GY11-ämnen som saknas i API-listan men ligger kvar som historik. */
  kept: LocalSubject[];
}

function listUrl(version: VersionKey): string {
  if (version === 'gy11') {
    return `${API_BASE}/subjects?schooltype=GY&timespan=LATEST&typeOfSyllabus=SUBJECT_SYLLABUS`;
  }
  const period = GY25_DATE_OVERRIDE ? `date=${encodeURIComponent(GY25_DATE_OVERRIDE)}` : 'timespan=LATEST';
  return `${API_BASE}/subjects?schooltype=GY&${period}&typeOfSyllabus=GRADE_SUBJECT_SYLLABUS`;
}

function subjectUrl(version: VersionKey, code: string): string {
  const base = `${API_BASE}/subjects/${encodeURIComponent(code)}`;
  return version === 'gy25' && GY25_DATE_OVERRIDE ? `${base}?date=${encodeURIComponent(GY25_DATE_OVERRIDE)}` : base;
}

class HttpError extends Error {
  constructor(readonly status: number, url: string) {
    super(`HTTP ${status} from ${url}`);
  }
}

/** Serverfel, för många anrop, avbrott och timeout är värda ett nytt försök. Ett felaktigt svar är det inte. */
function isRetryable(error: unknown): boolean {
  if (error instanceof HttpError) return error.status >= 500 || error.status === 408 || error.status === 429;
  // fetch kastar TypeError vid nätverksfel och TimeoutError från AbortSignal.timeout.
  return error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError');
}

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function requestJson(url: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new HttpError(response.status, url);
  const body = await response.text();
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    // Till exempel en HTML-sida vid underhåll. Hanteras nedan.
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`Unexpected non-JSON response from ${url} (content-type: ${response.headers.get('content-type') ?? 'okänd'})`);
  }
  return data as Record<string, unknown>;
}

export async function fetchJson(url: string): Promise<Record<string, unknown>> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await requestJson(url);
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !isRetryable(error)) throw error;
      const waitMs = Math.round(BASE_DELAY_MS * (2 ** (attempt - 1) + Math.random() * 0.2));
      // stderr, så att `check-updates --json` bara skriver JSON på stdout.
      console.warn(`Request failed (attempt ${attempt}/${MAX_ATTEMPTS}) for ${url}. Retrying in ${waitMs}ms...`);
      await sleep(waitMs);
    }
  }
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Ett tomt, ofullständigt eller felaktigt svar får aldrig tolkas som att alla ämnen har tagits bort. */
export async function fetchSubjectList(version: VersionKey): Promise<SubjectList> {
  const label = version.toUpperCase();
  const list = (await fetchJson(listUrl(version))) as Partial<SubjectList>;
  if (!isNonEmptyString(list.apiVersion)) {
    throw new Error(`${label}: subject list response is missing apiVersion`);
  }
  if (!Array.isArray(list.subjects)) {
    throw new Error(`${label}: subject list response is missing the subjects array`);
  }
  if (list.subjects.length === 0) {
    throw new Error(`${label}: subject list response contains no subjects`);
  }
  if (list.subjects.some(subject => !subject || !isNonEmptyString(subject.code))) {
    throw new Error(`${label}: subject list response contains a subject without code`);
  }
  if (list.totalElements !== undefined && list.totalElements !== list.subjects.length) {
    throw new Error(
      `${label}: subject list response has totalElements=${String(list.totalElements)} but ${list.subjects.length} subjects`,
    );
  }
  return list as SubjectList;
}

export async function fetchSubject(version: VersionKey, code: string): Promise<Record<string, unknown>> {
  const { subject } = await fetchJson(subjectUrl(version, code));
  if (!subject || typeof subject !== 'object') {
    throw new Error(`No subject field in response for ${version}/${code}`);
  }
  // Filen får namn efter svarets kod, så ett annat ämne skulle skriva över fel fil.
  const received = (subject as Record<string, unknown>).code;
  if (received !== code) {
    throw new Error(`Asked for ${version}/${code} but the response contains ${String(received)}`);
  }
  return subject as Record<string, unknown>;
}

/** Lokala ämnen per kod. En fil som inte går att läsa ger fel, annars skulle ämnet se nytt ut. */
export async function loadLocalSubjects(version: VersionKey): Promise<Map<string, LocalSubject>> {
  const dir = path.join(CONTENT_DIR, `${version}-subjects`);
  const result = new Map<string, LocalSubject>();
  let files: string[];
  try {
    files = await fs.readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return result;
    throw error;
  }
  for (const file of files.filter(name => name.endsWith('.json'))) {
    const filePath = path.join(dir, file);
    try {
      const { code, modifiedDate } = JSON.parse(await fs.readFile(filePath, 'utf8')) as Partial<LocalSubject>;
      if (code) result.set(code, { code, modifiedDate: modifiedDate ?? '', filePath });
    } catch (error) {
      throw new Error(`Cannot read local subject ${filePath}: ${(error as Error).message}`);
    }
  }
  return result;
}

/**
 * GY11-ämnen räknas aldrig som borttagna. Skolverkets lista innehåller bara gällande ämnesplaner,
 * och GY11 löper ut i juni 2030. Efter det ska ämnena ligga kvar som historik.
 */
export function diffSubjects(version: VersionKey, live: SubjectSummary[], local: Map<string, LocalSubject>): SubjectDiff {
  const liveCodes = new Set(live.map(subject => subject.code));
  const missing = [...local.values()].filter(subject => !liveCodes.has(subject.code));
  return {
    added: live.filter(subject => !local.has(subject.code)),
    changed: live.filter(subject => {
      const known = local.get(subject.code);
      return known !== undefined && known.modifiedDate !== (subject.modifiedDate ?? '');
    }),
    removed: version === 'gy11' ? [] : missing,
    kept: version === 'gy11' ? missing : [],
  };
}
