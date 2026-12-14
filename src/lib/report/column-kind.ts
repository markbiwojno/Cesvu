/**
 * src/lib/report/column-kind.ts — tells an AMOUNT (a quantity: dollars, jobs, kilos) from a
 * CODE (a label that happens to be written with digits: NAICS, ZIP, FIPS, an account id).
 *
 * The size of a code means nothing (311000 is not "more" than 111000), so a code must never be
 * used as a number — not as a line fitted through, not in a sum. It can only name a category.
 *
 * Detection is a hint, not a verdict: the header words below, or values that are whole numbers
 * all written with the same number of digits. The modal shows the result as a badge and lets the
 * user override it.
 */

import { tokenizeHeader } from './column-heuristics.js';

export type ColumnKind = 'amount' | 'code';

/** Header words that name a label rather than a quantity (stricter than column-heuristics, so
 *  "Number of Jobs" is still an amount). */
const CODE_TOKENS = new Set([
	'code',
	'zip',
	'postal',
	'naics',
	'sic',
	'fips',
	'cusip',
	'duns',
	'ein',
	'sku',
	'id',
	'phone',
	'isbn'
]);

/** Share of values that must be whole numbers of one length to call a column code-like. */
const SAME_LENGTH_SHARE = 0.95;
const MIN_CODE_DIGITS = 4;

/** Code words that are safe to recognise at the START of a run-together word ("NAICSCode"). */
const CODE_PREFIXES = ['naics', 'fips', 'cusip'];

export function headerLooksLikeCode(name: string): boolean {
	return tokenizeHeader(name).some(
		(t) =>
			CODE_TOKENS.has(t) ||
			// An all-capitals acronym runs into the next word ("NAICSCode" → "naicscode").
			(t.length > 4 && t.endsWith('code')) ||
			CODE_PREFIXES.some((p) => t.startsWith(p))
	);
}

/** Header words that name a quantity. These win over the values guess (a column of 50/75/85 is a
 *  percentage, not a code). Long words also match the end of a run-together word ("SBAGuarantyPercentage"). */
const AMOUNT_WORDS = ['percent', 'percentage', 'pct', 'amount', 'amt', 'term', 'count', 'total', 'jobs', 'balance', 'price', 'cost', 'fee', 'rate', 'qty', 'quantity', 'sum', 'revenue', 'salary', 'wage', 'days', 'months', 'years', 'age', 'score'];

export function headerLooksLikeAmount(name: string): boolean {
	return tokenizeHeader(name).some((t) => AMOUNT_WORDS.some((w) => t === w || (w.length >= 6 && t.endsWith(w))));
}

/** True when nearly every non-blank value is a whole number written with one fixed length. */
export function valuesLookLikeCode(values: readonly unknown[]): boolean {
	let seen = 0;
	let sameLength = 0;
	const lengths = new Map<number, number>();
	for (const v of values) {
		if (v === null || v === undefined) continue;
		const s = String(v).trim();
		if (s === '') continue;
		seen++;
		if (!/^\d+$/.test(s)) continue;
		lengths.set(s.length, (lengths.get(s.length) ?? 0) + 1);
	}
	if (seen < 20) return false;
	for (const [len, n] of lengths) if (len >= MIN_CODE_DIGITS && n > sameLength) sameLength = n;
	return sameLength / seen >= SAME_LENGTH_SHARE;
}

export function classifyColumn(name: string, values: readonly unknown[]): ColumnKind {
	if (headerLooksLikeCode(name)) return 'code';
	if (headerLooksLikeAmount(name)) return 'amount';
	return valuesLookLikeCode(values) ? 'code' : 'amount';
}
