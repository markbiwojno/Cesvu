import { describe, it, expect } from 'vitest';
import { sheetToRevealForNote } from './note-sheet-jump.js';
import type { NoteAnchor } from './notesStore.svelte.js';

describe('sheetToRevealForNote', () => {
	it('returns the note sheet when it differs from the active sheet', () => {
		const anchor: NoteAnchor = { kind: 'cell', sheet: 'Q2', column: 'Region', rowIndex: 4 };
		expect(sheetToRevealForNote(anchor, 'Q1')).toBe('Q2');
	});

	it('returns null when the note is already on the active sheet', () => {
		const anchor: NoteAnchor = { kind: 'cell', sheet: 'Q1', column: 'Region', rowIndex: 4 };
		expect(sheetToRevealForNote(anchor, 'Q1')).toBeNull();
	});

	it('returns null for prose notes, which have no sheet', () => {
		const anchor: NoteAnchor = { kind: 'prose', offset: 120 };
		expect(sheetToRevealForNote(anchor, 'Q1')).toBeNull();
	});

	it('returns null when the note has an empty sheet name', () => {
		const anchor: NoteAnchor = { kind: 'cell', sheet: '', column: 'Region', rowIndex: 0 };
		expect(sheetToRevealForNote(anchor, 'Q1')).toBeNull();
	});
});
