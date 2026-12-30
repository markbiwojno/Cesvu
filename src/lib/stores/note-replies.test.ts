import { describe, it, expect } from 'vitest';
import type { Note } from './notesStore.svelte.js';
import { threadOrder, sameAuthor, removeThread, topLevelNumbers, replyPinStyle } from './note-replies.js';

function note(id: string, createdAt: number, author: string, replyTo?: string): Note {
	return {
		id,
		anchor: { kind: 'prose', offset: 0 },
		author,
		body: '',
		createdAt,
		...(replyTo ? { replyTo } : {})
	};
}

const ids = (list: Note[]) => list.map((n) => n.id);

describe('threadOrder', () => {
	it('places each reply directly after its parent, oldest reply first', () => {
		const list = [
			note('a', 1000, 'You'),
			note('b', 2000, 'You'),
			note('r2', 4000, 'Sam', 'a'),
			note('r1', 3000, 'Bea', 'a')
		];
		expect(ids(threadOrder(list))).toEqual(['a', 'r1', 'r2', 'b']);
	});

	it('keeps the given order of top-level notes', () => {
		const list = [note('x', 3000, 'You'), note('p', 1000, 'You'), note('q', 2000, 'Sam', 'p')];
		expect(ids(threadOrder(list))).toEqual(['x', 'p', 'q']);
	});

	it('treats a reply whose parent is missing as top-level', () => {
		expect(ids(threadOrder([note('o', 1000, 'Sam', 'gone')]))).toEqual(['o']);
	});

	it('nests a reply to a reply beneath its own parent', () => {
		const list = [note('a', 1000, 'You'), note('r', 2000, 'Sam', 'a'), note('rr', 3000, 'You', 'r')];
		expect(ids(threadOrder(list))).toEqual(['a', 'r', 'rr']);
	});

	it('keeps siblings grouped under their own parent at each depth', () => {
		const list = [
			note('a', 1000, 'You'),
			note('b', 2000, 'You'),
			note('ra', 3000, 'Sam', 'a'),
			note('rb', 4000, 'Bea', 'b'),
			note('rra', 5000, 'You', 'ra')
		];
		expect(ids(threadOrder(list))).toEqual(['a', 'ra', 'rra', 'b', 'rb']);
	});
});

describe('topLevelNumbers', () => {
	it('numbers top-level notes only, in order, skipping replies', () => {
		const list = [
			note('a', 1000, 'You'),
			note('r', 2000, 'Sam', 'a'),
			note('b', 3000, 'You'),
			note('rr', 4000, 'You', 'r')
		];
		expect(Object.fromEntries(topLevelNumbers(list))).toEqual({ a: 1, b: 2 });
	});
});

describe('replyPinStyle', () => {
	it('keeps the colour variables and darkens the pin', () => {
		const style = replyPinStyle('--pin-bg: #22c55e;');
		expect(style).toContain('--pin-bg: #22c55e;');
		expect(style).toContain('brightness(0.72)');
	});
});

describe('sameAuthor', () => {
	it('matches names ignoring case and surrounding spaces', () => {
		expect(sameAuthor('You', ' you ')).toBe(true);
	});

	it('does not match different names', () => {
		expect(sameAuthor('You', 'Sam')).toBe(false);
	});

	it('never matches empty names', () => {
		expect(sameAuthor('', '')).toBe(false);
		expect(sameAuthor('  ', '')).toBe(false);
	});
});

describe('removeThread', () => {
	const notes: Note[] = [
		note('a', 1000, 'You'),
		note('r1', 2000, 'Sam', 'a'),
		note('r2', 3000, 'Bea', 'a'),
		note('b', 4000, 'You')
	];

	it('removes a parent together with its replies', () => {
		expect(ids(removeThread(notes, 'a'))).toEqual(['b']);
	});

	it('removes only the reply when a reply is deleted', () => {
		expect(ids(removeThread(notes, 'r1'))).toEqual(['a', 'r2', 'b']);
	});

	it('removes every reply beneath a deleted note, however deep', () => {
		const deep = [
			note('a', 1000, 'You'),
			note('r', 2000, 'Sam', 'a'),
			note('rr', 3000, 'Bea', 'r'),
			note('rrr', 4000, 'You', 'rr'),
			note('b', 5000, 'You')
		];
		expect(ids(removeThread(deep, 'a'))).toEqual(['b']);
	});
});
