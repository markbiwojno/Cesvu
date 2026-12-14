/**
 * src/lib/report/pair-sections.ts — the report tables for linked-column (pair) outliers:
 * one summary table, plus one detail table when row detail is requested.
 */

import type { ReportTableSection, ReportLine } from './pdf-writer.js';
import type { PairOutlierAnalysis } from './pair-outliers.js';

function samples(columns: string[], lines: ReportLine[], skipHeaders: boolean): string[][] {
	return columns.map((_, i) =>
		lines.slice(0, 20).map((l) => (l.kind === 'group-header' ? (skipHeaders ? '' : l.label) : (l.cells[i] ?? '')))
	);
}

export function buildPairSections(
	analysis: PairOutlierAnalysis,
	detail: 'summary' | 'summary-and-detail'
): ReportTableSection[] {
	if (analysis.pairs.length === 0) return [];

	const columns = ['Columns (Y vs X)', 'Rows tested', 'Not testable', 'Unusual rows', 'Fit (R²)'];
	const lines: ReportLine[] = analysis.pairs.map((p) => ({
		kind: 'data',
		cells: [
			`${p.y} vs ${p.x}`,
			p.tested.toLocaleString(),
			p.notTestable.toLocaleString(),
			p.skippedReason ? 'not analysed' : p.flaggedCount.toLocaleString(),
			p.skippedReason ? '—' : p.r2.toFixed(2)
		]
	}));
	const sections: ReportTableSection[] = [
		{ heading: 'Linked columns summary', columns, columnSamples: samples(columns, lines, false), lines }
	];

	if (detail === 'summary-and-detail') {
		const dCols = ['Row #', 'X value', 'Y value', 'Expected Y', 'Gap'];
		const dLines: ReportLine[] = [];
		for (const p of analysis.pairs) {
			if (p.details.length === 0) continue;
			const more = p.flaggedCount > p.details.length ? `, showing the ${p.details.length.toLocaleString()} most unusual` : '';
			dLines.push({
				kind: 'group-header',
				label: `${p.y} vs ${p.x} — ${p.flaggedCount.toLocaleString()} unusual row${p.flaggedCount === 1 ? '' : 's'}${more}`
			});
			for (const d of p.details) dLines.push({ kind: 'data', cells: [String(d.rowNumber), d.xDisplay, d.yDisplay, d.expected, d.gap] });
		}
		if (dLines.length > 0) {
			sections.push({
				heading: 'Linked columns detail (most unusual first)',
				columns: dCols,
				columnSamples: samples(dCols, dLines, true),
				lines: dLines
			});
		}
	}
	return sections;
}
