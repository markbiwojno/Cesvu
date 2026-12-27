/**
 * src/lib/components/workspace/row-jump.ts — where the Row box lands for a typed number.
 *
 * The box takes a file row number (the same number the row gutter shows). It goes to the visible row
 * with the smallest file row number at or after the typed number. If nothing visible is at or after it,
 * it goes to the last visible row. So with a filter on, typing a hidden number goes to the next match
 * below it, and an unfiltered sheet lands exactly on the typed row.
 */

import { fileRowNumber } from './row-number.js';

/** 0-based index into `rows` for the typed file row number. `rows` must not be empty. */
export function resolveRowJump(typed: number, rows: readonly Record<string, unknown>[]): number {
	const want = Math.round(typed);
	let best = -1;
	let bestRow = Infinity;
	rows.forEach((row, position) => {
		const fileRow = fileRowNumber(row, position);
		if (fileRow >= want && fileRow < bestRow) {
			best = position;
			bestRow = fileRow;
		}
	});
	return best === -1 ? rows.length - 1 : best;
}
