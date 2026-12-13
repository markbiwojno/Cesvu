/**
 * src/lib/report/calendar/labels.ts - suggests what a date in a contract is for, from the words
 * in its sentence. A guess only: the user reviews and can change every label.
 */

/** The first matching keyword wins, so the more specific ones come first. */
const LABEL_RULES: Array<[RegExp, string]> = [
  [/\bnotice of (?:non-?renewal|termination)|\bnon-?renewal|\bnotice period/i, 'Notice deadline'],
  [/\bauto(?:matic(?:ally)?)?[- ]?renew|\brenew(?:s|al|ed)?\b/i, 'Renewal'],
  [/\bexpir(?:e|es|ed|ation|y)\b|\bend date\b/i, 'Expiration'],
  [/\bterminat/i, 'Termination'],
  [/\beffective\b|\bcommenc|\bstart date\b|\bbegin/i, 'Effective'],
  [/\b(?:payment|invoice)s?\b.*\bdue\b|\bdue (?:date|on)\b|\bpayable\b/i, 'Payment due'],
  [/\bdeliver/i, 'Delivery'],
  [/\bexecut|\bsigned\b|\bdated\b|\bentered into\b|\bas of\b/i, 'Signed'],
  [/\bdeadline\b|\bno later than\b|\bon or before\b/i, 'Deadline']
];

export const DEFAULT_LABEL = 'Date in contract';

export function suggestLabel(context: string): string {
  for (const [re, label] of LABEL_RULES) if (re.test(context)) return label;
  return DEFAULT_LABEL;
}
