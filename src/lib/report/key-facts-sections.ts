/**
 * src/lib/report/key-facts-sections.ts - the tables of the "Key Facts" PDF: one per kind of fact
 * (an empty one is left out). Each row is one fact with its page, the text as written, and the
 * sentence around it. Nothing is labelled "effective date" or "payment": the sentence shows what it is.
 */

import type { ReportLine, ReportTableSection } from './pdf-writer.js';
import { FACT_LABELS, MAX_FACTS_PER_KIND, type Fact, type KindResult } from './key-facts.js';

export const NOTE_COLOR = '#b45309'; // amber-700
const MORE_COLOR = '#64748b'; // slate-500

const samples = (columns: string[], lines: ReportLine[]): string[][] =>
	columns.map((_, i) => lines.slice(0, 20).map((l) => (l.kind === 'group-header' ? l.label : (l.cells[i] ?? ''))));

/** The "As written" cell: a numeric date that can be read two ways gets a note beside it. */
const writtenCell = (f: Fact): string => (f.ambiguous ? `${f.text}  (could be day/month or month/day)` : f.text);

function section(kind: KindResult): ReportTableSection | null {
	if (kind.facts.length === 0) return null;
	const columns = ['Where', 'As written', 'Sentence'];
	const lines: ReportLine[] = kind.facts.map((f) => ({
		kind: 'data',
		cells: [f.location, writtenCell(f), f.context],
		cellColors: [null, f.ambiguous ? NOTE_COLOR : null, null]
	}));
	if (kind.total > kind.facts.length) {
		lines.push({
			kind: 'data',
			cells: ['', `${(kind.total - MAX_FACTS_PER_KIND).toLocaleString()} more not shown`, ''],
			cellColors: [null, MORE_COLOR, null]
		});
	}
	const heading = `${FACT_LABELS[kind.kind]} (${kind.total.toLocaleString()})`;
	return { heading, columns, columnSamples: samples(columns, lines), lines };
}

export function buildKeyFactsSections(kinds: KindResult[]): ReportTableSection[] {
	return kinds.map(section).filter((s): s is ReportTableSection => s !== null);
}
