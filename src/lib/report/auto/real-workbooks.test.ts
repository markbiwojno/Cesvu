/**
* Independent reference for the supplied workbooks. It does NOT import any app
* code: it reads the raw cells with SheetJS and works the expected figures out
* its own way (plain loops over cell values, its own date maths), so a mistake
* in the app's parsing or arithmetic cannot hide here.
*
* It reads the workbooks from a folder outside the repo and SKIPS (with a
* message) when the folder is missing, so the invented-fixture tests elsewhere
* always run on their own.
*/

import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import { readWorkbookData } from './sheet-data.js';
import { detectWorkbook } from './detect.js';
import { REPORT_DEFINITIONS } from './catalog.js';
import { analyzeSheet } from './analyze.js';
import { generateReport } from './generate.js';
import { resultOf } from './test-helpers.js';
import type { FinancialResult } from './calc-financial.js';
import type { LedgerResult } from './calc-ledger.js';

const fin = (a: { result?: unknown }) => resultOf<FinancialResult>(a);
const led = (a: { result?: unknown }) => resultOf<LedgerResult>(a);

const DIR = process.env.CESVU_SAMPLE_WORKBOOKS ?? 'C:/Users/mark/Desktop/excel templates';
const HAVE = existsSync(DIR);
const suite = HAVE ? describe : describe.skip;
if (!HAVE) console.warn('[auto-report] Sample workbook folder not found (' + DIR + '): the real-workbook tests are skipped.');

const here = dirname(fileURLToPath(import.meta.url));
const ab = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

// ---------- raw, independent reading (no app code) ----------
type Raw = { headers: string[]; rows: Array<{ n: number; v: Record<string, unknown>; t: Record<string, string> }> };
function readRaw(file: string): Raw {
	const wb = XLSX.read(readFileSync(join(DIR, file)), { type: 'buffer' });
	const ws = wb.Sheets[wb.SheetNames[0]];
	const range = XLSX.utils.decode_range(ws['!ref'] as string);
	const headers: string[] = [];
	for (let c = range.s.c; c <= range.e.c; c++) headers.push(String(ws[XLSX.utils.encode_cell({ r: 0, c })]?.v ?? ''));
	const rows: Raw['rows'] = [];
	for (let r = 1; r <= range.e.r; r++) {
		const v: Record<string, unknown> = {};
		const t: Record<string, string> = {};
		let any = false;
		for (let c = range.s.c; c <= range.e.c; c++) {
			const cell = ws[XLSX.utils.encode_cell({ r, c })];
			if (cell && cell.v !== undefined && cell.v !== null && cell.v !== '') any = true;
			v[headers[c]] = cell?.v ?? null;
			t[headers[c]] = cell?.t ?? '-';
		}
		if (any) rows.push({ n: r + 1, v, t });
	}
	return { headers, rows };
}
const isTotal = (r: Raw['rows'][number], first: string) => typeof r.v[first] === 'string' && /^\s*total\b/i.test(String(r.v[first]));
const round2 = (n: number) => Math.round(n * 100) / 100;
const serialToUtcMs = (s: number) => Math.round((s - 25569) * 86400000);

