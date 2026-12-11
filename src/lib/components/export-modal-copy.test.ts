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

	it('says what the original file adds when it is included, and keeps the spreadsheet note', () => {
		expect(options).toContain('The recipient also gets the original {typeLabel} file, so they have the full document alongside your notes.');
		expect(options).toContain('{#if isTabular}They can also reopen it as an interactive table.{/if}');
		expect(options).not.toContain('The recipient can download the original');
	});

	it('says what is left out when it is not included, without promising more than the archive holds', () => {
		expect(options).toContain('The recipient gets your notes and the extracted text only, not the original {typeLabel} file');
		expect(options).toContain('{#if isTabular}, and cannot reopen the interactive table{/if}.');
	});

	it('still includes the original file by default', () => {
		expect(modal).toContain('let excludeSource = $state(false);');
		expect(modal).toContain('const includeSource = $derived(!excludeSource);');
	});
});
