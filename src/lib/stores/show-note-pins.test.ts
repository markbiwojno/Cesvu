/**
* The shared "show note pins" setting: on by default, switched by the Notes checkbox next to
* Add Note, turned back on when a pin is dropped, and reset when a document is closed.
* The viewers are Svelte components without a test harness, so their wiring is checked from
* the source text, like report-page-size-default.test.ts.
*/

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workspace } from './workspace.svelte.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string => readFileSync(join(here, rel), 'utf8').replace(/\r\n/g, '\n');

describe('workspace.showNotePins', () => {
	beforeEach(() => {
		workspace.closeDocument();
	});

	it('is on by default', () => {
		expect(workspace.showNotePins).toBe(true);
	});

	it('can be turned off and on again', () => {
		workspace.setShowNotePins(false);
		expect(workspace.showNotePins).toBe(false);
		workspace.setShowNotePins(true);
		expect(workspace.showNotePins).toBe(true);
	});

	it('goes back to on when the document is closed', () => {
		workspace.setShowNotePins(false);
		workspace.closeDocument();
		expect(workspace.showNotePins).toBe(true);
	});

	it('is independent of note-taking mode', () => {
		workspace.setNotesMode(true);
		workspace.setShowNotePins(false);
		expect(workspace.notesMode).toBe(true);
		workspace.setNotesMode(false);
		expect(workspace.showNotePins).toBe(false);
	});
});

describe('how the viewers use the shared setting', () => {
	const clause = read('../components/lenses/ClauseHighlighter.svelte');
	const plain = read('../components/lenses/DocumentHighlighter.svelte');
	const pdf = read('../components/viewer/PdfViewer.svelte');
	const bar = read('../components/workspace/DocumentPane.svelte');
	const sheet = read('../components/viewer/SpreadsheetViewer.svelte');

	it('the contract view has no Notes checkbox or private setting of its own', () => {
		expect(clause).not.toMatch(/let showNotePins/);
		expect(clause).not.toMatch(/bind:checked=\{showNotePins\}/);
		expect(clause).not.toContain('Show or hide note pins on the document');
		expect(clause).toContain('workspace.showNotePins ? pinPositions : []');
	});

	it('the plain document view keeps its checkbox, tied to the shared setting', () => {
		expect(plain).not.toMatch(/let showNotePins/);
		expect(plain).toContain('checked={workspace.showNotePins}');
		expect(plain).toContain('workspace.setShowNotePins(e.currentTarget.checked)');
		expect(plain).toContain('workspace.showNotePins ? pinPositions : []');
	});

	it('the PDF viewer draws pins only when the setting is on', () => {
		expect(pdf).toContain('workspace.showNotePins ? pinPositions : []');
	});

	it('the file bar has the checkbox right after Add Note, inside the same condition', () => {
		const addNote = bar.search(/Add Note\n\s*<\/button>/);
		const box = bar.indexOf('checked={workspace.showNotePins}');
		const closeIf = bar.indexOf('{/if}', box);
		const pageJump = bar.indexOf('"Page [n] / numPages" jump control', box);
		expect(addNote).toBeGreaterThan(-1);
		expect(box).toBeGreaterThan(addNote);
		expect(closeIf).toBeLessThan(pageJump);
		expect(bar.slice(addNote, box)).not.toContain('{/if}');
		expect(bar).toContain('workspace.setShowNotePins(e.currentTarget.checked)');
	});

	it('dropping a pin turns the pins back on in all three viewers', () => {
		for (const [name, src, call] of [
			['contract view', clause, "notesStore.addNote(offset, '', 'contract');"],
			['plain document view', plain, 'notesStore.addNote(offset);'],
			['PDF viewer', pdf, "notesStore.addNote(offset, '', 'document', pinPositionAt(e));"]
		] as const) {
			const at = src.indexOf(call);
			expect(at, name).toBeGreaterThan(-1);
			expect(src.slice(at, at + 250), name).toContain('workspace.setShowNotePins(true);');
		}
	});

	it('leaves spreadsheet cell pins as they were (shown by note-taking mode only)', () => {
		expect(sheet).toContain('const showCellPins = $derived(workspace.notesMode);');
		expect(sheet).not.toContain('showNotePins');
	});
});
