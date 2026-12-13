/**
 * src/lib/report/calendar/ics.ts - writes an iCalendar (.ics) file of all-day events. Pure: events
 * in, text out. Follows RFC 5545: CRLF line ends, text escaping, and lines folded at 75 octets
 * (never inside a multi-byte character). Event ids are stable, so importing the same file again
 * updates the events in most calendar apps and does not duplicate them.
 */

export interface IcsEvent {
  /** YYYY-MM-DD. */
  date: string;
  summary: string;
  description?: string;
  /** Reminders, as whole days before the event. 0 = on the day. */
  alarmDaysBefore?: number[];
  /** Makes the id stable for the same document, date and summary. */
  uidSeed: string;
}

export interface IcsOptions {
  /** Calendar name shown by some apps. */
  name?: string;
  /** The moment the file was made. Passed in so output is reproducible in tests. */
  now?: Date;
}

const CRLF = '\r\n';

/** Escape TEXT values: backslash, semicolon, comma and newlines. */
export function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

const encoder = new TextEncoder();

/** Fold a content line at 75 octets. Continuation lines start with one space. */
export function foldLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let size = 0;
  let limit = 75;
  for (const ch of line) {
    const n = encoder.encode(ch).length;
    if (size + n > limit) {
      parts.push(current);
      current = '';
      size = 0;
      limit = 74; // the leading space of a continuation line counts
    }
    current += ch;
    size += n;
  }
  parts.push(current);
  return parts.join(CRLF + ' ');
}

/** A small stable 32-bit hash, as 8 hex digits. Not for security: it only makes ids repeatable. */
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (const b of encoder.encode(s)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function eventUid(e: Pick<IcsEvent, 'date' | 'summary' | 'uidSeed'>): string {
  const key = `${e.uidSeed}|${e.date}|${e.summary}`;
  // Two different hashes of the same key keep collisions very unlikely.
  return `${fnv1a(key)}${fnv1a(key.split('').reverse().join(''))}@cesvu.com`;
}

const compact = (iso: string) => iso.replace(/-/g, '');

/** The day after an ISO date (an all-day event ends the next day, exclusive). */
function nextDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  return `${t.getUTCFullYear()}${String(t.getUTCMonth() + 1).padStart(2, '0')}${String(t.getUTCDate()).padStart(2, '0')}`;
}

function stamp(d: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

/** Build the .ics text. Throws on an event whose date is not YYYY-MM-DD. */
export function buildIcs(events: IcsEvent[], options: IcsOptions = {}): string {
  const now = options.now ?? new Date();
  const lines: string[] = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cesvu//Key Dates//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  if (options.name) lines.push(`X-WR-CALNAME:${escapeText(options.name)}`);

  for (const e of events) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) throw new Error(`Event date must be YYYY-MM-DD: ${e.date}`);
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${eventUid(e)}`);
    lines.push(`DTSTAMP:${stamp(now)}`);
    lines.push(`DTSTART;VALUE=DATE:${compact(e.date)}`);
    lines.push(`DTEND;VALUE=DATE:${nextDay(e.date)}`);
    lines.push(`SUMMARY:${escapeText(e.summary)}`);
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    lines.push('TRANSP:TRANSPARENT');
    for (const days of e.alarmDaysBefore ?? []) {
      if (!Number.isInteger(days) || days < 0) continue;
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${escapeText(days === 0 ? e.summary : `${e.summary} (in ${days} day${days === 1 ? '' : 's'})`)}`);
      // An all-day event starts at midnight, so a reminder N days before fires at 9:00 that day.
      lines.push(days === 0 ? 'TRIGGER:PT9H' : `TRIGGER:-P${days - 1}DT15H`);
      lines.push('END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join(CRLF) + CRLF;
}
