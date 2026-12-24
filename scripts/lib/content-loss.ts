/**
 * Hittar texter som har försvunnit eller krympt kraftigt mellan den lokala versionen av ett ämne och
 * Skolverkets. API:t har skickat ämnen utan centralt innehåll (NATV i november 2026) och med bara
 * inledningsmeningen kvar (ATVO i oktober 2026), och då ska inget sparas utan att någon har tittat.
 */

/** En text som blir kortare än så här räknas som förlorad. ATVO blev 3 %, ingen riktig ändring har gått under 85 %. */
const MIN_SHARE = 0.5;

interface TextHolder {
  text?: unknown;
}

interface SubjectLike {
  purpose?: unknown;
  knowledgeRequirements?: unknown;
  courses?: unknown;
}

interface CourseLike {
  code?: unknown;
  centralContent?: TextHolder;
  knowledgeRequirements?: unknown;
}

/** Antal tecken utan taggar och blanksteg, så att ändrad HTML inte räknas. */
function textLength(value: unknown): number {
  return typeof value === 'string' ? value.replace(/<[^>]*>|&nbsp;|\s+/g, '').length : 0;
}

function criteriaLength(value: unknown): number {
  return Array.isArray(value) ? value.reduce((sum: number, item: TextHolder | null) => sum + textLength(item?.text), 0) : 0;
}

function coursesByCode(subject: SubjectLike | null): Map<string, CourseLike> {
  const courses = Array.isArray(subject?.courses) ? (subject.courses as CourseLike[]) : [];
  return new Map(courses.map(course => [String(course.code), course]));
}

/** Beskriver varje förlust i klartext. `before` är null för ett nytt ämne. Tom lista betyder att allt finns kvar. */
export function findContentLosses(before: SubjectLike | null, after: SubjectLike): string[] {
  const losses: string[] = [];
  const compare = (label: string, oldLength: number, newLength: number) => {
    if (oldLength > 0 && newLength < oldLength * MIN_SHARE) {
      losses.push(newLength === 0 ? `${label} saknas` : `${label} har krympt från ${oldLength} till ${newLength} tecken`);
    }
  };

  compare('syftet', textLength(before?.purpose), textLength(after.purpose));
  compare('betygskriterierna', criteriaLength(before?.knowledgeRequirements), criteriaLength(after.knowledgeRequirements));

  const oldCourses = coursesByCode(before);
  const newCourses = coursesByCode(after);
  for (const [code, course] of newCourses) {
    const old = oldCourses.get(code);
    const newLength = textLength(course.centralContent?.text);
    if (!old) {
      if (newLength === 0) losses.push(`${code}: ny utan centralt innehåll`);
      continue;
    }
    compare(`${code}: centralt innehåll`, textLength(old.centralContent?.text), newLength);
    compare(`${code}: betygskriterierna`, criteriaLength(old.knowledgeRequirements), criteriaLength(course.knowledgeRequirements));
  }
  for (const code of oldCourses.keys()) {
    if (!newCourses.has(code)) losses.push(`${code}: finns inte längre`);
  }
  return losses;
}
