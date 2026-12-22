/**
 * column-copy.ts — turn one column into plain text for "Copy column" / "Copy filtered column". Pure.
 * Values only (no header), one per line, in the order of the rows passed in. Every row yields a line,
 * so a blank cell stays a blank line and the pasted column keeps its row alignment.
 */
import { clean } from './multi-select-text.js';

/** Column copy is offered only for tables of this many rows or fewer (all of them held in memory). */
export const COLUMN_COPY_MAX_ROWS = 250_000;

export function columnToText(
	rows: readonly Record<string, unknown>[],
	column: string,
	/** Original row number of a row (Excel's un-abbreviated date-times are keyed by it). */
	origOf: (row: Record<string, unknown>, position: number) => number,
	/** Excel's full date-times by original row; used instead of the shown text when present. */
	fullValues?: readonly (Record<string, string> | undefined)[]
): { text: string; count: number } {
	const lines: string[] = new Array(rows.length);
	for (let i = 0; i < rows.length; i++) {
		const o = fullValues ? origOf(rows[i], i) : i;
		lines[i] = clean(fullValues?.[o]?.[column] ?? rows[i][column]);
	}
	return { text: lines.join('\n'), count: lines.length };
}
