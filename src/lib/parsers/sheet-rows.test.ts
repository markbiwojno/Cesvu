import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { buildSourceRows } from './sheet-rows';

function sheetFrom(aoa: unknown[][], origin?: string) {
	const ws = XLSX.utils.aoa_to_sheet([]);
	XLSX.utils.sheet_add_aoa(ws, aoa, { origin: origin ?? 'A1' });
	const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', blankrows: false });
	return { ws, matrixLength: matrix.length };
}

describe('buildSourceRows', () => {
	it('returns undefined when the rows are contiguous from row 1 (index + 2 is right)', () => {
		const { ws, matrixLength } = sheetFrom([['h'], ['a'], ['b'], ['c']]);
		expect(buildSourceRows(XLSX, ws, matrixLength)).toBeUndefined();
	});

	it('records the real row when a blank row was skipped', () => {
		const { ws, matrixLength } = sheetFrom([['h'], ['a'], [], ['b'], [], [], ['c']]);
		expect(buildSourceRows(XLSX, ws, matrixLength)).toEqual([2, 4, 7]);
	});

	it('records the real row when the data starts below row 1', () => {
		const { ws, matrixLength } = sheetFrom([['h'], ['a'], ['b']], 'A3');
		expect(buildSourceRows(XLSX, ws, matrixLength)).toEqual([4, 5]);
	});

	it('returns undefined for a sheet with only a header', () => {
		const { ws, matrixLength } = sheetFrom([['h']]);
		expect(buildSourceRows(XLSX, ws, matrixLength)).toBeUndefined();
	});

	it('returns undefined when the counts do not line up rather than guess', () => {
		const { ws } = sheetFrom([['h'], ['a'], [], ['b']]);
		expect(buildSourceRows(XLSX, ws, 99)).toBeUndefined();
	});
});
