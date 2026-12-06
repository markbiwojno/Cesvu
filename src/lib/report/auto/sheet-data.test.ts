import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { book } from './test-helpers.js';
import {
	readWorkbookData,
	typeCell,
	excelSerialToMs,
	parseIsoDateText,
	parseNumberText,
	isDateFormatCode
} from './sheet-data.js';

describe('parse helpers', () => {
	it('converts Excel serial dates', () => {
		expect(excelSerialToMs(46283)).toBe(Date.UTC(2026, 8, 18));
		expect(excelSerialToMs(25569)).toBe(0);
	});

	it('reads ISO date text and rejects impossible dates', () => {
		expect(parseIsoDateText('2026-10-02')).toBe(Date.UTC(2026, 9, 2));
		expect(parseIsoDateText(' 2026/1/5 ')).toBe(Date.UTC(2026, 0, 5));
		expect(parseIsoDateText('2026-02-30')).toBeNull();
		expect(parseIsoDateText('Oct 2')).toBeNull();
		expect(parseIsoDateText('')).toBeNull();
	});

	it('reads numbers stored as text, and nothing else', () => {
		expect(parseNumberText('$1,234.50')).toBe(1234.5);
		expect(parseNumberText('(45.00)')).toBe(-45);
		expect(parseNumberText('-12')).toBe(-12);
		expect(parseNumberText('12%')).toBeCloseTo(0.12, 10);
		expect(parseNumberText('USD 5')).toBe(5);
		expect(parseNumberText('')).toBeNull();
		expect(parseNumberText('N/A')).toBeNull();
		expect(parseNumberText('Finance & HR')).toBeNull();
		expect(parseNumberText('12abc')).toBeNull();
	});

	it('recognises date number formats', () => {
		expect(isDateFormatCode('yyyy-mm-dd')).toBe(true);
		expect(isDateFormatCode('m/d/yy')).toBe(true);
		expect(isDateFormatCode('General')).toBe(false);
		expect(isDateFormatCode('#,##0.00')).toBe(false);
		expect(isDateFormatCode('0.0%')).toBe(false);
		expect(isDateFormatCode(undefined)).toBe(false);
	});
});

describe('typeCell', () => {
	it('keeps blank, error, number, text and boolean apart (never zero)', () => {
		expect(typeCell(undefined).kind).toBe('blank');
		expect(typeCell({ t: 's', v: '   ' }).kind).toBe('blank');
		expect(typeCell({ t: 'e', v: 15, w: '#VALUE!' })).toMatchObject({ kind: 'error', num: null });
		expect(typeCell({ t: 'n', v: 0 })).toMatchObject({ kind: 'number', num: 0 });
		expect(typeCell({ t: 's', v: 'abc' })).toMatchObject({ kind: 'text', num: null, text: 'abc' });
		expect(typeCell({ t: 'b', v: true }).kind).toBe('boolean');
	});

	it('treats a formula with no stored result as an error, not an empty cell', () => {
		expect(typeCell({ f: 'A1/0' }).kind).toBe('error');
	});

	it('turns a date-formatted number into a date', () => {
		expect(typeCell({ t: 'n', v: 46283, z: 'yyyy-mm-dd' })).toMatchObject({ kind: 'date', num: Date.UTC(2026, 8, 18) });
		expect(typeCell({ t: 'n', v: 46283, z: '0.00' })).toMatchObject({ kind: 'number', num: 46283 });
	});

	it('records the formula when there is one', () => {
		expect(typeCell({ t: 'n', v: 5, f: 'A2+B2' })).toMatchObject({ hasFormula: true, formula: 'A2+B2', num: 5 });
	});
});

describe('readWorkbookData', () => {
	it('keeps true row numbers, skipping blank rows without renumbering', () => {
		const bytes = book([
			['Name', 'Amount'],
			['a', 1],
			[],
			[],
			['b', 2]
		]);
		const sheet = readWorkbookData(XLSX, bytes).sheets[0];
		expect(sheet.headers).toEqual(['Name', 'Amount']);
		expect(sheet.headerRow).toBe(1);
		expect(sheet.rows.map((r) => r.rowNumber)).toEqual([2, 5]);
	});

	it('finds the header row below a title block', () => {
		const bytes = book([['Quarterly ledger'], [], ['Name', 'Amount'], ['a', 1]]);
		const sheet = readWorkbookData(XLSX, bytes).sheets[0];
		expect(sheet.headerRow).toBe(3);
		expect(sheet.rows[0].rowNumber).toBe(4);
	});

	it('reads dates, errors, formulas and keeps a real zero', () => {
		const bytes = book(
			[
				['Date', 'Amount', 'Calc', 'Note'],
				[new Date(Date.UTC(2026, 9, 2)), 0, 5, 'x'],
				[new Date(Date.UTC(2026, 9, 3)), 7, 6, 'y']
			],
			(ws) => {
				ws['C2'] = { t: 'n', v: 5, f: 'B3-B2-2' };
				ws['C3'] = { t: 'e', v: 15, w: '#VALUE!' };
			}
		);
		const sheet = readWorkbookData(XLSX, bytes).sheets[0];
		const [r1, r2] = sheet.rows;
		expect(r1.cells[0]).toMatchObject({ kind: 'date', num: Date.UTC(2026, 9, 2) });
		expect(r1.cells[1]).toMatchObject({ kind: 'number', num: 0 });
		expect(r1.cells[2]).toMatchObject({ kind: 'number', hasFormula: true });
		expect(r2.cells[2].kind).toBe('error');
	});

	it('reads every sheet on its own, with a stable index', () => {
		const ws1 = XLSX.utils.aoa_to_sheet([['A', 'B'], [1, 2]]);
		const ws2 = XLSX.utils.aoa_to_sheet([['C', 'D'], [3, 4]]);
		const wb = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(wb, ws1, 'First');
		XLSX.utils.book_append_sheet(wb, ws2, 'Second');
		const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
		const data = readWorkbookData(XLSX, bytes);
		expect(data.sheets.map((s) => [s.index, s.name])).toEqual([[0, 'First'], [1, 'Second']]);
		expect(data.sheets[1].headers).toEqual(['C', 'D']);
	});

	it('handles an empty sheet and a CSV', () => {
		const empty = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(empty, XLSX.utils.aoa_to_sheet([]), 'Empty');
		const bytes = new Uint8Array(XLSX.write(empty, { type: 'array', bookType: 'xlsx' }));
		expect(readWorkbookData(XLSX, bytes).sheets[0].rows).toEqual([]);
		const csv = new TextEncoder().encode('Name,Amount\na,1\nb,2\n');
		const sheet = readWorkbookData(XLSX, csv).sheets[0];
		expect(sheet.headers).toEqual(['Name', 'Amount']);
		expect(sheet.rows).toHaveLength(2);
		expect(sheet.rows[0].cells[1]).toMatchObject({ kind: 'number', num: 1 });
	});
});