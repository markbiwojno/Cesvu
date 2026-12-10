/**
 * Playbook Search is offered in the contract lens only. The picker is a Svelte component without
 * a test harness, so the gating is checked from the source text, like show-note-pins.test.ts.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const modal = readFileSync(join(here, 'GenerateReportModal.svelte'), 'utf8').replace(/\r\n/g, '\n');

/** The text of a top-level `{#if <condition>}` block in the picker's type list, up to its matching {/if}. */
function blockOf(condition: string): string {
	const start = modal.indexOf('{#if ' + condition + '}');
	expect(start, condition).toBeGreaterThan(-1);
	let depth = 0;
	const re = /\{#if |\{\/if\}/g;
	re.lastIndex = start;
	for (let m = re.exec(modal); m; m = re.exec(modal)) {
		depth += m[0] === '{#if ' ? 1 : -1;
		if (depth === 0) return modal.slice(start, m.index + m[0].length);
	}
	throw new Error('unbalanced block for ' + condition);
}

describe('Playbook Search gating', () => {
	it('has exactly one picker card for it', () => {
		expect(modal.match(/kind="playbook-search"/g)).toHaveLength(1);
		expect(modal.match(/title="Playbook Search"/g)).toHaveLength(1);
	});

	it('puts the card inside the contract-lens block, and in no other block', () => {
		expect(blockOf('isContractLens')).toContain('kind="playbook-search"');
		expect(blockOf('isTabularFile')).not.toContain('playbook-search');
		expect(blockOf('isDocumentLens')).not.toContain('playbook-search');
	});

	it('does not wait for clause marking (the contract profile)', () => {
		const contract = blockOf('isContractLens');
		const card = contract.slice(contract.indexOf('kind="playbook-search"') - 40);
		const profileGate = contract.indexOf('{#if contractProfile}');
		const profileEnd = contract.indexOf('{/if}', contract.indexOf('{:else}', profileGate));
		expect(contract.indexOf('kind="playbook-search"')).toBeGreaterThan(profileEnd);
		expect(card).toContain("phase = 'playbook-search-options'");
	});

	it('labels the two lists Alert if Not Present first, then Alert if Present', () => {
		const a = modal.indexOf('>Alert if Not Present</span>');
		const b = modal.indexOf('>Alert if Present</span>');
		expect(a).toBeGreaterThan(-1);
		expect(b).toBeGreaterThan(a);
	});

	it('defaults to Balanced matching', async () => {
		const { DEFAULT_FUZZINESS } = await import('../../report/playbook-search.js');
		expect(DEFAULT_FUZZINESS).toBe('balanced');
		expect(modal).toContain('$state<Fuzziness>(DEFAULT_FUZZINESS)');
	});

	it('is wired into cancel, download, suffix and retry', () => {
		expect(modal).toContain("reportType === 'playbook-search'");
		expect(modal).toContain('generatePlaybook');
		expect(modal).toContain("? 'playbook-search-options'");
		expect(modal).toContain("'playbook-search'");
	});
});
