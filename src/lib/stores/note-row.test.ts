import { describe, it, expect, beforeEach } from 'vitest';
import {
	buildRowAnchor,
	rowAnchorContains,
	rowAnchorCount,
	rowAnchorsIntersect,
	subtractRowAnchor,
	rowNoteAt,
	describeRows,
	pinCellOf
} from './note-range.js';
import { notesStore } from './notesStore.svelte.js';

describe('row anchor helpers', () => {
	it('builds sorted, merged runs from original row indexes', () => {
		expect(buildRowAnchor('S', [5, 3, 4, 10]).runs).toEqual([[3, 5], [10, 10]]);
		expect(rowAnchorCount(buildRowAnchor('S', [5, 3, 4, 10]))).toBe(4);
	});

	it('contains is sheet-aware', () => {
		const a = buildRowAnchor('S', [1, 2, 3]);
		expect(rowAnchorContains(a, 'S', 2)).toBe(true);
		expect(rowAnchorContains(a, 'S', 4)).toBe(false);
		expect(rowAnchorContains(a, 'Other', 2)).toBe(false);
	});

	it('intersects and subtracts', () => {
		const a = buildRowAnchor('S', [1, 2, 3, 4]);
		expect(rowAnchorsIntersect(a, buildRowAnchor('S', [4, 9]))).toBe(true);
		expect(rowAnchorsIntersect(a, buildRowAnchor('S', [8, 9]))).toBe(false);
		expect(rowAnchorsIntersect(a, buildRowAnchor('T', [1]))).toBe(false);
		expect(subtractRowAnchor(a, buildRowAnchor('S', [2, 3]))?.runs).toEqual([[1, 1], [4, 4]]);
		expect(subtractRowAnchor(a, buildRowAnchor('S', [1, 2, 3, 4]))).toBeNull();
		expect(subtractRowAnchor(a, buildRowAnchor('T', [1]))).toBe(a);
	});

	it('finds the first row note on a row with its pane number', () => {
		const notes = [
			{ id: 'a', anchor: { kind: 'cell' } },
			{ id: 'b', anchor: buildRowAnchor('S', [7]) }
		];
		expect(rowNoteAt(notes, 'S', 7)).toEqual({ id: 'b', num: 2 });
		expect(rowNoteAt(notes, 'S', 8)).toBeNull();
		expect(rowNoteAt(notes, 'T', 7)).toBeNull();
	});

	it('describes rows with 1-based numbers', () => {
		expect(describeRows(buildRowAnchor('S', [0]))).toBe('row 1');
		expect(describeRows(buildRowAnchor('S', [22, 23, 24]))).toBe('rows 23\u201325');
		expect(describeRows(buildRowAnchor('S', [1, 5, 9]))).toBe('3 rows');
	});

	it('draws no cell pin for a row note', () => {
		expect(pinCellOf(buildRowAnchor('S', [3]))).toBeNull();
	});
});

describe('notesStore row notes', () => {
	beforeEach(() => notesStore.clear());

	it('keeps cell and multi-cell notes on the rows', () => {
		const cell = notesStore.addNoteForCell('S', 'A', 3, 'cell note');
		const row = notesStore.addNoteForRows(buildRowAnchor('S', [2, 3, 4]), 'row note');
		const ids = notesStore.notes.map((n) => n.id);
		expect(ids).toContain(cell.id);
		expect(ids).toContain(row.id);
		expect(notesStore.notes).toHaveLength(2);
	});

	it('one note for many rows, stored once', () => {
		notesStore.addNoteForRows(buildRowAnchor('S', [1, 2, 3, 4, 5]));
		expect(notesStore.notes).toHaveLength(1);
		expect(notesStore.notes[0].anchor.kind).toBe('row');
	});

	it('a newer row note takes over rows from an older one; emptied notes go', () => {
		const first = notesStore.addNoteForRows(buildRowAnchor('S', [1, 2, 3]));
		notesStore.addNoteForRows(buildRowAnchor('S', [2]));
		const a = notesStore.notes.find((n) => n.id === first.id)!.anchor;
		expect(a.kind === 'row' && a.runs).toEqual([[1, 1], [3, 3]]);
		notesStore.addNoteForRows(buildRowAnchor('S', [1, 2, 3]));
		expect(notesStore.notes.find((n) => n.id === first.id)).toBeUndefined();
		// The [2] note was emptied too, so only the newest row note is left.
		expect(notesStore.notes).toHaveLength(1);
	});

	it('finds row notes touching a selection and on one row', () => {
		notesStore.addNoteForRows(buildRowAnchor('S', [10, 11]));
		expect(notesStore.rowNotesTouching(buildRowAnchor('S', [11, 12]))).toHaveLength(1);
		expect(notesStore.rowNotesTouching(buildRowAnchor('S', [20]))).toHaveLength(0);
		expect(notesStore.notesForRowIndex('S', 10)).toHaveLength(1);
		expect(notesStore.notesForRowIndex('S', 12)).toHaveLength(0);
	});

	it('is not picked up as a cell note, a column note or a multi-cell note', () => {
		notesStore.addNoteForRows(buildRowAnchor('S', [3]));
		expect(notesStore.notesForCell('S', 'A', 3)).toHaveLength(0);
		expect(notesStore.notesForColumn('S', 'A')).toHaveLength(0);
	});
});
