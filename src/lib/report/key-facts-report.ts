/**
 * src/lib/report/key-facts-report.ts - header lines, summary and warnings for the "Key Facts" PDF,
 * built from a KeyFactsResult. The tables are in key-facts-sections.ts. Pure data prep, like
 * contract-report.ts and playbook-search-report.ts.
 *
 * The report says plainly that the facts were found by pattern matching and must be checked
 * against the page: it lists what looks like a date, an amount, a percentage or a duration, and
 * can miss some and include some that are not.
 */

import { FACT_LABELS, type FactKind, type KeyFactsResult } from './key-facts.js';

export { buildKeyFactsSections } from './key-facts-sections.js';

export function buildKeyFactsSettingsLines(opts: {
	kinds: FactKind[];
	pageCount: number;
	pagesWithText: number;
	pageSize: 'Letter' | 'A4';
	sha256Full: string;
}): string[] {
	return [
		`Looked for: ${opts.kinds.map((k) => FACT_LABELS[k].toLowerCase()).join(', ')}`,
		`Pages searched: ${opts.pagesWithText.toLocaleString()} of ${opts.pageCount.toLocaleString()} with readable text`,
		`Page size: ${opts.pageSize}`,
		`SHA-256: ${opts.sha256Full}`
	];
}

export function buildKeyFactsKpiLines(r: KeyFactsResult): string[] {
	return r.kinds.map((k) => `${FACT_LABELS[k.kind]}: ${k.total.toLocaleString()}`);
}

export function buildKeyFactsWarnings(r: KeyFactsResult): string[] {
	const out: string[] = [
		'Found by pattern matching and shown as written. Check each item against the page: some may be missed, and some may not be what they look like.'
	];
	if (r.pageCount > 0 && r.pagesWithText === 0) {
		out.push('No page had readable text (a scan or an image), so nothing could be found.');
	} else if (r.pagesWithText < r.pageCount) {
		const missing = r.pageCount - r.pagesWithText;
		out.push(
			`${missing.toLocaleString()} of ${r.pageCount.toLocaleString()} page${r.pageCount === 1 ? '' : 's'} had no readable text (a scan or an image), so ${missing === 1 ? 'that page' : 'those pages'} could not be searched.`
		);
	}
	const ambiguous = r.kinds.flatMap((k) => k.facts).filter((f) => f.ambiguous).length;
	if (ambiguous > 0) {
		out.push(
			`${ambiguous.toLocaleString()} date${ambiguous === 1 ? '' : 's'} written as numbers (such as 03/04/2026) could be read as day/month or month/day. They are shown as written.`
		);
	}
	if (r.kinds.length > 0 && r.kinds.every((k) => k.total === 0) && r.pagesWithText > 0) {
		out.push('No dates, amounts, percentages or durations were found in the text.');
	}
	return out;
}
