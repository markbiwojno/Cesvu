import { describe, expect, it } from 'vitest';
import type { Filter, FilterLeaf } from './filter.js';
import { compileFilter } from './filter-fast.js';
import { conjunctKeys, conjuncts, extraConditions } from './filter-refine.js';
import { AsyncRowFilter } from './async-row-filter.svelte.js';

const a: FilterLeaf = { column: 'A', op: 'contains', value: 'x' };
const b: FilterLeaf = { column: 'B', op: 'gt', value: '5' };
const c: FilterLeaf = { column: '_any_', op: 'contains', value: 'zz' };

describe('extraConditions', () => {
	it('treats a single leaf as one condition', () => {
		expect(conjuncts(a)).toEqual([a]);
		expect(conjuncts({ and: [a, b] })).toEqual([a, b]);
	});

	it('returns the added conditions when the old ones are a prefix', () => {
		expect(extraConditions(conjunctKeys(a), { and: [a, b] })).toEqual([b]);
		expect(extraConditions(conjunctKeys({ and: [a, b] }), { and: [a, b, c] })).toEqual([c]);
		expect(extraConditions(conjunctKeys(a), { ...a })).toEqual([]);
	});

	it('returns null when a condition was edited, removed or reordered', () => {
		expect(extraConditions(conjunctKeys({ and: [a, b] }), a)).toBeNull();
		expect(extraConditions(conjunctKeys({ and: [a, b] }), { and: [b, a, c] })).toBeNull();
		expect(extraConditions(conjunctKeys(a), { and: [{ ...a, value: 'y' }, b] })).toBeNull();
	});

	it('does not treat OR / NOT trees as a prefix of anything but themselves', () => {
		const or: Filter = { or: [a, b] };
		expect(extraConditions(conjunctKeys(or), { and: [a, b] })).toBeNull();
		expect(extraConditions(conjunctKeys(a), { not: a })).toBeNull();
	});
});

const rows = Array.from({ length: 500 }, (_, i) => ({
	__rowIdx__: i,
	A: i % 2 === 0 ? 'xa' : 'ya',
	B: String(i % 17),
	C: i % 5 === 0 ? 'zz' : 'no'
}));
const cols = ['A', 'B', 'C'];
const predicateFor = (t: Filter) => compileFilter(t, { columns: cols });
const settle = async (f: AsyncRowFilter<(typeof rows)[number]>) => {
	for (let i = 0; i < 200 && f.searching; i++) await new Promise((r) => setTimeout(r, 5));
};

describe('AsyncRowFilter.startTree', () => {
	it('narrows the previous result and gives exactly the full-scan rows', async () => {
		const f = new AsyncRowFilter<(typeof rows)[number]>();
		const id = [rows, cols];
		const t1: Filter = a;
		const t2: Filter = { and: [a, b] };
		const t3: Filter = { and: [a, b, c] };

		expect(f.startTree(rows, id, t1, predicateFor)).toBe(false);
		await settle(f);
		expect(f.startTree(rows, id, t2, predicateFor)).toBe(true);
		await settle(f);
		expect(f.rows).toEqual(rows.filter(predicateFor(t2)));
		expect(f.total).toBe(f.rows.length);
		expect(f.startTree(rows, id, t3, predicateFor)).toBe(true);
		await settle(f);
		expect(f.rows).toEqual(rows.filter(predicateFor(t3)));
		expect(f.rows.length).toBeGreaterThan(0);
		expect(f.rows.length).toBeLessThan(rows.filter(predicateFor(t2)).length);
	});

	it('keeps refining from the base while a value is being typed', async () => {
		const f = new AsyncRowFilter<(typeof rows)[number]>();
		const id = [rows, cols];
		f.startTree(rows, id, a, predicateFor);
		await settle(f);
		for (const v of ['1', '12', '3']) {
			const t: Filter = { and: [a, { column: 'B', op: 'eq', value: v }] };
			expect(f.startTree(rows, id, t, predicateFor)).toBe(true);
			await settle(f);
			expect(f.rows).toEqual(rows.filter(predicateFor(t)));
		}
	});

	it('does a full scan when a condition changed, the data changed, or the result was cancelled', async () => {
		const f = new AsyncRowFilter<(typeof rows)[number]>();
		const id = [rows, cols];
		f.startTree(rows, id, { and: [a, b] }, predicateFor);
		await settle(f);
		expect(f.startTree(rows, id, { and: [a, { ...b, value: '6' }, c] }, predicateFor)).toBe(false);
		await settle(f);
		const other = rows.slice();
		expect(f.startTree(other, [other, cols], { and: [a, b, c] }, predicateFor)).toBe(false);
		await settle(f);
		f.cancel();
		expect(f.startTree(rows, id, { and: [a, b, c] }, predicateFor)).toBe(false);
	});

	it('never reuses a result that was cut off at the cap', async () => {
		const f = new AsyncRowFilter<(typeof rows)[number]>();
		const id = [rows, cols];
		f.startCustom(
			async () => ({ rows: rows.slice(0, 10), truncated: true, totalMatches: 500 }),
			{ identity: id, tree: a }
		);
		await settle(f);
		expect(f.truncated).toBe(true);
		expect(f.startTree(rows, id, { and: [a, b] }, predicateFor)).toBe(false);
	});
});
