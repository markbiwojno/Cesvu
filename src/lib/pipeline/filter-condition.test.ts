import { describe, expect, it } from 'vitest';
import { evaluate, type Filter, type FilterLeaf } from './filter.js';
import { conditionToLeaf, type Condition, type ColumnKind } from './filter-condition.js';
import { leafToCondition } from './filter-condition-seed.js';

// Column kinds for the fixtures below. Amount is numeric; the rest are text.
const kindOf = (c: string): ColumnKind => (c === 'Amount' ? 'number' : 'text');

// Sample rows the tests compare against. Every case must match the same rows before and after seeding.
const ROWS: Record<string, string>[] = [
	{ Name: 'Morgan Stanley', Amount: '5', Note: '' },
	{ Name: 'Stanley Morgan', Amount: '10', Note: 'urgent' },
	{ Name: 'Acme Ltd', Amount: '15', Note: '   ' },
	{ Name: 'Mort Co', Amount: '20', Note: 'ok' },
	{ Name: 'Zed', Amount: '25.5', Note: '' }
];

/** Match set of a tree over ROWS, as row indices. */
function matches(tree: Filter): number[] {
	return ROWS.flatMap((r, i) => (evaluate(tree, r) ? [i] : []));
}

/** The leaf inside a tree, with any single NOT removed. */
function unwrapLeaf(tree: Filter): FilterLeaf {
	return ('not' in tree ? tree.not : tree) as FilterLeaf;
}

/** Seed a tree's single leaf as a row, then publish that row back to a tree. */
function roundTrip(tree: Filter): Filter {
	const negate = 'not' in tree;
	const leaf = unwrapLeaf(tree);
	let nextId = 0;
	const row = leafToCondition(leaf, negate, kindOf, () => nextId++);
	expect(row).not.toBeNull();
	const back = conditionToLeaf(row as Condition);
	expect(back).not.toBeNull();
	return back as Filter;
}

/** Each case: a leaf as the engine builds it, and the operator the seeded row should show. */
const CASES: { name: string; tree: Filter; rowOp: string; rowKind: ColumnKind }[] = [
	{
		name: 'contains',
		tree: { column: 'Name', op: 'contains', value: 'morgan' },
		rowOp: 'contains',
		rowKind: 'text'
	},
	{
		name: 'not contains',
		tree: { not: { column: 'Name', op: 'contains', value: 'morgan' } },
		rowOp: 'not_contains',
		rowKind: 'text'
	},
	{
		name: 'equals',
		tree: { column: 'Name', op: 'eq', value: 'Zed' },
		rowOp: 'eq',
		rowKind: 'text'
	},
	{
		name: 'starts with',
		tree: { column: 'Name', op: 'startsWith', value: 'Mor' },
		rowOp: 'starts_with',
		rowKind: 'text'
	},
	{
		name: 'not starts with',
		tree: { not: { column: 'Name', op: 'startsWith', value: 'Mor' } },
		rowOp: 'not_starts_with',
		rowKind: 'text'
	},
	{
		name: 'ends with',
		tree: { column: 'Name', op: 'endsWith', value: 'Co' },
		rowOp: 'ends_with',
		rowKind: 'text'
	},
	{
		name: 'not ends with',
		tree: { not: { column: 'Name', op: 'endsWith', value: 'Co' } },
		rowOp: 'not_ends_with',
		rowKind: 'text'
	},
	{
		name: 'is empty',
		tree: { column: 'Note', op: 'isEmpty' },
		rowOp: 'is_empty',
		rowKind: 'text'
	},
	{
		name: 'is not empty',
		tree: { not: { column: 'Note', op: 'isEmpty' } },
		rowOp: 'not_is_empty',
		rowKind: 'text'
	},
	{
		name: 'numeric greater than',
		tree: { column: 'Amount', op: 'gt', value: '10' },
		rowOp: 'gt',
		rowKind: 'number'
	},
	{
		name: 'numeric equals',
		tree: { column: 'Amount', op: 'eq', value: '15' },
		rowOp: 'eq',
		rowKind: 'number'
	},
	{
		name: 'numeric not equals',
		tree: { column: 'Amount', op: 'neq', value: '15' },
		rowOp: 'neq',
		rowKind: 'number'
	}
];

describe('round-trip: seeding a leaf and publishing it again keeps its matches', () => {
	for (const c of CASES) {
		it(c.name, () => {
			const back = roundTrip(c.tree);
			expect(matches(back)).toEqual(matches(c.tree));
		});
	}
});

describe('round-trip: the seeded row shows the operator the user chose', () => {
	for (const c of CASES) {
		it(c.name, () => {
			const negate = 'not' in c.tree;
			const leaf = unwrapLeaf(c.tree);
			let nextId = 0;
			const row = leafToCondition(leaf, negate, kindOf, () => nextId++);
			expect(row?.op).toBe(c.rowOp);
			expect(row?.kind).toBe(c.rowKind);
		});
	}
});

describe('regression: "outside" publishes its bounds as a pair', () => {
	// The DocumentPane bug sent the bounds as one string, so the engine never matched.
	it('builds a tuple value, not a string', () => {
		const back = conditionToLeaf({
			id: 1,
			column: 'Amount',
			kind: 'number',
			op: 'outside',
			value: '5,15'
		});
		expect(back).toEqual({ column: 'Amount', op: 'outside', value: ['5', '15'] });
	});

	it('matches only values outside the bounds', () => {
		const tree = conditionToLeaf({
			id: 1,
			column: 'Amount',
			kind: 'number',
			op: 'outside',
			value: '5,15'
		}) as Filter;
		// The engine's outside is inclusive (cell <= lo or cell >= hi). Only 10 lies strictly
		// between the bounds, so rows 0 (5), 2 (15), 3 (20) and 4 (25.5) match.
		expect(matches(tree)).toEqual([0, 2, 3, 4]);
	});

	it('round-trips through seeding with the same matches', () => {
		const tree: Filter = { column: 'Amount', op: 'outside', value: ['5', '15'] };
		expect(matches(roundTrip(tree))).toEqual(matches(tree));
	});
});

describe('conditionToLeaf', () => {
	it('returns null for a row with no value yet', () => {
		expect(conditionToLeaf({ id: 1, column: 'Name', kind: 'text', op: 'contains', value: '' })).toBeNull();
		expect(conditionToLeaf({ id: 2, column: 'Amount', kind: 'number', op: 'gt', value: '  ' })).toBeNull();
	});

	it('builds an inclusive range for between', () => {
		const tree = conditionToLeaf({
			id: 1,
			column: 'Amount',
			kind: 'number',
			op: 'between',
			value: '10,20'
		}) as Filter;
		expect(matches(tree)).toEqual([1, 2, 3]);
	});
});
