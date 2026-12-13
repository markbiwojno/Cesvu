/** Candidates for the Key Dates Calendar: specific calendar dates only, listed with context. */

import { describe, it, expect } from 'vitest';
import { buildCandidates } from './contract-dates.js';
import { NO_DATES_MESSAGE } from './contract-events.js';
import type { PageInput } from '../text-context.js';

const PAGES: PageInput[] = [
  { page: 1, text: 'This Agreement is effective as of March 14, 2023 between the parties and is signed in full.' },
  { page: 2, text: 'The term expires on March 13, 2026. It renews automatically unless notice is given sixty (60) days before renewal. Invoices are due within 30 days. Received on 03/04/2026.' }
];

describe('buildCandidates', () => {
  const c = buildCandidates(PAGES);

  it('lists every date with its page and sentence', () => {
    expect(c.dates.map((d) => d.text)).toEqual(['March 14, 2023', 'March 13, 2026', '03/04/2026']);
    expect(c.dates[0].page).toBe(1);
    expect(c.dates[0].context).toContain('effective as of March 14, 2023');
    expect(c.dates[1].page).toBe(2);
  });

  it('lists no time periods at all', () => {
    expect(c).not.toHaveProperty('durations');
    expect(c.dates.some((d) => /days|months|years/i.test(d.text))).toBe(false);
  });

  it('resolves clear dates and leaves an ambiguous one open', () => {
    expect(c.dates[0].iso).toBe('2023-03-14');
    expect(c.dates[2].iso).toBeNull();
    expect(c.dates[2].ambiguous).toBe(true);
    expect(c.dates[2].readings?.monthFirst).toBe('2026-03-04');
  });

  it('suggests a label from the sentence', () => {
    expect(c.dates[0].label).toBe('Effective');
    expect(c.dates[1].label).toBe('Expiration');
  });

  it('prefers the contract lens label when its date matches', () => {
    expect(buildCandidates(PAGES, [{ label: 'Execution', value: 'Mar 14, 2023' }]).dates[0].label).toBe('Execution');
  });

  it('works for a document without pages', () => {
    const one = buildCandidates([{ page: null, text: 'Signed on June 1, 2025.' }]);
    expect(one.dates[0].page).toBeNull();
    expect(one.dates[0].iso).toBe('2025-06-01');
  });
});

describe('a contract with only relative terms', () => {
  const rel = buildCandidates([
    { page: 4, text: '"Minimum Term" means the period of 12 months beginning on the Effective Date; payment is due within 30 days.' }
  ]);

  it('finds no dates and no time periods', () => {
    expect(rel.dates).toEqual([]);
    expect(rel.omitted).toEqual({ repeated: 0, notReal: 0, fileDates: 0 });
  });

  it('has a message that explains why', () => {
    expect(NO_DATES_MESSAGE).toMatch(/No specific calendar dates/);
    expect(NO_DATES_MESSAGE).toMatch(/Effective Date/);
  });
});
