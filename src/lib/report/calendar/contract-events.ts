/**
 * src/lib/report/calendar/contract-events.ts - the wording and the event builder for the Key
 * Dates Calendar. Pure: reviewed rows in, calendar events out.
 */

import { formatIso } from './parse-date.js';
import type { IcsEvent } from './ics.js';

/** Shown above the review list and written into every event. */
export const REVIEW_NOTICE =
  'This list may not catch every key date or clause in the contract. Review the contract yourself before relying on it. It is not a substitute for legal counsel.';

/** The sentence shown when no specific date was found. */
export const NO_DATES_MESSAGE =
  'No specific calendar dates were found in this contract. It may state its terms relative to a date that is not filled in, such as "from the Effective Date". Check the contract yourself.';

export interface OmittedTotals {
  repeated: number;
  notReal: number;
  fileDates: number;
}

/** "3 dates not listed: 2 repeated, 1 not a real date." or '' when nothing was left out. */
export function omittedNote(o: OmittedTotals): string {
  const total = o.repeated + o.notReal + o.fileDates;
  if (total === 0) return '';
  const parts: string[] = [];
  if (o.repeated) parts.push(`${o.repeated} repeated`);
  if (o.notReal) parts.push(`${o.notReal} not a real date`);
  if (o.fileDates) parts.push(`${o.fileDates} about the file, such as a version or print date`);
  return `${total} date${total === 1 ? '' : 's'} not listed: ${parts.join(', ')}.`;
}

/** One row the user has reviewed and ticked. */
export interface ReviewedDate {
  iso: string;
  label: string;
  /** Where it came from, shown in the event description. */
  source: { text: string; location: string; context: string };
}

const EVENT_NOTE = 'Check this against the contract. This list may not include every key date or clause. Not legal advice.';

/** Build calendar events from the rows the user ticked. Rows without a date or a label are left out. */
export function toEvents(rows: ReviewedDate[], documentName: string, reminderDays: number[]): IcsEvent[] {
  return rows
    .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.iso) && r.label.trim() !== '')
    .map((r) => {
      const label = r.label.trim();
      const description = [
        `${label} (${formatIso(r.iso)})`,
        `Document: ${documentName}`,
        `Written in the contract as: ${r.source.text}`,
        `${r.source.location}: "${r.source.context}"`,
        EVENT_NOTE
      ].join('\n');
      return {
        date: r.iso,
        summary: `${label}: ${documentName}`,
        description,
        alarmDaysBefore: reminderDays,
        uidSeed: `${documentName}|${r.source.location}|${r.source.text}`
      };
    });
}
