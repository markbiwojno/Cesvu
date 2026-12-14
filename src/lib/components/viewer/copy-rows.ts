/**
 * copy-rows.ts - "Copy matching rows": turns the rows the table is showing (already filtered and
 * sorted) into tab-separated text that pastes into Excel / Google Sheets as cells.
 *
 * Pure functions only; the button component does the clipboard work.
 *
 * - The header row (column names) is always first.
 * - A date cell whose format hides the time is copied with its FULL date and time when the sheet
 *   has one (Sheet.fullValues, keyed by the row's stable original index __rowIdx__).
 * - A cell containing a tab, line break or double quote is wrapped in quotes with inner quotes
 *   doubled, the way Excel reads it. Otherwise it would shift every column after it.
 */

/** Most rows one copy will hold. Above this the clipboard payload gets unwieldy for Excel. */
export const MAX_COPY_ROWS = 100_000;

/** One cell as plain text (null / undefined become empty). */
function cellString(v: unknown): string {
	return v === null || v === undefined ? '' : String(v);
}

/** Quote a cell for tab-separated paste when it holds a tab, line break or double quote. */
export function escapeTsvCell(text: string): string {
	return /[\t\r\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * The text to copy for one cell: the full date-time when the sheet has one for this row and
 * column, otherwise the cell as shown.
 */
function copyCellText(
	row: Record<string, unknown>,
	col: string,
	fullValues: Record<string, string>[] | undefined
): string {
	const origIdx = row.__rowIdx__;
	if (fullValues && typeof origIdx === 'number') {
		const full = fullValues[origIdx]?.[col];
		if (full !== undefined) return full;
	}
	return cellString(row[col]);
}

export interface CopyRowsResult {
	/** The tab-separated text, header first. */
	text: string;
	/** Data rows included (excludes the header). */
	rowCount: number;
	/** True when the input had more than MAX_COPY_ROWS rows, so only the first MAX_COPY_ROWS went in. */
	truncated: boolean;
}

/**
 * Build the clipboard text for `rows` in the order given, with `columns` as the header.
 * `fullValues` is the Excel sheet's full date-time text per original row, when it has one.
 */
export function rowsToTSV(
	rows: readonly Record<string, unknown>[],
	columns: readonly string[],
	fullValues?: Record<string, string>[]
): CopyRowsResult {
	const truncated = rows.length > MAX_COPY_ROWS;
	const count = truncated ? MAX_COPY_ROWS : rows.length;
	const lines: string[] = new Array(count + 1);
	lines[0] = columns.map((c) => escapeTsvCell(c)).join('\t');
	for (let i = 0; i < count; i++) {
		const row = rows[i];
		lines[i + 1] = columns.map((c) => escapeTsvCell(copyCellText(row, c, fullValues))).join('\t');
	}
	return { text: lines.join('\n'), rowCount: count, truncated };
}
