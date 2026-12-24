/**
 * Underlaget för jämförelsesidorna, en liten post per ämne, kurs och nivå.
 *
 * Bygget skriver varje post till /compare-data/<version>/<kod>.json. Workern hämtar bara de två
 * poster som jämförs, i stället för att läsa in alla ämnen.
 */
import type { CollectionEntry } from 'astro:content';

export type Version = 'gy11' | 'gy25';

type Subject = CollectionEntry<'gy11-subjects'>['data'] | CollectionEntry<'gy25-subjects'>['data'];
type Course = NonNullable<Subject['courses']>[number];

export interface ComparisonSubject extends Pick<Subject, 'code' | 'name' | 'description' | 'purpose'> {
  kind: 'subject';
  courses: Pick<Course, 'code' | 'name' | 'points'>[];
}

/** En GY11-kurs eller en GY25-nivå. */
export interface ComparisonCourse
  extends Pick<Course, 'code' | 'name' | 'points' | 'description' | 'centralContent' | 'knowledgeRequirements'> {
  kind: 'course';
  subject: Pick<Subject, 'code' | 'name'>;
}

export type ComparisonItem = ComparisonSubject | ComparisonCourse;

/** Alla poster för en version, med koden i gemener som nyckel. */
export function comparisonItems(subjects: Subject[]): Map<string, ComparisonItem> {
  const items = new Map<string, ComparisonItem>();
  const add = (item: ComparisonItem) => {
    const key = item.code.toLowerCase();
    if (items.has(key)) throw new Error(`Koden ${item.code} används av mer än ett ämne eller en kurs`);
    items.set(key, item);
  };

  for (const subject of subjects) {
    const { code, name, description, purpose, courses = [] } = subject;
    add({
      kind: 'subject',
      code,
      name,
      description,
      purpose,
      courses: courses.map((course) => ({ code: course.code, name: course.name, points: course.points })),
    });
    for (const course of courses) {
      add({
        kind: 'course',
        code: course.code,
        name: course.name,
        points: course.points,
        description: course.description,
        centralContent: course.centralContent,
        // I GY25 gäller betygskriterierna hela ämnet, i GY11 den enskilda kursen.
        knowledgeRequirements:
          subject.version === 'gy25' ? subject.knowledgeRequirements : course.knowledgeRequirements,
        subject: { code, name },
      });
    }
  }
  return items;
}

/** Adressen till en post. Koden kommer från webbadressen och kan innehålla vad som helst. */
export function comparisonDataPath(version: Version, code: string): string {
  return `/compare-data/${version}/${encodeURIComponent(code.toLowerCase())}.json`;
}
