/**
 * src/lib/report/calendar/contract-dates.ts - the candidate dates for the Key Dates Calendar.
 * Pure: page text (and, optionally, the contract lens's labelled dates) in, a list to review out.
 *
 * Only specific calendar dates are listed: a written day, month and year that make a real date.
 * Time periods ("30 days", "12 months") are not, because they are not calendar dates until they
 * count from one. Repeats and file-housekeeping dates (version, revised, printed) are left out and
 * counted, so the screen can say how many. Nothing here decides which date matters. The list can
 * miss dates and clauses, and the user reviews every row.
 */

import { extractKeyFacts, type Fact } from '../key-facts.js';
import type { PageInput } from '../text-context.js';
import { parseDateText } from './parse-date.js';
import { suggestLabel } from './labels.js';

export { REVIEW_NOTICE, NO_DATES_MESSAGE, omittedNote, toEvents, type ReviewedDate } from './contract-events.js';

export interface DateCandidate {
  id: string;
  /** The date exactly as written. */
  text: string;
  page: number | null;
  location: string;
  /** The sentence around it. */
  context: string;
  /** Suggested from the sentence or the contract lens. The user can change it. */
  label: string;
  /** YYYY-MM-DD, or null while an ambiguous date is unresolved. */
  iso: string | null;
  ambiguous: boolean;
  readings: { dayFirst: string; monthFirst: string } | null;
}

/** What was left out of the list, so the screen can say so. */
export interface OmittedCounts {
  /** The same date in the same sentence on the same page, found more than once. */
  repeated: number;
  /** Written like a date but not a real one (30 February). */
  notReal: number;
  /** Dates about the file, not the contract: version, revised, last updated, printed, copyright. */
  fileDates: number;
}

export interface CandidateList {
  dates: DateCandidate[];
  omitted: OmittedCounts;
}

/** Dates from the contract lens: a label and a display value such as "Mar 14, 2023". */
export interface LensDate {
  label: string;
  value: string;
}

/**
 * Words that mark a date as being about the file, not the contract. They must sit directly before
 * the date, with only a version number, a year or separators between ("Last updated: ",
 * "Printed on ", "Version 2.1, "). A sentence such as "This revised agreement is effective on" is
 * not matched.
 */
const FILE_DATE_WORDS =
  /(?:\bversion[\s\dv.,]{0,12}|\brevised|\brevision|\blast (?:updated|modified|saved|revised)|\bupdated|\bcopyright[\s\d,]{0,12}|\u00a9[\s\d,]{0,12}|\bprinted|\bgenerated|\btemplate)(?:\s+(?:on|at|date|as of|in))?[\s:,\-\u2013]*$/i;

/** True when the words just before the date in its sentence mark it as a file date. */
export function isFileDate(f: Pick<Fact, 'text' | 'context'>): boolean {
  const at = f.context.indexOf(f.text);
  if (at < 0) return false;
  return FILE_DATE_WORDS.test(f.context.slice(Math.max(0, at - 40), at));
}

/**
 * Every specific calendar date found in the text. `lensDates` are the contract lens's labelled
 * dates; when one matches a date in the text, its label is used in place of the guessed one.
 */
export function buildCandidates(pages: PageInput[], lensDates: LensDate[] = []): CandidateList {
  const facts = extractKeyFacts(pages, ['date']);
  const lensLabels = new Map<string, string>();
  for (const ld of lensDates) {
    const iso = parseDateText(ld.value).iso;
    if (iso && !lensLabels.has(iso)) lensLabels.set(iso, ld.label);
  }

  const omitted: OmittedCounts = { repeated: 0, notReal: 0, fileDates: 0 };
  const seen = new Set<string>();
  const dates: DateCandidate[] = [];

  for (const f of facts.kinds.find((k) => k.kind === 'date')?.facts ?? []) {
    const p = parseDateText(f.text);
    if (!p.iso && !p.ambiguous) {
      omitted.notReal++;
      continue;
    }
    const key = `${f.page}|${f.text}|${f.context}`;
    if (seen.has(key)) {
      omitted.repeated++;
      continue;
    }
    seen.add(key);
    if (isFileDate(f)) {
      omitted.fileDates++;
      continue;
    }
    dates.push({
      id: `d${dates.length}`,
      text: f.text,
      page: f.page,
      location: f.location,
      context: f.context,
      label: (p.iso ? lensLabels.get(p.iso) : undefined) ?? suggestLabel(f.context),
      iso: p.iso,
      ambiguous: p.ambiguous,
      readings: p.readings
    });
  }
  return { dates, omitted };
}
