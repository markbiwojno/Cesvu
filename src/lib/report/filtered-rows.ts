/**
 * "Filtered Row Visual Analysis": picks the rows the spreadsheet lens is currently showing, so a
 * chart report can cover just those rows.
 *
 * The report's own rows are all-string copies (`Sheet.rows`), which the filter engine would
 * mis-read (a number is compared as text). So the filter runs over the same raw rows the lens
 * filters, and the matching POSITIONS are used to pick the report's rows. Both lists are built
 * from the same source in the same order, which is checked rather than assumed.
 *
 * The filter is set up the way each viewer sets it up, so the report matches what is on screen:
 *  - CSV: value matching on (numbers and dates match by value), as the CSV lens does.
 *  - Excel: the plain compiled filter over the sheet's columns, as the sheet viewer does.
 */
import type { Filter, LeafMatchFn } from '../pipeline/filter.js';
import { compileFilter, requiredRawNeedle } from '../pipeline/filter-fast.js';
import { filterCsvFile } from '../parsers/csv-file-filter.js';
import type { CsvIndex } from '../parsers/csv-index.js';
import { cellToString } from './report-source.js';
import { matchesValue } from '../pipeline/valueMatch.js';

export type FilterSource = 'csv' | 'excel';

export interface SelectedRows<T> {
	/** The report rows whose matching lens row passed the filter, in file order. */
	rows: T[];
	matched: number;
	/** How many rows were tested. */
	total: number;
}

/** Same bridge the CSV lens uses, so dates and numbers match by value. */
export const csvLeafMatch: LeafMatchFn = (cell, query, op) => {
	if (op === 'eq' || op === 'contains') return matchesValue(cell, query, op);
	return false;
};

/**
 * @param reportRows  the rows the charts will be built from
 * @param filterRows  the rows the lens filters (same length and order as reportRows)
 * @throws when the two lists differ in length, because positions would no longer line up
 */
export function selectFilteredRows<T>(
	reportRows: readonly T[],
	filterRows: readonly Record<string, unknown>[],
	tree: Filter,
	source: FilterSource,
	columns: string[]
): SelectedRows<T> {
	if (reportRows.length !== filterRows.length) {
		throw new Error(
			`Row lists are out of step (${reportRows.length} report rows, ${filterRows.length} filter rows).`
		);
	}
	const predicate =
		source === 'csv'
			? compileFilter(tree, { columns, matchFn: csvLeafMatch, valueMatching: true })
			: compileFilter(tree, { columns });
	const rows: T[] = [];
	for (let i = 0; i < filterRows.length; i++) {
		if (predicate(filterRows[i])) rows.push(reportRows[i]);
	}
	return { rows, matched: rows.length, total: filterRows.length };
}

/** Same cap the spreadsheet view puts on a whole-file filter. */
export const FILE_SELECTION_MAX_ROWS = 200_000;

export interface FileSelection {
	/** Matching rows as strings (what the charts read), in file order. */
	rows: Record<string, string>[];
	/** Every row that matched, even past the cap. */
	matched: number;
	/** Every row in the file. */
	total: number;
	/** True when more rows matched than were kept. */
	truncated: boolean;
}

/**
 * Filters EVERY row of a CSV by re-reading its bytes (the in-memory preview holds only part of a big
 * file), the same way the spreadsheet view does, so the count equals what the view shows.
 * Resolves null if cancelled.
 */
export async function selectFilteredRowsFromFile(
	buffer: ArrayBuffer,
	index: CsvIndex,
	columns: string[],
	tree: Filter,
	options: { signal?: AbortSignal; maxRows?: number; onProgress?: (fraction: number) => void } = {}
): Promise<FileSelection | null> {
	const { signal, maxRows = FILE_SELECTION_MAX_ROWS, onProgress } = options;
	const predicate = compileFilter(tree, { columns, matchFn: csvLeafMatch, valueMatching: true });
	const res = await filterCsvFile(buffer, index, columns, predicate, {
		signal,
		maxResults: maxRows,
		requiredText: requiredRawNeedle(tree, index.delimiter),
		onProgress: (done, total) => onProgress?.(total === 0 ? 1 : done / total)
	});
	if (!res) return null;
	const rows = res.rows.map((r) => {
		const out: Record<string, string> = {};
		for (const c of columns) out[c] = cellToString(r[c]);
		return out;
	});
	return { rows, matched: res.totalMatches, total: index.totalRows, truncated: res.truncated };
}