/**
 * src/lib/report/playbook-search-sections.ts - the tables of the "Playbook Search" PDF.
 *
 * Sections, in order (an empty one is left out):
 *   Alert: not present   expected phrases that were not found (or only weakly matched)
 *   Alert: present       flagged phrases that were found, one row per hit
 *   Found                expected phrases that were found, with where
 *   Checked, no matches  flagged phrases that were looked for and not found
 */

import type { ReportLine, ReportTableSection } from './pdf-writer.js';
import { MAX_HITS_PER_PHRASE, type Hit, type PhraseResult, type PlaybookSearchResult } from './playbook-phrases.js';

export const ALERT_COLOR = '#b91c1c'; // red-700
export const POSSIBLE_COLOR = '#b45309'; // amber-700
export const OK_COLOR = '#047857'; // emerald-700

const samples = (columns: string[], lines: ReportLine[]): string[][] =>
	columns.map((_, i) => lines.slice(0, 20).map((l) => (l.kind === 'group-header' ? l.label : (l.cells[i] ?? ''))));

const section = (heading: string, columns: string[], lines: ReportLine[]): ReportTableSection => ({
	heading,
	columns,
	columnSamples: samples(columns, lines),
	lines
});

const strengthText = (h: Hit): string => (h.strength === 'exact' ? 'Exact' : h.strength === 'close' ? 'Close' : 'Possible');

/** "Matched text" cell: for a non-exact match shows both what was found and what was looked for. */
const matchedCell = (label: string, h: Hit): string =>
	h.strength === 'exact' ? h.matched : `${h.matched}  (looked for: ${h.alternative || label})`;

function notPresentSection(list: PhraseResult[]): ReportTableSection | null {
	const lines: ReportLine[] = [];
	for (const p of list) {
		if (p.status === 'present') continue;
		const weak = p.status === 'possible' ? p.hits[0] : null;
		lines.push({
			kind: 'data',
			cells: [p.label, weak ? 'Possible match only' : 'Not present', weak ? `${weak.location}: ${weak.matched}` : ''],
			cellColors: [null, weak ? POSSIBLE_COLOR : ALERT_COLOR, null]
		});
	}
	return lines.length === 0 ? null : section('Alert: not present', ['Expected phrase', 'Result', 'Closest text'], lines);
}

function presentSection(list: PhraseResult[]): ReportTableSection | null {
	const lines: ReportLine[] = [];
	for (const p of list) {
		if (p.status === 'absent') continue;
		for (const h of p.hits) {
			lines.push({
				kind: 'data',
				cells: [p.label, h.location, strengthText(h), matchedCell(p.label, h), h.context],
				cellColors: [ALERT_COLOR, null, null, null, null]
			});
		}
		if (p.totalHits > p.hits.length) {
			lines.push({
				kind: 'data',
				cells: ['', '', '', `${(p.totalHits - MAX_HITS_PER_PHRASE).toLocaleString()} more not shown`, ''],
				cellColors: [null, null, null, POSSIBLE_COLOR, null]
			});
		}
	}
	return lines.length === 0 ? null : section('Alert: present', ['Flagged phrase', 'Where', 'Match', 'Matched text', 'Sentence'], lines);
}

function foundSection(list: PhraseResult[]): ReportTableSection | null {
	const lines: ReportLine[] = [];
	for (const p of list) {
		if (p.status !== 'present') continue;
		const h = p.hits[0];
		const more = p.totalHits > 1 ? `  (+${(p.totalHits - 1).toLocaleString()} more)` : '';
		lines.push({
			kind: 'data',
			cells: [p.label, h.location + more, strengthText(h), matchedCell(p.label, h)],
			cellColors: [null, null, h.strength === 'exact' ? OK_COLOR : null, null]
		});
	}
	return lines.length === 0 ? null : section('Found', ['Expected phrase', 'First found', 'Match', 'Matched text'], lines);
}

function checkedSection(list: PhraseResult[]): ReportTableSection | null {
	const lines: ReportLine[] = list
		.filter((p) => p.status === 'absent')
		.map((p) => ({ kind: 'data' as const, cells: [p.label, 'Checked, no matches'], cellColors: [null, OK_COLOR] }));
	return lines.length === 0 ? null : section('Checked, no matches', ['Flagged phrase', 'Result'], lines);
}

export function buildPlaybookSections(r: PlaybookSearchResult): ReportTableSection[] {
	return [notPresentSection(r.notPresent), presentSection(r.present), foundSection(r.notPresent), checkedSection(r.present)].filter(
		(s): s is ReportTableSection => s !== null
	);
}
