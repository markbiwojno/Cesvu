/**
 * src/lib/report/playbook-search-report.ts - header lines, summary and warnings for the
 * "Playbook Search" PDF, built from a PlaybookSearchResult. The tables are in
 * playbook-search-sections.ts. Pure data prep (no DOM, no pdf-lib), like contract-report.ts.
 *
 * An alert is a prompt for a person to look, never a finding: the report says so.
 */

import { FUZZINESS_LABELS, type Fuzziness, type PhraseResult, type PlaybookSearchResult } from './playbook-phrases.js';

export { buildPlaybookSections } from './playbook-search-sections.js';

export function buildPlaybookSettingsLines(opts: {
	fuzziness: Fuzziness;
	notPresentCount: number;
	presentCount: number;
	pageCount: number;
	pagesWithText: number;
	pageSize: 'Letter' | 'A4';
	sha256Full: string;
}): string[] {
	const plural = (n: number) => (n === 1 ? '' : 's');
	return [
		`Matching: ${FUZZINESS_LABELS[opts.fuzziness]}`,
		`Alert if Not Present: ${opts.notPresentCount.toLocaleString()} phrase${plural(opts.notPresentCount)}`,
		`Alert if Present: ${opts.presentCount.toLocaleString()} phrase${plural(opts.presentCount)}`,
		`Pages searched: ${opts.pagesWithText.toLocaleString()} of ${opts.pageCount.toLocaleString()} with readable text`,
		`Page size: ${opts.pageSize}`,
		`SHA-256: ${opts.sha256Full}`
	];
}

const count = (list: PhraseResult[], pred: (p: PhraseResult) => boolean) => list.filter(pred).length;

export function buildPlaybookKpiLines(r: PlaybookSearchResult): string[] {
	const lines: string[] = [];
	if (r.notPresent.length > 0) {
		const found = count(r.notPresent, (p) => p.status === 'present');
		lines.push(`Expected phrases found: ${found.toLocaleString()} of ${r.notPresent.length.toLocaleString()}`);
		lines.push(`Alerts, not present: ${(r.notPresent.length - found).toLocaleString()}`);
	}
	if (r.present.length > 0) {
		lines.push(`Alerts, present: ${count(r.present, (p) => p.status === 'present').toLocaleString()} of ${r.present.length.toLocaleString()} flagged phrases`);
	}
	return lines;
}

export function buildPlaybookWarnings(r: PlaybookSearchResult): string[] {
	const out: string[] = ['An alert is a prompt for a person to check the document. It is not a finding.'];
	if (r.pageCount > 0 && r.pagesWithText === 0) {
		out.push('No page had readable text (a scan or an image), so every expected phrase is shown as not present.');
	} else if (r.pagesWithText < r.pageCount) {
		const missing = r.pageCount - r.pagesWithText;
		out.push(
			`${missing.toLocaleString()} of ${r.pageCount.toLocaleString()} page${r.pageCount === 1 ? '' : 's'} had no readable text (a scan or an image), so a phrase on ${missing === 1 ? 'that page' : 'those pages'} could not be found.`
		);
	}
	if (r.notPresent.some((p) => p.status === 'possible')) {
		out.push('Some expected phrases have only a weak "possible" match. A weak match never counts as found; check the page shown.');
	}
	return out;
}
