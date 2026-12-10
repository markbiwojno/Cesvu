/**
 * Playbook Search on real contracts from tests/fixtures/contracts: the report builds, the page
 * numbers are the document's own, and the three settings stay in the order Strict <= Balanced <=
 * Maximum for what counts as found.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildPlaybookReport } from './report-worker.js';
import { searchPlaybook, parsePhraseList, FUZZINESS_LEVELS } from './playbook-search.js';
import { fixturePages, fonts, pdfText, request } from './playbook-report-test-helpers.js';

const EXPECTED = 'Governing law\nConfidentiality\nTermination\nEntire agreement\nSeverability\nLimitation of liability\nIndemnification';
const FLAGS = 'unlimited liability\nsole discretion\nautomatically renews';

describe('Playbook Search on a real contract', () => {
	it('builds a PDF with real page numbers', async () => {
		const pages = fixturePages('7_Service_Agreement_11-05-19.txt');
		expect(pages.length).toBeGreaterThan(1);
		const r = await buildPlaybookReport(request({ pages, notPresentText: EXPECTED, presentText: FLAGS }), fonts());
		const t = await pdfText(r.pdfBytes);
		expect(t).toMatch(/Page \d+/);
		expect(t).toContain('Pages searched: ' + pages.length + ' of ' + pages.length);
	});

	it('finds more as the setting loosens, and never fewer', () => {
		const files = readdirSync(join(process.cwd(), 'tests/fixtures/contracts/text')).filter((f) => f.endsWith('.txt')).slice(0, 20);
		expect(files.length).toBeGreaterThan(5);
		for (const f of files) {
			const pages = fixturePages(f);
			if (pages.length === 0) continue;
			const found = FUZZINESS_LEVELS.map(
				(level) => searchPlaybook(pages, parsePhraseList(EXPECTED), [], level).notPresent.filter((p) => p.status === 'present').length
			);
			expect(found[0], f).toBeLessThanOrEqual(found[1]);
			expect(found[1], f).toBeLessThanOrEqual(found[2]);
		}
	});
});
