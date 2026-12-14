import { describe, it, expect } from 'vitest';
import { findGroupOutliers, MIN_GROUP_ROWS, OTHER_GROUP } from './group-outliers.js';
import { buildGroupSections } from './group-sections.js';
import { classifyColumn, headerLooksLikeCode, valuesLookLikeCode } from './column-kind.js';
import type { ParsedRow } from './summary-report.js';

function cell(v: number | string) {
	return typeof v === 'number'
		? { numeric: v, display: String(v), isBlank: false, isError: false }
		: { numeric: null, display: v, isBlank: v === '', isError: false };
}

/** rows of [code, jobs]; the code is kept as text so leading zeros survive. */
function mk(data: [string, number][]): ParsedRow[] {
	return data.map(([code, jobs]) => ({ Code: cell(code), Jobs: cell(jobs) }) as ParsedRow);
}

/** n rows with jobs spread evenly between lo and hi. */
function spread(code: string, n: number, lo: number, hi: number): [string, number][] {
	return Array.from({ length: n }, (_, i) => [code, Math.round(lo + ((hi - lo) * i) / (n - 1))] as [string, number]);
}

describe('findGroupOutliers', () => {
	it('does not flag farms for employing many people when farms usually do', () => {
		const data = [...spread('111110', 60, 200, 400), ...spread('722511', 200, 5, 25)];
		const r = findGroupOutliers(mk(data), ['Jobs'], { column: 'Code' }, 'standard', true);
		expect(r.columns[0].flaggedCount).toBe(0);
	});

	it('flags the farm that is far above other farms, and says which category it was compared with', () => {
		const data = [...spread('111110', 60, 200, 400), ['111110', 9000] as [string, number], ...spread('722511', 200, 5, 25)];
		const r = findGroupOutliers(mk(data), ['Jobs'], { column: 'Code' }, 'standard', true);
		const c = r.columns[0];
		expect(c.flaggedCount).toBe(1);
		expect(c.details[0].group).toBe('111110');
		expect(c.details[0].rowNumber).toBe(61);
		expect(c.details[0].gap).toContain('category median');
	});

	it('compares on the first N digits and rolls small codes up to a shorter prefix', () => {
		// 111110 and 111120 are 15 rows each: too few alone, enough together under 1111.
		const data = [...spread('111110', 15, 200, 400), ...spread('111120', 15, 200, 400), ['111110', 9000] as [string, number]];
		const r = findGroupOutliers(mk(data), ['Jobs'], { column: 'Code', digits: 6 }, 'standard', true);
		const c = r.columns[0];
		expect(c.groups.some((g) => g.group === '11111' || g.group === '1111' || g.group === '111')).toBe(true);
		expect(c.flaggedCount).toBe(1);
		expect(c.groups.find((g) => g.note === 'combined on fewer digits')).toBeTruthy();
	});

	it('automatic rollup starts at the full code and merges small codes into broader ones', () => {
		const data = [...spread('111110', 15, 200, 400), ...spread('111120', 15, 200, 400), ['111110', 9000] as [string, number], ...spread('722511', 40, 5, 25)];
		const r = findGroupOutliers(mk(data), ['Jobs'], { column: 'Code', rollup: true }, 'standard', true);
		const c = r.columns[0];
		expect(r.auto).toBe(true);
		expect(c.groups.some((g) => g.group === '722511')).toBe(true);
		expect(c.groups.find((g) => g.note === 'combined on fewer digits')).toBeTruthy();
		expect(c.flaggedCount).toBe(1);
	});

	it('counts rows in a too-small category but never flags them', () => {
		const data = [...spread('722511', 40, 5, 25), ['999999', 50000] as [string, number], ['999999', 1] as [string, number]];
		const r = findGroupOutliers(mk(data), ['Jobs'], { column: 'Code' }, 'standard', true);
		const c = r.columns[0];
		expect(c.unjudged).toBe(2);
		expect(c.groups.find((g) => g.group === OTHER_GROUP)?.rows).toBe(2);
		expect(c.flaggedCount).toBe(0);
		expect(MIN_GROUP_ROWS).toBeGreaterThan(2);
	});

	it('keeps codes with leading zeros as labels', () => {
		const data = [...spread('02110', 30, 10, 30), ['02110', 5000] as [string, number]];
		const r = findGroupOutliers(mk(data), ['Jobs'], { column: 'Code' }, 'standard', true);
		expect(r.columns[0].details[0].group).toBe('02110');
	});

	it('leaves out rows with a blank or non-positive amount when using log scale', () => {
		const rows = mk([...spread('111110', 30, 10, 30), ['111110', 0] as [string, number]]);
		const r = findGroupOutliers(rows, ['Jobs'], { column: 'Code' }, 'standard', true);
		expect(r.columns[0].notTestable).toBe(1);
	});

	it('builds a category summary and a detail table', () => {
		const data = [...spread('111110', 60, 200, 400), ['111110', 9000] as [string, number]];
		const r = findGroupOutliers(mk(data), ['Jobs'], { column: 'Code' }, 'standard', true);
		const s = buildGroupSections(r, 'summary-and-detail');
		expect(s.map((x) => x.heading)).toEqual(['Category comparison summary', 'Category comparison detail (most unusual first)']);
		expect(buildGroupSections(r, 'summary')).toHaveLength(1);
	});
});

describe('column kind', () => {
	it('treats code-like headers as codes and ordinary amounts as amounts', () => {
		expect(headerLooksLikeCode('NAICSCode')).toBe(true);
		expect(headerLooksLikeCode('Zip Code')).toBe(true);
		expect(headerLooksLikeCode('JobsReported')).toBe(false);
		expect(headerLooksLikeCode('Number of Jobs')).toBe(false);
		expect(headerLooksLikeCode('Loan Amount')).toBe(false);
	});

	it('spots values that are whole numbers all written with the same number of digits', () => {
		const naics = Array.from({ length: 50 }, (_, i) => String(111000 + i * 37));
		const money = Array.from({ length: 50 }, (_, i) => String(10 + i * 137));
		expect(valuesLookLikeCode(naics)).toBe(true);
		expect(valuesLookLikeCode(money)).toBe(false);
		expect(valuesLookLikeCode(['123456', '123457'])).toBe(false);
	});

	it('keeps percentages, terms and amounts as amounts even when the values look uniform', () => {
		const pct = Array.from({ length: 50 }, (_, i) => String(1000 + (i % 3)));
		expect(classifyColumn('SBAGuarantyPercentage', pct)).toBe('amount');
		expect(classifyColumn('Term', pct)).toBe('amount');
		expect(classifyColumn('JobsReported', pct)).toBe('amount');
		expect(classifyColumn('Mystery', Array.from({ length: 50 }, () => '85'))).toBe('amount');
		expect(classifyColumn('ServicingLenderLocationID', [])).toBe('code');
	});

	it('classifies by header or by values', () => {
		expect(classifyColumn('NAICSCode', [])).toBe('code');
		expect(classifyColumn('Mystery', Array.from({ length: 30 }, (_, i) => String(500000 + i)))).toBe('code');
		expect(classifyColumn('Amount', Array.from({ length: 30 }, (_, i) => String(i * 1.5)))).toBe('amount');
	});
});
