import { describe, it, expect } from 'vitest';
import {
	rowEntries,
	truncate,
	rowToText,
	filterEntries,
	selectionCopyText,
	notesForRow,
	rowNotesFor,
	PREVIEW_LIMIT,
	type NoteLike
} from './row-details.js';

describe('whole-row notes', () => {
	const notes: NoteLike[] = [
		{ id: 'c', body: 'cell', anchor: { kind: 'cell', sheet: 'S', column: 'A', rowIndex: 5 } },
		{ id: 'r', body: 'row', anchor: { kind: 'row', sheet: 'S', runs: [[4, 6]] } }
	];
	it('rowNotesFor lists the row notes on a row with their pane number', () => {
		expect(rowNotesFor(notes, 5, 'S')).toEqual([{ id: 'r', body: 'row', number: 2 }]);
		expect(rowNotesFor(notes, 9, 'S')).toEqual([]);
		expect(rowNotesFor(notes, 5, 'Other')).toEqual([]);
		expect(rowNotesFor(notes, null)).toEqual([]);
	});
	it('notesForRow stays per-column and ignores row notes', () => {
		expect([...notesForRow(notes, 5, 'S').keys()]).toEqual(['A']);
	});
});

describe('rowEntries', () => {
	it('follows column order and hides __ keys', () => {
		const e = rowEntries({ b: 2, a: 1, __rowIdx__: 5 }, ['a', 'b']);
		expect(e.map((x) => x.column)).toEqual(['a', 'b']);
		expect(e.map((x) => x.value)).toEqual(['1', '2']);
	});
	it('appends row keys missing from columns', () => {
		expect(rowEntries({ a: 1, z: 9 }, ['a']).map((x) => x.column)).toEqual(['a', 'z']);
	});
	it('falls back to key order without columns, and handles no row', () => {
		expect(rowEntries({ x: 1, y: 2 }).map((x) => x.column)).toEqual(['x', 'y']);
		expect(rowEntries(null)).toEqual([]);
	});
	it('marks null, undefined and blank values empty', () => {
		const e = rowEntries({ a: null, b: undefined, c: '  ', d: 0 }, ['a', 'b', 'c', 'd']);
		expect(e.map((x) => x.empty)).toEqual([true, true, true, false]);
		expect(e[3].value).toBe('0');
	});
	it('prefers Excel full values', () => {
		const e = rowEntries({ d: '01/02/2024' }, ['d'], { d: '01/02/2024 13:45:00' });
		expect(e[0].value).toBe('01/02/2024 13:45:00');
	});
});

describe('truncate', () => {
	it('leaves a value at the limit alone', () => {
		const v = 'x'.repeat(PREVIEW_LIMIT);
		expect(truncate(v)).toEqual({ text: v, cut: false });
	});
	it('cuts one past the limit', () => {
		const r = truncate('x'.repeat(PREVIEW_LIMIT + 1));
		expect(r.cut).toBe(true);
		expect(r.text.length).toBe(PREVIEW_LIMIT);
	});
});

describe('rowToText', () => {
	it('writes Column<TAB>Value lines on one line each', () => {
		const e = rowEntries({ a: 'one\ntwo', b: 'x\ty' }, ['a', 'b']);
		expect(rowToText(e)).toBe('a\tone two\nb\tx y');
	});
});

describe('selectionCopyText', () => {
	const e = rowEntries({ Name: 'A\nB', City: 'Nome', Zip: '' }, ['Name', 'City', 'Zip']);
	it('copies the full value of the selected cell', () => {
		expect(selectionCopyText(e, 'City')).toBe('Nome');
		expect(selectionCopyText(e, 'Zip')).toBe('');
	});
	it('copies the whole row, tab-separated on one line, for a row selection', () => {
		expect(selectionCopyText(e, null)).toBe('A B\tNome\t');
	});
	it('returns null when there is nothing to copy', () => {
		expect(selectionCopyText(e, 'Missing')).toBeNull();
		expect(selectionCopyText([], null)).toBeNull();
	});
});

describe('filterEntries', () => {
	const e = rowEntries({ Name: 'A', Email: '', Phone: '1' }, ['Name', 'Email', 'Phone']);
	it('filters by column name, case-insensitively', () => {
		expect(filterEntries(e, 'EM').map((x) => x.column)).toEqual(['Email']);
	});
	it('can hide empty values', () => {
		expect(filterEntries(e, '', true).map((x) => x.column)).toEqual(['Name', 'Phone']);
	});
	it('also matches the value, case-insensitively', () => {
		const w = rowEntries({ Name: 'Denali Foods', City: 'ANCHORAGE' }, ['Name', 'City']);
		expect(filterEntries(w, 'anchor').map((x) => x.column)).toEqual(['City']);
		expect(filterEntries(w, 'FOODS').map((x) => x.column)).toEqual(['Name']);
	});
});

describe('notesForRow', () => {
	const cell = (id: string, column: string, rowIndex: number, sheet = 'S1'): NoteLike => ({
		id,
		body: `body ${id}`,
		anchor: { kind: 'cell', sheet, column, rowIndex }
	});
	const notes: NoteLike[] = [
		cell('n1', 'a', 3),
		cell('n2', 'a', 3),
		cell('n3', 'b', 4),
		cell('n4', 'c', -1),
		cell('n5', 'd', 3, 'S2'),
		{ id: 'n6', body: 'p', anchor: { kind: 'prose', offset: 3 } }
	];
	it('groups several notes on one cell with their list numbers', () => {
		const m = notesForRow(notes, 3, 'S1');
		expect(m.get('a')?.map((n) => n.number)).toEqual([1, 2]);
		expect(m.size).toBe(1);
	});
	it('ignores other rows, column-level and prose notes, and other sheets', () => {
		expect(notesForRow(notes, 4, 'S1').has('b')).toBe(true);
		expect(notesForRow(notes, 3, 'S1').has('c')).toBe(false);
		expect(notesForRow(notes, 3, 'S1').has('d')).toBe(false);
	});
	it('skips the sheet check when none is given (CSV)', () => {
		expect(notesForRow(notes, 3).has('d')).toBe(true);
	});
	it('returns nothing without a row index', () => {
		expect(notesForRow(notes, null).size).toBe(0);
	});
});
