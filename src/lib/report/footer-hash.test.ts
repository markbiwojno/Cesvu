/**
 * The footer carries the FULL 64-character SHA-256 of the original file on every page (on its own
 * line), not a 12-character prefix, so it can be compared with the file's real hash. Checked on the
 * Key Facts report, the table reports, the Document Notes reports and the Automated reports.
 */

import { describe, it, expect } from 'vitest';
import { buildKeyFactsReport, type KeyFactsBuildRequest } from './report-worker.js';
import { fonts, pdfText } from './playbook-report-test-helpers.js';

/** The hash the report is expected to print: SHA-256 of these bytes. */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const fileBytes = new TextEncoder().encode('file bytes for the footer hash test');

const request = (over: Partial<KeyFactsBuildRequest> = {}): KeyFactsBuildRequest => ({
	fileName: 'policy.pdf',
	title: 'policy.pdf \u2014 Key Facts Report',
	pages: [
		{ page: 1, text: 'This policy takes effect on March 14, 2023. Staff must reply within thirty (30) days.' },
		{ page: 2, text: 'The annual budget is $1,250,000 and rises 5% each year.' }
	],
	kinds: ['date', 'money', 'percent', 'duration'],
	pageSize: 'Letter',
	generatedAtDisplay: '2026-12-31 09:00',
	fileBytes: fileBytes.buffer.slice(fileBytes.byteOffset, fileBytes.byteOffset + fileBytes.byteLength) as ArrayBuffer,
	...over
});

describe('Key Facts footer hash', () => {
	it('prints the full SHA-256 of the file, not a prefix, in the footer', async () => {
		const r = await buildKeyFactsReport(request(), fonts());
		const expected = await sha256Hex(fileBytes);
		expect(expected).toHaveLength(64);
		expect(r.sha256Full).toBe(expected);
		const t = await pdfText(r.pdfBytes);
		// The footer form "SHA-256 <hash>" (no colon) is the footer; "SHA-256: <hash>" is the settings line.
		expect(t).toContain('SHA-256 ' + expected);
	});

	it('prints the hash on every page that has a footer', async () => {
		const many = Array.from({ length: 40 }, (_, i) => ({ page: i + 1, text: `On page ${i + 1} the fee is $${i + 100}.00 and the term is ${i + 1} days.` }));
		const r = await buildKeyFactsReport(request({ pages: many }), fonts());
		const expected = await sha256Hex(fileBytes);
		const t = await pdfText(r.pdfBytes);
		const footers = t.split('SHA-256 ' + expected).length - 1;
		const pageLabels = (t.match(/Page \d+ of \d+/g) ?? []).length;
		expect(pageLabels).toBeGreaterThan(1);
		expect(footers).toBeGreaterThanOrEqual(pageLabels);
	});

	it('keeps the timestamp and the credit in the footer', async () => {
		const t = await pdfText((await buildKeyFactsReport(request(), fonts())).pdfBytes);
		expect(t).toContain('Generated 2026-12-31 09:00');
		expect(t).toContain('Generated with Cesvu.com');
	});

	it('still prints the full hash with the credit switched off', async () => {
		const r = await buildKeyFactsReport(request({ branding: false }), fonts());
		const t = await pdfText(r.pdfBytes);
		expect(t).toContain('SHA-256 ' + (await sha256Hex(fileBytes)));
		expect(t).not.toContain('Generated with Cesvu.com');
	});

	it('does not cut the hash on A4 either', async () => {
		const r = await buildKeyFactsReport(request({ pageSize: 'A4' }), fonts());
		expect(await pdfText(r.pdfBytes)).toContain('SHA-256 ' + (await sha256Hex(fileBytes)));
	});

});
