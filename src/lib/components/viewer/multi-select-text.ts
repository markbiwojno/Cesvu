/**
 * multi-select-text.ts — turn a multi-cell selection into TSV for copying. Pure.
 * Rows come out in the on-screen (display) order; columns in the table's column order.
 */
import { runsContain, type RangeAnchor } from '$lib/stores/note-range.js';

/** Hard cap so a whole-column selection can't build a multi-hundred-MB string. */
export const MAX_COPY_CELLS = 200_000;

function clean(v: unknown): string {
	if (v === null || v === undefined) return '';
	const s = v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString()) : String(v);
	// Keep one cell on one line / one tab stop so the pasted grid stays aligned.
	return s.replace(/[\t\r\n]+/g, ' ');
}

export function selectionToTsv(
	sel: RangeAnchor,
	columns: readonly string[],
	rows: readonly Record<string, unknown>[],
	origOf: (row: Record<string, unknown>, position: number) => number
): { text: string; cells: number; truncated: boolean } {
	const colNames = columns.filter((c) => sel.cols.some((x) => x.column === c));
	const runsOf = colNames.map((c) => sel.cols.find((x) => x.column === c)?.runs ?? []);
	const maxRows = Math.max(1, Math.floor(MAX_COPY_CELLS / Math.max(1, colNames.length)));
	const lines: string[] = [];
	let truncated = false;
	let cells = 0;
	for (let i = 0; i < rows.length; i++) {
		const o = origOf(rows[i], i);
		const inc = runsOf.map((r) => runsContain(r, o));
		if (!inc.some(Boolean)) continue;
		if (lines.length >= maxRows) {
			truncated = true;
			break;
		}
		cells += inc.filter(Boolean).length;
		// A column that doesn't cover this row stays blank so the pasted grid keeps its shape.
		lines.push(colNames.map((c, k) => (inc[k] ? clean(rows[i][c]) : '')).join('\t'));
	}
	return { text: lines.join('\n'), cells, truncated };
}
