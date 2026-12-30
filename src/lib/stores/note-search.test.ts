import { describe, it, expect } from 'vitest';
import type { Note } from './notesStore.svelte.js';
import { searchUnresolvedNotes, matchSnippet } from './note-search.js';

function note(
	id: string,
	body: string,
	extra: Partial<Pick<Note, 'author' | 'resolved' | 'replyTo'>> = {}
): Note {
	return {
		id,
		anchor: { kind: 'prose', offset: 0 },
		author: 'Sam',
		body,
		createdAt: 1000,
		...extra
	};
}

const ids = (list: Note[]) => list.map((n) => n.id);

describe('searchUnresolvedNotes', () => {
	const notes: Note[] = [
		note('a', 'Liability cap is too low'),
		note('b', 'Payment within 30 days'),
		note('c', 'LIABILITY carve-out needed', { resolved: true }),
		note('d', 'Check liability again', { replyTo: 'b' })
	];

	it('returns nothing for a blank or whitespace phrase', () => {
		expect(searchUnresolvedNotes(notes, '')).toEqual([]);
		expect(searchUnresolvedNotes(notes, '   ')).toEqual([]);
	});

	it('matches the phrase case-insensitively', () => {
		expect(ids(searchUnresolvedNotes(notes, 'liability'))).toEqual(['a', 'd']);
		expect(ids(searchUnresolvedNotes(notes, 'LIABILITY CAP'))).toEqual(['a']);
	});

	it('ignores the surrounding whitespace of the phrase', () => {
		expect(ids(searchUnresolvedNotes(notes, '  30 days  '))).toEqual(['b']);
	});

	it('skips resolved notes', () => {
		expect(ids(searchUnresolvedNotes(notes, 'carve-out'))).toEqual([]);
	});

	it('includes replies', () => {
		expect(ids(searchUnresolvedNotes(notes, 'again'))).toEqual(['d']);
	});

	it('searches the body only, not the author', () => {
		const withAuthor = [note('x', 'Nothing relevant here', { author: 'Liability Team' })];
		expect(searchUnresolvedNotes(withAuthor, 'liability')).toEqual([]);
	});

	it('keeps the stored creation order', () => {
		const list = [note('first', 'term'), note('second', 'term'), note('third', 'term')];
		expect(ids(searchUnresolvedNotes(list, 'term'))).toEqual(['first', 'second', 'third']);
	});
});

describe('matchSnippet', () => {
	it('returns a short body unchanged', () => {
		expect(matchSnippet('Payment within 30 days', 'within')).toBe('Payment within 30 days');
	});

	it('collapses line breaks and runs of spaces', () => {
		expect(matchSnippet('one\n\n  two   three', 'two')).toBe('one two three');
	});

	it('cuts a long body around the match with ellipses', () => {
		const body = 'a'.repeat(100) + ' needle ' + 'b'.repeat(100);
		const snippet = matchSnippet(body, 'needle');
		expect(snippet.startsWith('…')).toBe(true);
		expect(snippet.endsWith('…')).toBe(true);
		expect(snippet).toContain('needle');
		expect(snippet.length).toBeLessThan(body.length);
	});

	it('shows the start of the body when there is no match', () => {
		expect(matchSnippet('Payment within 30 days', 'absent')).toBe('Payment within 30 days');
	});
});
