/** The review step: nothing becomes an event until the user has settled it. */

import { describe, it, expect } from 'vitest';
import { buildCandidates } from './contract-dates.js';
import { initialEdits, reviewedRows, resolveIso, unresolvedCount, calendarFileName } from './review.js';

const PAGES = [
  { page: 1, text: 'This Agreement is effective as of March 14, 2023.' },
  { page: 2, text: 'The term expires on March 13, 2026. Received 03/04/2026.' }
];

function setup() {
  const list = buildCandidates(PAGES);
  return { list, edits: initialEdits(list) };
}

describe('initial state', () => {
  it('ticks clear dates with a specific label, and leaves ambiguous ones unticked', () => {
    const { list, edits } = setup();
    const byText = (t: string) => edits[list.dates.find((d) => d.text === t)!.id];
    expect(byText('March 14, 2023').checked).toBe(true);
    expect(byText('March 13, 2026').checked).toBe(true);
    expect(byText('03/04/2026').checked).toBe(false);
  });
});

describe('reviewedRows', () => {
  it('returns the ticked dates in date order', () => {
    const { list, edits } = setup();
    expect(reviewedRows(list, edits).map((r) => r.iso)).toEqual(['2023-03-14', '2026-03-13']);
  });

  it('keeps an ambiguous date out until a reading is chosen', () => {
    const { list, edits } = setup();
    const amb = list.dates.find((d) => d.ambiguous)!;
    edits[amb.id].checked = true;
    expect(reviewedRows(list, edits)).toHaveLength(2);
    expect(unresolvedCount(list, edits)).toBe(1);
    edits[amb.id].choice = 'dayFirst';
    expect(resolveIso(amb, 'dayFirst')).toBe('2026-04-03');
    expect(reviewedRows(list, edits).map((r) => r.iso)).toContain('2026-04-03');
    expect(unresolvedCount(list, edits)).toBe(0);
  });

  it('leaves out an unticked date and uses an edited label', () => {
    const { list, edits } = setup();
    edits[list.dates[0].id].label = 'Start of term';
    expect(reviewedRows(list, edits)[0].label).toBe('Start of term');
    for (const e of Object.values(edits)) e.checked = false;
    expect(reviewedRows(list, edits)).toEqual([]);
  });
});

describe('calendarFileName', () => {
  it('drops the extension and unsafe characters', () => {
    expect(calendarFileName('Lease Agreement.pdf')).toBe('Lease Agreement-key-dates.ics');
    expect(calendarFileName('a/b:c?.docx')).toBe('abc-key-dates.ics');
    expect(calendarFileName('???')).toBe('contract-key-dates.ics');
  });
});
