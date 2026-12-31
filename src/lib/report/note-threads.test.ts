import { describe, it, expect } from 'vitest';
import { compareThreadKeys, effectiveColours, repliesByRoot, rootIds, threadKeys, threadRoots, type ThreadNote } from './note-threads.js';

function note(overrides: Partial<ThreadNote>): ThreadNote {
	return { id: 'n', createdAt: 1000, ...overrides };
}

describe('effectiveColours', () => {
	it('gives an uncoloured reply its root colour', () => {
		const colours = effectiveColours([note({ id: 'p', color: 'red' }), note({ id: 'r', replyTo: 'p' })]);
		expect(colours.get('r')).toBe('red');
	});

	it('gives a reply to a reply its root colour', () => {
		const colours = effectiveColours([
			note({ id: 'p', color: 'green' }),
			note({ id: 'r1', replyTo: 'p' }),
			note({ id: 'r2', replyTo: 'r1' })
		]);
		expect(colours.get('r2')).toBe('green');
	});

	it("keeps a reply's own colour", () => {
		const colours = effectiveColours([note({ id: 'p', color: 'red' }), note({ id: 'r', replyTo: 'p', color: 'green' })]);
		expect(colours.get('r')).toBe('green');
	});

	it('leaves an uncoloured root and its replies uncoloured', () => {
		const colours = effectiveColours([note({ id: 'p' }), note({ id: 'r', replyTo: 'p' })]);
		expect(colours.get('p')).toBeUndefined();
		expect(colours.get('r')).toBeUndefined();
	});
});

describe('threadKeys and compareThreadKeys', () => {
	it('orders the newest root first, then replies oldest first, depth by depth', () => {
		const notes = [
			note({ id: 'old', createdAt: 100 }),
			note({ id: 'new', createdAt: 900 }),
			note({ id: 'r-late', replyTo: 'new', createdAt: 950 }),
			note({ id: 'r-early', replyTo: 'new', createdAt: 910 }),
			note({ id: 'deep', replyTo: 'r-early', createdAt: 920 })
		];
		const keys = threadKeys(notes);
		const sorted = [...notes].sort((a, b) => compareThreadKeys(keys.get(a.id)!, keys.get(b.id)!));
		expect(sorted.map((n) => n.id)).toEqual(['new', 'r-early', 'deep', 'r-late', 'old']);
	});
});

describe('rootIds, repliesByRoot and threadRoots', () => {
	it('lists every reply under its root at any depth, in thread order', () => {
		const notes = [
			note({ id: 'p' }),
			note({ id: 'r1', replyTo: 'p', createdAt: 2000 }),
			note({ id: 'r2', replyTo: 'r1', createdAt: 3000 }),
			note({ id: 'r3', replyTo: 'p', createdAt: 2500 })
		];
		expect(repliesByRoot(notes).get('p')!.map((n) => n.id)).toEqual(['r1', 'r2', 'r3']);
	});

	it('leaves a root with no replies out of the map', () => {
		expect(repliesByRoot([note({ id: 'p' })]).has('p')).toBe(false);
	});

	it('treats a reply whose parent is missing as its own root', () => {
		expect(rootIds([note({ id: 'orphan', replyTo: 'gone' })]).get('orphan')).toBe('orphan');
	});

	it('returns each top-level note with its replies, and no reply on its own', () => {
		const roots = threadRoots([note({ id: 'p' }), note({ id: 'r', replyTo: 'p' }), note({ id: 'q' })]);
		expect(roots.map((x) => x.root.id)).toEqual(['p', 'q']);
		expect(roots[0].replies.map((n) => n.id)).toEqual(['r']);
		expect(roots[1].replies).toEqual([]);
	});

	it('does not loop forever on a reply cycle', () => {
		const roots = rootIds([note({ id: 'a', replyTo: 'b' }), note({ id: 'b', replyTo: 'a' })]);
		expect(roots.has('a') && roots.has('b')).toBe(true);
	});
});
