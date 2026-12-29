import { describe, it, expect } from 'vitest';
import type { Note } from './notesStore.svelte.js';
import {
	sortNotes,
	parseNoteSort,
	DEFAULT_NOTE_SORT,
	NOTE_SORTS,
	COLOR_SORT_ORDERS
} from './note-sort.js';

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

	it('sorts by colour in red, yellow, green order', () => {
		// red: a; yellow: d then b; green: c
		expect(ids(sortNotes(notes, 'colorRYG'))).toEqual(['a', 'd', 'b', 'c']);
	});

	it('sorts by colour in yellow, red, green order', () => {
		// yellow: d then b; red: a; green: c
		expect(ids(sortNotes(notes, 'colorYRG'))).toEqual(['d', 'b', 'a', 'c']);
	});

	it('sorts by colour in green, yellow, red order', () => {
		// green: c; yellow: d then b; red: a
		expect(ids(sortNotes(notes, 'colorGYR'))).toEqual(['c', 'd', 'b', 'a']);
	});

	it('sorts by notetaker Z-A, newest first within an author', () => {
		// Sam: c (3000) before a (1000); Bea (d); alex (b)
		expect(ids(sortNotes(notes, 'authorZA'))).toEqual(['c', 'a', 'd', 'b']);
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
		expect(NOTE_SORTS).toEqual([
			'oldest',
			'newest',
			'author',
			'authorZA',
			'colorRYG',
			'colorYRG',
			'colorGYR'
		]);
	});

	it('gives each colour sort its own priority list', () => {
		expect(COLOR_SORT_ORDERS.colorRYG).toEqual(['red', 'yellow', 'green']);
		expect(COLOR_SORT_ORDERS.colorYRG).toEqual(['yellow', 'red', 'green']);
		expect(COLOR_SORT_ORDERS.colorGYR).toEqual(['green', 'yellow', 'red']);
		expect(COLOR_SORT_ORDERS.oldest).toBeUndefined();
	});
});

describe('parseNoteSort', () => {
	it('accepts the known sort modes', () => {
		expect(parseNoteSort('oldest')).toBe('oldest');
		expect(parseNoteSort('author')).toBe('author');
		expect(parseNoteSort('color')).toBe('oldest');
		expect(parseNoteSort('colorRYG')).toBe('colorRYG');
	});

	it('falls back to oldest first for missing or unknown values', () => {
		expect(DEFAULT_NOTE_SORT).toBe('oldest');
		expect(parseNoteSort(null)).toBe('oldest');
		expect(parseNoteSort('alphabetical')).toBe('oldest');
		expect(parseNoteSort(3)).toBe('oldest');
	});
});
