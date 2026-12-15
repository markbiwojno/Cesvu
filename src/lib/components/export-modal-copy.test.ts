/**
 * The Share document screen's wording: it says the notes and text are always included (so the
 * recipient can pick up where the sender left off) and is clear about what the original file adds.
 * The screen is a Svelte component without a test harness, so the copy and the default are checked
 * from the source text, like the other gating tests.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const modal = readFileSync(join(here, 'ExportModal.svelte'), 'utf8').replace(/\r\n/g, '\n');
/** The visible text of the options screen, with the template tags kept and the whitespace squeezed. */
const options = modal.slice(modal.indexOf("{#if phase === 'options'}"), modal.indexOf("{:else if phase === 'generating'}")).replace(/\s+/g, ' ');

describe('Share document copy', () => {
	it('says the notes and text are always included, so the recipient can pick up where the sender left off', () => {
		expect(options).toContain('Your notes and the document text are always included, so the recipient can pick up where you left off.');
		expect(options).not.toContain('Choose what to include in the file.');
	});

	it('keeps the label "Include the original file"', () => {
		expect(options).toContain('Include the original file');
	});

	it('says what the original file adds when it is included', () => {
		expect(options).toContain('The recipient gets the original {typeLabel} file too, so they can open it as an interactive table straight away.');
		expect(options).toContain('If they already have this file, you can leave it out.');
		expect(options).toContain('The recipient also gets the original {typeLabel} file, so they have the full document alongside your notes.');
		expect(options).not.toContain('The recipient can download the original');
	});

	it('says what is left out when it is not included, without promising more than the archive holds', () => {
		expect(options).toContain('Smaller to send. The recipient gets your notes and the extracted text.');
		expect(options).toContain('they add their own copy of the {typeLabel} file after opening it.');
		expect(options).toContain('The recipient gets your notes and the extracted text only, not the original {typeLabel} file.');
	});

	it('mentions adding the file back only for spreadsheets, since only csv and excel can be re-attached', () => {
		const reattach = ['add their own copy', 'we\u2019ll check', 'already have this file'];
		// Cut each isTabular branch out of the squeezed text; nothing in what remains may mention it.
		const outsideTabular = options.replace(/\{#if isTabular\}.*?\{:else\}/g, '{:else}');
		for (const phrase of reattach) {
			expect(options.toLowerCase()).toContain(phrase.toLowerCase());
			expect(outsideTabular.toLowerCase()).not.toContain(phrase.toLowerCase());
		}
	});

	it('still includes the original file by default', () => {
		expect(modal).toContain('let excludeSource = $state(false);');
		expect(modal).toContain('const includeSource = $derived(!excludeSource);');
	});
});
