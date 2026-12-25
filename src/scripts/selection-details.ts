import { pluralize } from '../utils/plural';

/** Raden under ett valt kort i jämförelseväljaren, till exempel "100p" eller "3 kurser". */
export function selectionDetails(version: 'gy11' | 'gy25', { points, count }: { points?: string; count?: string }): string {
  const parts: string[] = [];
  if (points) parts.push(`${points}p`);
  if (count) parts.push(pluralize(Number(count), version === 'gy11' ? 'kurs' : 'nivå'));
  return parts.join(' · ');
}
