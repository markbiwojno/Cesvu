/**
 * The "Generated with Cesvu" footer credit in the table-report writer: on by default and on every
 * page, gone when switched off, and the disclaimer, hash and timestamp stay either way.
 * The per-report wiring is in branding-reports.test.ts.
 */

import { describe, it, expect, vi } from 'vitest';
import { buildReportPdf, type ReportPdfInput } from './pdf-writer.js';

// These build multi-page PDFs and read them back; give them room when the machine is busy.
vi.setConfig({ testTimeout: 60_000 });
import { CREDIT_TEXT, DISCLAIMER_SHORT } from './disclaimer.js';
import { fonts, pdfText } from './playbook-report-test-helpers.js';

const count = (t: string, needle: string) => t.split(needle).length - 1;

const table = { heading: 'T', columns: ['A'], columnSamples: [['x']], lines: Array.from({ length: 160 }, (_, i) => ({ kind: 'data' as const, cells: ['row ' + i] })) };
const base = (over: Partial<ReportPdfInput> = {}): ReportPdfInput => ({
	title: 'Branding',
	fileName: 'b.pdf',
	generatedAtDisplay: '2026-12-31 09:00',
	sha256Full: 'a'.repeat(64),
	settingsLines: ['s'],
	kpiLines: ['k'],
	warnings: [],
	pageSize: 'Letter',
	sections: [table],
	...over
});

describe('credit in the table reports', () => {
	it('is on every page by default', async () => {
		const t = await pdfText((await buildReportPdf(base({ disclaimer: { full: 'Full text.', short: DISCLAIMER_SHORT } }), fonts())).bytes);
		const pages = Number(/Page 1 of (\d+)/.exec(t)![1]);
		expect(pages).toBeGreaterThan(1);
		expect(count(t, CREDIT_TEXT)).toBe(pages);
	});

	it('is on when the flag is true, and gone from every page when it is false', async () => {
		const on = await pdfText((await buildReportPdf(base({ branding: true }), fonts())).bytes);
		const off = await pdfText((await buildReportPdf(base({ branding: false }), fonts())).bytes);
		expect(count(on, CREDIT_TEXT)).toBeGreaterThan(1);
		expect(off).not.toContain(CREDIT_TEXT);
		expect(off).not.toContain('Cesvu');
	});

	it('keeps the disclaimer, hash and timestamp in the footer whether the credit is on or off', async () => {
		for (const branding of [true, false]) {
			const t = await pdfText((await buildReportPdf(base({ branding, disclaimer: { full: 'Full text.', short: DISCLAIMER_SHORT } }), fonts())).bytes);
			expect(t).toContain(DISCLAIMER_SHORT);
			expect(t).toContain('SHA-256 ' + 'a'.repeat(64));
			expect(t).toContain('Generated 2026-12-31 09:00');
			expect(t).toContain('Page 1 of');
		}
	});

	it('prints the credit alone on the second line when the report has no disclaimer', async () => {
		const t = await pdfText((await buildReportPdf(base(), fonts())).bytes);
		expect(t).toContain(CREDIT_TEXT);
		expect(t).not.toContain(DISCLAIMER_SHORT);
	});

	it('cuts a very long disclaimer to leave room for the credit instead of overlapping it', async () => {
		const long = 'For reference only. ' + 'Not audited and may contain errors or omissions. '.repeat(12);
		const t = await pdfText((await buildReportPdf(base({ disclaimer: { full: long, short: long } }), fonts())).bytes);
		expect(t).toContain(CREDIT_TEXT);
		expect(t).toContain('For reference only.');
	});

	it('survives a long file name on a narrow A4 page', async () => {
		const input = base({ pageSize: 'A4', fileName: 'a-very-long-file-name-'.repeat(8) + '.pdf', disclaimer: { full: 'x', short: DISCLAIMER_SHORT } });
		const t = await pdfText((await buildReportPdf(input, fonts())).bytes);
		expect(t).toContain(CREDIT_TEXT);
		expect(t).toContain('SHA-256 ' + 'a'.repeat(64));
	});
});
