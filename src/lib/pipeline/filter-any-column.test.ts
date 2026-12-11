/**
 * The "All columns" filter condition is stored against the '_any_' sentinel column. The Excel
 * view evaluates the filter tree directly, so evaluate() itself has to test every column;
 * otherwise it reads row['_any_'] (undefined) and "contains" matches no rows at all.
 */

import { describe, it, expect } from 'vitest';
import { evaluate, countMatches, type Filter } from './filter.js';
import { matchesValue } from './valueMatch.js';

const rows = [
	{ Name: 'Acme Corp', City: 'Austin', Amount: 120 },
	{ Name: 'Birch LLC', City: 'Denver', Amount: 'acme partner' },
	{ Name: 'Cedar Inc', City: 'Boston', Amount: 45 }
];

const any = (op: string, value: string) => ({ column: '_any_', op, value }) as Filter;
const matched = (f: Filter) => rows.filter((r) => evaluate(f, r)).map((r) => r.Name);

describe('evaluate() with the "_any_" (All columns) sentinel', () => {
	it('contains matches a value in any column, case-insensitively', () => {
		expect(matched(any('contains', 'acme'))).toEqual(['Acme Corp', 'Birch LLC']);
		expect(matched(any('contains', 'denver'))).toEqual(['Birch LLC']);
	});

	it('contains matches numeric cells too', () => {
		expect(matched(any('contains', '45'))).toEqual(['Cedar Inc']);
	});

	it('eq matches only a whole cell value in some column', () => {
		expect(matched(any('eq', 'Boston'))).toEqual(['Cedar Inc']);
		expect(matched(any('eq', 'Bos'))).toEqual([]);
	});

	it('startsWith and endsWith look at every column', () => {
		expect(matched(any('startsWith', 'Aus'))).toEqual(['Acme Corp']);
		expect(matched(any('endsWith', 'LLC'))).toEqual(['Birch LLC']);
	});

	it('returns nothing when no column matches', () => {
		expect(matched(any('contains', 'zzz'))).toEqual([]);
	});

	it('NOT contains keeps only the rows where no column matches', () => {
		expect(matched({ not: any('contains', 'acme') })).toEqual(['Cedar Inc']);
	});

	it('NOT equals keeps only the rows where no column equals the value', () => {
		expect(matched({ not: any('eq', 'Denver') })).toEqual(['Acme Corp', 'Cedar Inc']);
	});

	it('neq as a leaf means no column equals the value', () => {
		expect(matched(any('neq', 'Denver'))).toEqual(['Acme Corp', 'Cedar Inc']);
	});

	it('combines with another condition under AND', () => {
		const f: Filter = { and: [any('contains', 'acme'), { column: 'City', op: 'eq', value: 'Austin' }] };
		expect(matched(f)).toEqual(['Acme Corp']);
	});

	it('works under OR with a named column', () => {
		const f: Filter = { or: [any('eq', 'Boston'), { column: 'Name', op: 'eq', value: 'Acme Corp' }] };
		expect(matched(f)).toEqual(['Acme Corp', 'Cedar Inc']);
	});

	it('uses the injected matcher for every column (date-serial equivalence)', () => {
		const serialRows = [{ A: 'x', Updated: 46133 }, { A: 'y', Updated: 1 }];
		const f = any('eq', '46133');
		const viaMatcher = (cell: unknown, q: string, op: 'eq' | 'contains' | 'startsWith' | 'endsWith') =>
			op === 'eq' || op === 'contains' ? matchesValue(cell, q, op) : false;
		expect(serialRows.filter((r) => evaluate(f, r, viaMatcher)).map((r) => r.A)).toEqual(['x']);
	});

	it('countMatches agrees with evaluate for the sentinel', () => {
		expect(countMatches(any('contains', 'acme'), rows)).toBe(2);
		expect(countMatches({ not: any('contains', 'acme') }, rows)).toBe(1);
	});

	it('an empty row never matches a positive op and always satisfies neq', () => {
		expect(evaluate(any('contains', 'a'), {})).toBe(false);
		expect(evaluate(any('neq', 'a'), {})).toBe(true);
	});

	it('a row that really has a column named _any_ is read as that column', () => {
		expect(evaluate(any('eq', 'hit'), { _any_: 'hit', Other: 'no' })).toBe(true);
		expect(evaluate(any('eq', 'no'), { _any_: 'hit', Other: 'no' })).toBe(false);
	});

	it('named-column fuzzy matching still works', () => {
		const f: Filter = { column: 'businessname', op: 'contains', value: 'acme' };
		expect(evaluate(f, { 'Business Name': 'Acme Corp' })).toBe(true);
	});
});
