/**
 * The Key Facts and Playbook Search PDFs with their charts: on by default, off when asked, the
 * counts in the charts agree with the tables, and the by-page charts only appear when they say something.
 */

import { describe, it, expect } from 'vitest';
import { buildKeyFactsReport, buildPlaybookReport } from './report-worker.js';
import type { PageInput } from './key-facts.js';
import { fonts, pdfText, request as playbookRequest } from './playbook-report-test-helpers.js';

const kfRequest = (over: Partial<Parameters<typeof buildKeyFactsReport>[0]> = {}): Parameters<typeof buildKeyFactsReport>[0] => ({
	fileName: 'policy.pdf',
	title: 'policy.pdf \u2014 Key Facts Report',
	pages: [
		{ page: 1, text: 'Takes effect on March 14, 2023. Reply within thirty (30) days.' },
		{ page: 2, text: 'The budget is $1,250,000 and rises 5% each year. Reviewed 2026-03-14.' }
	],
	kinds: ['date', 'money', 'percent', 'duration'],
	pageSize: 'Letter',
	generatedAtDisplay: '2026-12-31 09:00',
	fileBytes: new TextEncoder().encode('bytes').buffer as ArrayBuffer,
	...over
});

describe('Key Facts PDF charts', () => {
	it('draws both charts by default, with counts that match the table headings', async () => {
		const t = await pdfText((await buildKeyFactsReport(kfRequest(), fonts())).pdfBytes);
		expect(t).toContain('Facts by kind');
		expect(t).toContain('How many of each kind of fact were found.');
		expect(t).toContain('Facts by page');
		expect(t).toContain('Dates (2)');
		expect(t).toContain('Money amounts (1)');
	});

	it('draws no chart when they are switched off', async () => {
		const t = await pdfText((await buildKeyFactsReport(kfRequest({ charts: false }), fonts())).pdfBytes);
		expect(t).not.toContain('Facts by kind');
		expect(t).not.toContain('Facts by page');
		expect(t).toContain('Dates (2)');
	});

	it('draws charts when the flag is simply not given', async () => {
		const t = await pdfText((await buildKeyFactsReport(kfRequest({ charts: undefined }), fonts())).pdfBytes);
		expect(t).toContain('Facts by kind');
	});

	it('skips the by-page chart for a document without pages', async () => {
		const pages: PageInput[] = [{ page: null, text: 'Pay $5 on March 14, 2023 and $6 later.' }];
		const t = await pdfText((await buildKeyFactsReport(kfRequest({ pages }), fonts())).pdfBytes);
		expect(t).toContain('Facts by kind');
		expect(t).not.toContain('Facts by page');
	});

	it('draws no chart when nothing was found', async () => {
		const pages: PageInput[] = [{ page: 1, text: 'Only words here, with no figures at all in them.' }];
		const t = await pdfText((await buildKeyFactsReport(kfRequest({ pages }), fonts())).pdfBytes);
		expect(t).not.toContain('Facts by kind');
		expect(t).toContain('No dates, amounts, percentages or durations were found');
	});
});

describe('Playbook Search PDF charts', () => {
	const pages: PageInput[] = [
		{ page: 1, text: 'Governing law applies. The fee is at its sole discretion.' },
		{ page: 2, text: 'It automatically renews. Sole discretion again.' }
	];

	it('draws the results chart by default, and the flagged-hits-by-page chart when two pages have hits', async () => {
		const r = await buildPlaybookReport(playbookRequest({ pages, notPresentText: 'governing law\nlimitation of liability', presentText: 'sole discretion' }), fonts());
		const t = await pdfText(r.pdfBytes);
		expect(t).toContain('Each phrase is counted once, in the outcome it fell into.');
		expect(t).toContain('Expected phrases not present');
		expect(t).toContain('Flagged hits by page');
	});

	it('draws no chart when they are switched off', async () => {
		const r = await buildPlaybookReport(playbookRequest({ pages, charts: false, presentText: 'sole discretion' }), fonts());
		const t = await pdfText(r.pdfBytes);
		expect(t).not.toContain('Each phrase is counted once, in the outcome it fell into.');
		expect(t).not.toContain('Flagged hits by page');
		expect(t).toContain('Alert: present');
	});

	it('skips the by-page chart when the flagged hits are on one page', async () => {
		const r = await buildPlaybookReport(playbookRequest({ pages, notPresentText: '', presentText: 'automatically renews' }), fonts());
		const t = await pdfText(r.pdfBytes);
		expect(t).toContain('Flagged phrases present');
		expect(t).not.toContain('Flagged hits by page');
	});
});
