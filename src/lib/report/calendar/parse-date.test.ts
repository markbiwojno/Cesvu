/** Contract dates become real calendar dates, and nothing is guessed. */

import { describe, it, expect } from 'vitest';
import { parseDateText, formatIso, makeIso } from './parse-date.js';

describe('parseDateText', () => {
  it('reads the common written forms', () => {
    expect(parseDateText('March 14, 2023').iso).toBe('2023-03-14');
    expect(parseDateText('Mar. 14th 2023').iso).toBe('2023-03-14');
    expect(parseDateText('14 March 2023').iso).toBe('2023-03-14');
    expect(parseDateText('14th of March, 2023').iso).toBe('2023-03-14');
    expect(parseDateText('the 14th day of March, 2023').iso).toBe('2023-03-14');
    expect(parseDateText('Sept 1, 2024').iso).toBe('2024-09-01');
    expect(parseDateText('2023-03-14').iso).toBe('2023-03-14');
    expect(parseDateText('2023/3/4').iso).toBe('2023-03-04');
  });

  it('reads a numeric date that only works one way', () => {
    expect(parseDateText('03/14/2023').iso).toBe('2023-03-14');
    expect(parseDateText('14/03/2023').iso).toBe('2023-03-14');
    expect(parseDateText('14.03.2023').iso).toBe('2023-03-14');
  });

  it('does not guess when a numeric date can be read two ways', () => {
    const p = parseDateText('03/04/2026');
    expect(p.iso).toBeNull();
    expect(p.ambiguous).toBe(true);
    expect(p.readings).toEqual({ dayFirst: '2026-04-03', monthFirst: '2026-03-04' });
  });

  it('is not ambiguous when both numbers are the same', () => {
    expect(parseDateText('05/05/2026').iso).toBe('2026-05-05');
  });

  it('rejects dates that do not exist', () => {
    expect(parseDateText('February 30, 2024').iso).toBeNull();
    expect(parseDateText('31 April 2024').iso).toBeNull();
    expect(parseDateText('February 29, 2023').iso).toBeNull();
    expect(parseDateText('February 29, 2024').iso).toBe('2024-02-29');
    expect(parseDateText('Smarch 3, 2024').iso).toBeNull();
    expect(parseDateText('not a date').iso).toBeNull();
  });

  it('formats back for display', () => {
    expect(formatIso('2023-03-04')).toBe('Mar 4, 2023');
    expect(makeIso(2024, 13, 1)).toBeNull();
  });
});
