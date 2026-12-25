import { describe, expect, it } from 'vitest';
import { evaluate, type Filter } from './filter.js';
import { containsAnyTree, exactAnyTree, isContainsOp, treeToContainsAny, treeToExactAny } from './filter-values.js';

const row = { Name: 'Morgan Stanley', City: 'Dallas', Note: 'none' };

describe('containsAnyTree', () => {
	it('returns the same single leaf as before for one value', () => {
		expect(containsAnyTree('Name', ['Morgan'], false)).toEqual({
			column: 'Name',
			op: 'contains',
			value: 'Morgan'
		});
	});

	it('ORs several values on one column', () => {
		const tree = containsAnyTree('Name', ['Morgan', 'Wells'], false);
		expect(tree).toEqual({
			or: [
				{ column: 'Name', op: 'contains', value: 'Morgan' },
				{ column: 'Name', op: 'contains', value: 'Wells' }
			]
		});
		expect(evaluate(tree!, row)).toBe(true);
		expect(evaluate(tree!, { Name: 'Wells Fargo' })).toBe(true);
		expect(evaluate(tree!, { Name: 'Citi' })).toBe(false);
	});

	it('matches a row that contains any one value, case-insensitively', () => {
		const tree = containsAnyTree('City', ['dal', 'austin'], false)!;
		expect(evaluate(tree, row)).toBe(true);
		expect(evaluate(tree, { City: 'AUSTIN' })).toBe(true);
		expect(evaluate(tree, { City: 'Boise' })).toBe(false);
	});

	it('negates the OR for not contains: the row must contain none of the values', () => {
		const tree = containsAnyTree('Name', ['Morgan', 'Wells'], true)!;
		expect(tree).toEqual({ not: { or: expect.any(Array) } });
		expect(evaluate(tree, row)).toBe(false);
		expect(evaluate(tree, { Name: 'Citi' })).toBe(true);
	});

	it('drops blank values and returns null when none are left', () => {
		expect(containsAnyTree('Name', ['  ', ''], false)).toBeNull();
		expect(containsAnyTree('Name', ['Morgan', ' '], false)).toEqual({
			column: 'Name',
			op: 'contains',
			value: 'Morgan'
		});
	});

	it('uses the all-columns leaf for an empty column', () => {
		expect(containsAnyTree('', ['Dallas'], false)).toEqual({
			column: '_any_',
			op: 'contains',
			value: 'Dallas'
		});
	});
});

describe('treeToContainsAny', () => {
	it('reads an OR of contains leaves back into values', () => {
		const tree = containsAnyTree('Name', ['Morgan', 'Wells'], false)!;
		expect(treeToContainsAny(tree)).toEqual({
			column: 'Name',
			negate: false,
			values: ['Morgan', 'Wells']
		});
	});

	it('reads a NOT of an OR back as a negated list', () => {
		const tree = containsAnyTree('Name', ['Morgan', 'Wells'], true)!;
		expect(treeToContainsAny(tree)).toEqual({
			column: 'Name',
			negate: true,
			values: ['Morgan', 'Wells']
		});
	});

	it('round-trips the tree it built', () => {
		const tree = containsAnyTree('', ['a', 'b', 'c'], false)!;
		const back = treeToContainsAny(tree)!;
		expect(containsAnyTree(back.column, back.values, back.negate)).toEqual(tree);
	});

	it('leaves filters it cannot represent as chips', () => {
		const mixedColumns: Filter = {
			or: [
				{ column: 'Name', op: 'contains', value: 'a' },
				{ column: 'City', op: 'contains', value: 'b' }
			]
		};
		const otherOp: Filter = {
			or: [
				{ column: 'Name', op: 'eq', value: 'a' },
				{ column: 'Name', op: 'eq', value: 'b' }
			]
		};
		const andGroup: Filter = {
			and: [
				{ column: 'Name', op: 'contains', value: 'a' },
				{ column: 'Name', op: 'contains', value: 'b' }
			]
		};
		expect(treeToContainsAny(mixedColumns)).toBeNull();
		expect(treeToContainsAny(otherOp)).toBeNull();
		expect(treeToContainsAny(andGroup)).toBeNull();
	});
});

describe('isContainsOp', () => {
	it('is true only for contains and not contains', () => {
		expect(isContainsOp('contains')).toBe(true);
		expect(isContainsOp('not_contains')).toBe(true);
		expect(isContainsOp('eq')).toBe(false);
		expect(isContainsOp('not_eq')).toBe(false);
	});
});

describe('numeric contains', () => {
	it('matches a numeric cell when any one value is a substring of it', () => {
		const tree = containsAnyTree('Amount', ['12', '3.5'], false)!;
		expect(evaluate(tree, { Amount: '1234.5' })).toBe(true);
		expect(evaluate(tree, { Amount: '3.50' })).toBe(true);
		expect(evaluate(tree, { Amount: '99' })).toBe(false);
	});

	it('negates for not contains: no value may appear in the cell', () => {
		const tree = containsAnyTree('Amount', ['12', '3.5'], true)!;
		expect(evaluate(tree, { Amount: '1234.5' })).toBe(false);
		expect(evaluate(tree, { Amount: '99' })).toBe(true);
	});

	it('reads back the numeric OR as chip values', () => {
		const tree = containsAnyTree('Amount', ['12', '3.5'], false)!;
		expect(treeToContainsAny(tree)).toEqual({ column: 'Amount', negate: false, values: ['12', '3.5'] });
	});
});

describe('numeric contains exact', () => {
	it('matches only the whole number, not a substring of it', () => {
		const tree = exactAnyTree('Amount', ['345'], false)!;
		expect(tree).toEqual({ column: 'Amount', op: 'numExact', value: '345' });
		expect(evaluate(tree, { Amount: '345' })).toBe(true);
		expect(evaluate(tree, { Amount: '34' })).toBe(false);
		expect(evaluate(tree, { Amount: '3451' })).toBe(false);
		expect(evaluate(tree, { Amount: '1345' })).toBe(false);
	});

	it('does not apply number or date equivalence', () => {
		const tree = exactAnyTree('Amount', ['3.5', '1200'], false)!;
		expect(evaluate(tree, { Amount: '3.50' })).toBe(false);
		expect(evaluate(tree, { Amount: '1,200' })).toBe(false);
		expect(evaluate(tree, { Amount: '3.5' })).toBe(true);
		expect(evaluate(tree, { Amount: '1200' })).toBe(true);
	});

	it('ORs several exact values and negates them for not contains exact', () => {
		const any = exactAnyTree('Amount', ['12', '3.5'], false)!;
		expect(evaluate(any, { Amount: '12' })).toBe(true);
		expect(evaluate(any, { Amount: '1234.5' })).toBe(false);
		const none = exactAnyTree('Amount', ['12', '3.5'], true)!;
		expect(evaluate(none, { Amount: '12' })).toBe(false);
		expect(evaluate(none, { Amount: '99' })).toBe(true);
	});

	it('drops blank values and returns null when none are left', () => {
		expect(exactAnyTree('Amount', ['  ', ''], false)).toBeNull();
	});

	it('reads an OR of exact leaves back into chip values', () => {
		const tree = exactAnyTree('Amount', ['12', '345'], true)!;
		expect(treeToExactAny(tree)).toEqual({ column: 'Amount', negate: true, values: ['12', '345'] });
	});

	it('does not read contains leaves as exact chips', () => {
		expect(treeToExactAny(containsAnyTree('Amount', ['12'], false)!)).toBeNull();
	});
});