import { describe, it, expect } from 'vitest';
import type { Note } from './notesStore.svelte.js';
import { sortNotes, parseNoteSort, DEFAULT_NOTE_SORT, NOTE_SORTS, COLOR_PRIORITY } from './note-sort.js';

function note(id: string, createdAt: number, author: string, color?: Note['color']): Note {
	return {
		id,
		anchor: { kind: 'prose', offset: 0 },
		author,
		body: '',
		createdAt,
		...(color ? { color } : {})
	};
}

const notes: Note[] = [
	note('a', 1000, 'Sam', 'red'),
	note('b', 2000, 'alex'),
	note('c', 3000, 'Sam', 'green'),
	note('d', 4000, 'Bea')
];

const ids = (list: Note[]) => list.map((n) => n.id);

describe('sortNotes', () => {
	it('lists newest first', () => {
		expect(ids(sortNotes(notes, 'newest'))).toEqual(['d', 'c', 'b', 'a']);
	});

	it('lists oldest first', () => {
		expect(ids(sortNotes(notes, 'oldest'))).toEqual(['a', 'b', 'c', 'd']);
	});

	it('sorts by notetaker A-Z, newest first within an author', () => {
		// alex (b), Bea (d), then Sam: c (3000) before a (1000)
		expect(ids(sortNotes(notes, 'author'))).toEqual(['b', 'd', 'c', 'a']);
	});

	it('sorts by colour in palette order, newest first within a colour', () => {
		// yellow (no colour): d then b; green: c; red: a
		expect(ids(sortNotes(notes, 'color'))).toEqual(['d', 'b', 'c', 'a']);
	});

	it('does not change the input array', () => {
		const before = ids(notes);
		sortNotes(notes, 'author');
		expect(ids(notes)).toEqual(before);
	});
});

describe('sort options', () => {
	it('lists oldest first as the first and default option', () => {
		expect(NOTE_SORTS[0]).toBe(DEFAULT_NOTE_SORT);
		expect(NOTE_SORTS).toEqual(['oldest', 'newest', 'author', 'color']);
	});

	it('shows colour priority as yellow, green, red', () => {
		expect(COLOR_PRIORITY).toEqual(['yellow', 'green', 'red']);
	});
});

describe('parseNoteSort', () => {
	it('accepts the known sort modes', () => {
		expect(parseNoteSort('oldest')).toBe('oldest');
		expect(parseNoteSort('author')).toBe('author');
		expect(parseNoteSort('color')).toBe('color');
	});

	it('falls back to newest first for missing or unknown values', () => {
		expect(DEFAULT_NOTE_SORT).toBe('oldest');
		expect(parseNoteSort(null)).toBe('oldest');
		expect(parseNoteSort('alphabetical')).toBe('oldest');
		expect(parseNoteSort(3)).toBe('oldest');
	});
});
