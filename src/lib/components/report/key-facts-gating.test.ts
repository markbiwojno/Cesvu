/**
 * The Key Facts Report is offered in the document lens and the contract lens, never for a
 * spreadsheet. The document lens gets no Playbook Search card. The picker is a Svelte component
 * without a test harness, so the gating is checked from the source text, like
 * playbook-search-gating.test.ts.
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

describe('Key Facts gating', () => {
	it('has one picker card in each of the two lenses, and no more', () => {
		expect(modal.match(/kind="key-facts"/g)).toHaveLength(2);
		expect(modal.match(/title="Key Facts Report"/g)).toHaveLength(2);
	});

	it('puts one card inside the document-lens block and one inside the contract-lens block', () => {
		expect(blockOf('isDocumentLens').match(/kind="key-facts"/g)).toHaveLength(1);
		expect(blockOf('isContractLens').match(/kind="key-facts"/g)).toHaveLength(1);
	});

	it('never offers it for a spreadsheet', () => {
		expect(blockOf('isTabularFile')).not.toContain('key-facts');
	});

	it('offers it in the contract lens without waiting for clause marking', () => {
		const contract = blockOf('isContractLens');
		const profileGate = contract.indexOf('{#if contractProfile}');
		const profileEnd = contract.indexOf('{/if}', contract.indexOf('{:else}', profileGate));
		expect(contract.indexOf('kind="key-facts"')).toBeGreaterThan(profileEnd);
		expect(contract.slice(contract.indexOf('kind="key-facts"'))).toContain("phase = 'key-facts-options'");
	});

	it('does not wait for notes: the card is not inside the notes check', () => {
		const doc = blockOf('isDocumentLens');
		const card = doc.indexOf('kind="key-facts"');
		const notes = doc.indexOf('{#if hasDocumentNotes}');
		expect(card).toBeGreaterThan(-1);
		expect(card).toBeLessThan(notes);
	});

	it('gives the document lens no Playbook Search card, and the contract lens keeps its own', () => {
		expect(blockOf('isDocumentLens')).not.toContain('playbook-search');
		expect(blockOf('isContractLens')).toContain('kind="playbook-search"');
	});

	it('is wired into cancel, download, suffix and retry', () => {
		expect(modal).toContain("reportType === 'key-facts'");
		expect(modal).toContain('generateKeyFacts');
		expect(modal).toContain("? 'key-facts-options'");
		expect(modal).toContain("'key-facts-report'");
	});

	it('looks for all four kinds by default', () => {
		expect(modal).toContain('new Set(FACT_KINDS)');
	});
});
