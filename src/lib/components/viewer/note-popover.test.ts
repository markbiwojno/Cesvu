import { describe, it, expect } from 'vitest';
import { noteScope, popoverNotes, MAX_POPOVER_NOTES, type PopoverSourceNote } from './note-popover.js';

const mk = (id: string, anchor: PopoverSourceNote['anchor'], body = 'b'): PopoverSourceNote => ({
	id,
	anchor,
	author: 'You',
	body,
	createdAt: 1700000000000
});

describe('noteScope', () => {
	it('describes cell, column, row and range anchors', () => {
		expect(noteScope({ kind: 'cell', column: 'Amount', rowIndex: 11 } as never)).toBe('Cell: Amount \u00b7 row 12');
		expect(noteScope({ kind: 'cell', column: 'Amount', rowIndex: -1 } as never)).toBe('Column: Amount');
		expect(noteScope({ kind: 'row', sheet: '', runs: [[4, 4]] } as never)).toBe('Row 5');
		expect(noteScope({ kind: 'prose', offset: 3 } as never)).toBe('');
	});
});

describe('popoverNotes', () => {
	it('keeps pane order and numbers by position in the full list', () => {
		const notes = [
			mk('a', { kind: 'prose' }),
			mk('b', { kind: 'cell', column: 'X', rowIndex: 0 } as never, 'second'),
			mk('c', { kind: 'cell', column: 'X', rowIndex: 0 } as never, 'third')
		];
		const r = popoverNotes(notes, ['c', 'b']);
		expect(r.items.map((i) => [i.id, i.num, i.body])).toEqual([['b', 2, 'second'], ['c', 3, 'third']]);
		expect(r.more).toBe(0);
	});

	it('caps the list and reports the remainder', () => {
		const notes = Array.from({ length: MAX_POPOVER_NOTES + 3 }, (_, i) => mk(`n${i}`, { kind: 'cell', column: 'X', rowIndex: -1 } as never));
		const r = popoverNotes(notes, notes.map((n) => n.id));
		expect(r.items).toHaveLength(MAX_POPOVER_NOTES);
		expect(r.more).toBe(3);
	});
});
