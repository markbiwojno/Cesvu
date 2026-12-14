/**
 * src/lib/report/group-sections.ts — the report tables for "compare within a category":
 * one summary table per analysed column (a line per category), plus one detail table.
 */

import type { ReportTableSection, ReportLine } from './pdf-writer.js';
import { fmtNum, type GroupOutlierAnalysis } from './group-types.js';

/** Most category lines printed per column; the counts above them always cover every row. */
export const MAX_GROUP_SUMMARY_LINES = 200;

function samples(columns: string[], lines: ReportLine[], skipHeaders: boolean): string[][] {
	return columns.map((_, i) =>
		lines.slice(0, 20).map((l) => (l.kind === 'group-header' ? (skipHeaders ? '' : l.label) : (l.cells[i] ?? '')))
	);
}

export function describeGroup(analysis: GroupOutlierAnalysis): string {
	if (analysis.auto) return `${analysis.groupColumn} (full code, small categories combined into broader codes; used as a label)`;
	return analysis.digits
		? `${analysis.groupColumn} (first ${analysis.digits} digits, used as a label)`
		: `${analysis.groupColumn} (used as a label)`;
}

export function buildGroupSections(
	analysis: GroupOutlierAnalysis,
	detail: 'summary' | 'summary-and-detail'
): ReportTableSection[] {
	if (analysis.columns.length === 0) return [];
	const sections: ReportTableSection[] = [];

	const columns = ['Category', 'Rows', 'Typical range', 'Median', 'Unusual rows', 'Note'];
	const lines: ReportLine[] = [];
	for (const c of analysis.columns) {
		const shown = c.groups.slice(0, MAX_GROUP_SUMMARY_LINES);
		const more = c.groups.length > shown.length ? `, showing the ${shown.length.toLocaleString()} with the most unusual rows` : '';
		lines.push({
			kind: 'group-header',
			label: `${c.column} within ${analysis.groupColumn} — ${c.groupCount.toLocaleString()} categories, ${c.flaggedCount.toLocaleString()} unusual row${c.flaggedCount === 1 ? '' : 's'}${more}`
		});
		for (const g of shown) {
			lines.push({
				kind: 'data',
				cells: [
					g.group,
					g.rows.toLocaleString(),
					g.lo === null || g.hi === null ? '—' : `${fmtNum(g.lo)} – ${fmtNum(g.hi)}`,
					g.median === null ? '—' : fmtNum(g.median),
					g.note === 'not judged' ? '—' : g.flagged.toLocaleString(),
					g.note ?? ''
				]
			});
		}
	}
	sections.push({ heading: 'Category comparison summary', columns, columnSamples: samples(columns, lines, true), lines });

	if (detail === 'summary-and-detail') {
		const dCols = ['Row #', 'Category', 'Value', 'Typical in category', 'Gap'];
		const dLines: ReportLine[] = [];
		for (const c of analysis.columns) {
			if (c.details.length === 0) continue;
			const more = c.flaggedCount > c.details.length ? `, showing the ${c.details.length.toLocaleString()} most unusual` : '';
			dLines.push({
				kind: 'group-header',
				label: `${c.column} within ${analysis.groupColumn} — ${c.flaggedCount.toLocaleString()} unusual row${c.flaggedCount === 1 ? '' : 's'}${more}`
			});
			for (const d of c.details) dLines.push({ kind: 'data', cells: [String(d.rowNumber), d.group, d.display, d.typical, d.gap] });
		}
		if (dLines.length > 0) {
			sections.push({
				heading: 'Category comparison detail (most unusual first)',
				columns: dCols,
				columnSamples: samples(dCols, dLines, true),
				lines: dLines
			});
		}
	}
	return sections;
}
