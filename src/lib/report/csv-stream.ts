/**
 * src/lib/report/csv-stream.ts — chunked CSV reader for the report worker.
 *
 * The old path decoded the whole file into one string, ran a single
 * synchronous Papa.parse over it and then built a second copy of every row.
 * For a ~1M-row CSV that exhausts memory and Chromium kills the tab
 * (RESULT_CODE_HUNG). This reader instead:
 *
 *  - decodes the bytes in chunks (a streaming TextDecoder), parsing each
 *    chunk up to its last newline that is outside a quoted field;
 *  - yields to the event loop between chunks so progress can flush;
 *  - only builds cells for the columns a report actually reads. Rows beyond
 *    `allColumnsRowLimit` keep just those columns, which is what lets a
 *    huge file still produce a summary while the full-row detail pages stay
 *    capped.
 */

import { adaptCsvCell } from './report-cells.js';
import type { ParsedRow } from './summary-report.js';

/** Largest row count for which full-row detail pages are produced. */
export const CSV_DETAIL_ROW_LIMIT = 50_000;

const DEFAULT_CHUNK_BYTES = 4 * 1024 * 1024;

export interface ReadCsvOptions {
	/** Columns to build cells for. Omit to build every column. */
	columns?: string[];
	/** The first N rows get ALL columns (for detail pages); later rows only `columns`. */
	allColumnsRowLimit?: number;
	/**
	 * Memory saver for summaries: only these columns keep their display text
	 * on rows past `allColumnsRowLimit`; other cells keep numeric/blank flags
	 * but drop the string. Omit to keep display text everywhere.
	 */
	displayColumns?: string[];
	/** Bytes consumed so far / total bytes. */
	onProgress?: (bytesRead: number, totalBytes: number) => void;
	/** Test hook: bytes per decoded chunk. */
	chunkBytes?: number;
}

export interface ReadCsvResult {
	headers: string[];
	rows: ParsedRow[];
}

/** Index of the last newline that is outside a quoted field, or -1. */
function lastSafeNewline(text: string): number {
	let inQuote = false;
	let last = -1;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		if (c === 34 /* " */) inQuote = !inQuote;
		else if (c === 10 /* \n */ && !inQuote) last = i;
	}
	return last;
}

function yieldToEventLoop(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function readCsvRows(
	fileBytes: ArrayBuffer,
	options: ReadCsvOptions = {}
): Promise<ReadCsvResult> {
	const Papa = (await import('papaparse')).default;
	const bytes = new Uint8Array(fileBytes);
	const chunkBytes = options.chunkBytes ?? DEFAULT_CHUNK_BYTES;
	const decoder = new TextDecoder('utf-8');
	const wantedNames = options.columns ? new Set(options.columns) : null;
	const fullLimit = options.allColumnsRowLimit ?? 0;
	const displaySet = options.displayColumns ? new Set(options.displayColumns) : null;

	let headers: string[] = [];
	let allCols: { name: string; idx: number }[] = [];
	let neededCols: { name: string; idx: number }[] = [];
	let haveHeader = false;
	let delimiter: string | undefined;
	const rows: ParsedRow[] = [];
	let carry = '';
	let offset = 0;

	for (;;) {
		const end = Math.min(offset + chunkBytes, bytes.length);
		const final = end >= bytes.length;
		const text = carry + decoder.decode(bytes.subarray(offset, end), { stream: !final });
		offset = end;

		let parseText: string;
		if (final) {
			parseText = text;
			carry = '';
		} else {
			const cut = lastSafeNewline(text);
			if (cut < 0) {
				carry = text;
				options.onProgress?.(offset, bytes.length);
				await yieldToEventLoop();
				continue;
			}
			parseText = text.slice(0, cut + 1);
			carry = text.slice(cut + 1);
		}

		const result = Papa.parse<string[]>(parseText, { skipEmptyLines: true, delimiter });
		// Detect the delimiter once so later chunks can't guess differently.
		if (delimiter === undefined && result.data.length > 0) delimiter = result.meta.delimiter;

		let data = result.data;
		if (!haveHeader && data.length > 0) {
			headers = data[0];
			allCols = headers.map((name, idx) => ({ name, idx }));
			neededCols = wantedNames ? allCols.filter((c) => wantedNames.has(c.name)) : allCols;
			haveHeader = true;
			data = data.slice(1);
		}

		for (const raw of data) {
			const isFull = rows.length < fullLimit;
			const cols = isFull ? allCols : neededCols;
			const row: ParsedRow = {};
			for (const { name, idx } of cols) {
				const cell = adaptCsvCell(raw[idx]);
				if (!isFull && displaySet && !displaySet.has(name)) cell.display = '';
				row[name] = cell;
			}
			rows.push(row);
		}

		options.onProgress?.(offset, bytes.length);
		if (final) break;
		await yieldToEventLoop();
	}

	return { headers, rows };
}
