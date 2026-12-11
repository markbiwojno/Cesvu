/**
 * A date cell whose format hides the time of day (m/d/yy) keeps its full MM/DD/YYYY HH:MM:SS text
 * in a side list so the viewer can show it on double-click, while the cell itself shows only the
 * date. Rows (and so filters and reports) are unchanged.
 */

import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { formatDateCells, buildFullValues, formatShowsTime, type HiddenTime } from './excel-dates.js';

/** 07/01/2027 04:00:00 as an Excel serial, with the usual floating-point noise. */
const JUL1_0400 = 46569 + 4 / 24;

function sheetWith(cells: Record<string, XLSX.CellObject>, ref: string): XLSX.WorkSheet {
	const ws: XLSX.WorkSheet = { '!ref': ref };
	for (const [k, v] of Object.entries(cells)) ws[k] = v;
	return ws;
}

function run(ws: XLSX.WorkSheet, headers: string[], dataRows: number) {
	const hidden: HiddenTime[] = [];
	formatDateCells(XLSX, ws, hidden);
	return { hidden, full: buildFullValues(XLSX, ws, hidden, headers, dataRows) };
}

describe('formatShowsTime', () => {
	it('is false for date-only formats and true for any time part', () => {
		expect(formatShowsTime('m/d/yy')).toBe(false);
		expect(formatShowsTime('yyyy-mm-dd')).toBe(false);
		expect(formatShowsTime('mmm d, yyyy')).toBe(false);
		expect(formatShowsTime('mm/dd/yyyy hh:mm:ss')).toBe(true);
		expect(formatShowsTime('m/d/yy h:mm')).toBe(true);
		expect(formatShowsTime('h:mm AM/PM')).toBe(true);
		expect(formatShowsTime('[h]:mm')).toBe(true);
		expect(formatShowsTime('[$-409]m/d/yy')).toBe(false);
		expect(formatShowsTime('"at" m/d/yy')).toBe(false);
	});
});

describe('hidden times', () => {
	it('records the full text for a time hidden by m/d/yy, and shows only the date', () => {
		const ws = sheetWith(
			{
				A1: { t: 's', v: 'When' },
				A2: { t: 'n', v: JUL1_0400, z: 'm/d/yy', w: '7/1/27' }
			},
			'A1:A2'
		);
		const { full } = run(ws, ['When'], 1);
		expect(ws['A2'].v).toBe('7/1/27');
		expect(full?.[0]?.['When']).toBe('07/01/2027 04:00:00');
	});

	it('rounds to the nearest second, so 04:00:00 is not 03:59:59', () => {
		const ws = sheetWith(
			{
				A1: { t: 's', v: 'When' },
				A2: { t: 'n', v: 46569.16666666666, z: 'm/d/yy', w: '7/1/27' }
			},
			'A1:A2'
		);
		expect(run(ws, ['When'], 1).full?.[0]?.['When']).toBe('07/01/2027 04:00:00');
	});

	it('records nothing when the time is midnight', () => {
		const ws = sheetWith({ A1: { t: 's', v: 'When' }, A2: { t: 'n', v: 46569, z: 'm/d/yy', w: '7/1/27' } }, 'A1:A2');
		const { hidden, full } = run(ws, ['When'], 1);
		expect(hidden).toEqual([]);
		expect(full).toBeUndefined();
	});

	it('records nothing when the format already shows the time', () => {
		const ws = sheetWith(
			{
				A1: { t: 's', v: 'When' },
				A2: { t: 'n', v: JUL1_0400, z: 'mm/dd/yyyy hh:mm:ss', w: '07/01/2027 04:00:00' }
			},
			'A1:A2'
		);
		const { hidden, full } = run(ws, ['When'], 1);
		expect(ws['A2'].v).toBe('07/01/2027 04:00:00');
		expect(hidden).toEqual([]);
		expect(full).toBeUndefined();
	});

	it('ignores plain numbers and text', () => {
		const ws = sheetWith(
			{ A1: { t: 's', v: 'N' }, A2: { t: 'n', v: 1234.5, z: '#,##0.00' }, A3: { t: 's', v: 'x' } },
			'A1:A3'
		);
		expect(run(ws, ['N'], 2).full).toBeUndefined();
	});

	it('numbers data rows as the loaders do: a blank row in the middle does not shift the value', () => {
		const ws = sheetWith(
			{
				A1: { t: 's', v: 'When' },
				A2: { t: 'n', v: 46569, z: 'm/d/yy', w: '7/1/27' },
				// row 3 (index 2) is blank and dropped by sheet_to_json
				A4: { t: 'n', v: JUL1_0400, z: 'm/d/yy', w: '7/1/27' }
			},
			'A1:A4'
		);
		const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', blankrows: false });
		expect(matrix.length).toBe(3); // header + 2 data rows
		const { full } = run(ws, ['When'], 2);
		expect(full?.[0]).toBeUndefined();
		expect(full?.[1]?.['When']).toBe('07/01/2027 04:00:00');
	});

	it('maps columns to headers, including a sheet that does not start in column A', () => {
		const ws = sheetWith(
			{
				B1: { t: 's', v: 'Name' },
				C1: { t: 's', v: 'When' },
				B2: { t: 's', v: 'x' },
				C2: { t: 'n', v: JUL1_0400, z: 'm/d/yy', w: '7/1/27' }
			},
			'B1:C2'
		);
		expect(run(ws, ['Name', 'When'], 1).full?.[0]?.['When']).toBe('07/01/2027 04:00:00');
	});

	it('leaves the shown row text unchanged, so filters and reports see the date as before', () => {
		const ws = sheetWith(
			{ A1: { t: 's', v: 'When' }, A2: { t: 'n', v: JUL1_0400, z: 'm/d/yy', w: '7/1/27' } },
			'A1:A2'
		);
		run(ws, ['When'], 1);
		const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', blankrows: false });
		expect(rows[1]).toEqual(['7/1/27']);
	});

	it('works without a hidden list (existing callers)', () => {
		const ws = sheetWith({ A1: { t: 's', v: 'When' }, A2: { t: 'n', v: JUL1_0400, z: 'm/d/yy', w: '7/1/27' } }, 'A1:A2');
		expect(formatDateCells(XLSX, ws)).toBe(1);
	});
});
