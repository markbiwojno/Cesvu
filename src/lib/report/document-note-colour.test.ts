import { describe, it, expect } from 'vitest';
import {
	buildDocumentSegments,
	buildNoteListEntries,
	groupNotesByPosition,
	type DocumentNoteInput
} from './document-notes-report.js';
import { notePalette } from '$lib/stores/note-colors.js';

const TEXT = 'The quick brown fox jumps over the lazy dog. Another sentence follows here.';

function note(overrides: Partial<DocumentNoteInput>): DocumentNoteInput {
	return { offset: 0, body: 'A note', author: 'You', createdAt: 1000, ...overrides };
}

describe('note colour on document-note tags', () => {
	it('colours a tag when its only note is coloured', () => {
		const groups = groupNotesByPosition(TEXT, [note({ offset: 10, color: 'green' })]);
		expect(groups[0].color).toBe('green');
	});

	it('keeps a tag yellow (no colour) when its note has no colour', () => {
		const groups = groupNotesByPosition(TEXT, [note({ offset: 10 })]);
		expect(groups[0].color).toBeUndefined();
	});

	it('colours a shared tag when every note on it has the same colour', () => {
		const groups = groupNotesByPosition(TEXT, [
			note({ offset: 10, color: 'red', createdAt: 1 }),
			note({ offset: 10, color: 'red', createdAt: 2 })
		]);
		expect(groups).toHaveLength(1);
		expect(groups[0].color).toBe('red');
	});

	it('leaves a shared tag yellow when its notes differ in colour', () => {
		const groups = groupNotesByPosition(TEXT, [
			note({ offset: 10, color: 'red', createdAt: 1 }),
			note({ offset: 10, color: 'green', createdAt: 2 })
		]);
		expect(groups[0].color).toBeUndefined();
	});

	it('leaves a shared tag yellow when only some of its notes are coloured', () => {
		const groups = groupNotesByPosition(TEXT, [
			note({ offset: 10, color: 'red', createdAt: 1 }),
			note({ offset: 10, createdAt: 2 })
		]);
		expect(groups[0].color).toBeUndefined();
	});

	it('puts the tag colour on the marker segment in the text-reflow report', () => {
		const segments = buildDocumentSegments(TEXT, [note({ offset: 10, color: 'red' })]);
		const marker = segments.find((s) => s.kind === 'marker');
		expect(marker).toEqual({ kind: 'marker', numbers: [1], color: 'red' });
	});

	it('gives each note-list entry its colour and omits it for a default note', () => {
		const entries = buildNoteListEntries([
			note({ offset: 5, color: 'green', createdAt: 1 }),
			note({ offset: 6, createdAt: 2 })
		]);
		expect(entries[0].color).toBe('green');
		expect(entries[1].color).toBeUndefined();
	});

	it('the colour the tag takes is the palette colour for that note colour', () => {
		expect(notePalette('green').bg).not.toBe(notePalette(undefined).bg);
	});
});
