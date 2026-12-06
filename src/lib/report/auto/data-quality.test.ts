import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { readWorkbookData } from './sheet-data.js';
import { classifyRows, isTotalsRow, readField, MAX_LISTED, type FieldSpec } from './data-quality.js';
import { book } from './test-helpers.js';
import { typeCell } from './sheet-data.js';

const SPECS: FieldSpec[] = [
	{ key: 'name', label: 'Name', type: 'text', policy: 'optional' },
	{ key: 'when', label: 'Date', type: 'date', policy: 'optional' },
	{ key: 'amount', label: 'Amount', type: 'number', policy: 'required' },
	{ key: 'cost', label: 'Cost', type: 'number', policy: 'optional', blankNote: 'Cost is blank until billed' }
];
const MAP = { name: 0, when: 1, amount: 2, cost: 3 };
const d = (day: number) => new Date(Date.UTC(2026, 9, day));

function run(aoa: unknown[][], tweak?: (ws: XLSX.WorkSheet) => void, mapping: Record<string, number | null> = MAP) {
	const sheet = readWorkbookData(XLSX, book(aoa, tweak)).sheets[0];
	return classifyRows(sheet, SPECS, mapping);
}

const HEAD = ['Name', 'Date', 'Amount', 'Cost'];

describe('isTotalsRow', () => {
	const row = (cells: Array<Parameters<typeof typeCell>[0]>) => ({ rowNumber: 9, cells: cells.map((c) => typeCell(c)) });
	it('recognises Total, Grand Total and Subtotal labels', () => {
		for (const label of ['Total', 'TOTAL', 'Grand Total', 'Subtotal', 'Totals', ' Sub-total ']) {
			expect(isTotalsRow(row([{ t: 's', v: label }, { t: 'n', v: 5 }]))).toBe(true);
		}
	});

	it('does not treat a name that starts with Total as a totals row', () => {
		expect(isTotalsRow(row([{ t: 's', v: 'Total Solutions Inc' }, { t: 's', v: 'Acme' }, { t: 'n', v: 5 }]))).toBe(false);
		expect(isTotalsRow(row([{ t: 's', v: 'Totally Fine Co' }, { t: 'n', v: 5 }]))).toBe(false);
	});

	it('ignores blank rows and rows with other first labels', () => {
		expect(isTotalsRow(row([]))).toBe(false);
		expect(isTotalsRow(row([{ t: 's', v: 'INV-1' }, { t: 'n', v: 5 }]))).toBe(false);
	});
});

describe('readField', () => {
	it('keeps blank, error and wrong-type apart from a real zero', () => {
		expect(readField(typeCell({ t: 'n', v: 0 }), 'number')).toMatchObject({ value: 0, blank: false, problem: null });
		expect(readField(typeCell(undefined), 'number')).toMatchObject({ value: null, blank: true });
		expect(readField(typeCell({ t: 'e', v: 15, w: '#VALUE!' }), 'number').problem).toContain('error');
		expect(readField(typeCell({ t: 's', v: 'Finance & HR' }), 'number').problem).toContain('not a number');
	});

	it('reads numbers and dates stored as text, and says so', () => {
		expect(readField(typeCell({ t: 's', v: '$1,200.50' }), 'number')).toMatchObject({ value: 1200.5, fromText: true });
		expect(readField(typeCell({ t: 's', v: '2026-10-02' }), 'date')).toMatchObject({ value: Date.UTC(2026, 9, 2), fromText: true });
		expect(readField(typeCell({ t: 's', v: 'soon' }), 'date').problem).toContain('not a date');
	});
});

