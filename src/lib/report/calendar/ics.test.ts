/** The .ics file follows the format rules calendar apps depend on. */

import { describe, it, expect } from 'vitest';
import { buildIcs, escapeText, foldLine, eventUid, type IcsEvent } from './ics.js';

const NOW = new Date(Date.UTC(2026, 0, 2, 3, 4, 5));
const ev = (over: Partial<IcsEvent> = {}): IcsEvent => ({ date: '2026-06-30', summary: 'Renewal: Lease', uidSeed: 'Lease|Page 2|June 30, 2026', ...over });

describe('escapeText', () => {
  it('escapes backslash, semicolon, comma and newlines', () => {
    expect(escapeText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne');
    expect(escapeText('x\r\ny')).toBe('x\\ny');
  });
});

describe('foldLine', () => {
  it('leaves a short line alone', () => {
    expect(foldLine('SUMMARY:short')).toBe('SUMMARY:short');
  });

  it('folds at 75 octets and unfolds to the original', () => {
    const line = 'DESCRIPTION:' + 'word '.repeat(60);
    const folded = foldLine(line);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    expect(parts.slice(1).every((p) => p.startsWith(' '))).toBe(true);
    expect(parts[0] + parts.slice(1).map((p) => p.slice(1)).join('')).toBe(line);
  });

  it('never splits a multi-byte character', () => {
    const line = 'SUMMARY:' + '\u00e9\u4e2d\u{1F600}'.repeat(30);
    const folded = foldLine(line);
    const parts = folded.split('\r\n');
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    expect(parts[0] + parts.slice(1).map((p) => p.slice(1)).join('')).toBe(line);
  });
});

describe('buildIcs', () => {
  it('writes a valid all-day calendar with CRLF line ends', () => {
    const out = buildIcs([ev()], { now: NOW, name: 'Lease dates' });
    expect(out.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(out.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(out).not.toMatch(/[^\r]\n/);
    expect(out).toContain('DTSTART;VALUE=DATE:20260630');
    expect(out).toContain('DTEND;VALUE=DATE:20260701');
    expect(out).toContain('DTSTAMP:20260102T030405Z');
    expect(out).toContain('X-WR-CALNAME:Lease dates');
    expect(out.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(out.match(/END:VEVENT/g)).toHaveLength(1);
  });

  it('ends an event on the first of the next month and the next year correctly', () => {
    expect(buildIcs([ev({ date: '2026-12-31' })], { now: NOW })).toContain('DTEND;VALUE=DATE:20270101');
    expect(buildIcs([ev({ date: '2024-02-29' })], { now: NOW })).toContain('DTEND;VALUE=DATE:20240301');
  });

  it('escapes the summary and description', () => {
    const out = buildIcs([ev({ summary: 'Pay, then; sign', description: 'Line 1\nLine 2' })], { now: NOW });
    expect(out).toContain('SUMMARY:Pay\\, then\\; sign');
    expect(out).toContain('DESCRIPTION:Line 1\\nLine 2');
  });

  it('adds one reminder per requested day count', () => {
    const out = buildIcs([ev({ alarmDaysBefore: [30, 7, 0] })], { now: NOW });
    expect(out.match(/BEGIN:VALARM/g)).toHaveLength(3);
    expect(out).toContain('TRIGGER:-P29DT15H');
    expect(out).toContain('TRIGGER:-P6DT15H');
    expect(out).toContain('TRIGGER:PT9H');
  });

  it('ignores a bad reminder value', () => {
    const out = buildIcs([ev({ alarmDaysBefore: [-1, 1.5] })], { now: NOW });
    expect(out).not.toContain('VALARM');
  });

  it('rejects a date that is not YYYY-MM-DD', () => {
    expect(() => buildIcs([ev({ date: '30/06/2026' })])).toThrow();
  });

  it('writes an empty calendar for no events', () => {
    const out = buildIcs([], { now: NOW });
    expect(out).not.toContain('VEVENT');
    expect(out).toContain('END:VCALENDAR');
  });

  it('keeps every line within 75 octets', () => {
    const out = buildIcs([ev({ description: 'x'.repeat(400) })], { now: NOW });
    for (const line of out.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});

describe('eventUid', () => {
  it('is stable for the same event and different for another', () => {
    expect(eventUid(ev())).toBe(eventUid(ev()));
    expect(eventUid(ev())).not.toBe(eventUid(ev({ date: '2026-07-01' })));
    expect(eventUid(ev())).not.toBe(eventUid(ev({ uidSeed: 'Other|Page 2|June 30, 2026' })));
    expect(eventUid(ev())).toMatch(/^[0-9a-f]{16}@cesvu\.com$/);
  });
});
