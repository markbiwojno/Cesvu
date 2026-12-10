/**
 * Playbook Search report: the PDF built from sample text, read back page by page.
 * Checks the alerts, the page numbers, the wording that keeps an alert from reading as a verdict,
 * the disclaimer, and that a weak "possible" match never shows as found.
 */

import { describe, it, expect } from 'vitest';
import { buildPlaybookReport } from './report-worker.js';
import { DISCLAIMER_SHORT } from './disclaimer.js';
import type { PageInput } from './playbook-search.js';
import { fonts, pdfText, request } from './playbook-report-test-helpers.js';

describe('Playbook Search PDF', () => {
	it('lists missing expected phrases as alerts and found ones with their page', async () => {
		const r = await buildPlaybookReport(request(), fonts());
		const t = await pdfText(r.pdfBytes);
		expect(t).toContain('Playbook Search');
		expect(t).toContain('Alert: not present');
		expect(t).toContain('Limitation of liability');
		expect(t).toContain('Not present');
		expect(t).toContain('Found');
		expect(t).toContain('Governming law');
		expect(t).toContain('Page 1');
		expect(t).toContain('Force majeure');
		expect(t).toContain('Page 2');
		expect(r.notPresentAlerts).toBe(1);
	});

	it('shows both what was typed and what was found for a close match', async () => {
		const t = await pdfText((await buildPlaybookReport(request(), fonts())).pdfBytes);
		expect(t).toContain('Close');
		expect(t).toContain('looked for: Governming law');
	});

	it('lists flagged phrases that are present with the sentence, and those checked with no matches', async () => {
		const r = await buildPlaybookReport(request(), fonts());
		const t = await pdfText(r.pdfBytes);
		expect(t).toContain('Alert: present');
		expect(t).toContain('automatically renews each year');
		expect(t).toContain('Checked, no matches');
		expect(t).toContain('unlimited liability');
		expect(r.presentAlerts).toBe(1);
	});

	it('says an alert is a prompt and not a finding, and carries the disclaimer', async () => {
		const t = await pdfText((await buildPlaybookReport(request(), fonts())).pdfBytes);
		expect(t).toContain('An alert is a prompt for a person to check the document. It is not a finding.');
		expect(t).toContain(DISCLAIMER_SHORT);
		expect(t).toContain('Matching: Balanced');
	});

	it('warns when pages had no readable text', async () => {
		const pages: PageInput[] = [{ page: 1, text: 'Governing law applies here, in this contract.' }, { page: 2, text: '' }, { page: 3, text: '  ' }];
		const t = await pdfText((await buildPlaybookReport(request({ pages }), fonts())).pdfBytes);
		expect(t).toContain('2 of 3 pages had no readable text');
		expect(t).toContain('Pages searched: 1 of 3');
	});

	it('never shows a weak "possible" match as found (Maximum)', async () => {
		const pages: PageInput[] = [{ page: 4, text: 'Neither party may assign this agreement without written consent.' }];
		const r = await buildPlaybookReport(
			request({ pages, notPresentText: 'assign agreement without prior written consent', presentText: '', fuzziness: 'maximum' }),
			fonts()
		);
		const t = await pdfText(r.pdfBytes);
		expect(t).toContain('Possible match only');
		expect(t).toContain('Alert: not present');
		expect(r.notPresentAlerts).toBe(1);
	});

	it('draws a report from either list alone', async () => {
		const only = await buildPlaybookReport(request({ presentText: '' }), fonts());
		expect(await pdfText(only.pdfBytes)).not.toContain('Alert: present');
		const flagsOnly = await buildPlaybookReport(request({ notPresentText: '' }), fonts());
		expect(await pdfText(flagsOnly.pdfBytes)).not.toContain('Alert: not present');
	});

	it('hashes the original file bytes', async () => {
		const r = await buildPlaybookReport(request(), fonts());
		expect(r.sha256Full).toMatch(/^[0-9a-f]{64}$/);
	});
});
