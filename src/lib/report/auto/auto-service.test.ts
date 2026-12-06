import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import { book, books, resultOf } from './test-helpers.js';
import type { FinancialResult } from './calc-financial.js';
import { AutoService, toUiPreview } from './auto-service.js';
import { readWorkbookData, looksLikeCsv } from './sheet-data.js';
import { analyzeSheet } from './analyze.js';

const here = dirname(fileURLToPath(import.meta.url));
let fonts: { regular: ArrayBuffer; bold: ArrayBuffer };
const ab = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
beforeAll(() => {
	fonts = { regular: ab(readFileSync(join(here, '../fonts/NotoSans-Regular.ttf'))), bold: ab(readFileSync(join(here, '../fonts/NotoSans-Bold.ttf'))) };
});
const sha = async (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const D = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

const FIN: unknown[][] = [
	['Transaction Date', 'Account Name', 'Department', 'Revenue', 'Expenses', 'Operating Costs', 'Net Profit'],
	[D(2026, 10, 1), 'Subscriptions', 'Sales', 1000, 100, 50, 850],
	[D(2026, 10, 2), 'Hosting', 'Engineering', 0, 400, 100, -500]
];
const AR: unknown[][] = [
	['Invoice Number', 'Customer Name', 'Invoice Date', 'Due Date', 'Invoice Total', 'Amount Paid', 'Outstanding Balance', 'Payment Date', 'Status'],
	['I1', 'Acme', D(2026, 8, 1), D(2026, 8, 31), 1000, 1000, 0, D(2026, 8, 20), 'Paid'],
	['I2', 'Birch', D(2026, 9, 2), D(2026, 10, 1), 500, 200, 300, null, 'Overdue']
];

describe('AutoService', () => {
	const bytes = books([{ name: 'Ledger', aoa: FIN }, { name: 'Receivables', aoa: AR }]);
	const svc = new AutoService(XLSX, sha);

	it('loads every sheet and hashes the file', async () => {
		const r = await svc.load(bytes);
		expect(r.sheets.map((s) => [s.index, s.name, s.rowCount])).toEqual([[0, 'Ledger', 2], [1, 'Receivables', 2]]);
		expect(r.sha256Full).toBe(createHash('sha256').update(bytes).digest('hex'));
	});

	it('tries every sheet against every report, best first, with slim previews', () => {
		const p = svc.analyze(null, {});
		expect(p).toHaveLength(20);
		expect(p[0].score).toBeGreaterThanOrEqual(p[p.length - 1].score);
		const fin = p.find((x) => x.sheetName === 'Ledger' && x.reportId === 'financial')!;
		expect(fin.status).toBe('ready');
		expect('valid' in fin.detection.quality).toBe(false);
		expect(fin.detection.quality.validCount).toBe(2);
		expect('financial' in fin).toBe(false);
		expect(fin.figures.find((f) => f.label === 'Revenue')!.value).toBe('$1,000.00');
	});

	it('re-analyses with a corrected mapping and different settings', () => {
		const [base] = svc.analyze([{ sheetIndex: 0, reportId: 'financial' }], { currency: 'EUR' });
		expect(base.figures.find((f) => f.label === 'Revenue')!.value).toContain('\u20AC');
		// say there is no Operating Costs column: net profit is then Revenue minus Expenses
		const [fixed] = svc.analyze([{ sheetIndex: 0, reportId: 'financial', overrides: { opcosts: null } }], {});
		expect(fixed.detection.mapping.opcosts).toBeNull();
		expect(fixed.figures.find((f) => f.label === 'Operating costs')!.value).toBe('n/a');
		expect(fixed.figures.find((f) => f.label === 'Net profit')!.value).toBe('$500.00');
		// a column cannot feed two fields: taking the Revenue column for Expenses leaves Revenue without one, so the report is not supported
		const [clash] = svc.analyze([{ sheetIndex: 0, reportId: 'financial', overrides: { expenses: 3 } }], {});
		expect(clash.status).toBe('unsupported');
		expect(clash.canGenerate).toBe(false);
	});

	it('generates a PDF for a ready report and refuses an unsupported one', async () => {
		const out = await svc.generate({ sheetIndex: 1, reportId: 'accounts-receivable', fileName: 'x.xlsx', generatedAtDisplay: 'now' }, { asOf: Date.UTC(2026, 10, 1) }, fonts);
		expect(out.pdfBytes.length).toBeGreaterThan(1000);
		expect(out.preview.asOfIsDefault).toBe(false);
		await expect(svc.generate({ sheetIndex: 0, reportId: 'accounts-receivable', fileName: 'x.xlsx', generatedAtDisplay: 'now' }, {}, fonts)).rejects.toThrow('not sufficiently supported');
	});

	it('says so when asked before a workbook is loaded, or for a missing sheet', async () => {
		expect(() => new AutoService(XLSX, sha).analyze(null, {})).toThrow('No workbook is loaded');
		expect(() => svc.analyze([{ sheetIndex: 9, reportId: 'financial' }], {})).toThrow('no worksheet number 9');
	});
});

describe('CSV files', () => {
	const csv = (lines: string[]) => new TextEncoder().encode(lines.join('\n'));
	const FIN_CSV = ['Transaction Date,Department,Revenue,Expenses,Operating Costs', '2026-10-01,Sales,"1,000.50",100,50', '2026-10-02,Sales,200,$40.25,10', '2026-10-03,Sales,abc,5,1', 'Total,,1200.50,145.25,61'];

	it('tells a CSV from a workbook', () => {
		expect(looksLikeCsv(csv(['a,b']))).toBe(true);
		expect(looksLikeCsv(book([['a', 'b'], [1, 2]]))).toBe(false);
	});

	it('reads clean dates and numbers stored as text, and keeps real text as text', () => {
		const sheet = readWorkbookData(XLSX, csv(FIN_CSV)).sheets[0];
		expect(sheet.rows[0].cells[0]).toMatchObject({ kind: 'date', num: Date.UTC(2026, 9, 1) });
		expect(sheet.rows[0].cells[2]).toMatchObject({ kind: 'number', num: 1000.5 });
		expect(sheet.rows[1].cells[3]).toMatchObject({ kind: 'number', num: 40.25 });
		expect(sheet.rows[2].cells[2]).toMatchObject({ kind: 'text', num: null });
	});

	it('excludes a malformed CSV row and cross-checks the Total row', () => {
		const sheet = readWorkbookData(XLSX, csv(FIN_CSV)).sheets[0];
		const p = analyzeSheet(sheet, 'financial', { settings: { currency: 'USD' } });
		expect(p.detection.quality.excluded.map((e) => e.rowNumber)).toEqual([4]);
		const fin = resultOf<FinancialResult>(p);
    expect(fin.revenue.value).toBe(1200.5);
		expect(fin.expenses.value).toBe(140.25);
		const exp = fin.totals.find((t) => t.label === 'Expenses')!;
		expect(exp.matches).toBe(false);
		expect(exp.explainedByExcluded).toBe(true);
	});
});

describe('toUiPreview', () => {
	it('keeps everything a page needs and drops the valid rows', () => {
		const sheet = readWorkbookData(XLSX, book(FIN)).sheets[0];
		const full = analyzeSheet(sheet, 'financial', { settings: { currency: 'USD' } });
		const ui = toUiPreview(full);
		expect(ui.detection.quality.validCount).toBe(full.detection.quality.valid.length);
		expect(ui.title).toBe(full.title);
		expect(ui.detection.matches).toEqual(full.detection.matches);
		expect(JSON.stringify(ui).length).toBeLessThan(JSON.stringify(full).length);
	});
});