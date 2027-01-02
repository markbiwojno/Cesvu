import { describe, it, expect } from 'vitest';
import type { Note } from '$lib/stores/notesStore.svelte.js';
import { appendHistory, historyRows, snapshotOf } from '$lib/stores/note-history.js';

function note(id: string, body: string, color?: 'green' | 'red', history?: Note['history']): Note {
	return {
		id,
		anchor: { kind: 'prose', offset: 0 },
		author: 'Sam',
		body,
		createdAt: 1000,
		...(color ? { color } : {}),
		...(history ? { history } : {})
	};
}

describe('appendHistory', () => {
	it('adds an entry with the previous text when the body changed', () => {
		const before = [note('a', 'old text')];
		const snap = snapshotOf(before);
		const after = [note('a', 'new text')];
		const [out] = appendHistory(after, snap, 'Kim');
		expect(out.history).toEqual([{ editor: 'Kim', body: 'old text', color: 'yellow' }]);
		expect(out.body).toBe('new text');
	});

	it('adds an entry with the previous colour when only the colour changed', () => {
		const snap = snapshotOf([note('a', 'same', 'red')]);
		const [out] = appendHistory([note('a', 'same')], snap, 'Kim');
		expect(out.history).toEqual([{ editor: 'Kim', body: 'same', color: 'red' }]);
	});

	it('adds nothing when neither the text nor the colour changed', () => {
		const snap = snapshotOf([note('a', 'same', 'green')]);
		const [out] = appendHistory([note('a', 'same', 'green')], snap, 'Kim');
		expect(out.history).toBeUndefined();
	});

	it('records one entry when both the text and colour changed', () => {
		const snap = snapshotOf([note('a', 'old', 'green')]);
		const [out] = appendHistory([note('a', 'new')], snap, 'Kim');
		expect(out.history).toEqual([{ editor: 'Kim', body: 'old', color: 'green' }]);
	});

	it('adds nothing for a note with no snapshot (created since the last export)', () => {
		const snap = snapshotOf([]);
		const [out] = appendHistory([note('a', 'typed after export')], snap, 'Kim');
		expect(out.history).toBeUndefined();
	});

	it('appends to existing history, oldest first', () => {
		const snap = snapshotOf([note('a', 'v2')]);
		const existing = [{ editor: 'Sam', body: 'v1', color: 'yellow' as const }];
		const [out] = appendHistory([note('a', 'v3', undefined, existing)], snap, 'Kim');
		expect(out.history).toEqual([
			{ editor: 'Sam', body: 'v1', color: 'yellow' },
			{ editor: 'Kim', body: 'v2', color: 'yellow' }
		]);
	});
});

describe('hidden state in history', () => {
	it('records a hide as a change, holding the shown state', () => {
		const snap = snapshotOf([note('a', 'same')]);
		const hiddenNote = { ...note('a', 'same'), hidden: true };
		const [out] = appendHistory([hiddenNote], snap, 'Kim');
		expect(out.history).toEqual([{ editor: 'Kim', body: 'same', color: 'yellow' }]);
	});

	it('records a restore as a change, holding the hidden state', () => {
		const snap = snapshotOf([{ ...note('a', 'same'), hidden: true }]);
		const [out] = appendHistory([note('a', 'same')], snap, 'Kim');
		expect(out.history).toEqual([{ editor: 'Kim', body: 'same', color: 'yellow', hidden: true }]);
	});

	it('flags a hide step in the rows', () => {
		const rows = historyRows([{ editor: 'Kim', body: 'same', color: 'yellow' }], { body: 'same', hidden: true });
		expect(rows[0].hidden).toBe(false);
		expect(rows[0].hiddenChanged).toBe(true);
	});
});

describe('historyRows', () => {
	it('shows each earlier body, and flags a colour change only where the colour actually changed', () => {
		const rows = historyRows(
			[
				{ editor: 'Sam', body: 'v1', color: 'yellow' },
				{ editor: 'Kim', body: 'v2', color: 'red' }
			],
			{ body: 'v3', color: 'red' }
		);
		expect(rows).toEqual([
			{ editor: 'Sam', body: 'v1', color: 'yellow', colorChanged: true, hidden: false, hiddenChanged: false },
			{ editor: 'Kim', body: 'v2', color: 'red', colorChanged: false, hidden: false, hiddenChanged: false }
		]);
	});
});
