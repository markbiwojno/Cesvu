/**
 * src/lib/parsers/csv-file-filter.ts — filter EVERY row of a CSV, including the rows past the
 * in-memory preview cap, by re-reading the original bytes in ~1 MB pieces. Only matching rows are
 * kept (up to `maxResults`); all of them are counted. Memory stays flat however big the file is.
 */

import type { CsvIndex } from './csv-index.js';
import { loadPapa, parseSlice, yieldToBrowser } from './csv-slice.js';

export interface FileFilterOptions {
	signal?: AbortSignal;
	maxResults?: number;
	/** Approximate bytes parsed per piece. */
	pieceBytes?: number;
	onProgress?: (bytesRead: number, totalBytes: number) => void;
}

export interface FileFilterResult {
	rows: Record<string, unknown>[];
	totalMatches: number;
	truncated: boolean;
	scanned: number;
}

/** Resolves `null` if cancelled. */
export async function filterCsvFile(
	buffer: ArrayBuffer,
	index: CsvIndex,
	columns: string[],
	predicate: (row: Record<string, unknown>) => boolean,
	options: FileFilterOptions = {}
): Promise<FileFilterResult | null> {
	const { signal, maxResults = 200_000, pieceBytes = 1024 * 1024, onProgress } = options;
	const bytes = new Uint8Array(buffer);
	const Papa = await loadPapa();
	const cps = index.checkpoints;
	const out: Record<string, unknown>[] = [];
	let totalMatches = 0;
	let scanned = 0;
	let k = 0;
	while (k < cps.length) {
		if (signal?.aborted) return null;
		const from = cps[k];
		let j = k + 1;
		while (j < cps.length && cps[j] - from < pieceBytes) j++;
		const to = j < cps.length ? cps[j] : bytes.length;
		const rows = parseSlice(Papa, bytes, from, to, columns, index.delimiter, k * index.step);
		for (const r of rows) {
			if (predicate(r)) {
				totalMatches++;
				if (out.length < maxResults) out.push(r);
			}
		}
		scanned += rows.length;
		k = j;
		onProgress?.(to, bytes.length);
		await yieldToBrowser();
	}
	if (signal?.aborted) return null;
	return { rows: out, totalMatches, truncated: totalMatches > out.length, scanned };
}
