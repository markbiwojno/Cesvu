/**
 * Key Facts report: the PDF built from sample text, read back. Checks the facts, their pages, the
 * "as written" rule, the date note, the pattern-matching caution, the disclaimer and the limits.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildKeyFactsReport, type KeyFactsBuildRequest } from './report-worker.js';
import { DISCLAIMER_SHORT } from './disclaimer.js';
import { MAX_FACTS_PER_KIND, type PageInput } from './key-facts.js';
import { fonts, pdfText } from './playbook-report-test-helpers.js';

const request = (over: Partial<KeyFactsBuildRequest> = {}): KeyFactsBuildRequest => ({
	fileName: 'policy.pdf',
	title: 'policy.pdf \u2014 Key Facts Report',
	pages: [
		{ page: 1, text: 'This policy takes effect on March 14, 2023. Staff must reply within thirty (30) days.' },
		{ page: 2, text: 'The annual budget is $1,250,000 and rises 5% each year. Review dated 03/04/2026.' }
	],
	kinds: ['date', 'money', 'percent', 'duration'],
	pageSize: 'Letter',
	generatedAtDisplay: '2026-12-31 09:00',
	fileBytes: new TextEncoder().encode('file bytes').buffer as ArrayBuffer,
	...over
});

describe('Key Facts PDF', () => {
	it('lists each kind with its count, the text as written and the page', async () => {
		const r = await buildKeyFactsReport(request(), fonts());
		const t = await pdfText(r.pdfBytes);
		expect(t).toContain('Key Facts Report');
		expect(t).toContain('Dates (2)');
		expect(t).toContain('Money amounts (1)');
		expect(t).toContain('Percentages (1)');
		expect(t).toContain('Durations and deadlines (1)');
		expect(t).toContain('March 14, 2023');
		expect(t).toContain('$1,250,000');
		expect(t).toContain('thirty (30) days');
		expect(t).toContain('Page 1');
		expect(t).toContain('Page 2');
		expect(r.factCount).toBe(5);
	});

	it('shows the sentence around each fact, not a label', async () => {
		const t = await pdfText((await buildKeyFactsReport(request(), fonts())).pdfBytes);
		expect(t).toContain('This policy takes effect on March 14, 2023.');
		expect(t).not.toMatch(/effective date|payment date/i);
	});

	it('notes a date that can be read two ways, and says so in the warnings', async () => {
		const t = await pdfText((await buildKeyFactsReport(request(), fonts())).pdfBytes);
		expect(t).toContain('03/04/2026');
		expect(t).toContain('could be day/month or month/day');
		expect(t).toContain('1 date written as numbers');
	});

	it('says the facts were found by pattern matching and must be checked, and carries the disclaimer', async () => {
		const t = await pdfText((await buildKeyFactsReport(request(), fonts())).pdfBytes);
		expect(t).toContain('Found by pattern matching and shown as written. Check each item against the page');
		expect(t).toContain(DISCLAIMER_SHORT);
	});

	it('draws only the kinds asked for', async () => {
		const r = await buildKeyFactsReport(request({ kinds: ['money'] }), fonts());
		const t = await pdfText(r.pdfBytes);
		expect(t).toContain('Money amounts (1)');
		expect(t).not.toContain('Dates (');
		expect(t).not.toContain('Percentages (');
		expect(r.factCount).toBe(1);
	});

	it('warns about pages with no readable text', async () => {
		const pages: PageInput[] = [{ page: 1, text: 'Payment of $500 is due in 10 days from now.' }, { page: 2, text: '' }];
		const t = await pdfText((await buildKeyFactsReport(request({ pages }), fonts())).pdfBytes);
		expect(t).toContain('1 of 2 pages had no readable text');
		expect(t).toContain('Pages searched: 1 of 2');
	});

	it('says plainly when nothing was found', async () => {
		const pages: PageInput[] = [{ page: 1, text: 'This paragraph has words only, with no figures at all in it.' }];
		const r = await buildKeyFactsReport(request({ pages }), fonts());
		const t = await pdfText(r.pdfBytes);
		expect(r.factCount).toBe(0);
		expect(t).toContain('No dates, amounts, percentages or durations were found in the text.');
	});

	it('caps what is listed per kind and says how many were not shown', async () => {
		const pages: PageInput[] = [{ page: 1, text: Array.from({ length: MAX_FACTS_PER_KIND + 12 }, () => 'Pay $5 now.').join(' ') }];
		const r = await buildKeyFactsReport(request({ pages, kinds: ['money'] }), fonts());
		const t = await pdfText(r.pdfBytes);
		expect(t).toContain(`Money amounts (${MAX_FACTS_PER_KIND + 12})`);
		expect(t).toContain('12 more not shown');
	});

	it('hashes the original file bytes', async () => {
		expect((await buildKeyFactsReport(request(), fonts())).sha256Full).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe('Key Facts on a real document', () => {
	it('builds a PDF from a real fixture, with real page numbers', async () => {
		const raw = readFileSync(join(process.cwd(), 'tests/fixtures/contracts/text/7_Service_Agreement_11-05-19.txt'), 'utf8');
		const parts = raw.split(/^Page (\d+):\r?\n/m);
		const pages: PageInput[] = [];
		for (let i = 1; i < parts.length; i += 2) pages.push({ page: Number(parts[i]), text: parts[i + 1] });
		expect(pages.length).toBeGreaterThan(1);
		const r = await buildKeyFactsReport(request({ pages }), fonts());
		const t = await pdfText(r.pdfBytes);
		expect(r.factCount).toBeGreaterThan(0);
		expect(t).toMatch(/Page \d+/);
		expect(t).toContain('Pages searched: ' + pages.length + ' of ' + pages.length);
	});
});
