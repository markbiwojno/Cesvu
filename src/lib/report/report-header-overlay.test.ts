/**
 * The PDF-overlay Document Notes report (notes marked on the user's own PDF pages): the header and the
 * footer credit go on the inserted notes pages ONLY. The user's own pages are never touched by either,
 * and a PDF that cannot be opened falls back to the text layout, which carries both as well.
 */

import { describe, it, expect, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildPdfNotesOverlay } from './pdf-writer.js';
import { buildDocumentNotesReport } from './report-worker.js';
import { CREDIT_TEXT } from './disclaimer.js';
import { fonts, pdfText } from './playbook-report-test-helpers.js';
import { ops, PNG } from './report-header-test-helpers.js';

vi.setConfig({ testTimeout: 60_000 });

type Header = { show: boolean; logo?: { bytes: Uint8Array; format: 'png' | 'jpg' } };

async function sourcePdf(pages = 3): Promise<Uint8Array> {
	const src = await PDFDocument.create();
	for (let i = 0; i < pages; i++) src.addPage([612, 792]).drawText('Original page ' + (i + 1), { x: 72, y: 700, size: 14 });
	return src.save();
}

const overlay = async (over: { header?: Header; branding?: boolean } = {}, pages = 3) =>
	buildPdfNotesOverlay(
		{
			title: 'contract.pdf \u2014 Document Notes Report', fileName: 'contract.pdf', generatedAtDisplay: '2026-12-31 09:00', sha256Full: 'e'.repeat(64),
			settingsLines: ['Notes: 1'], pageSize: 'Letter', sourceBytes: await sourcePdf(pages), placements: [], notes: [{ number: 1, body: 'A note', meta: 'You' }], ...over
		},
		fonts()
	);

describe('overlay report header and credit', () => {
	it('draws the Cesvu logo and the report name on the first notes page, not on the user pages', async () => {
		const { bytes, frontPageCount } = await overlay({ header: { show: true } });
		const front = await ops(bytes, 1);
		const off = await ops((await overlay({ header: { show: false } })).bytes, 1);
		expect(front.text).toContain('Document Notes Report');
		expect(front.paths).toBeGreaterThan(off.paths);
		const first = frontPageCount + 1;
		const withHdr = await ops(bytes, first);
		const without = await ops((await overlay({ header: { show: false } })).bytes, first);
		expect(withHdr).toEqual(without);
		expect(withHdr.text).toContain('Original page 1');
	});

	it('uses the user logo instead of the Cesvu logo on the notes page', async () => {
		const cesvu = await ops((await overlay({ header: { show: true } })).bytes, 1);
		const own = await ops((await overlay({ header: { show: true, logo: { bytes: PNG, format: 'png' } } })).bytes, 1);
		expect(own.images).toBe(cesvu.images + 1);
		expect(own.paths).toBeLessThan(cesvu.paths);
	});

	it('puts the credit on the notes pages only, and a link on each of them', async () => {
		const { bytes, frontPageCount, originalPageCount } = await overlay({});
		const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
		const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
		expect(doc.numPages).toBe(frontPageCount + originalPageCount);
		for (let p = 1; p <= doc.numPages; p++) {
			const links = (await (await doc.getPage(p)).getAnnotations()).filter((a) => a.subtype === 'Link');
			expect(links.length, 'page ' + p).toBe(p <= frontPageCount ? 1 : 0);
			const text = (await (await doc.getPage(p)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
			expect(text.includes(CREDIT_TEXT), 'page ' + p).toBe(p <= frontPageCount);
		}
	});

	it('draws neither when both are off, so the output is as it was before', async () => {
		const { bytes } = await overlay({ header: { show: false }, branding: false });
		expect(await pdfText(bytes)).not.toContain('Cesvu');
		const plain = await overlay({ header: undefined, branding: false });
		// Not compared by byte length: the PDF carries a creation time, so two builds can differ by a byte.
		expect(plain.frontPageCount).toBe((await overlay({ header: { show: false }, branding: false })).frontPageCount);
		expect(await pdfText(plain.bytes)).toBe(await pdfText(bytes));
		expect(await ops(plain.bytes, 1)).toEqual(await ops(bytes, 1));
	});

	it('the two switches are independent', async () => {
		const creditOnly = await pdfText((await overlay({ header: { show: false }, branding: true })).bytes);
		expect(creditOnly).toContain(CREDIT_TEXT);
		const headerOnly = await ops((await overlay({ header: { show: true }, branding: false })).bytes, 1);
		expect(headerOnly.text).toContain('Document Notes Report');
		expect(headerOnly.text).not.toContain('Cesvu');
	});
});

describe('overlay report through the worker', () => {
	const request = (over: Record<string, unknown>) => ({
		mode: 'pdf-overlay' as const, fileName: 'contract.pdf', title: 'contract.pdf \u2014 Document Notes Report', pageSize: 'Letter' as const,
		generatedAtDisplay: '2026-12-31 09:00', fileBytes: new ArrayBuffer(0), placements: [], noteList: [{ number: 1, body: 'A note', meta: 'You' }],
		segments: [{ kind: 'text' as const, text: 'Some text.' }], ...over
	});

	it('passes the header and the credit through to the overlay', async () => {
		const bytes = await sourcePdf(2);
		const fileBytes = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
		const on = await buildDocumentNotesReport(request({ fileBytes, header: { show: true }, branding: true }), fonts());
		expect((await ops(on.pdfBytes, 1)).text).toContain('Document Notes Report');
		expect(await pdfText(on.pdfBytes)).toContain(CREDIT_TEXT);
		const off = await buildDocumentNotesReport(request({ fileBytes, header: { show: false }, branding: false }), fonts());
		expect(await pdfText(off.pdfBytes)).not.toContain('Cesvu');
	});

	it('the fallback for a PDF that cannot be opened also carries the header and the credit', async () => {
		const r = await buildDocumentNotesReport(request({ fileBytes: new TextEncoder().encode('not a pdf').buffer, header: { show: true }, branding: true }), fonts());
		expect(r.fallback).toBe('reflow');
		expect(await pdfText(r.pdfBytes)).toContain(CREDIT_TEXT);
		const withHdr = await ops(r.pdfBytes, 1);
		const noHdr = await ops((await buildDocumentNotesReport(request({ fileBytes: new TextEncoder().encode('not a pdf').buffer, header: { show: false }, branding: true }), fonts())).pdfBytes, 1);
		expect(withHdr.paths).toBeGreaterThan(noHdr.paths);
	});
});
