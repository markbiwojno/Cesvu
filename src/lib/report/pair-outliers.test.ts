import { describe, it, expect } from 'vitest';
import { findPairOutliers, MAX_OUTLIER_PAIRS } from './pair-outliers.js';
import { buildPairSections } from './pair-sections.js';
import { axisTicks, niceTicks, padRange } from './pair-axes.js';
import type { ParsedRow } from './summary-report.js';

function num(v: number | null) {
	return v === null
		? { numeric: null, display: '', isBlank: true, isError: false }
		: { numeric: v, display: String(v), isBlank: false, isError: false };
}

function mk(pairs: [number | null, number | null][]): ParsedRow[] {
	return pairs.map(([x, y]) => ({ X: num(x), Y: num(y) }) as ParsedRow);
}

/** 200 rows where Y is about 2 × X with a little wobble, so the line is clear. */
function linear(n = 200): [number, number][] {
	return Array.from({ length: n }, (_, i) => {
		const x = 100 + i * 5;
		return [x, 2 * x + ((i * 7) % 11) - 5] as [number, number];
	});
}

describe('findPairOutliers', () => {
	it('flags a row that is ordinary in each column alone but odd as a pair', () => {
		const data = linear();
		// X = 600 and Y = 400 both occur in the file on their own, but not together.
		data[10] = [600, 400];
		const r = findPairOutliers(mk(data), [{ x: 'X', y: 'Y' }], 'standard', false);
		expect(r.pairs[0].flaggedCount).toBe(1);
		expect(r.pairs[0].details[0].rowNumber).toBe(11);
		expect(r.pairs[0].r2).toBeGreaterThan(0.95);
	});

	it('is not thrown off by a few extreme rows when fitting the line', () => {
		const data = linear();
		for (let i = 0; i < 8; i++) data[i] = [100 + i * 5, 90_000];
		const r = findPairOutliers(mk(data), [{ x: 'X', y: 'Y' }], 'standard', false);
		expect(r.pairs[0].flaggedCount).toBe(8);
		expect(r.pairs[0].slope).toBeGreaterThan(1.9);
		expect(r.pairs[0].slope).toBeLessThan(2.1);
	});

	it('counts blanks, zeros and negatives as not testable on a log scale', () => {
		const data: [number | null, number | null][] = [...linear(50), [null, 5], [0, 5], [5, -1], [7, null]];
		const r = findPairOutliers(mk(data), [{ x: 'X', y: 'Y' }], 'standard', true);
		expect(r.pairs[0].tested).toBe(50);
		expect(r.pairs[0].notTestable).toBe(4);
	});

	it('keeps zeros and negatives when the log scale is off', () => {
		const data: [number | null, number | null][] = [...linear(50), [0, 5], [5, -1]];
		const r = findPairOutliers(mk(data), [{ x: 'X', y: 'Y' }], 'standard', false);
		expect(r.pairs[0].tested).toBe(52);
	});

	it('reports a log-scale gap as a ratio of the expected value', () => {
		const data = linear();
		data[10] = [600, 12_000];
		const r = findPairOutliers(mk(data), [{ x: 'X', y: 'Y' }], 'standard', true);
		expect(r.pairs[0].flaggedCount).toBeGreaterThanOrEqual(1);
		expect(r.pairs[0].details[0].rowNumber).toBe(11);
		expect(r.pairs[0].details[0].gap).toMatch(/× expected/);
	});

	it('does not flag anything on a perfect line', () => {
		const data = Array.from({ length: 100 }, (_, i) => [i + 1, (i + 1) * 3] as [number, number]);
		const r = findPairOutliers(mk(data), [{ x: 'X', y: 'Y' }], 'standard', false);
		expect(r.pairs[0].flaggedCount).toBe(0);
	});

	it('skips a pair when X never varies or there are too few rows', () => {
		const flat = mk(Array.from({ length: 20 }, (_, i) => [5, i] as [number, number]));
		expect(findPairOutliers(flat, [{ x: 'X', y: 'Y' }], 'standard', false).pairs[0].skippedReason).toMatch(/same value/);
		const few = mk([[1, 2], [2, 4]]);
		expect(findPairOutliers(few, [{ x: 'X', y: 'Y' }], 'standard', false).pairs[0].skippedReason).toMatch(/Fewer than 3/);
	});

	it('flags fewer rows at extreme sensitivity', () => {
		const data = linear();
		data[10] = [600, 1_300];
		data[20] = [700, 5_000];
		const std = findPairOutliers(mk(data), [{ x: 'X', y: 'Y' }], 'standard', false).pairs[0].flaggedCount;
		const ext = findPairOutliers(mk(data), [{ x: 'X', y: 'Y' }], 'extreme', false).pairs[0].flaggedCount;
		expect(ext).toBeLessThanOrEqual(std);
		expect(ext).toBeGreaterThanOrEqual(1);
	});

	it('analyses at most MAX_OUTLIER_PAIRS pairs', () => {
		const rows = mk(linear(30));
		const pairs = Array.from({ length: MAX_OUTLIER_PAIRS + 3 }, () => ({ x: 'X', y: 'Y' }));
		expect(findPairOutliers(rows, pairs, 'standard', false).pairs).toHaveLength(MAX_OUTLIER_PAIRS);
	});

	it('samples the chart on a large file but counts every flagged row', () => {
		const data = Array.from({ length: 20_000 }, (_, i) => [1 + i, 2 * (1 + i) + ((i * 7) % 11) - 5] as [number, number]);
		for (let i = 0; i < 400; i++) data[i * 40] = [1 + i * 40, 900_000];
		const r = findPairOutliers(mk(data), [{ x: 'X', y: 'Y' }], 'standard', false).pairs[0];
		expect(r.flaggedCount).toBeGreaterThanOrEqual(400);
		expect(r.scatter!.points.length).toBeLessThan(3_000);
		expect(r.scatter!.points.filter((p) => p.flagged).length).toBe(250);
		expect(r.scatter!.subtitle).toMatch(/sample/);
	});
});

describe('buildPairSections', () => {
	it('builds a summary table, and a detail table only when asked', () => {
		const data = linear();
		data[10] = [600, 400];
		const a = findPairOutliers(mk(data), [{ x: 'X', y: 'Y' }], 'standard', false);
		expect(buildPairSections(a, 'summary')).toHaveLength(1);
		const full = buildPairSections(a, 'summary-and-detail');
		expect(full).toHaveLength(2);
		expect(full[1].lines[0]).toMatchObject({ kind: 'group-header' });
		expect(buildPairSections({ pairs: [], totalFlagged: 0 }, 'summary-and-detail')).toEqual([]);
	});
});

describe('axis helpers', () => {
	it('puts log ticks on powers of ten labelled with the real value', () => {
		const t = axisTicks(2, 5, true);
		expect(t.map((k) => k.pos)).toEqual([2, 3, 4, 5]);
		expect(t.map((k) => k.label)).toEqual(['100', '1K', '10K', '100K']);
	});
	it('gives nice linear ticks and pads ranges', () => {
		expect(niceTicks(0, 100)).toEqual([0, 20, 40, 60, 80, 100]);
		const [lo, hi] = padRange(0, 100);
		expect(lo).toBeLessThan(0);
		expect(hi).toBeGreaterThan(100);
	});
});
