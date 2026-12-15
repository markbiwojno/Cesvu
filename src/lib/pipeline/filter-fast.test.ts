import { describe, expect, it } from 'vitest';
import { evaluate } from './filter.js';
import type { Filter, LeafMatchFn } from './filter.js';
import { compileFilter } from './filter-fast.js';
import { filterRowsChunked } from './filter-async.js';
import { matchesValue } from './valueMatch.js';

const leafMatch: LeafMatchFn = (cell, query, op) =>
	op === 'eq' || op === 'contains' ? matchesValue(cell, query, op) : false;

const COLS = ['Name', 'State', 'Amount', 'Updated', 'Note'];
const rows: Record<string, unknown>[] = [
	{ Name: 'Acme Corp', State: 'CA', Amount: '1200', Updated: '1/5/2026', Note: '' },
	{ Name: 'Beta LLC', State: 'NY', Amount: '$1,200', Updated: '46127', Note: 'call back' },
	{ Name: 'Gamma', State: 'ca', Amount: 3.5, Updated: '2026-01-05', Note: null },
	{ Name: 'Delta', State: 'TX', Amount: '', Updated: '', Note: undefined },
	{ Name: 'ca', State: 'NV', Amount: '46027', Updated: '1/5/2026', Note: 'CA office' }
];
const queries = ['ca', 'CA', 'acme', '1200', '46027', '1/5/2026', '2026-01-05', 'zzz', 'corp', '3.5', 'office', 'a', '12'];
const ops = ['contains', 'eq', 'neq', 'startsWith', 'endsWith'] as const;

describe('compileFilter matches evaluate()', () => {
	for (const withFn of [true, false]) {
		it(`All-columns leaves, ${withFn ? 'with' : 'without'} the value matcher`, () => {
			for (const op of ops) {
				for (const q of queries) {
					const f: Filter = { column: '_any_', op, value: q };
					const fn = withFn ? leafMatch : undefined;
					const fast = compileFilter(f, { columns: COLS, matchFn: fn, valueMatching: true });
					const fastNoCols = compileFilter(f, { matchFn: fn, valueMatching: true });
					for (const r of rows) {
						const want = evaluate(f, r, fn);
						expect(fast(r), `${op} ${q} ${JSON.stringify(r)}`).toBe(want);
						expect(fastNoCols(r), `${op} ${q} (no cols)`).toBe(want);
					}
				}
			}
		});
	}

	it('handles and / or / not and single-column leaves', () => {
		const f: Filter = {
			and: [
				{ or: [{ column: 'State', op: 'eq', value: 'CA' }, { column: '_any_', op: 'contains', value: 'beta' }] },
				{ not: { column: 'Name', op: 'contains', value: 'gamma' } }
			]
		};
		const fast = compileFilter(f, { columns: COLS, matchFn: leafMatch, valueMatching: true });
		for (const r of rows) expect(fast(r)).toBe(evaluate(f, r, leafMatch));
	});

	it('leaves a row that really has a column named _any_ alone', () => {
		const f: Filter = { column: '_any_', op: 'contains', value: 'x' };
		const r = { _any_: 'xyz', Name: 'q' };
		expect(compileFilter(f, { columns: ['Name'] })(r)).toBe(evaluate(f, r));
	});
});

describe('filterRowsChunked', () => {
	const big = Array.from({ length: 50_000 }, (_, i) => ({ id: i }));

	it('returns the same rows as a plain filter', async () => {
		const res = await filterRowsChunked(big, (r) => r.id % 7 === 0);
		expect(res?.rows.length).toBe(big.filter((r) => r.id % 7 === 0).length);
		expect(res?.truncated).toBe(false);
	});

	it('caps the listed rows but still counts every match', async () => {
		const res = await filterRowsChunked(big, () => true, { maxResults: 100 });
		expect(res?.rows.length).toBe(100);
		expect(res?.totalMatches).toBe(50_000);
		expect(res?.truncated).toBe(true);
	});

	it('returns null when cancelled', async () => {
		const ctl = new AbortController();
		const p = filterRowsChunked(big, () => true, { signal: ctl.signal, sliceMs: 0 });
		ctl.abort();
		expect(await p).toBeNull();
	});
});

describe('speed', () => {
	it('is much faster than evaluate() for an All-columns search', () => {
		const cols = Array.from({ length: 20 }, (_, i) => `C${i}`);
		const data = Array.from({ length: 100_000 }, (_, i) => {
			const r: Record<string, unknown> = {};
			for (const c of cols) r[c] = `value ${i} ${c}`;
			return r;
		});
		const f: Filter = { column: '_any_', op: 'contains', value: 'nomatch' };
		const t0 = performance.now();
		const a = data.filter((r) => evaluate(f, r, leafMatch)).length;
		const t1 = performance.now();
		const p = compileFilter(f, { columns: cols, matchFn: leafMatch, valueMatching: true });
		const b = data.filter(p).length;
		const t2 = performance.now();
		expect(b).toBe(a);
		console.log(`evaluate ${(t1 - t0).toFixed(0)} ms, compiled ${(t2 - t1).toFixed(0)} ms`);
		expect(t2 - t1).toBeLessThan(t1 - t0);
	});
});
