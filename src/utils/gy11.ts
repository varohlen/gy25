import { getCollection } from 'astro:content';
import { toSvDate } from './changelog';

type EndDate = { iso: string; text: string } | null;

let cached: Promise<EndDate> | undefined;

/**
 * Latest endDate among GY11 subjects (the end of the transition period), read at build time.
 * Returns ISO date (YYYY-MM-DD) and Swedish text, e.g. "30 juni 2030", or null if missing.
 *
 * Computed once per build: the GY11 banner is on every GY11 page, and getCollection copies all
 * subjects on each call.
 */
export function getGy11EndDate(): Promise<EndDate> {
  return (cached ??= computeGy11EndDate());
}

async function computeGy11EndDate(): Promise<EndDate> {
  const subjects = await getCollection('gy11-subjects');
  const latest = subjects
    .map(s => s.data.endDate?.slice(0, 10))
    .filter((d): d is string => !!d)
    .sort()
    .at(-1);
  if (!latest) return null;
  // Noon UTC so the date does not shift with the build machine's time zone
  return { iso: latest, text: toSvDate(`${latest}T12:00:00Z`) };
}
