/**
 * src/lib/components/workspace/row-jump.ts — where the Row box lands for a typed number.
 *
 * The box takes a file row number (the same number the row gutter shows). If that row is visible
 * under the current filter or sort, the box goes to it. Otherwise the number is a position among the
 * visible rows, so with a filter on, 1 is the first match, 2 the second, and so on.
 */

import { fileRowNumber } from './row-number.js';

/** 0-based index into `rows` for the typed number, clamped into range. `rows` must not be empty. */
export function resolveRowJump(typed: number, rows: readonly Record<string, unknown>[]): number {
	const want = Math.round(typed);
	const exact = rows.findIndex((row, position) => fileRowNumber(row, position) === want);
	if (exact !== -1) return exact;
	return Math.max(0, Math.min(want - 1, rows.length - 1));
}
