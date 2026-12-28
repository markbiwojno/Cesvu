import { describe, expect, it } from 'vitest';
import { computeHistogramBins, computePrefixGroups } from './analysis.js';

// Regression: Math.min(...arr) / Math.max(...arr) threw
// "Maximum call stack size exceeded" on large numeric columns.
describe('computeHistogramBins with large numeric columns', () => {
	it('handles 300K numeric rows without overflowing the call stack', () => {
		const N = 300_000;
		const rows = Array.from({ length: N }, (_, i) => ({ Amount: i }));
		const bins = computeHistogramBins(rows, 'Amount', 20);
		expect(bins).not.toBeNull();
		expect(bins!).toHaveLength(20);
		expect(bins![0].lo).toBe(0);
		expect(bins![19].hi).toBe(N - 1);
		const total = bins!.reduce((sum, b) => sum + b.count, 0);
		expect(total).toBe(N);
	});

	it('finds correct min and max regardless of order', () => {
		const rows = [{ v: 5 }, { v: -10 }, { v: '42' }, { v: '$1,000' }, { v: 7 }];
		const bins = computeHistogramBins(rows, 'v', 4);
		expect(bins![0].lo).toBe(-10);
		expect(bins![3].hi).toBe(1000);
		expect(bins!.reduce((sum, b) => sum + b.count, 0)).toBe(5);
	});

	it('returns null when no values are numeric', () => {
		expect(computeHistogramBins([{ v: 'abc' }, { v: '' }], 'v', 20)).toBeNull();
	});
});

describe('computePrefixGroups with large ID columns', () => {
	it('computes min and max ID numbers across 300K distinct values', () => {
		const N = 300_000;
		const entries: Array<[string, number]> = Array.from(
			{ length: N },
			(_, i) => [`AB${i + 1}`, 1]
		);
		const groups = computePrefixGroups(entries, N, 0.05);
		expect(groups).toHaveLength(1);
		expect(groups[0].prefix).toBe('AB');
		expect(groups[0].min).toBe('AB1');
		expect(groups[0].max).toBe(`AB${N}`);
	});
});