suite('the ten supplied workbooks', () => {
	let files: string[] = [];
	let fonts: { regular: ArrayBuffer; bold: ArrayBuffer };
	beforeAll(() => {
		files = readdirSync(DIR).filter((f) => f.toLowerCase().endsWith('.xlsx')).sort();
		fonts = { regular: ab(readFileSync(join(here, '../fonts/NotoSans-Regular.ttf'))), bold: ab(readFileSync(join(here, '../fonts/NotoSans-Bold.ttf'))) };
	});
	const sheetOf = (file: string) => readWorkbookData(XLSX, new Uint8Array(readFileSync(join(DIR, file)))).sheets[0];

	it('finds all ten files', () => {
		expect(files).toHaveLength(10);
	});

	it('detects the financial and receivable files as their own report, and nothing else as those two', () => {
		for (const f of files) {
			const wb = readWorkbookData(XLSX, new Uint8Array(readFileSync(join(DIR, f))));
			const res = detectWorkbook(wb, REPORT_DEFINITIONS);
			const fin = res.find((r) => r.reportId === 'financial')!;
			const ar = res.find((r) => r.reportId === 'accounts-receivable')!;
			if (f === 'financial report.xlsx') {
				expect(fin.status, f).toBe('ready');
				expect(ar.status, f).toBe('unsupported');
			} else if (f === 'accounts recieveable.xlsx') {
				expect(ar.status, f).toBe('ready');
				expect(fin.status, f).toBe('unsupported');
			} else {
				expect(fin.status, f + ' as financial').not.toBe('ready');
				expect(ar.status, f + ' as receivable').not.toBe('ready');
				expect(fin.score, f + ' as financial').toBeLessThan(60);
				expect(ar.score, f + ' as receivable').toBeLessThan(60);
			}
		}
	});

	it('does not take the payables workbook for receivables (a Vendor column is not a Customer column)', () => {
		const ap = detectWorkbook(readWorkbookData(XLSX, new Uint8Array(readFileSync(join(DIR, 'accounts payable.xlsx')))), REPORT_DEFINITIONS).find((r) => r.reportId === 'accounts-receivable')!;
		expect(ap.mapping.customer).toBeNull();
		expect(ap.status).toBe('unsupported');
	});

	describe('financial report.xlsx, against an independent calculation', () => {
		const raw = () => readRaw('financial report.xlsx');
		it('excludes the Total row and the shifted row, and lists them by original row number', () => {
			const a = analyzeSheet(sheetOf('financial report.xlsx'), 'financial', { settings: { currency: 'USD' } });
			const q = a.detection.quality;
			const rows = raw().rows;
			const total = rows.filter((r) => isTotal(r, 'Transaction ID')).map((r) => r.n);
			const bad = rows.filter((r) => !isTotal(r, 'Transaction ID') && typeof r.v['Revenue'] !== 'number').map((r) => r.n);
			expect(q.totals.map((t) => t.rowNumber)).toEqual(total);
			expect(q.excluded.map((e) => e.rowNumber)).toEqual(bad);
			expect(bad).toEqual([16]);
			expect(q.excluded[0].reasons[0]).toContain('Finance & HR');
		});

		it('matches the independently computed totals, and recalculates net profit from its parts', () => {
			const a = analyzeSheet(sheetOf('financial report.xlsx'), 'financial', { settings: { currency: 'USD' } });
			const good = raw().rows.filter((r) => !isTotal(r, 'Transaction ID') && typeof r.v['Revenue'] === 'number');
			const sum = (h: string) => round2(good.reduce((s, r) => s + (r.v[h] as number), 0));
			expect(fin(a).revenue.value).toBe(sum('Revenue'));
			expect(fin(a).expenses.value).toBe(sum('Expenses'));
			expect(fin(a).operatingCosts.value).toBe(sum('Operating Costs'));
			expect(fin(a).netProfit.value).toBe(round2(sum('Revenue') - sum('Expenses') - sum('Operating Costs')));
			expect(fin(a).rowsUsed).toBe(good.length);
		});

		it('flags the Total row that disagrees with the valid rows', () => {
			const a = analyzeSheet(sheetOf('financial report.xlsx'), 'financial', { settings: { currency: 'USD' } });
			const total = raw().rows.find((r) => isTotal(r, 'Transaction ID'))!;
			const good = raw().rows.filter((r) => !isTotal(r, 'Transaction ID') && typeof r.v['Revenue'] === 'number');
			const opSum = round2(good.reduce((s, r) => s + (r.v['Operating Costs'] as number), 0));
			const stated = total.v['Operating Costs'] as number;
			const t = fin(a).totals.find((x) => x.label === 'Operating Costs')!;
			expect(t.stated).toBe(stated);
			expect(t.computed).toBe(opSum);
			expect(t.matches).toBe(Math.abs(stated - opSum) <= 0.005);
			expect(t.matches).toBe(false);
			expect(a.warnings.join(' ')).toContain('Total row');
		});

		it('reads the dates as dates and finds the period', () => {
			const a = analyzeSheet(sheetOf('financial report.xlsx'), 'financial', { settings: { currency: 'USD' } });
			const dates = raw().rows.filter((r) => typeof r.v['Transaction Date'] === 'number').map((r) => serialToUtcMs(r.v['Transaction Date'] as number));
			expect(fin(a).period).toEqual({ start: Math.min(...dates), end: Math.max(...dates) });
		});
	});

	describe('accounts recieveable.xlsx, against an independent calculation', () => {
		const file = 'accounts recieveable.xlsx';
		const allRows = readRaw(file).rows;
		const usable = () => allRows.filter((r) => typeof r.v['Invoice Total'] === 'number' && typeof r.v['Amount Paid'] === 'number' && r.v['Customer Name']);

		it('excludes the incomplete last row by its original row number', () => {
			const a = analyzeSheet(sheetOf(file), 'accounts-receivable', { settings: { currency: 'USD' } });
			const all = allRows;
			const bad = all.filter((r) => !usable().includes(r)).map((r) => r.n);
			expect(a.detection.quality.excluded.map((e) => e.rowNumber)).toEqual(bad);
			expect(bad).toEqual([21]);
		});

		it('matches the independently computed invoiced, paid and outstanding amounts', () => {
			const a = analyzeSheet(sheetOf(file), 'accounts-receivable', { settings: { currency: 'USD' } });
			const u = usable();
			const invoiced = round2(u.reduce((s, r) => s + (r.v['Invoice Total'] as number), 0));
			const paid = round2(u.reduce((s, r) => s + (r.v['Amount Paid'] as number), 0));
			expect(led(a).invoiced.value).toBe(invoiced);
			expect(led(a).paid.value).toBe(paid);
			expect(led(a).outstanding.value).toBe(round2(invoiced - paid));
			expect(led(a).rowsUsed).toBe(u.length);
		});

		it('defaults the as-of date to the latest invoice or payment date, never a due date', () => {
			const a = analyzeSheet(sheetOf(file), 'accounts-receivable', { settings: { currency: 'USD' } });
			const u = usable();
			const dates: number[] = [];
			for (const r of u) for (const h of ['Invoice Date', 'Payment Date']) if (typeof r.v[h] === 'number') dates.push(serialToUtcMs(r.v[h] as number));
			const latestDue = Math.max(...u.map((r) => serialToUtcMs(r.v['Due Date'] as number)));
			const expected = Math.max(...dates);
			expect(led(a).asOf).toBe(expected);
			expect(expected).toBeLessThan(latestDue);
			expect(led(a).asOfIsDefault).toBe(true);
		});

		it('ages each unpaid invoice from its due date, independently', () => {
			const a = analyzeSheet(sheetOf(file), 'accounts-receivable', { settings: { currency: 'USD' } });
			const u = usable();
			const asOf = led(a).asOf as number;
			const bands = [0, 0, 0, 0, 0];
			for (const r of u) {
				const out = round2((r.v['Invoice Total'] as number) - (r.v['Amount Paid'] as number));
				if (out <= 0.005) continue;
				const days = Math.floor((asOf - serialToUtcMs(r.v['Due Date'] as number)) / 86400000);
				const i = days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4;
				bands[i] = round2(bands[i] + out);
			}
			expect(led(a).aging.map((b) => b.amount)).toEqual(bands);
			expect(led(a).aging.reduce((s, b) => s + b.amount, 0)).toBeCloseTo(led(a).outstanding.value as number, 2);
		});

		it('treats a blank payment date as unavailable, not as a date', () => {
			const a = analyzeSheet(sheetOf(file), 'accounts-receivable', { settings: { currency: 'USD' } });
			const blank = usable().filter((r) => r.v['Payment Date'] === null).map((r) => r.n);
			const missing = a.detection.quality.missing.find((m) => m.field === 'payDate')!;
			expect(missing.rows).toEqual(blank);
		});

		it('agrees with the stored formulas: the stored balance equals invoice minus paid on every used row', () => {
			const a = analyzeSheet(sheetOf(file), 'accounts-receivable', { settings: { currency: 'USD' } });
			expect(led(a).storedBalance).toEqual({ checked: usable().length, differing: 0 });
		});
	});

	describe('PDFs from the real workbooks', () => {
		it('builds both reports, with locked content present and the as-of date shown', async () => {
			const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
			const textOf = async (bytes: Uint8Array) => {
				const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
				let out = '';
				for (let p = 1; p <= doc.numPages; p++) out += (await (await doc.getPage(p)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ') + ' ';
				return out.replace(/\s+/g, ' ');
			};
			const off = { executiveSummary: false, charts: false, tables: false, observations: false, dataQuality: false };
			for (const [file, id] of [['financial report.xlsx', 'financial'], ['accounts recieveable.xlsx', 'accounts-receivable']] as const) {
				const out = await generateReport({ reportId: id, sheet: sheetOf(file), fileName: file, sha256Full: 'f'.repeat(64), generatedAtDisplay: 'today', settings: { sections: off } }, fonts);
				const t = await textOf(out.pdfBytes);
				for (const s of ['Source file', file, 'Reporting period', 'Currency', 'Key figures', 'Page 1 of']) expect(t, file).toContain(s);
				if (id === 'accounts-receivable') expect(t).toContain('As-of date');
			}
		});
	});
});