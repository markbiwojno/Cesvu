import { describe, it, expect } from 'vitest';
import { filterSeedKey, shouldReseed } from './filter-seed-key.js';

const tree = { column: 'Amount', op: 'eq', value: '5' };

describe('filterSeedKey', () => {
	it('is empty when there is no filter', () => {
		expect(filterSeedKey(null)).toBe('');
		expect(filterSeedKey(undefined)).toBe('');
	});

	it('ignores matchCount, so a count write-back gives the same key', () => {
		const before = { pattern: 'x', matchCount: 0, filterTree: tree };
		const after = { ...before, matchCount: 960000 };
		expect(filterSeedKey(after)).toBe(filterSeedKey(before));
	});

	it('changes when the filter tree changes', () => {
		const a = { filterTree: tree };
		const b = { filterTree: { column: 'Amount', op: 'eq', value: '6' } };
		expect(filterSeedKey(a)).not.toBe(filterSeedKey(b));
	});
});

describe('shouldReseed', () => {
	it('does not reseed when only the match count changed', () => {
		const key = filterSeedKey({ filterTree: tree, matchCount: 0 });
		expect(shouldReseed(key, { filterTree: tree, matchCount: 4321 })).toBe(false);
	});

	it('reseeds when the filter content changed from outside', () => {
		const key = filterSeedKey({ filterTree: tree });
		expect(shouldReseed(key, { filterTree: { column: 'Name', op: 'contains', value: 'a' } })).toBe(true);
	});

	it('reseeds when the filter is cleared', () => {
		const key = filterSeedKey({ filterTree: tree });
		expect(shouldReseed(key, null)).toBe(true);
	});

	it('does not reseed when nothing is set and nothing was seeded', () => {
		expect(shouldReseed('', null)).toBe(false);
	});
});
