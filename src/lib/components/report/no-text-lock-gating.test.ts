/**
 * Key Facts and Playbook Search lock when the open file has no text to search. The picker is a
 * Svelte component without a test harness, so the wiring is checked from the source text, like
 * the other gating tests.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const modal = readFileSync(join(here, 'GenerateReportModal.svelte'), 'utf8').replace(/\r\n/g, '\n');

/** The <ReportOption ... /> element that contains `needle`. */
function optionsWith(needle: string): string[] {
	const out: string[] = [];
	const re = /<ReportOption\b[\s\S]*?\/>/g;
	for (let m = re.exec(modal); m; m = re.exec(modal)) if (m[0].includes(needle)) out.push(m[0]);
	return out;
}

describe('the no-text lock', () => {
	it('derives the lock from the same pages the reports search', () => {
		expect(modal).toContain('const noTextToSearch = $derived(noTextHint(workspace.file?.type, playbookPages()));');
	});

	it('locks the Playbook Search card', () => {
		const cards = optionsWith('kind="playbook-search"');
		expect(cards).toHaveLength(1);
		expect(cards[0]).toContain('lockedHint={noTextToSearch}');
	});

	it('locks both Key Facts cards, the one in the document lens and the one in the contract lens', () => {
		const cards = optionsWith('kind="key-facts"');
		expect(cards).toHaveLength(2);
		for (const c of cards) expect(c).toContain('lockedHint={noTextToSearch}');
	});

	it('locks the Key Dates Calendar card too, and no other report', () => {
		const locked = optionsWith('lockedHint={noTextToSearch}');
		expect(locked).toHaveLength(4);
		for (const c of locked) expect(c).toMatch(/kind="(key-facts|key-dates|playbook-search)"/);
	});

	it('also refuses to generate when there is no text, in case the card is reached some other way', () => {
		expect(modal).toContain('if (!file || !playbookHasPhrases || noTextToSearch) return;');
		expect(modal).toContain('if (!file || keyFactKinds.size === 0 || noTextToSearch) return;');
	});
});
