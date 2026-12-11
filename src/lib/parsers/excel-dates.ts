/**
 * excel-dates.ts - show date cells the way the workbook formats them.
 *
 * Excel stores a date as a number (a serial: whole days since 1900, plus the time of day as a
 * fraction), and only the cell's number format makes it look like a date. The viewer builds its
 * rows from the cells' values, so without this step a date-time such as 03/19/2028 20:08:02
 * reaches the table as "46831.838916319444".
 *
 * {@link formatDateCells} runs on a worksheet BEFORE sheet_to_json. It rewrites each numeric cell
 * that has a date format into a text cell holding the formatted text (what Excel displays).
 * Plain numbers, text, booleans, errors and the formula string (`cell.f`) are left alone, and no
 * cell moves, so row positions and blank-row handling are unchanged. The workbook must be read
 * with `cellNF: true` so each cell carries its format code (`cell.z`).
 *
 * A format such as m/d/yy hides the time of day. So that nothing is lost, the cells whose shown
 * text hides a time are also reported (see {@link HiddenTime}); {@link buildFullValues} turns
 * them into a per-row side list holding the full `MM/DD/YYYY HH:MM:SS` text, which the viewer
 * shows when a cell is double-clicked. Rows, filters and reports keep the shown text.
 */

import type * as XLSX from 'xlsx';

type XlsxModule = typeof XLSX;

/** A date cell whose shown text hides its time of day. `row`/`col` are 0-based sheet coordinates. */
export interface HiddenTime {
	row: number;
	col: number;
	full: string;
}

/** The layout used for the full value shown on double-click. */
export const FULL_DATE_TIME_FORMAT = 'mm/dd/yyyy hh:mm:ss';

/** True when a number format shows any part of the time (h, s, am/pm, or elapsed [h]/[m]/[s]). */
export function formatShowsTime(z: string): boolean {
	if (/\[[hms]+\]/i.test(z)) return true;
	const s = z.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[[^\]]*\]/g, '');
	return /h|s|am\/pm|a\/p/i.test(s);
}

/**
 * Replace date-formatted numeric cells of `ws` with their formatted text, in place.
 * When `hidden` is given, cells whose format hides a non-zero time of day are appended to it.
 * Returns how many cells were converted.
 */
export function formatDateCells(xlsx: XlsxModule, ws: XLSX.WorkSheet, hidden?: HiddenTime[]): number {
	let converted = 0;
	for (const key of Object.keys(ws)) {
		if (key.charCodeAt(0) === 33) continue; // '!ref', '!merges', ... are not cells
		const cell = ws[key] as XLSX.CellObject | undefined;
		if (!cell || cell.t !== 'n' || typeof cell.v !== 'number' || !Number.isFinite(cell.v)) continue;
		const z = typeof cell.z === 'string' ? cell.z : undefined;
		if (!z || z === 'General') continue;
		let isDate = false;
		try {
			isDate = xlsx.SSF.is_date(z);
		} catch {
			isDate = false;
		}
		if (!isDate) continue;
		let text = typeof cell.w === 'string' && cell.w !== '' ? cell.w : '';
		if (text === '') {
			try {
				text = xlsx.SSF.format(z, cell.v);
			} catch {
				text = '';
			}
		}
		if (text === '') continue; // could not format: keep the number rather than lose the value
		if (hidden && !formatShowsTime(z)) {
			// Round to the nearest second first, so 04:00:00 stored as 0.16666666666 is not 03:59:59.
			const totalSeconds = Math.round(cell.v * 86400);
			if (totalSeconds % 86400 !== 0) {
				try {
					const full = xlsx.SSF.format(FULL_DATE_TIME_FORMAT, totalSeconds / 86400);
					const at = xlsx.utils.decode_cell(key);
					hidden.push({ row: at.r, col: at.c, full });
				} catch {
					/* leave the time out rather than fail the whole sheet */
				}
			}
		}
		cell.t = 's';
		cell.v = text;
		converted++;
	}
	return converted;
}

/**
 * Turn hidden-time cells into a per-data-row side list keyed by header name, or undefined when
 * there are none. Data rows are numbered exactly as the loaders number them: sheet_to_json drops
 * blank rows, so the first populated row is the header and the rest are data rows 0, 1, 2, ...
 * The result is sparse (rows without a hidden time are holes) and is read as `list[row]?.[header]`.
 * Call it AFTER formatDateCells and with the same worksheet.
 */
export function buildFullValues(
	xlsx: XlsxModule,
	ws: XLSX.WorkSheet,
	hidden: HiddenTime[],
	headers: string[],
	dataRowCount: number
): Record<string, string>[] | undefined {
	if (hidden.length === 0) return undefined;
	const ref = ws['!ref'];
	if (!ref) return undefined;
	const firstCol = xlsx.utils.decode_range(ref).s.c;

	const populated = new Set<number>();
	for (const key of Object.keys(ws)) {
		if (key.charCodeAt(0) === 33) continue;
		const cell = ws[key] as XLSX.CellObject | undefined;
		if (!cell || cell.v === undefined || cell.v === null) continue;
		populated.add(xlsx.utils.decode_cell(key).r);
	}
	const order = [...populated].sort((a, b) => a - b);
	const dataIndexOfRow = new Map<number, number>();
	for (let i = 1; i < order.length; i++) dataIndexOfRow.set(order[i], i - 1);

	const result: Record<string, string>[] = new Array(dataRowCount);
	let found = false;
	for (const h of hidden) {
		const dataIndex = dataIndexOfRow.get(h.row);
		if (dataIndex === undefined || dataIndex >= dataRowCount) continue;
		const header = headers[h.col - firstCol];
		if (header === undefined) continue;
		(result[dataIndex] ??= {})[header] = h.full;
		found = true;
	}
	return found ? result : undefined;
}
