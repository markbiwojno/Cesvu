/**
 * src/lib/parsers/csv-index.ts — random access into a CSV that is bigger than the in-memory preview.
 *
 * The viewer keeps only the first MAX_DISPLAY_ROWS rows in memory. To reach any other row (and to
 * filter the whole file, see csv-file-filter.ts) we scan the original bytes once and remember where
 * every STEP-th record starts. `readRowBlock` then parses only the rows around a requested row.
 * Row numbers shown to the user are 1-based and exclude the header.
 */

import { loadPapa, parseSlice, yieldToBrowser } from './csv-slice.js';

/** One checkpoint per this many data records. */
export const CSV_INDEX_STEP = 1000;
/** Rows loaded around a requested row: this many before and this many after it. */
export const ROW_BLOCK_HALF = 100;

export interface CsvIndex {
	delimiter: string;
	/** Data records in the file (header and blank lines excluded). */
	totalRows: number;
	/** Byte offset where data record `k * step` starts. */
	checkpoints: number[];
	step: number;
}

export interface BuildIndexOptions {
	signal?: AbortSignal;
	onProgress?: (bytesRead: number, totalBytes: number) => void;
	step?: number;
	/** How long to work before yielding to the browser (ms). */
	sliceMs?: number;
}

async function detectDelimiter(bytes: Uint8Array, start: number): Promise<string> {
	const Papa = await loadPapa();
	const sample = new TextDecoder('utf-8').decode(bytes.subarray(start, Math.min(bytes.length, start + 65536)));
	const res = Papa.parse<string[]>(sample, { preview: 10, skipEmptyLines: true });
	return res.meta.delimiter || ',';
}

/** Scans the file once. Resolves `null` if cancelled. */
export async function buildCsvIndex(buffer: ArrayBuffer, options: BuildIndexOptions = {}): Promise<CsvIndex | null> {
	const { signal, onProgress, step = CSV_INDEX_STEP, sliceMs = 12 } = options;
	const b = new Uint8Array(buffer);
	const len = b.length;
	const bom = len >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
	const delimiter = await detectDelimiter(b, bom);
	const delim = delimiter.charCodeAt(0);

	const checkpoints: number[] = [];
	let dataCount = 0;
	let headerSeen = false;
	let recordStart = bom;
	let fieldStart = true;
	let lineEmpty = true;
	let inQuote = false;

	const endRecord = (next: number) => {
		if (!lineEmpty) {
			if (!headerSeen) headerSeen = true;
			else {
				if (dataCount % step === 0) checkpoints.push(recordStart);
				dataCount++;
			}
		}
		recordStart = next;
		fieldStart = true;
		lineEmpty = true;
	};

	const BLOCK = 256 * 1024;
	let sliceStart = performance.now();
	let i = bom;
	while (i < len) {
		if (signal?.aborted) return null;
		const stop = Math.min(len, i + BLOCK);
		for (; i < stop; i++) {
			const c = b[i];
			if (inQuote) {
				if (c === 34) {
					if (b[i + 1] === 34) i++;
					else inQuote = false;
				}
				continue;
			}
			if (c === 10) endRecord(i + 1);
			else if (c === 13) continue;
			else if (c === delim) {
				fieldStart = true;
				lineEmpty = false;
			} else if (c === 34 && fieldStart) {
				inQuote = true;
				fieldStart = false;
				lineEmpty = false;
			} else {
				fieldStart = false;
				lineEmpty = false;
			}
		}
		if (performance.now() - sliceStart >= sliceMs) {
			onProgress?.(i, len);
			await yieldToBrowser();
			sliceStart = performance.now();
		}
	}
	if (signal?.aborted) return null;
	if (!lineEmpty) endRecord(len);
	onProgress?.(len, len);
	return { delimiter, totalRows: dataCount, checkpoints, step };
}

export interface RowBlock {
	rows: Record<string, unknown>[];
	/** 1-based row number of `rows[0]`. */
	firstRow: number;
	/** 1-based row number of the last row in the block. */
	lastRow: number;
	totalRows: number;
	/** The row that was asked for (clamped into range). */
	targetRow: number;
}

/** Rows added by one "Load more rows" click. */
export const LOAD_MORE_ROWS = 50_000;

/** Most rows the table holds at once. Keeps memory and the scroll height (rows x 28px) under browser limits. */
export const WINDOW_MAX_ROWS = 250_000;

/**
 * The window after sliding by LOAD_MORE_ROWS: `next` adds rows at the end, `prev` at the start, and the
 * far side is dropped so the window never exceeds WINDOW_MAX_ROWS. Returns null at the file edge.
 */
export function nextWindow(
	first: number,
	last: number,
	total: number,
	dir: 'next' | 'prev'
): { first: number; last: number } | null {
	if (dir === 'next') {
		if (last >= total) return null;
		const nl = Math.min(total, last + LOAD_MORE_ROWS);
		return { first: Math.max(1, nl - WINDOW_MAX_ROWS + 1), last: nl };
	}
	if (first <= 1) return null;
	const nf = Math.max(1, first - LOAD_MORE_ROWS);
	return { first: nf, last: Math.min(total, nf + WINDOW_MAX_ROWS - 1) };
}

/** Reads data rows `fromRow`..`toRow` (1-based, inclusive, clamped to the file). */
export async function readRowRange(
	buffer: ArrayBuffer,
	index: CsvIndex,
	columns: string[],
	fromRow: number,
	toRow: number
): Promise<Record<string, unknown>[]> {
	const total = index.totalRows;
	const firstRow = Math.max(1, Math.floor(fromRow));
	const lastRow = Math.min(total, Math.floor(toRow));
	if (total === 0 || lastRow < firstRow) return [];
	const first0 = firstRow - 1;
	const last0 = lastRow - 1;
	const startCp = Math.floor(first0 / index.step);
	const endCp = Math.floor(last0 / index.step) + 1;
	const bytes = new Uint8Array(buffer);
	const from = index.checkpoints[startCp];
	const to = endCp < index.checkpoints.length ? index.checkpoints[endCp] : bytes.length;
	const Papa = await loadPapa();
	const base = startCp * index.step;
	const parsed = parseSlice(Papa, bytes, from, to, columns, index.delimiter, base);
	return parsed.slice(first0 - base, last0 - base + 1);
}

/** Loads the requested row (1-based) with `half` rows before and after it. */
export async function readRowBlock(
	buffer: ArrayBuffer,
	index: CsvIndex,
	columns: string[],
	row: number,
	half = ROW_BLOCK_HALF
): Promise<RowBlock> {
	const total = index.totalRows;
	if (total === 0) return { rows: [], firstRow: 0, lastRow: 0, totalRows: 0, targetRow: 0 };
	const target = Math.min(total, Math.max(1, Math.floor(row)));
	const firstRow = Math.max(1, target - half);
	const lastRow = Math.min(total, target + half);
	const first0 = firstRow - 1;
	const last0 = lastRow - 1;
	const startCp = Math.floor(first0 / index.step);
	const endCp = Math.floor(last0 / index.step) + 1;
	const bytes = new Uint8Array(buffer);
	const from = index.checkpoints[startCp];
	const to = endCp < index.checkpoints.length ? index.checkpoints[endCp] : bytes.length;
	const Papa = await loadPapa();
	const base = startCp * index.step;
	const parsed = parseSlice(Papa, bytes, from, to, columns, index.delimiter, base);
	const rows = parsed.slice(first0 - base, last0 - base + 1);
	return { rows, firstRow, lastRow: firstRow + rows.length - 1, totalRows: total, targetRow: target };
}
