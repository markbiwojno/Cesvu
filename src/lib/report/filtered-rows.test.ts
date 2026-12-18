import { describe, it, expect } from 'vitest';
import { selectFilteredRows } from './filtered-rows.js';
import type { Filter } from '../pipeline/filter.js';

const raw = [
	{ vendor: 'Acme', amount: 100, date: '2025-01-05' },
	{ vendor: 'Bolt', amount: 2500, date: '2025-02-10' },
	{ vendor: 'acme corp', amount: 40, date: '2025-03-15' },
	{ vendor: 'Delta', amount: null, date: '' }
];
const strings = raw.map((r) => ({
	vendor: String(r.vendor),
	amount: r.amount === null ? '' : String(r.amount),
	date: r.date
}));
const cols = ['vendor', 'amount', 'date'];

describe('selectFilteredRows', () => {
	it('picks the report rows at the positions that match (CSV)', () => {
		const tree: Filter = { column: 'vendor', op: 'contains', value: 'acme' };
		const r = selectFilteredRows(strings, raw, tree, 'csv', cols);
		expect(r.matched).toBe(2);
		expect(r.total).toBe(4);
		expect(r.rows.map((x) => x.vendor)).toEqual(['Acme', 'acme corp']);
	});

	it('compares numbers by value on raw rows, not as text', () => {
		const tree: Filter = { column: 'amount', op: 'gt', value: '50' };
		const r = selectFilteredRows(strings, raw, tree, 'csv', cols);
		expect(r.rows.map((x) => x.vendor)).toEqual(['Acme', 'Bolt']);
	});

	it('handles AND / OR / NOT trees', () => {
		const tree: Filter = {
			and: [
				{ column: 'vendor', op: 'contains', value: 'acme' },
				{ not: { column: 'amount', op: 'lt', value: '50' } }
			]
		};
		const r = selectFilteredRows(strings, raw, tree, 'csv', cols);
		expect(r.rows.map((x) => x.vendor)).toEqual(['Acme']);
	});

	it('works for Excel, where the report rows and filter rows are the same strings', () => {
		const tree: Filter = { column: 'vendor', op: 'eq', value: 'Bolt' };
		const r = selectFilteredRows(strings, strings, tree, 'excel', cols);
		expect(r.rows).toEqual([strings[1]]);
	});

	it('searches every column for an "any column" leaf', () => {
		const tree: Filter = { column: '_any_', op: 'contains', value: 'delta' };
		const r = selectFilteredRows(strings, raw, tree, 'csv', cols);
		expect(r.matched).toBe(1);
		expect(r.rows[0].vendor).toBe('Delta');
	});

	it('returns nothing, without throwing, when no row matches', () => {
		const tree: Filter = { column: 'vendor', op: 'eq', value: 'nobody' };
		const r = selectFilteredRows(strings, raw, tree, 'csv', cols);
		expect(r.matched).toBe(0);
		expect(r.rows).toEqual([]);
	});

	it('refuses lists that are out of step', () => {
		const tree: Filter = { column: 'vendor', op: 'eq', value: 'Acme' };
		expect(() => selectFilteredRows(strings.slice(1), raw, tree, 'csv', cols)).toThrow(/out of step/);
	});
});
