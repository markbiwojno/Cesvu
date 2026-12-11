/**
* src/lib/report/disclaimer.ts - the one place the report disclaimer wording lives.
*
* Every report that calculates or interprets data carries it: in full under the title (or
* beside the logo on the Automated Report Generator cover) and in short form in the footer of
* every page. The Cell Commentary and Document Notes reports only reproduce what people wrote,
* so they carry none. Keep this text ASCII so any embedded font can draw it.
*/

export const DISCLAIMER_BASE = 'For reference purposes only. Not audited. May contain errors or omissions.';

/** Footer version, short enough to sit on one line under the file details. */
export const DISCLAIMER_SHORT = 'For reference only. Not audited. May contain errors or omissions.';

const AS_PROVIDED = 'Figures are calculated from the file as provided.';

export type DisclaimerKind = 'general' | 'benford' | 'text';

export interface Disclaimer {
	/** Shown in full on page 1. */
	full: string;
	/** Shown in the footer of every page. */
	short: string;
}

const EXTRA: Record<DisclaimerKind, string> = {
	general: '',
	benford: 'A departure from the expected pattern does not show the data is wrong, and a close fit does not show it is correct.',
	text: 'Groupings, spelling merges and unusual-entry flags are estimates from the wording in this column.'
};

export function reportDisclaimer(kind: DisclaimerKind = 'general'): Disclaimer {
	const parts = [DISCLAIMER_BASE, AS_PROVIDED, EXTRA[kind]].filter((p) => p !== '');
	return { full: parts.join(' '), short: DISCLAIMER_SHORT };
}

/**
 * The small credit printed in the footer of every report (and, on the Automated reports, the Cesvu logo on the cover).
 * The user can switch it off; the disclaimer, hash and timestamp are never affected. Keep it ASCII.
 */
export const CREDIT_TEXT = 'Generated with Cesvu.com';

/** The clickable (underlined) part of the credit; it must be the end of CREDIT_TEXT. */
export const CREDIT_LINK_TEXT = 'Cesvu.com';

/** Where the link goes. A plain address, no tracking. */
export const CREDIT_URL = 'https://cesvu.com';
