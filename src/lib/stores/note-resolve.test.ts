import { describe, it, expect, beforeEach } from 'vitest';
import type { Note } from './notesStore.svelte.js';
import { notesStore } from './notesStore.svelte.js';
import { arrangeNotes, hasResolvedAncestor, threadIds } from './note-replies.js';

function note(id: string, createdAt: number, author: string, replyTo?: string, resolved?: boolean): Note {
	return {
		id,
		anchor: { kind: 'prose', offset: 0 },
		author,
		body: '',
		createdAt,
		...(replyTo ? { replyTo } : {}),
		...(resolved ? { resolved: true } : {})
	};
}

const ids = (list: Note[]) => list.map((n) => n.id);

describe('arrangeNotes', () => {
	it('lists open threads first and resolved threads after them', () => {
		const list = [note('a', 1000, 'You', undefined, true), note('b', 2000, 'You')];
		expect(ids(arrangeNotes(list, 'oldest'))).toEqual(['b', 'a']);
	});

	it('keeps a resolved parent with its replies, after the open threads', () => {
		const list = [
			note('a', 1000, 'You', undefined, true),
			note('ra', 1500, 'Sam', 'a', true),
			note('b', 2000, 'You'),
			note('rb', 2500, 'Bea', 'b')
		];
		expect(ids(arrangeNotes(list, 'oldest'))).toEqual(['b', 'rb', 'a', 'ra']);
	});

	it('follows the chosen sort inside each group', () => {
		const list = [note('x', 1000, 'You', undefined, true), note('y', 2000, 'You', undefined, true), note('z', 3000, 'You')];
		expect(ids(arrangeNotes(list, 'newest'))).toEqual(['z', 'y', 'x']);
	});
});

describe('hasResolvedAncestor', () => {
	it('is true for a reply beneath a resolved note, at any depth', () => {
		const list = [note('a', 1000, 'You', undefined, true), note('r', 2000, 'Sam', 'a'), note('rr', 3000, 'You', 'r')];
		expect(hasResolvedAncestor(list, 'rr')).toBe(true);
	});

	it('is false for a top-level note and for a reply under an open parent', () => {
		const list = [note('a', 1000, 'You'), note('r', 2000, 'Sam', 'a')];
		expect(hasResolvedAncestor(list, 'a')).toBe(false);
		expect(hasResolvedAncestor(list, 'r')).toBe(false);
	});
});

describe('threadIds', () => {
	it('covers a note and every reply beneath it, not its siblings', () => {
		const list = [note('a', 1000, 'You'), note('r', 2000, 'Sam', 'a'), note('rr', 3000, 'You', 'r'), note('b', 4000, 'You')];
		expect([...threadIds(list, 'a')].sort()).toEqual(['a', 'r', 'rr']);
	});
});

describe('notesStore resolve', () => {
	beforeEach(() => notesStore.clear());

	it('marks a parent and all its replies resolved together', () => {
		const parent = notesStore.addNoteForCell('S', 'A', 1, 'parent');
		const reply = notesStore.addReply(parent.id, 'reply')!;
		const deeper = notesStore.addReply(reply.id, 'deeper')!;
		notesStore.setResolved(parent.id, true);
		for (const id of [parent.id, reply.id, deeper.id]) {
			expect(notesStore.notes.find((n) => n.id === id)?.resolved).toBe(true);
		}
	});

	it('refuses to unresolve a reply while its parent is still resolved', () => {
		const parent = notesStore.addNoteForCell('S', 'A', 1, 'parent');
		const reply = notesStore.addReply(parent.id, 'reply')!;
		notesStore.setResolved(parent.id, true);
		notesStore.setResolved(reply.id, false);
		expect(notesStore.notes.find((n) => n.id === reply.id)?.resolved).toBe(true);
	});

	it('blocks edits, colour changes, author changes, deletes and replies on a resolved note', () => {
		const n = notesStore.addNoteForCell('S', 'A', 1, 'original');
		notesStore.setResolved(n.id, true);
		notesStore.updateNote(n.id, 'changed');
		notesStore.updateAuthor(n.id, 'Someone');
		notesStore.setColor(n.id, 'red');
		notesStore.removeNote(n.id);
		expect(notesStore.addReply(n.id, 'nope')).toBeNull();
		const kept = notesStore.notes.find((x) => x.id === n.id);
		expect(kept).toMatchObject({ body: 'original', author: 'You', resolved: true });
		expect(kept?.color).toBeUndefined();
	});

	it('unresolves a note so it can be edited again', () => {
		const n = notesStore.addNoteForCell('S', 'A', 1, 'a');
		notesStore.setResolved(n.id, true);
		notesStore.setResolved(n.id, false);
		notesStore.updateNote(n.id, 'b');
		expect(notesStore.notes.find((x) => x.id === n.id)).toMatchObject({ body: 'b' });
		expect(notesStore.notes.find((x) => x.id === n.id)?.resolved).toBeFalsy();
	});
});
