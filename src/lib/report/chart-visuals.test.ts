/**
 * The chart data for Key Facts: which pages are drawn, the counts match the report's totals, and
 * nothing is drawn when there is nothing to show. Playbook Search is in chart-visuals-playbook.test.ts.
 */

import { describe, it, expect } from 'vitest';
import { pageChartRows, pageChartSubtitle, MAX_CHART_PAGES } from './chart-rows.js';
import { extractKeyFacts, MAX_FACTS_PER_KIND, type PageInput } from './key-facts.js';
import { buildKeyFactsVisuals } from './key-facts-visuals.js';

const pg = (n: number, text: string): PageInput => ({ page: n, text });

describe('pageChartRows', () => {
	it('keeps page order and drops pages with no hits', () => {
		const r = pageChartRows([{ page: 9, count: 2 }, { page: 2, count: 5 }, { page: 5, count: 0 }]);
		expect(r.rows).toEqual([{ label: 'Page 2', value: 5 }, { label: 'Page 9', value: 2 }]);
		expect(r.notShown).toBe(0);
	});

	it('shows only the pages with the most hits, in page order, and counts the rest', () => {
		const counts = Array.from({ length: MAX_CHART_PAGES + 5 }, (_, i) => ({ page: i + 1, count: i + 1 }));
		const r = pageChartRows(counts);
		expect(r.rows).toHaveLength(MAX_CHART_PAGES);
		expect(r.notShown).toBe(5);
		expect(r.rows[0].label).toBe('Page 6');
		expect(r.rows[r.rows.length - 1].label).toBe('Page ' + (MAX_CHART_PAGES + 5));
	});

	it('breaks a tie in favour of the earlier page', () => {
		const counts = Array.from({ length: MAX_CHART_PAGES + 1 }, (_, i) => ({ page: i + 1, count: 3 }));
		expect(pageChartRows(counts).rows.map((x) => x.label)).not.toContain('Page ' + (MAX_CHART_PAGES + 1));
	});

	it('says how many pages are not shown, with the right singular and plural', () => {
		expect(pageChartSubtitle('facts', 0)).toBe('Pages with the most facts, in page order.');
		expect(pageChartSubtitle('facts', 1)).toContain('1 more page with facts not shown.');
		expect(pageChartSubtitle('flagged hits', 4)).toContain('4 more pages with flagged hits not shown.');
	});
});

describe('Key Facts charts', () => {
	const pages = [pg(1, 'Dated March 14, 2023. Pay $500 within 30 days.'), pg(2, 'Nothing figures here at all, only words.'), pg(3, 'Rate 5% and 6%. Due 2024-01-01.')];

	it('counts by kind match the report totals, in kind order, with a fixed colour per kind', () => {
		const result = extractKeyFacts(pages);
		const bars = buildKeyFactsVisuals(result)!.bars!;
		expect(bars[0].title).toBe('Facts by kind');
		expect(bars[0].rows.map((r) => r.label)).toEqual(['Dates', 'Money amounts', 'Percentages', 'Durations and deadlines']);
		expect(bars[0].rows.map((r) => r.value)).toEqual(result.kinds.map((k) => k.total));
		expect(bars[0].rows.map((r) => r.value)).toEqual([2, 1, 2, 1]);
		expect(new Set(bars[0].rows.map((r) => r.color)).size).toBe(4);
	});

	it('draws the by-page chart with only the pages that have facts', () => {
		const bars = buildKeyFactsVisuals(extractKeyFacts(pages))!.bars!;
		expect(bars[1].title).toBe('Facts by page');
		expect(bars[1].rows.map((r) => [r.label, r.value])).toEqual([['Page 1', 3], ['Page 3', 3]]);
	});

	it('uses the true totals, not the listing cap', () => {
		const text = Array.from({ length: MAX_FACTS_PER_KIND + 30 }, () => 'Pay $5 now.').join(' ');
		const bars = buildKeyFactsVisuals(extractKeyFacts([pg(1, text), pg(2, 'Pay $9 later today.')], ['money']))!.bars!;
		expect(bars[0].rows[0].value).toBe(MAX_FACTS_PER_KIND + 31);
	});

	it('charts only the kinds that were chosen', () => {
		const bars = buildKeyFactsVisuals(extractKeyFacts(pages, ['date', 'money']))!.bars!;
		expect(bars[0].rows.map((r) => r.label)).toEqual(['Dates', 'Money amounts']);
	});

	it('skips the by-page chart when only one page has facts, or the document has no pages', () => {
		expect(buildKeyFactsVisuals(extractKeyFacts([pg(1, 'Pay $5 now.'), pg(2, 'No figures here, just words.')]))!.bars).toHaveLength(1);
		expect(buildKeyFactsVisuals(extractKeyFacts([{ page: null, text: 'Pay $5 now and $6 later.' }]))!.bars).toHaveLength(1);
	});

	it('draws nothing when nothing was found', () => {
		expect(buildKeyFactsVisuals(extractKeyFacts([pg(1, 'Only words in this page, nothing else.')]))).toBeUndefined();
		expect(buildKeyFactsVisuals(extractKeyFacts([]))).toBeUndefined();
	});
});
