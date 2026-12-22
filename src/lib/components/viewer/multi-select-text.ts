/**
 * multi-select-text.ts — turn a multi-cell selection into TSV for copying. Pure.
 * Rows come out in the on-screen (display) order; columns in the table's column order.
 */
import { runsContain, type RangeAnchor } from '$lib/stores/note-range.js';

/** Hard cap so a whole-column selection can't build a multi-hundred-MB string. */
export const MAX_COPY_CELLS = 200_000;

export function clean(v: unknown): string {
	if (v === null || v === undefined) return '';
	const s = v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString()) : String(v);
	// Keep one cell on one line / one tab stop so the pasted grid stays aligned.
	return s.replace(/[\t\r\n]+/g, ' ');
}

export function selectionToTsv(
	sel: RangeAnchor,
	columns: readonly string[],
	rows: readonly Record<string, unknown>[],
	origOf: (row: Record<string, unknown>, position: number) => number,
	/** Excel's un-abbreviated date-times by original row; used instead of the shown text when present. */
	fullValues?: readonly (Record<string, string> | undefined)[]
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
		lines.push(colNames.map((c, k) => (inc[k] ? clean(fullValues?.[o]?.[c] ?? rows[i][c]) : '')).join('\t'));
	}
	return { text: lines.join('\n'), cells, truncated };
}

/** Escape text for an HTML table cell. */
function escapeHtml(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Whether a copy should also go out as an HTML table: a single column of several lines. Calc guesses
 * a separator for tab-less text and splits on spaces, so these get HTML. Tabbed grids (several
 * columns / rows) and single lines stay plain text, which pastes compactly.
 */
export function isGridText(text: string): boolean {
	return text.includes('\n') && !text.includes('\t');
}

const TABLE_OPEN = '<table cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse">';
const TD_OPEN = '<td style="padding:0;white-space:nowrap">';

/**
 * The same grid as `selectionToTsv`, as an HTML table. Spreadsheet apps (Calc, Excel, Sheets) prefer
 * text/html on paste, so each cell lands in exactly one cell instead of being re-split on spaces by
 * the plain-text import guess. Plain-text targets keep using the TSV.
 *
 * Kept as bare as possible so rich-text editors add little spacing: no html/head/style wrapper, no
 * whitespace between tags, and zero cell padding / spacing / borders with no wrapping.
 */
export function tsvToHtml(text: string): string {
	const rows = text
		.split(/\r?\n/)
		.map((line) => '<tr>' + line.split('\t').map((c) => TD_OPEN + escapeHtml(c) + '</td>').join('') + '</tr>');
	return TABLE_OPEN + rows.join('') + '</table>';
}
