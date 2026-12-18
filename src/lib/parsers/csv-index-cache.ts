/**
 * src/lib/parsers/csv-index-cache.ts — one row index per CSV buffer, shared by the spreadsheet view
 * (which builds it in the background) and anything else that needs to read the whole file (reports),
 * so a big file is never indexed twice.
 */
import { buildCsvIndex, type CsvIndex } from './csv-index.js';

const done = new WeakMap<ArrayBuffer, CsvIndex>();

/** Called by whoever finished building an index. */
export function publishCsvIndex(buffer: ArrayBuffer, index: CsvIndex): void {
	done.set(buffer, index);
}

/** The index if one was already built for this buffer. */
export function peekCsvIndex(buffer: ArrayBuffer): CsvIndex | null {
	return done.get(buffer) ?? null;
}

/** The cached index, or a freshly built one (cached when finished). Resolves null if cancelled. */
export async function getCsvIndex(
	buffer: ArrayBuffer,
	options: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {}
): Promise<CsvIndex | null> {
	const hit = done.get(buffer);
	if (hit) return hit;
	const ix = await buildCsvIndex(buffer, {
		signal: options.signal,
		onProgress: (d, total) => options.onProgress?.(total === 0 ? 1 : d / total)
	});
	if (ix) done.set(buffer, ix);
	return ix;
}
