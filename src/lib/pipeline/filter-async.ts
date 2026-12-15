/**
 * Filtering a very large table without freezing the tab. The scan runs in short slices and hands
 * control back to the browser between them, can be cancelled when the user keeps typing, and keeps
 * only as many matching rows as can be shown, while still counting all of them.
 */

/** At or above this many rows, filtering runs in slices instead of in one blocking pass. */
export const ASYNC_FILTER_MIN_ROWS = 100_000;
/** Above this many rows, a typed "All columns" search waits for Enter instead of running as you type. */
export const ENTER_TO_SEARCH_MIN_ROWS = 200_000;
/** Most matching rows kept for display. A table of more than this is not browsable anyway. */
export const MAX_FILTER_RESULT_ROWS = 200_000;

export interface ChunkedFilterResult<T> {
	rows: T[];
	/** True when more rows matched than `maxResults`; `rows` holds only the first `maxResults`. */
	truncated: boolean;
	/** How many rows matched in all (keeps counting after `rows` is full). */
	totalMatches: number;
	scanned: number;
}

export interface ChunkedFilterOptions {
	signal?: AbortSignal;
	maxResults?: number;
	/** How long to work before yielding to the browser (ms). */
	sliceMs?: number;
	onProgress?: (scanned: number, total: number) => void;
}

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Resolves with the matches, or `null` if the scan was cancelled. */
export async function filterRowsChunked<T>(
	rows: readonly T[],
	predicate: (row: T) => boolean,
	options: ChunkedFilterOptions = {}
): Promise<ChunkedFilterResult<T> | null> {
	const { signal, maxResults = MAX_FILTER_RESULT_ROWS, sliceMs = 12, onProgress } = options;
	const out: T[] = [];
	let totalMatches = 0;
	const total = rows.length;
	const SLICE = 2000;
	let sliceStart = performance.now();
	for (let i = 0; i < total; i += SLICE) {
		if (signal?.aborted) return null;
		const end = Math.min(i + SLICE, total);
		for (let j = i; j < end; j++) {
			const r = rows[j];
			if (predicate(r)) {
				totalMatches++;
				if (out.length < maxResults) out.push(r);
			}
		}
		if (performance.now() - sliceStart >= sliceMs) {
			onProgress?.(end, total);
			await yieldToBrowser();
			sliceStart = performance.now();
		}
	}
	if (signal?.aborted) return null;
	return { rows: out, truncated: totalMatches > out.length, totalMatches, scanned: total };
}
