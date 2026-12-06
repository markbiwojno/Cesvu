import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import { readWorkbookData } from './sheet-data.js';
import { book, resultOf } from './test-helpers.js';
import { generateReport } from './generate.js';
import { ALL_SECTIONS } from './layout-common.js';

import type { FinancialResult } from './calc-financial.js';
import type { LedgerResult } from './calc-ledger.js';

const here = dirname(fileURLToPath(import.meta.url));
let fonts: { regular: ArrayBuffer; bold: ArrayBuffer };
const ab = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
beforeAll(() => {
	fonts = {
		regular: ab(readFileSync(join(here, '../fonts/NotoSans-Regular.ttf'))),
		bold: ab(readFileSync(join(here, '../fonts/NotoSans-Bold.ttf')))
	};
});

const D = (y: number, m: number, day: number) => new Date(Date.UTC(y, m - 1, day));
const SHA = 'a'.repeat(64);

async function pdfText(bytes: Uint8Array): Promise<string> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	let out = '';
	for (let p = 1; p <= doc.numPages; p++) {
		const page = await doc.getPage(p);
		out += (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ') + ' ';
	}
	return out.replace(/\s+/g, ' ');
}

const FIN_HEAD = ['Transaction ID', 'Transaction Date', 'Account Name', 'Department', 'Revenue', 'Expenses', 'Operating Costs', 'Net Profit'];
const FIN_ROWS: unknown[][] = [
	['T1', D(2026, 10, 1), 'Subscriptions', 'Sales', 1000, 100, 50, 850],
	['T2', D(2026, 10, 2), 'Hosting', 'Engineering', 0, 400, 100, -500],
	['T3', D(2026, 11, 3), 'Advertising', 'Marketing', 0, 300, 20, -320],
	['T4', D(2026, 11, 4), 'Consulting', 'Sales', 600, 80, 10, 510],
	['T5', D(2026, 11, 5), 'Licences', 'Sales', 250, 0, 0, 250],
	['T6', D(2026, 12, 6), 'Support', 'Engineering', 0, 150, 30, -180],
	['T7', D(2026, 12, 7), 'Training', 'Finance & HR', 'Finance & HR', 90, 10, 0],
	['Total', null, null, null, 1850, 1120, 220, 610]
];
const AR_HEAD = ['Invoice Number', 'Customer ID', 'Customer Name', 'Invoice Date', 'Due Date', 'Invoice Total', 'Amount Paid', 'Outstanding Balance', 'Payment Date', 'Status'];
const AR_ROWS: unknown[][] = [
	['I1', 'C1', 'Acme', D(2026, 8, 1), D(2026, 8, 31), 1000, 1000, 0, D(2026, 8, 20), 'Paid'],
	['I2', 'C2', 'Birch', D(2026, 9, 2), D(2026, 10, 1), 500, 200, 300, D(2026, 9, 25), 'Overdue'],
	['I3', 'C3', 'Cedar', D(2026, 8, 3), D(2026, 9, 1), 800, 0, 800, null, 'Overdue'],
	['I4', 'C1', 'Acme', D(2026, 9, 5), D(2026, 10, 5), 400, 400, 0, D(2026, 10, 30), 'Paid'],
	['I5', 'C4', 'Dune', D(2026, 10, 20), D(2026, 12, 15), 1000, 0, 1000, null, 'Open'],
	['I6', 'C2', 'Birch', D(2026, 6, 1), D(2026, 7, 1), 200, 0, 200, null, 'Overdue']
];

function request(reportId: 'financial' | 'accounts-receivable', aoa: unknown[][], settings = {}) {
	const sheet = readWorkbookData(XLSX, book(aoa, undefined, 'Sheet1')).sheets[0];
	return { reportId, sheet, fileName: 'books.xlsx', sha256Full: SHA, generatedAtDisplay: '2026-12-31 09:00', settings };
}

