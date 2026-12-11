/**
 * The footer credit is "Generated with Cesvu.com" with "Cesvu.com" underlined and clickable. The link
 * annotations are read back from the PDF: one per page when branding is on, none when it is off,
 * pointing at the plain address, and sitting exactly over the "Cesvu.com" text.
 */

import { describe, it, expect, vi } from 'vitest';
import { PDFDocument, PDFDict, PDFName, PDFString } from 'pdf-lib';
import { buildReportPdf, type ReportPdfInput } from './pdf-writer.js';
import { CREDIT_TEXT, CREDIT_LINK_TEXT, CREDIT_URL, DISCLAIMER_SHORT } from './disclaimer.js';
import { fonts, pdfText } from './playbook-report-test-helpers.js';

vi.setConfig({ testTimeout: 60_000 });

interface Link {
	page: number;
	url: string;
	rect: number[];
}

async function links(bytes: Uint8Array): Promise<Link[]> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	const out: Link[] = [];
	for (let p = 1; p <= doc.numPages; p++) {
		for (const a of await (await doc.getPage(p)).getAnnotations()) {
			if (a.subtype === 'Link') out.push({ page: p, url: a.url ?? '', rect: a.rect as number[] });
		}
	}
	return out;
}

/** Where the text "Cesvu.com" is drawn on a page (PDF coordinates). */
async function linkTextBox(bytes: Uint8Array, pageNo: number): Promise<{ left: number; right: number }> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	const items = (await (await doc.getPage(pageNo)).getTextContent()).items as Array<{ str: string; transform: number[]; width: number }>;
	const it = items.find((i) => i.str.includes(CREDIT_LINK_TEXT))!;
	expect(it).toBeDefined();
	return { left: it.transform[4], right: it.transform[4] + it.width };
}

const table = { heading: 'T', columns: ['A'], columnSamples: [['x']], lines: Array.from({ length: 160 }, (_, i) => ({ kind: 'data' as const, cells: ['row ' + i] })) };
const base = (over: Partial<ReportPdfInput> = {}): ReportPdfInput => ({
	title: 'Link',
	fileName: 'l.pdf',
	generatedAtDisplay: '2026-12-31 09:00',
	sha256Full: 'a'.repeat(64),
	settingsLines: ['s'],
	kpiLines: ['k'],
	warnings: [],
	pageSize: 'Letter',
	sections: [table],
	disclaimer: { full: 'Full.', short: DISCLAIMER_SHORT },
	...over
});

/** The URI exactly as stored in the file, read through pdf-lib (pdfjs adds a trailing slash when it reads it back). */
async function storedUri(bytes: Uint8Array): Promise<string[]> {
	const doc = await PDFDocument.load(bytes);
	const out: string[] = [];
	for (const page of doc.getPages()) {
		const annots = page.node.Annots();
		for (let i = 0; annots && i < annots.size(); i++) {
			const a = annots.lookup(i, PDFDict);
			const action = a.lookup(PDFName.of('A'), PDFDict);
			const uri = action.lookup(PDFName.of('URI'), PDFString);
			out.push(uri.decodeText());
		}
	}
	return out;
}

describe('footer credit link', () => {
	it('stores the plain address in the file, with no tracking or extra path', async () => {
		const { bytes } = await buildReportPdf(base({ sections: [{ ...table, lines: table.lines.slice(0, 3) }] }), fonts());
		expect(await storedUri(bytes)).toEqual([CREDIT_URL]);
	});

	it('reads "Generated with Cesvu.com", with Cesvu.com as the end of it', () => {
		expect(CREDIT_TEXT).toBe('Generated with Cesvu.com');
		expect(CREDIT_TEXT.endsWith(CREDIT_LINK_TEXT)).toBe(true);
		expect(CREDIT_URL).toBe('https://cesvu.com');
	});

	it('puts one link to the plain address on every page, and the credit text reads correctly', async () => {
		const { bytes } = await buildReportPdf(base(), fonts());
		const l = await links(bytes);
		const pages = Number(/Page 1 of (\d+)/.exec(await pdfText(bytes))![1]);
		expect(pages).toBeGreaterThan(1);
		expect(l).toHaveLength(pages);
		expect(l.map((x) => x.page)).toEqual(Array.from({ length: pages }, (_, i) => i + 1));
		for (const x of l) expect(x.url).toBe(CREDIT_URL + '/');
		expect(await pdfText(bytes)).toContain(CREDIT_TEXT);
	});

	it('puts no link and no credit in the PDF when branding is off', async () => {
		const { bytes } = await buildReportPdf(base({ branding: false }), fonts());
		expect(await links(bytes)).toHaveLength(0);
		expect(await pdfText(bytes)).not.toContain('Cesvu');
	});

	it('places the clickable area over the Cesvu.com text only, not the words before it', async () => {
		const { bytes } = await buildReportPdf(base(), fonts());
		const [first] = await links(bytes);
		const box = await linkTextBox(bytes, 1);
		expect(first.rect[0]).toBeGreaterThanOrEqual(box.left - 1);
		expect(first.rect[2]).toBeLessThanOrEqual(box.right + 1);
		expect(first.rect[2] - first.rect[0]).toBeGreaterThan(20);
	});

	it('keeps the link inside the page margin on A4 with a long file name and a long disclaimer', async () => {
		const long = 'For reference only. ' + 'Not audited and may contain errors or omissions. '.repeat(12);
		const { bytes } = await buildReportPdf(base({ pageSize: 'A4', fileName: 'long-name-'.repeat(12) + '.pdf', disclaimer: { full: long, short: long } }), fonts());
		const [first] = await links(bytes);
		expect(first.rect[2]).toBeLessThanOrEqual(595.28 - 36 + 0.5);
		expect(first.url).toBe(CREDIT_URL + '/');
	});
});
