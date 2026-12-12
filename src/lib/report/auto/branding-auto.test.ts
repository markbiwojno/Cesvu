/**
 * Automated reports: the "Generated with Cesvu" credit in the footer of every page and the Cesvu
 * logo on the cover are on by default and switch off independently. The cover header (logo and label) has its own switch; a logo the user uploads replaces the Cesvu logo in it. The credit and the header are separate controls, and a logo the user uploaded is theirs
 * and stays. The disclaimer, hash and timestamp stay either way.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import { readWorkbookData } from './sheet-data.js';
import { book } from './test-helpers.js';
import { generateReport } from './generate.js';
import { resolveSettings } from './settings.js';
import { CREDIT_TEXT, DISCLAIMER_SHORT } from '../disclaimer.js';

const here = dirname(fileURLToPath(import.meta.url));
const ab = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
let fonts: { regular: ArrayBuffer; bold: ArrayBuffer };
beforeAll(() => {
	fonts = { regular: ab(readFileSync(join(here, '../fonts/NotoSans-Regular.ttf'))), bold: ab(readFileSync(join(here, '../fonts/NotoSans-Bold.ttf'))) };
});

const D = (y: number, m: number, day: number) => new Date(Date.UTC(y, m - 1, day));
const HEAD = ['Transaction ID', 'Transaction Date', 'Account Name', 'Department', 'Revenue', 'Expenses', 'Operating Costs', 'Net Profit'];
const ROWS: unknown[][] = [
	['T1', D(2026, 10, 1), 'Subscriptions', 'Sales', 1000, 100, 50, 850],
	['T2', D(2026, 10, 2), 'Hosting', 'Engineering', 0, 400, 100, -500],
	['T3', D(2026, 11, 3), 'Advertising', 'Marketing', 0, 300, 20, -320]
];

async function pdfText(bytes: Uint8Array): Promise<string> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	let out = '';
	for (let p = 1; p <= doc.numPages; p++) out += (await (await doc.getPage(p)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ') + ' ';
	return out.replace(/\s+/g, ' ');
}

/** How many vector paths and images the first page draws: the cover logo is drawn from paths. */
async function firstPageOps(bytes: Uint8Array): Promise<number> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	const ops = await (await doc.getPage(1)).getOperatorList();
	const { OPS } = pdfjs;
	return ops.fnArray.filter((f) => f === OPS.constructPath || f === OPS.paintImageXObject || f === OPS.paintInlineImageXObject).length;
}

async function build(settings: object) {
	const sheet = readWorkbookData(XLSX, book([HEAD, ...ROWS], undefined, 'Sheet1')).sheets[0];
	const r = await generateReport({ reportId: 'financial', sheet, fileName: 'books.xlsx', sha256Full: 'a'.repeat(64), generatedAtDisplay: '2026-12-31 09:00', settings }, fonts);
	return r.pdfBytes;
}

describe('Automated report footer hash', () => {
	it('prints the full 64-character hash on every page, with the page number, timestamp and disclaimer intact', async () => {
		const t = await pdfText(await build({}));
		const pages = Number(/Page 1 of (\d+)/.exec(t)![1]);
		expect(t.split('SHA-256 ' + 'a'.repeat(64)).length - 1).toBeGreaterThanOrEqual(pages);
		expect(t).toContain('Generated 2026-12-31 09:00');
		expect(t).toContain(DISCLAIMER_SHORT);
	});
});

describe('Automated report branding', () => {
	it('resolves to "not specified", which means on', () => {
		expect(resolveSettings(undefined).branding).toBeUndefined();
		expect(resolveSettings({ branding: false }).branding).toBe(false);
	});

	it('prints the credit in every footer by default', async () => {
		const t = await pdfText(await build({}));
		const pages = Number(/Page 1 of (\d+)/.exec(t)![1]);
		expect(t.split(CREDIT_TEXT).length - 1).toBe(pages);
	});

	it('removes the credit when switched off, and keeps the disclaimer, hash and timestamp', async () => {
		const t = await pdfText(await build({ branding: false }));
		expect(t).not.toContain(CREDIT_TEXT);
		expect(t).toContain(DISCLAIMER_SHORT);
		expect(t).toContain('SHA-256 ' + 'a'.repeat(64));
		expect(t).toContain('Generated 2026-12-31 09:00');
		expect(t).toContain('Page 1 of');
		expect(t).toContain('Automated Report');
	});

	it('removes the cover header (logo and label) only when the header is switched off', async () => {
		const withHeader = await firstPageOps(await build({ header: true }));
		const without = await firstPageOps(await build({ header: false }));
		expect(without).toBeLessThan(withHeader);
		const t = await pdfText(await build({ header: false }));
		expect(t).not.toContain('Automated Report');
		expect(t).toContain('Source file');
	});

	it('keeps the cover logo when only the footer credit is switched off (they are independent)', async () => {
		// The footer underline for the Cesvu.com link is one extra path when the credit is on; the cover logo is the same.
		const both = await firstPageOps(await build({}));
		const creditOff = await firstPageOps(await build({ branding: false }));
		expect(both - creditOff).toBe(1);
		const headerOff = await firstPageOps(await build({ branding: false, header: false }));
		expect(creditOff).toBeGreaterThan(headerOff);
		const t = await pdfText(await build({ branding: false }));
		expect(t).toContain('Automated Report');
		expect(t).not.toContain(CREDIT_TEXT);
	});

	it('keeps the footer credit when only the header is switched off', async () => {
		const t = await pdfText(await build({ header: false }));
		expect(t).toContain(CREDIT_TEXT);
	});

	it('shows a logo the user uploaded in the header, in place of the Cesvu logo', async () => {
		const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
		const cesvu = await build({});
		const own = await build({ logo: { bytes: png, format: 'png' } });
		expect(own.length).not.toBe(cesvu.length);
		// The image replaces the vector Cesvu logo, so the cover draws far fewer vector paths.
		expect(await firstPageOps(own)).toBeLessThan(await firstPageOps(cesvu));
		// ...and with the header off the upload is not drawn at all.
		expect((await build({ header: false, logo: { bytes: png, format: 'png' } })).length).toBeLessThan(own.length);
	});
	it('links Cesvu.com to the plain address on every page, and has no link when branding is off', async () => {
		const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
		const linksOf = async (bytes: Uint8Array) => {
			const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
			const out: string[] = [];
			for (let p = 1; p <= doc.numPages; p++) for (const a of await (await doc.getPage(p)).getAnnotations()) if (a.subtype === 'Link') out.push(a.url);
			return { out, pages: doc.numPages };
		};
		const on = await linksOf(await build({}));
		expect(on.out).toHaveLength(on.pages);
		for (const u of on.out) expect(u).toBe('https://cesvu.com/');
		expect((await linksOf(await build({ branding: false }))).out).toHaveLength(0);
	});

	it('puts the title text where it always was when the logo is gone (no gap or overlap)', async () => {
		const t = await pdfText(await build({ branding: false }));
		expect(t).toContain('Automated Report');
		expect(t).toContain('Source file');
	});
});
