/**
 * Date cells reach the viewer as text formatted the way the workbook formats them (not as raw
 * serial numbers), while plain numbers, text and formulas are untouched. The last block runs the
 * date picker's operators over the converted values.
 */

import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { formatDateCells } from './excel-dates.js';
import { evaluate, type Filter } from '../pipeline/filter.js';
import { matchesValue } from '../pipeline/valueMatch.js';

/** A workbook written and re-read with cellNF, exactly as the loaders read a file. */
function roundTrip(build: (ws: XLSX.WorkSheet) => void, aoa: unknown[][]): XLSX.WorkSheet {
	const ws = XLSX.utils.aoa_to_sheet(aoa);
	build(ws);
	const wb = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(wb, ws, 'S');
	const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
	const back = XLSX.read(new Uint8Array(bytes), { type: 'array', cellFormula: true, cellNF: true });
	return back.Sheets['S'];
}

const SERIAL = 46831.838916319444; // 03/19/2028 20:08:02

function dateSheet(): XLSX.WorkSheet {
	return roundTrip(
		(ws) => {
			ws['A2'] = { t: 'n', v: SERIAL, z: 'mm/dd/yyyy hh:mm:ss' };
			ws['B2'] = { t: 'n', v: 46831, z: 'yyyy-mm-dd' };
			ws['C2'] = { t: 'n', v: 0.5, z: 'hh:mm' };
			ws['D2'] = { t: 'n', v: 1234.5, z: '#,##0.00' };
			ws['E2'] = { t: 's', v: 'hello' };
			ws['F2'] = { t: 'n', v: 7 };
			ws['G2'] = { t: 'n', f: 'A2+1', v: SERIAL + 1, z: 'mm/dd/yyyy' };
			ws['!ref'] = 'A1:G3';
		},
		[['dt', 'day', 'time', 'money', 'text', 'plain', 'formula']]
	);
}

describe('formatDateCells', () => {
	it('turns a date-time serial into the workbook\'s own formatted text', () => {
		const ws = dateSheet();
		formatDateCells(XLSX, ws);
		expect(ws['A2'].v).toBe('03/19/2028 20:08:02');
		expect(ws['A2'].t).toBe('s');
	});

	it('uses each cell\'s own format (date-only, time-only)', () => {
		const ws = dateSheet();
		formatDateCells(XLSX, ws);
		expect(ws['B2'].v).toBe('2028-03-19');
		expect(ws['C2'].v).toBe('12:00');
	});

	it('leaves plain numbers, currency-style numbers and text alone', () => {
		const ws = dateSheet();
		const converted = formatDateCells(XLSX, ws);
		expect(ws['D2'].v).toBe(1234.5);
		expect(ws['D2'].t).toBe('n');
		expect(ws['E2'].v).toBe('hello');
		expect(ws['F2'].v).toBe(7);
		expect(ws['F2'].t).toBe('n');
		expect(converted).toBe(4);
	});

	it('keeps formula strings on converted cells', () => {
		const ws = dateSheet();
		formatDateCells(XLSX, ws);
		expect(ws['G2'].f).toBe('A2+1');
		expect(ws['G2'].v).toBe('03/20/2028');
	});

	it('does not move cells, so sheet_to_json keeps row positions and drops blank rows as before', () => {
		const ws = dateSheet();
		const before = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', blankrows: false });
		formatDateCells(XLSX, ws);
		const after = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', blankrows: false });
		expect(after.length).toBe(before.length);
		expect(after[1]).toEqual(['03/19/2028 20:08:02', '2028-03-19', '12:00', 1234.5, 'hello', 7, '03/20/2028']);
	});

	it('is a no-op on a sheet without dates and ignores the !ref entries', () => {
		const ws = XLSX.utils.aoa_to_sheet([['a', 'b'], [1, 'x']]);
		expect(formatDateCells(XLSX, ws)).toBe(0);
		expect(ws['!ref']).toBe('A1:B2');
	});
});

describe('date picker operators over converted date-time cells', () => {
	const cell = '03/19/2028 20:08:02';
	const row = { When: cell };
	const f = (op: string, value: string): Filter => ({ column: 'When', op, value }) as Filter;

	it('on / not on: matches any time on that calendar day', () => {
		expect(matchesValue(cell, '03/19/2028', 'eq')).toBe(true);
		expect(matchesValue(cell, '03/20/2028', 'eq')).toBe(false);
	});

	it('after the same day is false, after the day before is true', () => {
		expect(evaluate(f('gt', '03/19/2028'), row)).toBe(false);
		expect(evaluate(f('gt', '03/18/2028'), row)).toBe(true);
	});

	it('on or before the same day is true, before the same day is false', () => {
		expect(evaluate(f('lte', '03/19/2028'), row)).toBe(true);
		expect(evaluate(f('lt', '03/19/2028'), row)).toBe(false);
		expect(evaluate(f('lt', '03/20/2028'), row)).toBe(true);
	});

	it('on or after the same day is true', () => {
		expect(evaluate(f('gte', '03/19/2028'), row)).toBe(true);
		expect(evaluate(f('gte', '03/20/2028'), row)).toBe(false);
	});

	it('a value that includes a time is still compared to the second', () => {
		expect(evaluate(f('gt', '03/19/2028 21:00:00'), row)).toBe(false);
		expect(evaluate(f('gt', '03/19/2028 20:00:00'), row)).toBe(true);
	});

	it('date-only cells compare the same way as before', () => {
		expect(evaluate(f('lte', '03/19/2028'), { When: '03/19/2028' })).toBe(true);
		expect(evaluate(f('gt', '03/19/2028'), { When: '03/19/2028' })).toBe(false);
		expect(evaluate(f('gt', '03/19/2028'), { When: '03/20/2028' })).toBe(true);
	});

	it('numeric comparisons are unaffected', () => {
		expect(evaluate(f('gt', '1000'), { When: '1500' })).toBe(true);
		expect(evaluate(f('lt', '1000'), { When: '1500' })).toBe(false);
	});
});
