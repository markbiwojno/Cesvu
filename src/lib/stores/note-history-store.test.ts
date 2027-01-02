import { describe, it, expect, beforeEach } from 'vitest';
import { notesStore } from './notesStore.svelte.js';
import type { DocumentAnnotation } from '$lib/schema.js';

/**
 * Store rules for Annotate / Edit mode, author fixed, export history and import comparison. The
 * store runs unbound (in-memory only) here, so persistence is a no-op.
 */
beforeEach(() => {
	notesStore.clear();
	notesStore.setEditMode('annotate');
	notesStore.setStoredAuthorName('Kim');
});

/** Make a note by another author, as if an earlier session wrote it. */
function noteBy(author: string, body: string) {
	notesStore.setStoredAuthorName(author);
	const n = notesStore.addNoteForCell('S1', 'Fee', 1, body);
	notesStore.setStoredAuthorName('Kim');
	return n;
}

describe('Annotate mode', () => {
	it('defaults to annotate', () => {
		expect(notesStore.getEditMode()).toBe('annotate');
	});

	it('lets you change your own note', () => {
		const n = notesStore.addNoteForCell('S1', 'Fee', 1, 'mine');
		notesStore.updateNote(n.id, 'mine, edited');
		expect(notesStore.allNotes.find((x) => x.id === n.id)?.body).toBe('mine, edited');
	});

	it('blocks changes to a note under another name', () => {
		const sams = noteBy('Sam', 'Sam wrote this');
		notesStore.updateNote(sams.id, 'overwritten');
		expect(notesStore.allNotes.find((x) => x.id === sams.id)?.body).toBe('Sam wrote this');
		expect(notesStore.canEditNote(sams.id)).toBe(false);
	});
});

describe('Edit mode', () => {
	it('lets you change another name’s note, and keeps its author', () => {
		const sams = noteBy('Sam', 'Sam wrote this');
		notesStore.setEditMode('edit');
		notesStore.updateNote(sams.id, 'Kim fixed the typo');
		const after = notesStore.allNotes.find((x) => x.id === sams.id);
		expect(after?.body).toBe('Kim fixed the typo');
		expect(after?.author).toBe('Sam');
	});

	it('still refuses changes to a resolved note', () => {
		const sams = noteBy('Sam', 'final');
		notesStore.setEditMode('edit');
		notesStore.setResolved(sams.id, true);
		notesStore.updateNote(sams.id, 'changed');
		expect(notesStore.allNotes.find((x) => x.id === sams.id)?.body).toBe('final');
	});

	it('lets any name colour and hide a note from another author, but delete stays with the author', () => {
		const sams = noteBy('Sam', 'Sam');
		notesStore.setColor(sams.id, 'red');
		notesStore.hideNote(sams.id);
		notesStore.removeNote(sams.id);
		const kept = notesStore.allNotes.find((x) => x.id === sams.id);
		expect(kept?.color).toBe('red');
		expect(kept?.hidden).toBe(true);
		expect(kept).toBeDefined();
	});
});

describe('hide and restore are recorded', () => {
	it('records a hide at the next export, and a restore after that', () => {
		const n = notesStore.addNoteForCell('S1', 'Fee', 1, 'visible');
		notesStore.recordExportHistory();
		notesStore.hideNote(n.id);
		notesStore.recordExportHistory();
		expect(notesStore.allNotes.find((x) => x.id === n.id)?.history).toEqual([
			{ editor: 'Kim', body: 'visible', color: 'yellow' }
		]);
		notesStore.restoreNote(n.id);
		notesStore.recordExportHistory();
		const h = notesStore.allNotes.find((x) => x.id === n.id)?.history;
		expect(h).toHaveLength(2);
		expect(h?.[1]).toEqual({ editor: 'Kim', body: 'visible', color: 'yellow', hidden: true });
	});
});

describe('author is fixed', () => {
	it('has no way to change a note’s author', () => {
		expect('updateAuthor' in notesStore).toBe(false);
	});
});

describe('recordExportHistory', () => {
	it('adds an entry when the text changed since the last export, then takes a new baseline', () => {
		const n = notesStore.addNoteForCell('S1', 'Fee', 1, 'first');
		notesStore.recordExportHistory();
		expect(notesStore.allNotes.find((x) => x.id === n.id)?.history).toBeUndefined();
		notesStore.updateNote(n.id, 'second');
		notesStore.recordExportHistory();
		expect(notesStore.allNotes.find((x) => x.id === n.id)?.history).toEqual([
			{ editor: 'Kim', body: 'first', color: 'yellow' }
		]);
		notesStore.recordExportHistory();
		expect(notesStore.allNotes.find((x) => x.id === n.id)?.history).toHaveLength(1);
	});

	it('records a colour change as history', () => {
		const n = notesStore.addNoteForCell('S1', 'Fee', 1, 'same');
		notesStore.recordExportHistory();
		notesStore.setColor(n.id, 'green');
		notesStore.recordExportHistory();
		expect(notesStore.allNotes.find((x) => x.id === n.id)?.history).toEqual([
			{ editor: 'Kim', body: 'same', color: 'yellow' }
		]);
	});

	it('does not add history for a note created after the last export', () => {
		notesStore.addNoteForCell('S1', 'Fee', 1, 'new');
		notesStore.recordExportHistory();
		expect(notesStore.allNotes[0].history).toBeUndefined();
	});

	it('removes history together with a permanently deleted note', () => {
		const n = notesStore.addNoteForCell('S1', 'Fee', 1, 'a');
		notesStore.recordExportHistory();
		notesStore.updateNote(n.id, 'b');
		notesStore.recordExportHistory();
		notesStore.hideNote(n.id);
		notesStore.removeNote(n.id);
		expect(notesStore.allNotes.find((x) => x.id === n.id)).toBeUndefined();
	});
});

describe('adoptImportedNotes', () => {
	function fileNote(id: string, body: string, color?: 'green' | 'red'): DocumentAnnotation {
		return {
			id,
			anchorId: '0',
			anchor: { kind: 'cell', sheet: 'S1', column: 'Fee', rowIndex: 1 },
			author: 'Sam',
			body,
			createdAt: 1000,
			...(color ? { color } : {})
		};
	}

	it('does nothing when the imported document is not the open one', () => {
		notesStore.adoptImportedNotes('some-other-doc', [fileNote('x', 'from file')]);
		expect(notesStore.allNotes).toEqual([]);
	});
});