describe('classifyRows', () => {
	it('keeps good rows, with their original row numbers', () => {
		const q = run([HEAD, ['a', d(1), 10, 4], [], ['b', d(2), 20, 5]]);
		expect(q.valid.map((v) => v.rowNumber)).toEqual([2, 4]);
		expect(q.excluded).toEqual([]);
		expect(q.valid[1].values).toMatchObject({ name: 'b', amount: 20, cost: 5 });
	});

	it('excludes a row with text where a required number belongs, naming the row and the reason', () => {
		const q = run([HEAD, ['a', d(1), 10, 4], ['b', d(2), 'Finance & HR', 5]]);
		expect(q.valid).toHaveLength(1);
		expect(q.excluded).toHaveLength(1);
		expect(q.excluded[0].rowNumber).toBe(3);
		expect(q.excluded[0].reasons[0]).toBe("Amount contains text 'Finance & HR', not a number");
	});

	it('excludes a row with an error value in a required field', () => {
		const q = run([HEAD, ['a', d(1), 10, 4], ['b', d(2), 5, 5]], (ws) => {
			ws['C3'] = { t: 'e', v: 15, w: '#VALUE!' };
		});
		expect(q.excluded[0].rowNumber).toBe(3);
		expect(q.excluded[0].reasons[0]).toContain('error value (#VALUE!)');
	});

	it('excludes a row with a blank required field, and never turns it into zero', () => {
		const q = run([HEAD, ['a', d(1), null, 4], ['b', d(2), 0, 5]]);
		expect(q.excluded.map((e) => e.rowNumber)).toEqual([2]);
		expect(q.excluded[0].reasons).toEqual(['Missing required value: Amount']);
		expect(q.valid).toHaveLength(1);
		expect(q.valid[0].values.amount).toBe(0);
	});

	it('keeps a row with a blank optional field, records it as unavailable (null) and counts it', () => {
		const q = run([HEAD, ['a', d(1), 10, null], ['b', d(2), 20, 5], ['c', d(3), 30, null]]);
		expect(q.valid).toHaveLength(3);
		expect(q.valid[0].values.cost).toBeNull();
		expect(q.missing).toEqual([{ field: 'cost', label: 'Cost', count: 2, rows: [2, 4], note: 'Cost is blank until billed' }]);
	});

	it('does not count missing values from rows that were excluded', () => {
		const q = run([HEAD, ['a', d(1), null, null], ['b', d(2), 5, null]]);
		expect(q.excluded).toHaveLength(1);
		expect(q.missing[0].count).toBe(1);
		expect(q.missing[0].rows).toEqual([3]);
	});

	it('records a bad optional value as an issue and keeps the row', () => {
		const q = run([HEAD, ['a', 'not a date', 10, 4]]);
		expect(q.valid).toHaveLength(1);
		expect(q.valid[0].values.when).toBeNull();
		expect(q.fieldIssues).toEqual([{ rowNumber: 2, field: 'when', problem: "Date contains text 'not a date', not a date" }]);
	});

	it('counts numbers stored as text', () => {
		const q = run([HEAD, ['a', d(1), '$1,000', 4], ['b', d(2), 5, 5]]);
		expect(q.valid[0].values.amount).toBe(1000);
		expect(q.numbersFromText).toBe(1);
	});

	it('treats an unmapped field as not available, for every row', () => {
		const q = run([HEAD, ['a', d(1), 10, 4]], undefined, { name: 0, when: 1, amount: 2, cost: null });
		expect(q.unmappedFields).toEqual(['cost']);
		expect(q.valid[0].values.cost).toBeNull();
		expect(q.missing).toEqual([]);
	});

	it('excludes a totals row and cross-checks it against the sums', () => {
		const q = run([HEAD, ['a', d(1), 10, 4], ['b', d(2), 20, 5], ['Total', null, 30, 9]]);
		expect(q.totals).toHaveLength(1);
		expect(q.valid).toHaveLength(2);
		expect(q.totalsChecks.map((c) => [c.field, c.stated, c.computed, c.matches])).toEqual([
			['amount', 30, 30, true],
			['cost', 9, 9, true]
		]);
	});

	it('flags a totals row that disagrees, and shows when an excluded row explains the gap', () => {
		const q = run([HEAD, ['a', d(1), 10, 4], ['b', d(2), 'oops', 5], ['c', d(3), 20, 6], ['Total', null, 30, 15]]);
		const cost = q.totalsChecks.find((c) => c.field === 'cost')!;
		expect(cost.matches).toBe(false);
		expect(cost.difference).toBe(-5);
		expect(cost.matchesWithExcluded).toBe(true);
		const amount = q.totalsChecks.find((c) => c.field === 'amount')!;
		expect(amount.matches).toBe(true);
	});

	it('flags a totals row that is simply wrong', () => {
		const q = run([HEAD, ['a', d(1), 10, 4], ['Total', null, 99, 4]]);
		const amount = q.totalsChecks.find((c) => c.field === 'amount')!;
		expect(amount.matches).toBe(false);
		expect(amount.matchesWithExcluded).toBe(false);
		expect(amount.difference).toBe(-89);
	});

	it('tolerates cent-level rounding in a totals row', () => {
		const q = run([HEAD, ['a', d(1), 0.1, 4], ['b', d(2), 0.2, 5], ['Total', null, 0.3, 9]]);
		expect(q.totalsChecks.find((c) => c.field === 'amount')!.matches).toBe(true);
	});

	it('lists at most MAX_LISTED missing row numbers but still counts them all', () => {
		const rows: unknown[][] = [HEAD];
		for (let i = 0; i < MAX_LISTED + 20; i++) rows.push(['x', d(1), 1, null]);
		const q = run(rows);
		expect(q.missing[0].count).toBe(MAX_LISTED + 20);
		expect(q.missing[0].rows).toHaveLength(MAX_LISTED);
	});

	it('reports the sheet name and the scanned row count', () => {
		const q = run([HEAD, ['a', d(1), 10, 4], ['Total', null, 10, 4]]);
		expect(q.sheetName).toBe('Sheet1');
		expect(q.scannedRows).toBe(2);
	});
});