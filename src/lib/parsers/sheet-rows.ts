/**
 * src/lib/parsers/sheet-rows.ts — the real spreadsheet row of each data row.
 *
 * The parsers read a sheet with `blankrows: false`, so blank rows are dropped and the data rows
 * are renumbered from 0. The row number a user sees in Excel is different whenever a blank row
 * was skipped or the sheet does not start on row 1. This finds the real (1-based) sheet row of
 * every data row. It returns undefined in the common case where the default (index + 2: the
 * header is row 1) is already right, so ordinary sheets carry no extra array.
 */
import type * as XLSX from 'xlsx';

/**
 * @param matrixLength number of rows `sheet_to_json({ header: 1, blankrows: false })` returned,
 *   header row included.
 * @returns for each data row (header excluded) its 1-based sheet row, or undefined when that is
 *   simply index + 2 or could not be worked out.
 */
export function buildSourceRows(
	xlsx: typeof XLSX,
	ws: XLSX.WorkSheet,
	matrixLength: number
): number[] | undefined {
	if (matrixLength < 2) return undefined;
	const ref = ws['!ref'];
	if (!ref) return undefined;
	const range = xlsx.utils.decode_range(ref);

	// A row counts as non-blank the same way sheet_to_json decides: some cell holds a value
	// (not a stub and not an error). Only cells inside the sheet range are read.
	const seen = new Set<number>();
	for (const addr of Object.keys(ws)) {
		if (addr.charCodeAt(0) === 0x21 /* '!' */) continue;
		const cell = ws[addr] as XLSX.CellObject | undefined;
		if (!cell || cell.v === undefined || cell.v === null || cell.t === 'z' || cell.t === 'e') continue;
		const { r, c } = xlsx.utils.decode_cell(addr);
		if (r < range.s.r || r > range.e.r || c < range.s.c || c > range.e.c) continue;
		seen.add(r);
	}

	const rows = Array.from(seen).sort((a, b) => a - b);
	if (rows.length !== matrixLength) return undefined; // could not line up: keep the default

	const out = new Array<number>(rows.length - 1);
	let isDefault = true;
	for (let i = 0; i < out.length; i++) {
		out[i] = rows[i + 1] + 1;
		if (out[i] !== i + 2) isDefault = false;
	}
	return isDefault ? undefined : out;
}