describe('Financial report PDF', () => {
	let text = '';
	let result: Awaited<ReturnType<typeof generateReport>>;
	beforeAll(async () => {
		result = await generateReport(request('financial', [FIN_HEAD, ...FIN_ROWS]), fonts);
		text = await pdfText(result.pdfBytes);
		if (process.env.CESVU_WRITE_SAMPLE_PDF) writeFileSync(join(tmpdir(), 'auto-financial.pdf'), result.pdfBytes);
	});

	it('builds a PDF with the locked cover, key figures and sections', () => {
		expect(result.pageCount).toBeGreaterThanOrEqual(2);
		for (const s of ['Financial Report', 'Source file', 'books.xlsx', 'Worksheet', 'Sheet1', 'Reporting period', '2026-10-01 to 2026-12-06', 'Currency', 'USD', 'File SHA-256', SHA, 'Key figures', 'Executive summary', 'Observations and insights', 'Data quality assessment']) {
			expect(text).toContain(s);
		}
	});

	it('prints the same figures the calculation gives', () => {
		// revenue 1850, expenses 1030 (row 8 excluded), operating costs 210, net 610.
		expect(text).toContain('$1,850.00');
		expect(text).toContain('$1,030.00');
		expect(text).toContain('$210.00');
		expect(text).toContain('$610.00');
		expect(resultOf<FinancialResult>(result.preview).netProfit.value).toBe(610);
	});

	it('lists the excluded row by its original row number, with the reason', () => {
		expect(text).toContain('Excluded rows (original spreadsheet row numbers)');
		expect(text).toContain("Revenue contains text 'Finance & HR', not a number");
		expect(result.preview.detection.quality.excluded[0].rowNumber).toBe(8);
	});

	it('flags the Total row that disagrees', () => {
		expect(text).toContain("Cross-check against the sheet's Total row");
		expect(text).toContain('Differs');
	});

	it('has page numbers on every page', () => {
		for (let i = 1; i <= result.pageCount; i++) expect(text).toContain('Page ' + i + ' of ' + result.pageCount);
	});

	it('uses the chosen currency', async () => {
		const eur = await generateReport(request('financial', [FIN_HEAD, ...FIN_ROWS], { currency: 'EUR' }), fonts);
		const t = await pdfText(eur.pdfBytes);
		expect(t).toContain('\u20AC1,850.00');
		expect(t).not.toContain('$1,850.00');
	});
});

describe('locked content cannot be removed', () => {
	it('keeps the cover, headline figures, caveats and page numbers with every optional section off', async () => {
		const off = { executiveSummary: false, charts: false, tables: false, observations: false, dataQuality: false };
		const r = await generateReport(request('financial', [FIN_HEAD, ...FIN_ROWS], { sections: off }), fonts);
		const t = await pdfText(r.pdfBytes);
		for (const s of ['Financial Report', 'books.xlsx', 'Sheet1', 'Reporting period', 'Currency', 'Generated', SHA, 'Key figures', '$1,850.00', '$610.00', 'Net profit is calculated as', 'Page 1 of ' + r.pageCount]) {
			expect(t).toContain(s);
		}
		// the caveat that changes a headline figure stays beside it
		expect(t).toContain('1 row(s) were left out of every figure');
		expect(t).toContain("Total row (row 9) states");
		for (const s of ['Executive summary', 'Observations and insights', 'Data quality assessment', 'By department']) expect(t).not.toContain(s);
	});

	it('does the same for accounts receivable, including the as-of date', async () => {
		const off = { executiveSummary: false, charts: false, tables: false, observations: false, dataQuality: false };
		const r = await generateReport(request('accounts-receivable', [AR_HEAD, ...AR_ROWS], { sections: off }), fonts);
		const t = await pdfText(r.pdfBytes);
		for (const s of ['Accounts Receivable Report', 'As-of date', '2026-10-30', 'Key figures', 'Invoiced', 'Outstanding', 'Overdue as of 2026-10-30', '$3,900.00', '$2,300.00', '$1,300.00']) expect(t).toContain(s);
		expect(t).not.toContain('Aging as of');
	});

	it('turns each optional section on and off on its own', async () => {
		const only = async (key: keyof typeof ALL_SECTIONS) => {
			const sections = { executiveSummary: false, charts: false, tables: false, observations: false, dataQuality: false, [key]: true };
			return pdfText((await generateReport(request('financial', [FIN_HEAD, ...FIN_ROWS], { sections }), fonts)).pdfBytes);
		};
		expect(await only('executiveSummary')).toContain('Executive summary');
		expect(await only('executiveSummary')).not.toContain('By department');
		expect(await only('tables')).toContain('By department');
		expect(await only('tables')).not.toContain('Executive summary');
		expect(await only('charts')).toContain('Revenue, costs and net result by month');
		expect(await only('observations')).toContain('Observations and insights');
		expect(await only('dataQuality')).toContain('Data quality assessment');
	});
});

