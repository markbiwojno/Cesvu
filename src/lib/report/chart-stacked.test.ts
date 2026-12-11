/** Facts by page is a stacked bar: segments per kind, same colours and order as Facts by kind. */

import { describe, it, expect } from 'vitest';
import { extractKeyFacts, type PageInput } from './key-facts.js';
import { buildKeyFactsVisuals, FACT_COLORS } from './key-facts-visuals.js';
import { pageChartRows } from './chart-rows.js';
import { buildReportPdf, type ReportPdfInput, type BarChartSpec } from './pdf-writer.js';
import { fonts, pdfText } from './playbook-report-test-helpers.js';

const pg = (n: number, text: string): PageInput => ({ page: n, text });
const pages = [
	pg(1, 'Dated March 14, 2023. Pay $500 within 30 days. Rate 5%.'),
	pg(2, 'Only words on this page, nothing else of note at all.'),
	pg(3, 'Pay $9 and $10 by 2024-01-01.')
];

describe('stacked facts by page', () => {
	it('records the split by kind for each page, and it adds up to the page total', () => {
		const r = extractKeyFacts(pages);
		expect(r.pageCounts.map((p) => p.page)).toEqual([1, 3]);
		for (const p of r.pageCounts) expect(Object.values(p.byKind).reduce((a, b) => a! + b!, 0)).toBe(p.count);
		expect(r.pageCounts[0].byKind).toEqual({ date: 1, money: 1, percent: 1, duration: 1 });
		expect(r.pageCounts[1].byKind).toEqual({ date: 1, money: 2 });
	});

	it('builds segments in the fixed kind order with the same colours as Facts by kind, skipping zeros', () => {
		const bars = buildKeyFactsVisuals(extractKeyFacts(pages))!.bars!;
		const [p1, p3] = bars[1].rows;
		expect(p1.segments).toEqual([
			{ value: 1, color: FACT_COLORS.date }, { value: 1, color: FACT_COLORS.money },
			{ value: 1, color: FACT_COLORS.percent }, { value: 1, color: FACT_COLORS.duration }
		]);
		expect(p3.segments).toEqual([{ value: 1, color: FACT_COLORS.date }, { value: 2, color: FACT_COLORS.money }]);
		for (const row of bars[1].rows) expect(row.segments!.reduce((s, x) => s + x.value, 0)).toBe(row.value);
		expect(bars[0].rows.map((r) => r.color)).toEqual(Object.values(FACT_COLORS));
	});

	it('lists only the kinds that appear in the legend, in order', () => {
		const some = buildKeyFactsVisuals(extractKeyFacts([pg(1, 'Pay $5 on March 14, 2023.'), pg(2, 'Pay $6 on April 2, 2023.')]))!.bars!;
		expect(some[1].legend!.map((l) => l.label)).toEqual(['Dates', 'Money amounts']);
		const chosen = buildKeyFactsVisuals(extractKeyFacts(pages, ['money']))!.bars!;
		expect(chosen[1].legend!.map((l) => l.label)).toEqual(['Money amounts']);
	});

	it('keeps the top pages and their order exactly as before, carrying the split through', () => {
		const r = pageChartRows([{ page: 9, count: 2, byKind: { a: 2 } }, { page: 2, count: 5, byKind: { a: 3, b: 2 } }]);
		expect(r.rows).toEqual([{ label: 'Page 2', value: 5, byKind: { a: 3, b: 2 } }, { label: 'Page 9', value: 2, byKind: { a: 2 } }]);
		expect(pageChartRows([{ page: 1, count: 1 }]).rows).toEqual([{ label: 'Page 1', value: 1 }]);
	});
});

describe('stacked bar and legend in the PDF', () => {
	const input = (bars: BarChartSpec[]): ReportPdfInput => ({
		title: 'Stacked', fileName: 's.pdf', generatedAtDisplay: '2026-12-31 09:00', sha256Full: 'a'.repeat(64),
		settingsLines: ['s'], kpiLines: ['k'], warnings: [], pageSize: 'Letter', visuals: { bars },
		sections: [{ heading: 'T', columns: ['A'], columnSamples: [['x']], lines: [{ kind: 'data', cells: ['x'] }] }]
	});
	const stacked: BarChartSpec = {
		title: 'Facts by page', subtitle: 'sub',
		legend: [{ label: 'Dates', color: '#c2410c' }, { label: 'Money amounts', color: '#2563eb' }],
		rows: [{ label: 'Page 1', value: 3, color: '#c2410c', segments: [{ value: 1, color: '#c2410c' }, { value: 2, color: '#2563eb' }] }]
	};

	it('writes the legend labels and the row total', async () => {
		const t = await pdfText((await buildReportPdf(input([stacked]), fonts())).bytes);
		expect(t).toContain('Dates');
		expect(t).toContain('Money amounts');
		expect(t).toContain('Page 1');
	});

	it('wraps a long legend instead of running off the page, and keeps every row', async () => {
		const legend = Array.from({ length: 12 }, (_, i) => ({ label: 'Category number ' + (i + 1), color: '#2563eb' }));
		const rows = Array.from({ length: 60 }, (_, i) => ({ label: 'Page ' + (i + 1), value: 2, color: '#c2410c', segments: [{ value: 2, color: '#2563eb' }] }));
		const t = await pdfText((await buildReportPdf(input([{ title: 'Big', subtitle: 's', legend, rows }]), fonts())).bytes);
		expect(t).toContain('Category number 12');
		expect(t).toContain('Page 60');
	});

	it('draws a row whose segments are all zero as a plain bar without failing', async () => {
		const row = { label: 'Page 1', value: 4, color: '#c2410c', segments: [{ value: 0, color: '#2563eb' }] };
		const t = await pdfText((await buildReportPdf(input([{ title: 'Z', subtitle: 's', rows: [row] }]), fonts())).bytes);
		expect(t).toContain('Page 1');
	});
});
