/**
 * src/lib/report/commentary-csv-rows.ts — fetch just the rows a Cell Commentary Report needs from a
 * CSV file's raw bytes, by ORIGINAL row index (the index notes are anchored to), so the report is
 * right whatever part of a big file is loaded in the viewer.
 */
import { readRowRange, type CsvIndex } from '$lib/parsers/csv-index.js';
import type { RowSource } from './cell-commentary-report.js';

/** Sorted, de-duplicated row indexes as inclusive [from, to] runs. */
export function toRuns(indexes: readonly number[]): [number, number][] {
	const sorted = [...new Set(indexes)].filter((n) => Number.isInteger(n) && n >= 0).sort((a, b) => a - b);
	const runs: [number, number][] = [];
	for (const r of sorted) {
		const last = runs[runs.length - 1];
		if (last && r === last[1] + 1) last[1] = r;
		else runs.push([r, r]);
	}
	return runs;
}

/**
 * Read the given original row indexes (0-based) from the file. Returns a {@link RowSource} that
 * answers for any sheet name (a CSV has one sheet), with values as the file shows them.
 */
export async function loadCsvCommentaryRows(
	buffer: ArrayBuffer,
	index: CsvIndex,
	columns: string[],
	rowIndexes: readonly number[],
	onProgress?: (done: number, total: number) => void
): Promise<RowSource> {
	const found = new Map<number, Record<string, unknown>>();
	const runs = toRuns(rowIndexes);
	let done = 0;
	for (const [from, to] of runs) {
		// readRowRange is 1-based over the data rows.
		const rows = await readRowRange(buffer, index, columns, from + 1, to + 1);
		rows.forEach((row, i) => found.set(from + i, row));
		done += to - from + 1;
		onProgress?.(done, rowIndexes.length);
	}
	return (_sheet, rowIndex) => found.get(rowIndex);
}
