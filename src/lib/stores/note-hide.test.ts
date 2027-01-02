import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { notesStore } from './notesStore.svelte.js';
import { notesInView } from './note-views.js';
import { threadIds } from './note-replies.js';

/**
 * Hide / restore / permanent delete. The store persists through contract-store, which is only
 * bound when a document is open, so these tests run unbound (in-memory only).
 */
beforeEach(() => {
	notesStore.clear();
});

describe('hideNote', () => {
	it('hides the note and keeps it in the file (allNotes) but not in the visible list', () => {
		const n = notesStore.addNoteForCell('S1', 'Fee', 2, 'Check this');
		notesStore.hideNote(n.id);
		expect(notesStore.allNotes.map((x) => x.id)).toContain(n.id);
		expect(notesStore.notes.map((x) => x.id)).not.toContain(n.id);
	});

	it('hides every reply beneath the note, at any depth', () => {
		const root = notesStore.addNoteForCell('S1', 'Fee', 2, 'root');
		const r1 = notesStore.addReply(root.id, 'reply');
		const r2 = notesStore.addReply(r1!.id, 'nested reply');
		notesStore.hideNote(root.id);
		const hidden = notesStore.allNotes.filter((x) => x.hidden).map((x) => x.id);
		expect(hidden.sort()).toEqual([root.id, r1!.id, r2!.id].sort());
		expect(notesStore.notes).toEqual([]);
	});

	it('does not hide a sibling thread', () => {
		const a = notesStore.addNoteForCell('S1', 'Fee', 1, 'a');
		const b = notesStore.addNoteForCell('S1', 'Fee', 2, 'b');
		notesStore.hideNote(a.id);
		expect(notesStore.notes.map((x) => x.id)).toEqual([b.id]);
	});

	it('is refused while the note is resolved, matching delete', () => {
		const n = notesStore.addNoteForCell('S1', 'Fee', 3, 'done');
		notesStore.setResolved(n.id, true);
		notesStore.hideNote(n.id);
		expect(notesStore.allNotes.find((x) => x.id === n.id)?.hidden).toBeUndefined();
	});
});

describe('restoreNote', () => {
	it('un-hides the note and its replies', () => {
		const root = notesStore.addNoteForCell('S1', 'Fee', 4, 'root');
		const reply = notesStore.addReply(root.id, 'reply');
		notesStore.hideNote(root.id);
		notesStore.restoreNote(root.id);
		expect(notesStore.allNotes.filter((x) => x.hidden)).toEqual([]);
		expect(notesStore.notes.map((x) => x.id).sort()).toEqual([root.id, reply!.id].sort());
	});
});

describe('any name can hide and restore', () => {
	const original = notesStore.getStoredAuthorName();
	afterEach(() => notesStore.setStoredAuthorName(original));

	it("hides a note written under another name", () => {
		notesStore.setStoredAuthorName('Sam');
		const n = notesStore.addNoteForCell('S1', 'Fee', 12, 'Sam wrote this');
		notesStore.setStoredAuthorName('Kim');
		notesStore.hideNote(n.id);
		expect(notesStore.allNotes.find((x) => x.id === n.id)?.hidden).toBe(true);
	});

	it("restores a hidden note written under another name", () => {
		notesStore.setStoredAuthorName('Sam');
		const n = notesStore.addNoteForCell('S1', 'Fee', 13, 'Sam wrote this');
		notesStore.hideNote(n.id);
		notesStore.setStoredAuthorName('Kim');
		notesStore.restoreNote(n.id);
		expect(notesStore.allNotes.find((x) => x.id === n.id)?.hidden).toBeUndefined();
	});
});

describe('removeNote (permanent delete)', () => {
	it('removes a hidden note and its replies entirely, so nothing of them remains', () => {
		const root = notesStore.addNoteForCell('S1', 'Fee', 5, 'secret');
		const reply = notesStore.addReply(root.id, 'secret reply');
		notesStore.hideNote(root.id);
		notesStore.removeNote(root.id);
		const ids = notesStore.allNotes.map((x) => x.id);
		expect(ids).not.toContain(root.id);
		expect(ids).not.toContain(reply!.id);
	});
});

describe('views over the store', () => {
	it('keeps hidden notes out of the default view but in the hidden view', () => {
		const open = notesStore.addNoteForCell('S1', 'Fee', 6, 'open');
		const hid = notesStore.addNoteForCell('S1', 'Fee', 7, 'hidden');
		notesStore.hideNote(hid.id);
		expect(notesInView(notesStore.allNotes, 'default').map((x) => x.id)).toEqual([open.id]);
		expect(notesInView(notesStore.allNotes, 'hidden').map((x) => x.id)).toEqual([hid.id]);
	});

	it('counts hidden notes in count but not in visibleCount', () => {
		notesStore.addNoteForCell('S1', 'Fee', 8, 'open');
		const hid = notesStore.addNoteForCell('S1', 'Fee', 9, 'hidden');
		notesStore.hideNote(hid.id);
		expect(notesStore.count).toBe(2);
		expect(notesStore.visibleCount).toBe(1);
	});

	it('blocks editing the body of a hidden note', () => {
		const n = notesStore.addNoteForCell('S1', 'Fee', 10, 'original');
		notesStore.hideNote(n.id);
		notesStore.updateNote(n.id, 'changed');
		expect(notesStore.allNotes.find((x) => x.id === n.id)?.body).toBe('original');
	});

	it('threadIds still covers a hidden root and its replies', () => {
		const root = notesStore.addNoteForCell('S1', 'Fee', 11, 'r');
		const reply = notesStore.addReply(root.id, 'x');
		expect([...threadIds(notesStore.allNotes, root.id)].sort()).toEqual([root.id, reply!.id].sort());
	});
});
