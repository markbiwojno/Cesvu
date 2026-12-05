/**
 * End to end for the "Benford's Law Analysis" report: a real CSV goes through
 * the worker pipeline (re-parse -> analysis -> PDF), and the PDF is read back.
 * Same approach as report-worker.test.ts (buildBenfordReport called directly,
 * without postMessage).
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBenfordReport, type BenfordBuildRequest } from './report-worker.js';

const here = dirname(fileURLToPath(import.meta.url));
let fonts: { regular: ArrayBuffer; bold: ArrayBuffer };

const toAb = (b: Buffer): ArrayBuffer =>
	b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

beforeAll(() => {
	fonts = {
		regular: toAb(readFileSync(join(here, 'fonts/NotoSans-Regular.ttf'))),
		bold: toAb(readFileSync(join(here, 'fonts/NotoSans-Bold.ttf')))
	};
});

/** Log-uniform amounts across four decades: conforms to Benford. */
const conforming = (n: number) =>
	Array.from({ length: n }, (_, i) => Math.round(10 ** ((4 * (i + 0.5)) / n) * 100) / 100);

function csvBytes(columns: Record<string, (number | string)[]>): ArrayBuffer {
	const names = Object.keys(columns);
	const n = Math.max(...names.map((k) => columns[k].length));
	const lines = [names.join(',')];
	for (let i = 0; i < n; i++) lines.push(names.map((k) => columns[k][i] ?? '').join(','));
	return new TextEncoder().encode(lines.join('\n')).buffer as ArrayBuffer;
}

function request(
	columns: Record<string, (number | string)[]>,
	overrides: Partial<BenfordBuildRequest> = {}
): BenfordBuildRequest {
	return {
		fileName: 'ledger.csv',
		sourceType: 'csv',
		fileBytes: csvBytes(columns),
		title: "ledger.csv \u2014 Benford's Law Analysis",
		columns: Object.keys(columns),
		detail: 'summary-and-detail',
		pageSize: 'A4',
		generatedAtDisplay: '2024-01-01 12:00 UTC',
		...overrides
	};
}

async function pdfText(bytes: Uint8Array): Promise<string> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	let out = '';
	for (let p = 1; p <= doc.numPages; p++) {
		const page = await doc.getPage(p);
		out += (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ') + ' ';
	}
	return out;
}

describe('buildBenfordReport: end to end (CSV source)', () => {
	it('labels a conforming column "Very close fit" and tests it', async () => {
		const r = await buildBenfordReport(request({ Amount: conforming(600) }, { detail: 'summary' }), fonts);
		expect(r.columnsAnalyzed).toBe(1);
		expect(r.columnsTested).toBe(1);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain("Benford's Law Analysis");
		expect(text).toContain('Benford fit by column');
		expect(text).toContain('Fit at a glance');
		expect(text).toContain('Digit charts');
		expect(text).not.toContain('Digit comparison'); // summary mode: the chart replaces the digit table
		expect(text).toContain('Very close fit');
	});

	it('reports a too-small column as "Not enough values", with no fit label', async () => {
		const r = await buildBenfordReport(request({ Amount: conforming(30) }), fonts);
		expect(r.columnsTested).toBe(0);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain('Not enough values');
		expect(text).not.toMatch(/Very close fit|Close fit|Partial fit|Weak fit/);
		expect(text).toContain('Fit at a glance'); // the gauge still lists the column, with its reason
		expect(text).not.toContain('Digit charts'); // but there is no chart for an untested column
	});

	it('handles several columns at once, testing only those that can be tested', async () => {
		const r = await buildBenfordReport(
			request({ Big: conforming(600), Small: conforming(20).concat([]) }),
			fonts
		);
		expect(r.columnsAnalyzed).toBe(2);
		expect(r.columnsTested).toBe(1);
	});

	it('adds the rows-behind section only in summary-and-detail mode', async () => {
		const skewed = conforming(500).concat(Array.from({ length: 200 }, (_, i) => 9000 + i));
		const full = await buildBenfordReport(request({ Amount: skewed }), fonts);
		expect(await pdfText(full.pdfBytes)).toContain('Sample rows');
		const summary = await buildBenfordReport(request({ Amount: skewed }, { detail: 'summary' }), fonts);
		expect(await pdfText(summary.pdfBytes)).not.toContain('Sample rows');
	});

	it('states the method and the neutral caveat, and never uses risk language', async () => {
		const skewed = conforming(500).concat(Array.from({ length: 200 }, (_, i) => 9000 + i));
		const r = await buildBenfordReport(request({ Amount: skewed }), fonts);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain('not evidence of any particular explanation');
		expect(text).toContain('Nigrini');
		expect(text).not.toMatch(/\brisk\b|suspicious|fraud|anomal/i);
	});

	it('includes the full SHA-256 of the original bytes', async () => {
		const r = await buildBenfordReport(request({ Amount: conforming(200) }), fonts);
		expect(r.sha256Full).toHaveLength(64);
		expect(await pdfText(r.pdfBytes)).toContain(r.sha256Full);
	});

	it('wraps a very long filename in the title without losing the report', async () => {
		const name = 'Employment-Sample-Agreement-for-Home-Care-Workers.flat.csv';
		const r = await buildBenfordReport(
			request({ Amount: conforming(200) }, { fileName: name, title: `${name} \u2014 Benford's Law Analysis` }),
			fonts
		);
		expect(await pdfText(r.pdfBytes)).toContain('Benford fit by column');
	});
});

