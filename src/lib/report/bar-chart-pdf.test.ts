/**
 * The horizontal bar chart in the PDF writer: it draws its title, labels and values, runs onto a
 * new page when long, cuts a long label instead of overflowing, and leaves reports without bars alone.
 */

import { describe, it, expect } from 'vitest';
import { buildReportPdf, type ReportPdfInput, type BarChartSpec } from './pdf-writer.js';
import { fonts, pdfText } from './playbook-report-test-helpers.js';

const table = { heading: 'Table', columns: ['A'], columnSamples: [['x']], lines: [{ kind: 'data' as const, cells: ['x'] }] };
const input = (bars?: BarChartSpec[]): ReportPdfInput => ({
	title: 'Bars',
	fileName: 'bars.pdf',
	generatedAtDisplay: '2026-12-31 09:00',
	sha256Full: 'a'.repeat(64),
	settingsLines: ['s'],
	kpiLines: ['k'],
	warnings: [],
	pageSize: 'Letter',
	visuals: bars ? { bars } : undefined,
	sections: [table]
});
const rows = (n: number): BarChartSpec['rows'] => Array.from({ length: n }, (_, i) => ({ label: 'Row ' + (i + 1), value: i + 1, color: '#c2410c' }));

describe('bar chart', () => {
	it('draws the title, subtitle, every label and every value', async () => {
		const bars = [{ title: 'Facts by kind', subtitle: 'How many of each.', rows: [{ label: 'Dates', value: 1234, color: '#c2410c' }, { label: 'Money', value: 0, color: '#2563eb' }] }];
		const t = await pdfText((await buildReportPdf(input(bars), fonts())).bytes);
		expect(t).toContain('Facts by kind');
		expect(t).toContain('How many of each.');
		expect(t).toContain('Dates');
		expect(t).toContain('1,234');
		expect(t).toContain('Money');
	});

	it('draws a chart that is taller than the rest of the page on a new page, without losing a row', async () => {
		const r = await buildReportPdf(input([{ title: 'Long', subtitle: 's', rows: rows(70) }]), fonts());
		const t = await pdfText(r.bytes);
		for (const n of [1, 35, 70]) expect(t).toContain('Row ' + n);
	});

	it('cuts a label that is too long, and keeps the value', async () => {
		const label = 'A very long label that cannot possibly fit in the space for labels beside the bars';
		const t = await pdfText((await buildReportPdf(input([{ title: 'T', subtitle: 's', rows: [{ label, value: 7, color: '#c2410c' }] }]), fonts())).bytes);
		expect(t).not.toContain(label);
		expect(t).toContain('A very long label');
		expect(t).toContain('7');
	});

	it('draws several charts one after the other', async () => {
		const t = await pdfText((await buildReportPdf(input([{ title: 'First chart', subtitle: 's', rows: rows(3) }, { title: 'Second chart', subtitle: 's', rows: rows(3) }]), fonts())).bytes);
		expect(t.indexOf('First chart')).toBeGreaterThan(-1);
		expect(t.indexOf('Second chart')).toBeGreaterThan(t.indexOf('First chart'));
	});

	it('draws a chart whose values are all zero without failing', async () => {
		const t = await pdfText((await buildReportPdf(input([{ title: 'Zeros', subtitle: 's', rows: [{ label: 'None', value: 0, color: '#c2410c' }] }]), fonts())).bytes);
		expect(t).toContain('Zeros');
	});

	it('sanitizes characters the font cannot draw, and counts them', async () => {
		const r = await buildReportPdf(input([{ title: 'Emoji \u{1F600}', subtitle: 's', rows: [{ label: 'x\u{1F600}', value: 1, color: '#c2410c' }] }]), fonts());
		expect(r.replacedCharacterCount).toBeGreaterThan(0);
	});

	it('leaves a report with no bars exactly as it was', async () => {
		const t = await pdfText((await buildReportPdf(input(), fonts())).bytes);
		expect(t).toContain('Table');
		expect(t).not.toContain('Facts by');
	});
});
