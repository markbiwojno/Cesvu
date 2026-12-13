/** What the Key Dates Calendar leaves out, and the events it builds. */

import { describe, it, expect } from 'vitest';
import { buildCandidates, isFileDate } from './contract-dates.js';
import { toEvents, REVIEW_NOTICE, omittedNote } from './contract-events.js';
import { suggestLabel, DEFAULT_LABEL } from './labels.js';

describe('what is left out', () => {
  it('drops a date that is not a real one, and counts it', () => {
    const r = buildCandidates([{ page: 1, text: 'Payment is due on February 30, 2024 and again on April 2, 2024.' }]);
    expect(r.dates.map((d) => d.text)).toEqual(['April 2, 2024']);
    expect(r.omitted.notReal).toBe(1);
  });

  it('collapses the same date in the same sentence on the same page', () => {
    const sentence = 'The renewal date is April 2, 2024.';
    const r = buildCandidates([{ page: 9, text: `${sentence} ${sentence}` }]);
    expect(r.dates).toHaveLength(1);
    expect(r.omitted.repeated).toBe(1);
  });

  it('keeps the same date on a different page or in a different sentence', () => {
    const r = buildCandidates([
      { page: 1, text: 'Renewal is on April 2, 2024.' },
      { page: 2, text: 'Renewal is on April 2, 2024.' },
      { page: 2, text: 'Payment is due on April 2, 2024.' }
    ]);
    expect(r.dates).toHaveLength(3);
    expect(r.omitted.repeated).toBe(0);
  });

  it('drops dates about the file and counts them', () => {
    const r = buildCandidates([
      { page: 1, text: 'Version 2.1, last updated March 3, 2022. Printed on 1 May 2023. Copyright 2021, revised June 5, 2021.' },
      { page: 2, text: 'The agreement ends on December 31, 2026.' }
    ]);
    expect(r.dates.map((d) => d.text)).toEqual(['December 31, 2026']);
    expect(r.omitted.fileDates).toBe(3);
  });

  it('keeps a contract date when "revised" is elsewhere in the sentence', () => {
    const r = buildCandidates([{ page: 1, text: 'This revised agreement is effective on June 1, 2025.' }]);
    expect(r.dates.map((d) => d.text)).toEqual(['June 1, 2025']);
  });

  it('recognises file dates by the words just before the date', () => {
    expect(isFileDate({ text: 'May 1, 2020', context: 'Last updated May 1, 2020' })).toBe(true);
    expect(isFileDate({ text: 'May 1, 2020', context: 'Payment is due May 1, 2020' })).toBe(false);
    expect(isFileDate({ text: 'May 1, 2020', context: 'no such text' })).toBe(false);
  });

  it('writes a plain note about what was left out', () => {
    expect(omittedNote({ repeated: 0, notReal: 0, fileDates: 0 })).toBe('');
    expect(omittedNote({ repeated: 2, notReal: 1, fileDates: 0 })).toBe('3 dates not listed: 2 repeated, 1 not a real date.');
    expect(omittedNote({ repeated: 0, notReal: 0, fileDates: 1 })).toMatch(/^1 date not listed: 1 about the file/);
  });
});

describe('labels', () => {
  it('picks the most specific label first', () => {
    expect(suggestLabel('Notice of non-renewal must be given by')).toBe('Notice deadline');
    expect(suggestLabel('This agreement renews on')).toBe('Renewal');
    expect(suggestLabel('Either party may terminate')).toBe('Termination');
    expect(suggestLabel('Something else entirely')).toBe(DEFAULT_LABEL);
  });
});

describe('toEvents', () => {
  const row = { iso: '2026-03-13', label: 'Expiration', source: { text: 'March 13, 2026', location: 'Page 2', context: 'The term expires on March 13, 2026.' } };

  it('builds an event that carries the source and the review warning', () => {
    const [e] = toEvents([row], 'Lease.pdf', [30, 7]);
    expect(e.date).toBe('2026-03-13');
    expect(e.summary).toBe('Expiration: Lease.pdf');
    expect(e.description).toContain('Page 2');
    expect(e.description).toContain('The term expires on March 13, 2026.');
    expect(e.description).toContain('may not include every key date or clause');
    expect(e.description).toContain('Not legal advice');
    expect(e.alarmDaysBefore).toEqual([30, 7]);
  });

  it('leaves out rows with no date or no label', () => {
    expect(toEvents([{ ...row, iso: '' }, { ...row, label: '   ' }], 'x.pdf', [])).toEqual([]);
  });

  it('has a notice that says review is still needed', () => {
    expect(REVIEW_NOTICE).toMatch(/may not catch every key date or clause/);
    expect(REVIEW_NOTICE).toMatch(/Review the contract yourself/);
  });
});
