/** The footer credit reaches each report type, defaults to on, and switches off per request. */

import { describe, it, expect } from 'vitest';
import { buildKeyFactsReport, buildPlaybookReport, buildDocumentNotesReport } from './report-worker.js';
import { buildColumnVisualPdf, buildDocumentNotesPdf } from './pdf-writer.js';
import { CREDIT_TEXT, DISCLAIMER_SHORT } from './disclaimer.js';
import { fonts, pdfText, request as playbookRequest } from './playbook-report-test-helpers.js';

const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

describe('credit through each report', () => {
	const kf = (branding?: boolean) =>
		buildKeyFactsReport(
			{ fileName: 'p.pdf', title: 'p.pdf - Key Facts', pages: [{ page: 1, text: 'Pay $500 on March 14, 2023 within 30 days.' }], kinds: ['date', 'money'], pageSize: 'Letter', generatedAtDisplay: '2026-12-31 09:00', fileBytes: bytes('x'), branding },
			fonts()
		);

	it('Key Facts: on by default, off when asked', async () => {
		expect(await pdfText((await kf()).pdfBytes)).toContain(CREDIT_TEXT);
		expect(await pdfText((await kf(false)).pdfBytes)).not.toContain(CREDIT_TEXT);
	});

	it('Playbook Search: on by default, off when asked, disclaimer kept', async () => {
		const on = await pdfText((await buildPlaybookReport(playbookRequest(), fonts())).pdfBytes);
		const off = await pdfText((await buildPlaybookReport(playbookRequest({ branding: false }), fonts())).pdfBytes);
		expect(on).toContain(CREDIT_TEXT);
		expect(off).not.toContain(CREDIT_TEXT);
		expect(off).toContain(DISCLAIMER_SHORT);
	});

	it('Document Notes (excerpts table): on by default, off when asked', async () => {
		const section = { heading: 'Notes', columns: ['Excerpt', 'Note'], columnSamples: [['a'], ['b']], lines: [{ kind: 'data' as const, cells: ['a', 'b'] }] };
		const req = (branding?: boolean) => ({ mode: 'excerpts' as const, fileName: 'n.txt', title: 'n.txt - Notes', pageSize: 'Letter' as const, generatedAtDisplay: '2026-12-31 09:00', fileBytes: bytes('x'), section, branding });
		expect(await pdfText((await buildDocumentNotesReport(req(), fonts())).pdfBytes)).toContain(CREDIT_TEXT);
		expect(await pdfText((await buildDocumentNotesReport(req(false), fonts())).pdfBytes)).not.toContain(CREDIT_TEXT);
	});

	it('Document Notes (full text layout): on by default, off when asked, hash kept', async () => {
		const input = (branding?: boolean) => ({
			title: 'n.txt - Notes', fileName: 'n.txt', generatedAtDisplay: '2026-12-31 09:00', sha256Full: 'b'.repeat(64), settingsLines: ['s'], pageSize: 'Letter' as const,
			segments: [{ kind: 'text' as const, text: 'Some document text.' }, { kind: 'marker' as const, numbers: [1] }], notes: [{ number: 1, body: 'A note', meta: 'You' }], branding
		});
		expect(await pdfText((await buildDocumentNotesPdf(input(), fonts())).bytes)).toContain(CREDIT_TEXT);
		const off = await pdfText((await buildDocumentNotesPdf(input(false), fonts())).bytes);
		expect(off).not.toContain(CREDIT_TEXT);
		expect(off).toContain('SHA-256 ' + 'b'.repeat(64));
	});

	it('Column Visual layout: on by default, off when asked, disclaimer kept', async () => {
		const input = (branding?: boolean) => ({
			title: 'Cols', fileName: 'c.xlsx', generatedAtDisplay: '2026-12-31 09:00', sha256Full: 'c'.repeat(64), pageSize: 'Letter' as const, columns: [], disclaimer: { full: 'F', short: DISCLAIMER_SHORT }, branding
		});
		expect(await pdfText((await buildColumnVisualPdf(input(), fonts())).bytes)).toContain(CREDIT_TEXT);
		const off = await pdfText((await buildColumnVisualPdf(input(false), fonts())).bytes);
		expect(off).not.toContain(CREDIT_TEXT);
		expect(off).toContain(DISCLAIMER_SHORT);
	});
});
