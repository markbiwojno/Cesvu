/**
 * The header block at the top of page 1 of the pdf-writer table reports: the logo (the user's PNG/JPG,
 * else the Cesvu logo), the report's name beside it and a blue rule. Off or missing draws nothing, only
 * page 1 gets it, and a corrupt logo falls back to the Cesvu logo. Other layouts: report-header-layouts.test.ts.
 */

import { describe, it, expect, vi } from 'vitest';
import { buildReportPdf, type ReportPdfInput } from './pdf-writer.js';
import { reportNameFromTitle } from './report-header.js';
import { fonts, pdfText } from './playbook-report-test-helpers.js';
import { PNG, ops, textItems } from './report-header-test-helpers.js';

vi.setConfig({ testTimeout: 60_000 });

const rows = Array.from({ length: 160 }, (_, i) => ({ kind: 'data' as const, cells: ['row ' + i] }));
const base = (over: Partial<ReportPdfInput> = {}): ReportPdfInput => ({
	title: 'lease.pdf \u2014 Key Facts Report',
	fileName: 'lease.pdf',
	generatedAtDisplay: '2026-12-31 09:00',
	sha256Full: 'a'.repeat(64),
	settingsLines: ['s'],
	kpiLines: ['k'],
	warnings: [],
	pageSize: 'Letter',
	sections: [{ heading: 'T', columns: ['A'], columnSamples: [['x']], lines: rows }],
	...over
});

describe('reportNameFromTitle', () => {
	it('takes the name after the dash, and the whole title when there is none', () => {
		expect(reportNameFromTitle('lease.pdf \u2014 Key Facts Report')).toBe('Key Facts Report');
		expect(reportNameFromTitle("a \u2014 b \u2014 Benford's Law Analysis")).toBe("Benford's Law Analysis");
		expect(reportNameFromTitle('Plain title')).toBe('Plain title');
	});
});

describe('header in the table reports', () => {
	it('is not drawn when it is off or not given, so page 1 is exactly as before', async () => {
		const none = await buildReportPdf(base(), fonts());
		const off = await buildReportPdf(base({ header: { show: false } }), fonts());
		expect(off.bytes.length).toBe(none.bytes.length);
		expect(await ops(off.bytes)).toEqual(await ops(none.bytes));
	});

	it('draws the Cesvu logo and the report name on page 1 only', async () => {
		const { bytes } = await buildReportPdf(base({ header: { show: true } }), fonts());
		const p1 = await ops(bytes, 1);
		expect(p1.text).toContain('Key Facts Report');
		expect(p1.paths).toBeGreaterThan((await ops((await buildReportPdf(base(), fonts())).bytes, 1)).paths);
		expect((await ops(bytes, 2)).paths).toBeLessThan(p1.paths);
	});

	it('puts the header above the title and does not overlap it', async () => {
		const items = await textItems((await buildReportPdf(base({ header: { show: true } }), fonts())).bytes);
		const label = items.find((i) => i.str === 'Key Facts Report')!;
		const title = items.find((i) => i.str.includes('lease.pdf'))!;
		expect(label.transform[5]).toBeGreaterThan(title.transform[5] + title.height);
	});

	it('uses the logo the user added instead of the Cesvu logo', async () => {
		const cesvu = await ops((await buildReportPdf(base({ header: { show: true } }), fonts())).bytes);
		const own = await ops((await buildReportPdf(base({ header: { show: true, logo: { bytes: PNG, format: 'png' } } }), fonts())).bytes);
		expect(own.images).toBe(cesvu.images + 1);
		expect(own.paths).toBeLessThan(cesvu.paths);
	});

	it('falls back to the Cesvu logo when the logo cannot be read', async () => {
		const cesvu = await ops((await buildReportPdf(base({ header: { show: true } }), fonts())).bytes);
		const bad = await ops((await buildReportPdf(base({ header: { show: true, logo: { bytes: new Uint8Array([1, 2, 3]), format: 'png' } } }), fonts())).bytes);
		expect(bad.images).toBe(cesvu.images);
		expect(bad.paths).toBe(cesvu.paths);
		expect(bad.text).toContain('Key Facts Report');
	});

	it('cuts a very long report name instead of overflowing, on A4', async () => {
		const title = 'x.pdf \u2014 ' + 'A really long report name '.repeat(12);
		const items = await textItems((await buildReportPdf(base({ pageSize: 'A4', title, header: { show: true } }), fonts())).bytes);
		const label = items.find((i) => i.str.startsWith('A really long'))!;
		expect(label.transform[4] + label.width).toBeLessThanOrEqual(595.28 - 36 + 1);
	});

	it('is independent of the footer credit', async () => {
		for (const branding of [true, false]) {
			expect((await ops((await buildReportPdf(base({ branding, header: { show: true } }), fonts())).bytes)).text).toContain('Key Facts Report');
		}
		expect(await pdfText((await buildReportPdf(base({ branding: false, header: { show: true } }), fonts())).bytes)).not.toContain('Cesvu.com');
	});
});
