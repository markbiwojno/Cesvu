import { describe, it, expect } from 'vitest';
import type { Note } from './notesStore.svelte.js';
import { notesInView, parseNoteView, NOTE_VIEWS } from './note-views.js';
import { searchUnresolvedNotes } from './note-search.js';

function note(
	id: string,
	extra: Partial<Pick<Note, 'resolved' | 'hidden' | 'replyTo' | 'body'>> = {}
): Note {
	return {
		id,
		anchor: { kind: 'prose', offset: 0 },
		author: 'Sam',
		body: 'text',
		createdAt: 1000,
		...extra
	};
}

const ids = (list: Note[]) => list.map((n) => n.id);

describe('notesInView', () => {
	// open, resolved, hidden-open, hidden-resolved
	const all: Note[] = [
		note('open'),
		note('done', { resolved: true }),
		note('hOpen', { hidden: true }),
		note('hDone', { resolved: true, hidden: true })
	];

	it('default shows unresolved and resolved, never hidden', () => {
		expect(ids(notesInView(all, 'default'))).toEqual(['open', 'done']);
	});

	it('unresolved shows only open, non-hidden notes', () => {
		expect(ids(notesInView(all, 'unresolved'))).toEqual(['open']);
	});

	it('resolved shows only resolved, non-hidden notes', () => {
		expect(ids(notesInView(all, 'resolved'))).toEqual(['done']);
	});

	it('hidden shows every hidden note, resolved or not', () => {
		expect(ids(notesInView(all, 'hidden'))).toEqual(['hOpen', 'hDone']);
	});

	it('each non-default view is exclusive: a note appears in exactly one of unresolved, resolved, hidden', () => {
		const counts = new Map<string, number>();
		for (const view of ['unresolved', 'resolved', 'hidden'] as const) {
			for (const n of notesInView(all, view)) counts.set(n.id, (counts.get(n.id) ?? 0) + 1);
		}
		for (const n of all) expect(counts.get(n.id)).toBe(1);
	});

	it('returns an empty list when nothing matches', () => {
		expect(notesInView([note('a')], 'hidden')).toEqual([]);
	});
});

describe('parseNoteView', () => {
	it('keeps every known view', () => {
		for (const v of NOTE_VIEWS) expect(parseNoteView(v)).toBe(v);
	});

	it('falls back to default for unknown or missing values', () => {
		expect(parseNoteView('bogus')).toBe('default');
		expect(parseNoteView(null)).toBe('default');
		expect(parseNoteView(undefined)).toBe('default');
	});
});

describe('search excludes hidden notes', () => {
	it('does not return a hidden note even when its body matches', () => {
		const list = [note('v', { body: 'liability cap' }), note('h', { body: 'liability cap', hidden: true })];
		expect(ids(searchUnresolvedNotes(list, 'liability'))).toEqual(['v']);
	});
});
