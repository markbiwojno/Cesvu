/**
 * The Document Notes card is offered in the contract lens too, so a contract's prose notes can be
 * exported with every note listed. GenerateReportModal is a Svelte component without a test harness,
 * so its wiring is checked from the source text, like key-facts-summary-gating.test.ts.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const modal = readFileSync(join(here, 'GenerateReportModal.svelte'), 'utf8').replace(/\r\n/g, '\n');

/** The contract lens's card block: from its opening {#if} to the line before the document-lens block. */
const contractBlock = modal.slice(
	modal.indexOf('{#if isContractLens}'),
	modal.indexOf('{#if isDocumentLens}')
);

describe('Document Notes Report in the contract lens', () => {
	it('is offered inside the contract lens block, not only the document lens', () => {
		expect(contractBlock).toContain('kind="document-notes"');
		expect(contractBlock).toContain('onselect={() => { reportType = \'document-notes\'; phase = \'document-notes-options\'; }}');
	});

	it('is gated on the same prose-note check as the document lens', () => {
		expect(contractBlock).toMatch(/\{#if hasDocumentNotes\}/);
		expect(contractBlock).toMatch(/lockedHint="Turn on Notes and drop a pin to unlock this report\."/);
	});

	it('keeps one ready card and one locked card per lens, so the card never duplicates', () => {
		const documentBlock = modal.slice(modal.indexOf('{#if isDocumentLens}'));
		// Each lens block holds exactly one ready card (with onselect) and one locked card.
		expect(contractBlock.match(/kind="document-notes"/g)).toHaveLength(2);
		expect(documentBlock.match(/kind="document-notes"/g)).toHaveLength(2);
		expect(modal.match(/kind="document-notes"/g)).toHaveLength(4);
	});

	it('the contract lens sends every prose note, not just clause-matched ones', () => {
		// Each top-level note goes out with its replies, via threadRoots over the prose notes.
		expect(modal).toContain('threadRoots(documentProseNotes)');
		expect(modal).toMatch(/const documentProseNotes = \$derived\(notesStore\.notes\.filter\(\(n\) => n\.anchor\.kind === 'prose'\)\);/);
	});
});