describe('buildBenfordReport: page count stays small on large inputs', () => {
	async function pageCount(bytes: Uint8Array): Promise<number> {
		const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
		return (await pdfjs.getDocument({ data: bytes.slice() }).promise).numPages;
	}

	it('a 50,000-row heavily skewed column with full detail is a short report (was 872 pages)', async () => {
		// Half the rows start with 9, many of them the same repeated amount.
		const n = 50_000;
		const amounts = Array.from({ length: n }, (_, i) =>
			i % 2 === 0 ? 9000 + (i % 5) * 100 : Math.round(10 ** (((i % 4000) / 4000) * 4) * 100) / 100
		);
		const r = await buildBenfordReport(request({ Amount: amounts }, { detail: 'summary-and-detail' }), fonts);
		const pages = await pageCount(r.pdfBytes);
		expect(pages).toBeLessThanOrEqual(6);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain('Sample rows');
		expect(text).toMatch(/first 25 of [\d,]+ rows starting with 9/);
		expect(text).toContain('Most repeated values behind over-represented digits');
	}, 60_000);

	it('summary-only mode is shorter still', async () => {
		const n = 50_000;
		const amounts = Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 9500 : 1 + (i % 700)));
		const full = await buildBenfordReport(request({ Amount: amounts }, { detail: 'summary-and-detail' }), fonts);
		const summary = await buildBenfordReport(request({ Amount: amounts }, { detail: 'summary' }), fonts);
		expect(await pageCount(summary.pdfBytes)).toBeLessThanOrEqual(await pageCount(full.pdfBytes));
		expect(await pageCount(summary.pdfBytes)).toBeLessThanOrEqual(3);
	}, 60_000);
});