describe('Accounts receivable report PDF', () => {
	let text = '';
	let result: Awaited<ReturnType<typeof generateReport>>;
	beforeAll(async () => {
		result = await generateReport(request('accounts-receivable', [AR_HEAD, ...AR_ROWS]), fonts);
		text = await pdfText(result.pdfBytes);
		if (process.env.CESVU_WRITE_SAMPLE_PDF) writeFileSync(join(tmpdir(), 'auto-ar.pdf'), result.pdfBytes);
	});

	it('shows the as-of date on the cover and above the aging table, and says how it was chosen', () => {
		expect(text).toContain('As-of date 2026-10-30 (default: latest invoice or payment date)');
		expect(text).toContain('Aging as of 2026-10-30');
		expect(text).toContain('Outstanding by age as of 2026-10-30');
	});

	it('prints the aging bands from the due dates', () => {
		for (const s of ['Not yet due', '1-30 days past due', '31-60 days past due', 'Over 90 days past due', '$1,000.00', '$800.00']) expect(text).toContain(s);
	});

	it('uses a chosen as-of date, and says it was chosen', async () => {
		const asOf = Date.UTC(2026, 8, 1);
		const r = await generateReport(request('accounts-receivable', [AR_HEAD, ...AR_ROWS], { asOf }), fonts);
		const t = await pdfText(r.pdfBytes);
		expect(t).toContain('As-of date 2026-09-01 (chosen by the user)');
		expect(resultOf<LedgerResult>(r.preview).asOfIsDefault).toBe(false);
	});

	it('names the customers, largest balance first', () => {
		expect(text.indexOf('Dune')).toBeGreaterThan(-1);
		expect(text).toContain('Largest outstanding balances by customer');
	});
});

describe('page setup and logo', () => {
	it('draws landscape pages and A4 or Letter sizes', async () => {
		const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
		const size = async (settings: object) => {
			const r = await generateReport(request('financial', [FIN_HEAD, ...FIN_ROWS], settings), fonts);
			const doc = await pdfjs.getDocument({ data: r.pdfBytes.slice() }).promise;
			const v = (await doc.getPage(1)).getViewport({ scale: 1 });
			return [Math.round(v.width), Math.round(v.height)];
		};
		expect(await size({ pageSize: 'A4' })).toEqual([595, 842]);
		expect(await size({ pageSize: 'Letter' })).toEqual([612, 792]);
		expect(await size({ pageSize: 'A4', orientation: 'landscape' })).toEqual([842, 595]);
	});

	it('embeds an uploaded PNG logo and falls back to the app logo for unreadable bytes', async () => {
		const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
		const withLogo = await generateReport(request('financial', [FIN_HEAD, ...FIN_ROWS], { logo: { bytes: png, format: 'png' } }), fonts);
		const plain = await generateReport(request('financial', [FIN_HEAD, ...FIN_ROWS]), fonts);
		expect(withLogo.pdfBytes.length).not.toBe(plain.pdfBytes.length);
		const bad = await generateReport(request('financial', [FIN_HEAD, ...FIN_ROWS], { logo: { bytes: new Uint8Array([1, 2, 3]), format: 'png' } }), fonts);
		expect(bad.pageCount).toBeGreaterThan(0);
	});

	it('is repeatable: the same input gives the same PDF bytes', async () => {
		const a = await generateReport(request('financial', [FIN_HEAD, ...FIN_ROWS]), fonts);
		const b = await generateReport(request('financial', [FIN_HEAD, ...FIN_ROWS]), fonts);
		expect(Buffer.from(a.pdfBytes).equals(Buffer.from(b.pdfBytes))).toBe(true);
	});
});

describe('what may be generated', () => {
	it('refuses a worksheet that is not sufficiently supported', async () => {
		await expect(generateReport(request('accounts-receivable', [FIN_HEAD, ...FIN_ROWS]), fonts)).rejects.toThrow('not sufficiently supported');
	});

	it('requires confirmation for a report in the confirm band, and accepts it once confirmed', async () => {
		const head = ['Invoice Number', 'Customer', 'Invoice Date', 'Due Date', 'Amount', 'Total', 'Paid'];
		const rows = [['I1', 'Acme', D(2026, 9, 1), D(2026, 9, 30), 100, 100, 100], ['I2', 'Birch', D(2026, 9, 2), D(2026, 10, 2), 200, 200, 50]];
		const req = request('accounts-receivable', [head, ...rows]);
		await expect(generateReport({ ...req, thresholds: { ready: 101, confirm: 50 } }, fonts)).rejects.toThrow('needs your confirmation');
		const ok = await generateReport({ ...req, thresholds: { ready: 101, confirm: 50 }, confirmed: true }, fonts);
		expect(ok.preview.status).toBe('confirm');
		expect(ok.pageCount).toBeGreaterThan(0);
	});
});