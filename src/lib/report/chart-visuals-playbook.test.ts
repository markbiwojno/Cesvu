/** The chart data for Playbook Search: each phrase counted once by outcome, flagged hits by page. */

import { describe, it, expect } from 'vitest';
import { searchPlaybook, parsePhraseList, type PageInput } from './playbook-search.js';
import { buildPlaybookVisuals } from './playbook-search-visuals.js';

const pg = (n: number, text: string): PageInput => ({ page: n, text });
const pages = [pg(1, 'Governing law applies. The fee is at its sole discretion.'), pg(2, 'It automatically renews. Sole discretion again.'), pg(3, 'More sole discretion here.')];
const run = (notPresent: string, present: string) => searchPlaybook(pages, parsePhraseList(notPresent), parsePhraseList(present));

describe('Playbook Search charts', () => {
	it('counts each phrase once in the outcome it fell into', () => {
		const rows = buildPlaybookVisuals(run('governing law\nlimitation of liability', 'sole discretion\nunlimited liability'))!.bars![0].rows;
		expect(rows.map((r) => [r.label, r.value])).toEqual([
			['Expected phrases found', 1],
			['Expected phrases not present', 1],
			['Flagged phrases present', 1],
			['Flagged phrases, none found', 1]
		]);
	});

	it('charts flagged hits by page with every hit counted, only when two or more pages have hits', () => {
		const bars = buildPlaybookVisuals(run('governing law', 'sole discretion'))!.bars!;
		expect(bars[1].title).toBe('Flagged hits by page');
		expect(bars[1].rows.map((r) => [r.label, r.value])).toEqual([['Page 1', 1], ['Page 2', 1], ['Page 3', 1]]);
		expect(buildPlaybookVisuals(run('governing law', 'automatically renews'))!.bars).toHaveLength(1);
	});

	it('draws only the outcomes for the lists that were used', () => {
		const rows = buildPlaybookVisuals(run('governing law', ''))!.bars![0].rows;
		expect(rows.map((r) => r.label)).toEqual(['Expected phrases found', 'Expected phrases not present']);
	});

	it('shows a possible-only match as its own row, never as found', () => {
		const weak = searchPlaybook(
			[pg(1, 'Neither party may assign this agreement without written consent.')],
			parsePhraseList('assign agreement without prior written consent'),
			[],
			'maximum'
		);
		const rows = buildPlaybookVisuals(weak)!.bars![0].rows;
		expect(rows.find((r) => r.label === 'Expected phrases found')!.value).toBe(0);
		expect(rows.find((r) => r.label === 'Expected, possible match only')!.value).toBe(1);
	});

	it('draws nothing when no phrases were searched', () => {
		expect(buildPlaybookVisuals(run('', ''))).toBeUndefined();
	});
});
