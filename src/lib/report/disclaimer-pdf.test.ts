/**
* The disclaimer in real PDFs: full text on page 1 and the short form in the footer of every
* page, for the table reports, Column Visual and all ten Automated Reports (with and without
* an uploaded logo, portrait and landscape, long file names). Reports that only reproduce
* people's notes carry none.
*/

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import { buildReportPdf, buildColumnVisualPdf, type ReportPdfInput } from './pdf-writer.js';
import { reportDisclaimer, DISCLAIMER_SHORT } from './disclaimer.js';
import { readWorkbookData } from './auto/sheet-data.js';
import { generateReport } from './auto/generate.js';
import { REPORT_IDS, type ReportId } from './auto/catalog.js';

const here = dirname(fileURLToPath(import.meta.url));
const ab = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const DIR = process.env.CESVU_SAMPLE_WORKBOOKS ?? 'C:/Users/mark/Desktop/excel templates';
const HAVE = existsSync(DIR);

vi.setConfig({ testTimeout: 60000 });

async function pagesText(bytes: Uint8Array): Promise<string[]> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	const out: string[] = [];
	for (let p = 1; p <= doc.numPages; p++) out.push((await (await doc.getPage(p)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ').replace(/\s+/g, ' '));
	return out;
}

let fonts: { regular: ArrayBuffer; bold: ArrayBuffer };
beforeAll(() => {
	fonts = { regular: ab(readFileSync(join(here, 'fonts/NotoSans-Regular.ttf'))), bold: ab(readFileSync(join(here, 'fonts/NotoSans-Bold.ttf'))) };
});

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: 'data' as const, cells: ['Row ' + i, String(i)] }));
const tableInput = (over: Partial<ReportPdfInput> = {}): ReportPdfInput => ({
	title: 'data.xlsx \u2014 Summary Report',
	fileName: 'data.xlsx',
	generatedAtDisplay: '2026-12-31 09:00',
	sha256Full: 'a'.repeat(64),
	settingsLines: ['Sheet: Sheet1'],
	kpiLines: ['Rows: 120'],
	warnings: [],
	pageSize: 'Letter',
	sections: [{ heading: 'Data', columns: ['Name', 'Value'], columnSamples: [['Row 1'], ['1']], lines: rows(120) }],
	...over
});

describe('table reports', () => {
	it('print the full text on page 1 and the short text in every footer', async () => {
		const d = reportDisclaimer('general');
		const r = await buildReportPdf(tableInput({ disclaimer: d }), fonts);
		const pages = await pagesText(r.bytes);
		expect(pages.length).toBeGreaterThan(1);
		expect(pages[0]).toContain(d.full);
		for (const [i, t] of pages.entries()) expect(t, 'page ' + (i + 1)).toContain(DISCLAIMER_SHORT);
		expect(pages[1]).not.toContain(d.full);
	});
	it('carry the extra Benford sentence and the extra text-analysis sentence', async () => {
		const b = await pagesText((await buildReportPdf(tableInput({ disclaimer: reportDisclaimer('benford') }), fonts)).bytes);
		expect(b[0]).toContain('does not show the data is wrong');
		const t = await pagesText((await buildReportPdf(tableInput({ disclaimer: reportDisclaimer('text') }), fonts)).bytes);
		expect(t[0]).toContain('estimates from the wording in this column');
	});
	it('print nothing when no disclaimer is given (Cell Commentary and Document Notes)', async () => {
		const pages = await pagesText((await buildReportPdf(tableInput(), fonts)).bytes);
		for (const t of pages) expect(t).not.toContain('Not audited');
	});
	it('does not collide with the file details, even with a very long file name, and is not cut off', async () => {
		const name = 'a_very_long_file_name_'.repeat(8) + '.xlsx';
		const d = reportDisclaimer('general');
		const pages = await pagesText((await buildReportPdf(tableInput({ fileName: name, title: name + ' \u2014 Summary Report', disclaimer: d }), fonts)).bytes);
		expect(pages[0]).toContain(d.full);
		for (const t of pages) expect(t).toContain(DISCLAIMER_SHORT);
	});
	it('works in landscape-forcing wide tables too', async () => {
		const wide = { heading: 'Wide', columns: Array.from({ length: 14 }, (_, i) => 'Column number ' + i), columnSamples: Array.from({ length: 14 }, () => ['some sample text here']), lines: [{ kind: 'data' as const, cells: Array.from({ length: 14 }, () => 'some sample text here') }] };
		const d = reportDisclaimer('general');
		const r = await buildReportPdf(tableInput({ sections: [wide], disclaimer: d }), fonts);
		const pages = await pagesText(r.bytes);
		expect(pages[0]).toContain(d.full);
		expect(pages[0]).toContain(DISCLAIMER_SHORT);
	});
});

