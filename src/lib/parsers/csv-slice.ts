/**
 * src/lib/parsers/csv-slice.ts — shared helpers for reading parts of a CSV by byte range.
 *
 * Rows are produced the way parsers/csv.ts produces them (dynamic typing, empty lines skipped,
 * `__rowIdx__` = 0-based data-row position) so a filter gives the same answer on every path.
 */

export const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function loadPapa() {
	return (await import('papaparse')).default;
}
export type PapaLib = Awaited<ReturnType<typeof loadPapa>>;

/** Parses whole records (a slice that starts and ends on a record boundary) into row objects. */
export function parseSlice(
	Papa: PapaLib,
	bytes: Uint8Array,
	from: number,
	to: number,
	columns: string[],
	delimiter: string,
	firstRowIdx: number
): Record<string, unknown>[] {
	const text = new TextDecoder('utf-8').decode(bytes.subarray(from, to));
	const parsed = Papa.parse<unknown[]>(text, {
		delimiter,
		header: false,
		skipEmptyLines: true,
		dynamicTyping: true
	});
	const out: Record<string, unknown>[] = new Array(parsed.data.length);
	for (let r = 0; r < parsed.data.length; r++) {
		const cells = parsed.data[r];
		const row: Record<string, unknown> = {};
		for (let c = 0; c < columns.length; c++) {
			if (c < cells.length) row[columns[c]] = cells[c];
		}
		row.__rowIdx__ = firstRowIdx + r;
		out[r] = row;
	}
	return out;
}
