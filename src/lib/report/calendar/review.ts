/**
 * src/lib/report/calendar/review.ts - the state of the review step, without the screen. Pure:
 * the candidate list and the user's edits in, the rows that become calendar events out.
 *
 * Nothing leaves this module unreviewed: an ambiguous date has no value until the user picks a
 * reading.
 */

import type { CandidateList, DateCandidate, ReviewedDate } from './contract-dates.js';
import { DEFAULT_LABEL } from './labels.js';

export type Choice = '' | 'dayFirst' | 'monthFirst';

export interface DateEdit {
  checked: boolean;
  label: string;
  /** Only used for an ambiguous date. */
  choice: Choice;
}

/** The date the row stands for now, or null while an ambiguous date is unresolved. */
export function resolveIso(c: DateCandidate, choice: Choice): string | null {
  if (c.iso) return c.iso;
  if (c.ambiguous && c.readings && choice) return c.readings[choice];
  return null;
}

/** A date starts ticked only when it is clear and the sentence gave it a specific label. */
export function initialDateEdit(c: DateCandidate): DateEdit {
  return { checked: c.iso !== null && c.label !== DEFAULT_LABEL, label: c.label, choice: '' };
}

export function initialEdits(list: CandidateList): Record<string, DateEdit> {
  return Object.fromEntries(list.dates.map((c) => [c.id, initialDateEdit(c)]));
}

/** The ticked rows that have a real date and a label, ready for toEvents, in date order. */
export function reviewedRows(list: CandidateList, edits: Record<string, DateEdit>): ReviewedDate[] {
  const rows: ReviewedDate[] = [];
  for (const c of list.dates) {
    const e = edits[c.id];
    if (!e?.checked) continue;
    const iso = resolveIso(c, e.choice);
    if (!iso) continue;
    rows.push({ iso, label: e.label, source: { text: c.text, location: c.location, context: c.context } });
  }
  return rows.sort((a, b) => a.iso.localeCompare(b.iso));
}

/** Ticked rows that cannot become an event yet, so the screen can say why the count is lower. */
export function unresolvedCount(list: CandidateList, edits: Record<string, DateEdit>): number {
  return list.dates.filter((c) => edits[c.id]?.checked && !resolveIso(c, edits[c.id].choice)).length;
}

/** The file name for the download: the document's name without its extension. */
export function calendarFileName(documentName: string): string {
  const base = documentName.replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').trim() || 'contract';
  return `${base}-key-dates.ics`;
}
