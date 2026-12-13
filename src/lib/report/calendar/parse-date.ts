/**
 * src/lib/report/calendar/parse-date.ts - turns a date as written in a contract into a real
 * calendar date. Pure and deterministic. It never guesses: a numeric date that can be read two
 * ways (03/04/2026) comes back ambiguous, with both readings, and the user chooses.
 *
 * Dates are plain "YYYY-MM-DD" strings. There is no time of day and no time zone, because a
 * contract date is a calendar day.
 */

export interface ParsedDate {
  /** The date as YYYY-MM-DD, or null when the text is ambiguous or not a real date. */
  iso: string | null;
  /** True when the text can be read two ways. `readings` then holds both. */
  ambiguous: boolean;
  /** The two readings of an ambiguous date: day first and month first. */
  readings: { dayFirst: string; monthFirst: string } | null;
}

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** January = 1. Accepts a full name or a three-letter (or "sept") abbreviation. */
export function monthNumber(name: string): number | null {
  const n = name.toLowerCase().replace(/\./g, '');
  if (n.length < 3) return null;
  const idx = MONTH_NAMES.findIndex((m) => m === n || (m.startsWith(n) && (n.length === 3 || n === 'sept')));
  return idx >= 0 ? idx + 1 : null;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** YYYY-MM-DD for a real calendar day, or null (31 April, 29 February in a common year, ...). */
export function makeIso(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const NONE: ParsedDate = { iso: null, ambiguous: false, readings: null };
const ok = (iso: string | null): ParsedDate => (iso ? { iso, ambiguous: false, readings: null } : NONE);

const MONTH_WORD = '([A-Za-z]{3,9})';
const ORD = '(?:st|nd|rd|th)?';

/** Parse a date as written. Returns ambiguous, with both readings, for 03/04/2026. */
export function parseDateText(raw: string): ParsedDate {
  const s = raw.replace(/[\s\u00a0]+/g, ' ').trim().replace(/[.,;]+$/, '');
  let m: RegExpExecArray | null;

  // the 14th day of March, 2023
  m = new RegExp(`^(?:the )?(\\d{1,2})${ORD} day of ${MONTH_WORD}\\.?,? (\\d{4})$`, 'i').exec(s);
  if (m) {
    const mo = monthNumber(m[2]);
    return mo ? ok(makeIso(+m[3], mo, +m[1])) : NONE;
  }
  // March 14, 2023 / Mar. 14th 2023
  m = new RegExp(`^${MONTH_WORD}\\.? (\\d{1,2})${ORD},? (\\d{4})$`, 'i').exec(s);
  if (m) {
    const mo = monthNumber(m[1]);
    return mo ? ok(makeIso(+m[3], mo, +m[2])) : NONE;
  }
  // 14 March 2023 / 14th of March, 2023
  m = new RegExp(`^(\\d{1,2})${ORD} (?:of )?${MONTH_WORD}\\.?,? (\\d{4})$`, 'i').exec(s);
  if (m) {
    const mo = monthNumber(m[2]);
    return mo ? ok(makeIso(+m[3], mo, +m[1])) : NONE;
  }
  // 2023-03-14 / 2023/03/14 / 2023.03.14 (year first is always year-month-day)
  m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) return ok(makeIso(+m[1], +m[2], +m[3]));
  // 14.03.2023: a dotted date is day first by convention
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s);
  if (m) return ok(makeIso(+m[3], +m[2], +m[1]));
  // 03/14/2023 or 14-03-2023
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    const y = +m[3];
    const dayFirst = makeIso(y, b, a);
    const monthFirst = makeIso(y, a, b);
    if (dayFirst && monthFirst && a !== b) {
      return { iso: null, ambiguous: true, readings: { dayFirst, monthFirst } };
    }
    return ok(dayFirst ?? monthFirst);
  }
  return NONE;
}

/** "Mar 14, 2023" for an ISO date, for showing back to the user. */
export function formatIso(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const name = MONTH_NAMES[+m[2] - 1];
  return `${name.charAt(0).toUpperCase()}${name.slice(1, 3)} ${+m[3]}, ${m[1]}`;
}