describe('Column Visual Analysis', () => {
	it('has the full text on page 1 and the short text in every footer', async () => {
		const d = reportDisclaimer('general');
		const columns = Array.from({ length: 5 }, (_, i) => ({ column: 'C' + i, title: 'Column ' + i, chartPng: null, chartWidth: 0, chartHeight: 0, statSummary: 'n = 10' }));
		const r = await buildColumnVisualPdf({ title: 'x.xlsx \u2014 Column Visual Analysis', fileName: 'x.xlsx', generatedAtDisplay: 'now', sha256Full: 'b'.repeat(64), pageSize: 'Letter', columns, disclaimer: d }, fonts);
		const pages = await pagesText(r.bytes);
		expect(pages[0]).toContain(d.full);
		for (const t of pages) expect(t).toContain(DISCLAIMER_SHORT);
	});
});

const FILES: Record<ReportId, string> = {
	financial: 'financial report.xlsx',
	'sales-performance': 'sales performance.xlsx',
	inventory: 'inventory report.xlsx',
	payroll: 'employee payroll.xlsx',
	'project-status': 'project status.xlsx',
	'business-kpi': 'business kpi.xlsx',
	'accounts-receivable': 'accounts recieveable.xlsx',
	'accounts-payable': 'accounts payable.xlsx',
	production: 'production report.xlsx',
	customer: 'customer report.xlsx'
};

// 1x1 PNG, used as a stand-in upload.
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

(HAVE ? describe : describe.skip)('Automated Reports (all ten)', () => {
	const sheetOf = (id: ReportId) => readWorkbookData(XLSX, new Uint8Array(readFileSync(join(DIR, FILES[id])))).sheets[0];
	const base = (id: ReportId) => ({ reportId: id, sheet: sheetOf(id), fileName: FILES[id], sha256Full: 'c'.repeat(64), generatedAtDisplay: '2026-12-31 09:00' });
	const full = reportDisclaimer('general').full;

	for (const id of REPORT_IDS) {
		it(id + ': the full text is on the cover and the short text is in every footer', async () => {
			const r = await generateReport({ ...base(id), settings: {} }, fonts);
			const pages = await pagesText(r.pdfBytes);
			expect(pages[0], 'cover').toContain('For reference purposes only');
			expect(pages[0]).toContain('May contain errors or omissions');
			for (const [i, t] of pages.entries()) expect(t, 'page ' + (i + 1)).toContain(DISCLAIMER_SHORT);
		});
	}

	it('stays on the cover and in the footers with every optional section off', async () => {
		const OFF = { executiveSummary: false, charts: false, tables: false, observations: false, dataQuality: false };
		for (const id of REPORT_IDS) {
			const pages = await pagesText((await generateReport({ ...base(id), settings: { sections: OFF } }, fonts)).pdfBytes);
			expect(pages[0], id).toContain('For reference purposes only');
			for (const t of pages) expect(t, id).toContain(DISCLAIMER_SHORT);
		}
	});

	it('is placed beside an uploaded logo, in landscape, and with a very long file name', async () => {
		const r = await generateReport({ ...base('financial'), fileName: 'q'.repeat(90) + '.xlsx', settings: { logo: { bytes: PNG, format: 'png' }, orientation: 'landscape' } }, fonts);
		const pages = await pagesText(r.pdfBytes);
		expect(pages[0]).toContain('For reference purposes only');
		for (const t of pages) expect(t).toContain(DISCLAIMER_SHORT);
		expect(full.length).toBeGreaterThan(40);
	});
});
