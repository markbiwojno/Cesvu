/**
 * src/lib/report/report-source.ts — one place that answers "what are this
 * file's columns, rows and profiles?" for the Generate modal.
 *
 * WHY THIS EXISTS: an Excel file is opened as a materialized {@link Workbook},
 * but a CSV is opened by the STREAMING parser, which leaves `workspace.workbook`
 * null and puts the rows in `workspace.csvRows` instead. The modal only read the
 * workbook, so for a CSV every column list was empty and Summary, Duplication,
 * Outlier and Benford all said there were no columns.
 *
 * For a CSV this builds a one-sheet stand-in with the same shapes the modal
 * already uses, so its reads work unchanged. The stand-in only feeds the column
 * lists and the live previews; the reports themselves re-read the ORIGINAL file
 * bytes in the worker, so they are unaffected by how many rows are loaded here.
 *
 * Streamed CSV rows are parsed with dynamicTyping (real numbers, nulls) and carry
 * an internal `__rowIdx__`; both are normalised away here so the previews see the
 * same all-string rows an Excel sheet gives them.
 */

import type { Sheet, Workbook, SheetProfile, WorkbookProfile } from '$lib/data/workbook.js';
import type { ColumnProfile } from '$lib/types.js';

/** The implicit sheet name a CSV is given (the worker ignores it for CSV). */
export const CSV_SHEET_NAME = 'Sheet1';

/** Row keys the viewer adds for itself; never real columns. */
const INTERNAL_KEYS = new Set(['__rowIdx__']);

export interface ReportSourceInput {
	fileType: 'csv' | 'excel' | string | undefined;
	fileName: string;
	/** The materialized workbook (Excel). null for a streamed CSV. */
	workbook: Workbook | null;
	workbookProfile: WorkbookProfile | null;
	/** Streamed CSV rows (dynamicTyping, may carry __rowIdx__). */
	csvRows: Record<string, unknown>[];
	/** Column order for a CSV, when the parser provided it (CsvData.columns). */
	csvColumns?: string[];
	/** Column profiles from the compressed summary (streamed CSV). */
	csvProfiles?: ColumnProfile[];
	/** True total row count when known (can exceed csvRows.length when capped). */
	csvTotalRows?: number;
}

export interface ReportSource {
	workbook: Workbook | null;
	profile: WorkbookProfile | null;
	/** True when the loaded rows are fewer than the file's rows, so previews are partial. */
	previewIsPartial: boolean;
	/** How many rows the previews are based on. */
	previewRowCount: number;
}

/** A value as the spreadsheet would show it: never null/undefined, always a string. */
export function cellToString(v: unknown): string {
	if (v === null || v === undefined) return '';
	if (typeof v === 'string') return v;
	if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString();
	return String(v);
}

/** Real column names for a CSV: the parser's own order if given, else the profiles, else the first row's keys. */
export function csvHeaders(
	input: Pick<ReportSourceInput, 'csvColumns' | 'csvProfiles' | 'csvRows'>
): string[] {
	const fromParser = (input.csvColumns ?? []).filter((h) => !INTERNAL_KEYS.has(h));
	if (fromParser.length > 0) return fromParser;
	// The rows are the ground truth for which columns exist; a profile list can be
	// partial, so it only decides when there are no rows to read keys from.
	const first = input.csvRows[0];
	if (first) return Object.keys(first).filter((h) => !INTERNAL_KEYS.has(h));
	return (input.csvProfiles ?? []).map((p) => p.name).filter((h) => !INTERNAL_KEYS.has(h));
}

/**
 * Column types for a CSV when the parser's profiles aren't available yet (the
 * summary is built after the first chunk): numeric when most non-blank values are
 * finite numbers. Same 80% bar the file profile uses.
 */
export function inferCsvProfiles(headers: string[], rows: Record<string, unknown>[]): ColumnProfile[] {
	return headers.map((name) => {
		let nonBlank = 0;
		let numeric = 0;
		const unique = new Set<string>();
		for (const r of rows) {
			const v = r[name];
			if (v === null || v === undefined || v === '') continue;
			nonBlank++;
			if (unique.size < 5000) unique.add(String(v));
			if (typeof v === 'number') {
				if (Number.isFinite(v)) numeric++;
			} else if (typeof v === 'string') {
				const cleaned = v.replace(/[$,%\s]/g, '');
				if (cleaned !== '' && Number.isFinite(Number(cleaned))) numeric++;
			}
		}
		const isNumeric = nonBlank > 0 && numeric / nonBlank > 0.8;
		const profile: ColumnProfile = {
			name,
			type: isNumeric ? 'numeric' : 'text',
			count: rows.length,
			uniqueCount: unique.size,
			nullCount: rows.length - nonBlank
		};
		return profile;
	});
}

/** Build the modal's workbook + profile, from whichever source the file was opened with. */
export function buildReportSource(input: ReportSourceInput): ReportSource {
	// Excel (or anything already materialized): use it exactly as before.
	if (input.workbook) {
		const rows = input.workbook.sheets.reduce((n, s) => n + s.rows.length, 0);
		return {
			workbook: input.workbook,
			profile: input.workbookProfile,
			previewIsPartial: false,
			previewRowCount: rows
		};
	}
	if (input.fileType !== 'csv') {
		return { workbook: null, profile: input.workbookProfile, previewIsPartial: false, previewRowCount: 0 };
	}

	const headers = csvHeaders(input);
	if (headers.length === 0) {
		return { workbook: null, profile: null, previewIsPartial: false, previewRowCount: 0 };
	}
	// The string copy of every loaded row is the expensive part (rows x columns), and opening
	// the modal only needs the headers, profiles and counts. So the rows are built the first
	// time something reads them, then cached until the loaded row count changes.
	const source = input.csvRows;
	const loadedCount = source.length;
	let cached: Record<string, string>[] | null = null;
	let cachedCount = -1;
	const sheet: Sheet = { name: CSV_SHEET_NAME, headers, rows: [], rowCount: loadedCount, formulas: undefined };
	Object.defineProperty(sheet, 'rows', {
		enumerable: true,
		configurable: true,
		get(): Record<string, string>[] {
			const n = source.length;
			if (cached === null || cachedCount !== n) {
				cached = source.map((r) => {
					const out: Record<string, string> = {};
					for (const h of headers) out[h] = cellToString(r[h]);
					return out;
				});
				cachedCount = n;
			}
			return cached;
		}
	});
	const workbook: Workbook = { fileName: input.fileName, activeSheet: CSV_SHEET_NAME, sheets: [sheet] };

	// Prefer the parser's profiles (computed over every row); infer from the loaded rows otherwise.
	const known = new Map((input.csvProfiles ?? []).map((p) => [p.name, p]));
	const missing = headers.filter((h) => !known.has(h));
	const inferred = new Map(
		(missing.length > 0 ? inferCsvProfiles(missing, input.csvRows) : []).map((p) => [p.name, p])
	);
	const columns = headers.map((h) => (known.get(h) ?? inferred.get(h))!);
	const total = input.csvTotalRows ?? loadedCount;
	// A CSV never carries formulas.
	const sheetProfile: SheetProfile = {
		name: CSV_SHEET_NAME,
		rowCount: total,
		columns,
		hasFormulas: false
	};

	return {
		workbook,
		profile: {
			fileName: input.fileName,
			sheets: [sheetProfile],
			totalRows: total,
			totalColumns: columns.length
		},
		previewIsPartial: total > loadedCount,
		previewRowCount: loadedCount
	};
}