describe('buildBenfordReport: text columns and Excel text cells', () => {
	const amounts = conforming(500);

	it('CSV: an opted-in text column is analysed from the first number in each value', async () => {
		const notes = amounts.map((a) => `Order ${a.toFixed(2)} shipped`);
		const r = await buildBenfordReport(
			request({ Notes: notes }, { textColumns: ['Notes'] }),
			fonts
		);
		expect(r.columnsTested).toBe(1);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain('first number in text');
		expect(text).toContain('Very close fit');
		expect(text).toContain('not expected to follow this pattern'); // the caution line
	});

	it('CSV: the same column without the opt-in is not read, and no caution line is printed', async () => {
		const notes = amounts.map((a) => `Order ${a.toFixed(2)} shipped`);
		const r = await buildBenfordReport(request({ Notes: notes }), fonts);
		expect(r.columnsTested).toBe(0);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain('Not enough values');
		expect(text).not.toContain('first number in text');
	});

	it('CSV: zip-code-style text is reported as not suited, never given a fit', async () => {
		const zips = Array.from({ length: 400 }, (_, i) => String(10000 + ((i * 7919) % 89999)));
		const r = await buildBenfordReport(request({ Zip: zips }, { textColumns: ['Zip'] }), fonts);
		expect(r.columnsTested).toBe(0);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain('Not suited to this test');
		expect(text).not.toMatch(/Very close fit|Close fit|Partial fit|Weak fit/);
	});

	it('Excel: amounts stored as TEXT cells are read (this used to give "Not enough values")', async () => {
		const XLSX = (await import('xlsx')).default;
		const ws: Record<string, unknown> = { '!ref': `A1:A${amounts.length + 1}`, A1: { t: 's', v: 'Amount' } };
		amounts.forEach((a, i) => {
			const shown = `$${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
			ws[`A${i + 2}`] = { t: 's', v: shown, w: shown };
		});
		const buf: Buffer = XLSX.write({ SheetNames: ['S'], Sheets: { S: ws } }, { type: 'buffer', bookType: 'xlsx' });
		const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
		const r = await buildBenfordReport(
			{ ...request({ Amount: [1] }), sourceType: 'excel', sheetName: 'S', fileName: 'ledger.xlsx', fileBytes: bytes },
			fonts
		);
		expect(r.columnsTested).toBe(1);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain('read from text');
		expect(text).toContain('Very close fit');
	});
});

describe('Benford charts: geometry of the drawn PDF', () => {
	const MARGIN = 36;

	async function items(bytes: Uint8Array) {
		const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
		const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
		const out: { str: string; left: number; right: number; y: number; page: number; pageW: number }[] = [];
		for (let p = 1; p <= doc.numPages; p++) {
			const page = await doc.getPage(p);
			const pageW = page.getViewport({ scale: 1 }).width;
			for (const it of (await page.getTextContent()).items) {
				if (!('str' in it) || (it.str as string).trim() === '') continue;
				const t = it as unknown as { str: string; transform: number[]; width: number };
				out.push({ str: t.str, left: t.transform[4], right: t.transform[4] + t.width, y: t.transform[5], page: p, pageW });
			}
		}
		return { items: out, pages: doc.numPages };
	}

	it('every label on every page stays inside the margins, even with a very long column name', async () => {
		const longName = 'Quarterly-Workforce-Compliance-Review-'.repeat(4) + 'Amount';
		const r = await buildBenfordReport(
			request({ [longName]: conforming(400), Short: conforming(400) }, { detail: 'summary-and-detail' }),
			fonts
		);
		const { items: all } = await items(r.pdfBytes);
		expect(all.length).toBeGreaterThan(0);
		for (const it of all) {
			expect(it.left, `"${it.str}" left`).toBeGreaterThanOrEqual(MARGIN - 1);
			expect(it.right, `"${it.str}" right`).toBeLessThanOrEqual(it.pageW - MARGIN + 1);
		}
	});

	it('draws all nine digit labels and nine bar values for a tested column', async () => {
		const r = await buildBenfordReport(request({ Amount: conforming(600) }, { detail: 'summary' }), fonts);
		const { items: all } = await items(r.pdfBytes);
		const pctLabels = all.filter((i) => /^\d+\.\d%$/.test(i.str));
		expect(pctLabels.length).toBe(9); // one observed value above each bar
		const digitLabels = all.filter((i) => /^[1-9]$/.test(i.str) && i.y < 400);
		expect(new Set(digitLabels.map((i) => i.str)).size).toBe(9);
	});

	it('the bars are in Benford order: the digit-1 label reads about 30%, the digit-9 label about 5%', async () => {
		const r = await buildBenfordReport(request({ Amount: conforming(2000) }, { detail: 'summary' }), fonts);
		const { items: all } = await items(r.pdfBytes);
		const vals = all
			.filter((i) => /^\d+\.\d%$/.test(i.str))
			.sort((a, b) => a.left - b.left)
			.map((i) => parseFloat(i.str));
		expect(vals).toHaveLength(9);
		expect(vals[0]).toBeGreaterThan(28);
		expect(vals[0]).toBeLessThan(32);
		expect(vals[8]).toBeLessThan(6);
		expect([...vals].sort((a, b) => b - a)).toEqual(vals); // monotonically falling
	});

	it('the gauge lists each column once, with its result', async () => {
		const r = await buildBenfordReport(request({ Good: conforming(500), Tiny: conforming(10) }), fonts);
		const text = (await items(r.pdfBytes)).items.map((i) => i.str).join(' ');
		expect(text).toContain('Good (numeric values)');
		expect(text).toContain('Tiny (numeric values)');
		expect(text).toContain('Not enough values');
		expect(text).toContain('0.006');
		expect(text).toContain('0.015');
	});

	it('twelve tested columns stay a short report (charts flow onto pages, no overflow)', async () => {
		const cols: Record<string, number[]> = {};
		for (let i = 0; i < 12; i++) cols[`Col${i + 1}`] = conforming(300);
		const r = await buildBenfordReport(request(cols, { detail: 'summary' }), fonts);
		const { pages, items: all } = await items(r.pdfBytes);
		expect(r.columnsTested).toBe(12);
		expect(pages).toBeLessThanOrEqual(8);
		expect(all.filter((i) => /^\d+\.\d%$/.test(i.str)).length).toBe(12 * 9);
	});
});
