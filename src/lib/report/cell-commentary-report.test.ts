import { describe, it, expect } from 'vitest';
import {
	buildCellCommentaryRows,
	sheetsWithCellNotes,
	formatCellContent,
	formatRowNumber,
	buildCellCommentarySection,
	buildCellCommentaryBlocks,
	buildCellCommentaryBlockSection,
	authorToShow,
	AUTHOR_INK_HEX,
	countSectionNotes,
	formatNoteTime,
	type CellCommentaryRow
} from './cell-commentary-report.js';
import { DEFAULT_PALETTE, explicitPalette } from '$lib/stores/note-colors.js';
import type { Note } from '$lib/stores/notesStore.svelte.js';
import type { Sheet } from '$lib/data/workbook.js';

function cellNote(overrides: Partial<Note> = {}): Note {
	return {
		id: 'note-1',
		anchor: { kind: 'cell', sheet: 'Sheet1', column: 'Name', rowIndex: 0 },
		author: 'You',
		body: 'Looks off',
		createdAt: 1000,
		...overrides
	};
}

function proseNote(overrides: Partial<Note> = {}): Note {
	return {
		id: 'note-prose',
		anchor: { kind: 'prose', offset: 42 },
		author: 'You',
		body: 'A prose note',
		createdAt: 500,
		...overrides
	};
}

const sheet: Sheet = {
	name: 'Sheet1',
	headers: ['Name', 'Amount'],
	rows: [
		{ Name: 'Alice', Amount: '100' },
		{ Name: 'Bob', Amount: '200' }
	],
	rowCount: 2
};

describe('buildCellCommentaryRows', () => {
	it('resolves cell content and 1-based row number for a row-anchored note', () => {
		const notes = [cellNote({ anchor: { kind: 'cell', sheet: 'Sheet1', column: 'Name', rowIndex: 0 } })];
		const rows = buildCellCommentaryRows(notes, [sheet], null);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			sheet: 'Sheet1',
			column: 'Name',
			rowIndex: 0,
			rowNumber: 1,
			cellContent: 'Alice',
			noteBody: 'Looks off'
		});
	});

	it('includes column-level notes (rowIndex -1) with null row/cell content', () => {
		const notes = [cellNote({ anchor: { kind: 'cell', sheet: 'Sheet1', column: 'Amount', rowIndex: -1 } })];
		const rows = buildCellCommentaryRows(notes, [sheet], null);
		expect(rows).toHaveLength(1);
		expect(rows[0].rowNumber).toBeNull();
		expect(rows[0].cellContent).toBeNull();
	});

	it('excludes prose notes entirely', () => {
		const notes = [proseNote(), cellNote()];
		const rows = buildCellCommentaryRows(notes, [sheet], null);
		expect(rows).toHaveLength(1);
	});

	it('filters to a single sheet when sheetFilter is set', () => {
		const notes = [
			cellNote({ id: 'a', anchor: { kind: 'cell', sheet: 'Sheet1', column: 'Name', rowIndex: 0 } }),
			cellNote({ id: 'b', anchor: { kind: 'cell', sheet: 'Sheet2', column: 'X', rowIndex: 0 } })
		];
		const rows = buildCellCommentaryRows(notes, [sheet], 'Sheet1');
		expect(rows).toHaveLength(1);
		expect(rows[0].sheet).toBe('Sheet1');
	});

	it('sorts newest first regardless of input order', () => {
		const notes = [
			cellNote({ id: 'old', createdAt: 100, body: 'old note' }),
			cellNote({ id: 'new', createdAt: 999, body: 'new note' }),
			cellNote({ id: 'mid', createdAt: 500, body: 'mid note' })
		];
		const rows = buildCellCommentaryRows(notes, [sheet], null);
		expect(rows.map((r) => r.noteBody)).toEqual(['new note', 'mid note', 'old note']);
	});

	it('handles an unresolvable sheet/row gracefully (null cell content)', () => {
		const notes = [cellNote({ anchor: { kind: 'cell', sheet: 'Missing', column: 'X', rowIndex: 5 } })];
		const rows = buildCellCommentaryRows(notes, [sheet], null);
		expect(rows[0].cellContent).toBeNull();
	});
});

describe('sheetsWithCellNotes', () => {
	it('returns distinct sheet names from cell-anchored notes only', () => {
		const notes = [
			cellNote({ anchor: { kind: 'cell', sheet: 'Sheet1', column: 'A', rowIndex: 0 } }),
			cellNote({ anchor: { kind: 'cell', sheet: 'Sheet2', column: 'B', rowIndex: 0 } }),
			cellNote({ anchor: { kind: 'cell', sheet: 'Sheet1', column: 'C', rowIndex: 1 } }),
			proseNote()
		];
		expect(sheetsWithCellNotes(notes)).toEqual(['Sheet1', 'Sheet2']);
	});
});

describe('formatCellContent / formatRowNumber', () => {
	it('formats a row-anchored note normally', () => {
		const row: CellCommentaryRow = {
			sheet: 'S', column: 'C', rowIndex: 0, rowNumber: 1,
			cellContent: 'Alice', noteBody: 'x', author: 'You', createdAt: 0
		};
		expect(formatCellContent(row)).toBe('Alice');
		expect(formatRowNumber(row)).toBe('1');
	});

	it('formats a column-level note as "(whole column)" / "—"', () => {
		const row: CellCommentaryRow = {
			sheet: 'S', column: 'C', rowIndex: -1, rowNumber: null,
			cellContent: null, noteBody: 'x', author: 'You', createdAt: 0
		};
		expect(formatCellContent(row)).toBe('(whole column)');
		expect(formatRowNumber(row)).toBe('—');
	});

	it('says "(row not available)" when the row could not be looked up, never "(blank)"', () => {
		const row: CellCommentaryRow = {
			sheet: 'S', column: 'C', rowIndex: 9, rowNumber: 10,
			cellContent: null, noteBody: 'x', author: 'You', createdAt: 0
		};
		expect(formatCellContent(row)).toBe('(row not available)');
	});

	it('formats an empty/blank cell value as "(blank)"', () => {
		const row: CellCommentaryRow = {
			sheet: 'S', column: 'C', rowIndex: 0, rowNumber: 1,
			cellContent: '', noteBody: 'x', author: 'You', createdAt: 0
		};
		expect(formatCellContent(row)).toBe('(blank)');
	});
});

describe('buildCellCommentarySection', () => {
	it('builds a table section with the expected columns and cell values', () => {
		const rows: CellCommentaryRow[] = [
			{
				sheet: 'Sheet1', column: 'Name', rowIndex: 0, rowNumber: 1,
				cellContent: 'Alice', noteBody: 'Check this', author: 'You', createdAt: 1
			}
		];
		const section = buildCellCommentarySection(rows);
		expect(section.heading).toBe('Cell Commentary');
		expect(section.columns).toEqual(['Sheet', 'Column', 'Row', 'Cell Content', 'Note', 'Color']);
		expect(section.lines).toEqual([
			{
				kind: 'data',
				cells: ['Sheet1', 'Name', '1', 'Alice', 'Check this', ''],
				swatch: { column: 5, hex: '#ffeb4d', edge: '#b88c00' }
			}
		]);
	});

	it('falls back to "(empty note)" for a note with no body text', () => {
		const rows: CellCommentaryRow[] = [
			{
				sheet: 'Sheet1', column: 'Name', rowIndex: 0, rowNumber: 1,
				cellContent: 'Alice', noteBody: '', author: 'You', createdAt: 1
			}
		];
		const section = buildCellCommentarySection(rows);
		expect(section.lines[0]).toEqual({
			kind: 'data',
			cells: ['Sheet1', 'Name', '1', 'Alice', '(empty note)', ''],
			swatch: { column: 5, hex: '#ffeb4d', edge: '#b88c00' }
		});
	});
});

describe('color column in the compact list', () => {
	const sheet: Sheet = { name: 'Sheet1', headers: ['Name'], rows: [{ Name: 'Alice' }], rowCount: 1 };
	const swatchOf = (color: 'green' | 'red' | undefined) => {
		const n = cellNote({ color, anchor: { kind: 'cell', sheet: 'Sheet1', column: 'Name', rowIndex: 0 } });
		const line = buildCellCommentarySection(buildCellCommentaryRows([n], [sheet], null)).lines[0];
		return line.kind === 'data' ? line.swatch : undefined;
	};

	it('fills the square with the green note colour', () => {
		expect(swatchOf('green')?.hex).toBe(explicitPalette('green')!.bg);
		expect(swatchOf('green')?.edge).toBe(explicitPalette('green')!.edge);
	});

	it('fills the square with the red note colour', () => {
		expect(swatchOf('red')?.hex).toBe(explicitPalette('red')!.bg);
		expect(swatchOf('red')?.edge).toBe(explicitPalette('red')!.edge);
	});

	it('fills an uncoloured note with the bright PDF yellow, not the app pin colour', () => {
		expect(swatchOf(undefined)?.hex).toBe('#ffeb4d');
		expect(swatchOf(undefined)?.hex).not.toBe(DEFAULT_PALETTE.bg);
	});

	it('puts the color column last, after the Author column when there is one', () => {
		const mk = (author: string, rowIndex: number): Note =>
			cellNote({ id: author + rowIndex, author, anchor: { kind: 'cell', sheet: 'Sheet1', column: 'Name', rowIndex }, createdAt: rowIndex + 1 });
		const sec = buildCellCommentarySection(buildCellCommentaryRows([mk('You', 0), mk('Dana Park', 1)], [sheet], null));
		expect(sec.columns[sec.columns.length - 1]).toBe('Color');
		expect(sec.columns).toContain('Author');
		for (const l of sec.lines) {
			expect(l.kind === 'data' && l.cells.length === sec.columns.length).toBe(true);
			expect(l.kind === 'data' && l.swatch?.column).toBe(sec.columns.length - 1);
		}
	});
});

describe('buildCellCommentaryBlocks (row-context layout)', () => {
	const wide: Sheet = {
		name: 'Sheet1',
		headers: ['Name', 'Amount', 'Region'],
		rows: [
			{ Name: 'Alice', Amount: '100', Region: 'North' },
			{ Name: 'Bob', Amount: '', Region: 'South' },
			{ Name: 'Cara', Amount: '300', Region: 'East' }
		],
		rowCount: 3
	};
	const at = (column: string, rowIndex: number, over: Partial<Note> = {}): Note =>
		cellNote({ anchor: { kind: 'cell', sheet: 'Sheet1', column, rowIndex }, ...over });

	it('carries the whole row in column order and marks the commented cell', () => {
		const [b] = buildCellCommentaryBlocks([at('Amount', 0, { body: 'Check this' })], [wide], null);
		expect(b.heading).toBe('Sheet1 - Row 1');
		expect(b.headers).toEqual(['Name', 'Amount', 'Region']);
		expect(b.values).toEqual(['Alice', '100', 'North']);
		expect(b.highlighted).toEqual([1]);
		expect(b.comments).toHaveLength(1);
		expect(b.comments[0].text).toBe('Check this');
		expect(b.comments[0].label).toContain('Comment on Amount');
	});

	it('puts comments from several cells of one row in one block, with each cell marked', () => {
		const notes = [at('Name', 0, { id: 'a', createdAt: 100, body: 'first' }), at('Region', 0, { id: 'b', createdAt: 200, body: 'second' })];
		const blocks = buildCellCommentaryBlocks(notes, [wide], null);
		expect(blocks).toHaveLength(1);
		expect(blocks[0].highlighted).toEqual([0, 2]);
		expect(blocks[0].comments.map((c) => c.text)).toEqual(['first', 'second']);
	});
	it('indents a second note on the same cell, not notes on other cells', () => {
		const notes = [
			at('Amount', 0, { id: 'a', createdAt: 100, body: 'first' }),
			at('Amount', 0, { id: 'b', createdAt: 200, body: 'second' }),
			at('Region', 0, { id: 'c', createdAt: 300, body: 'other' })
		];
		const [b] = buildCellCommentaryBlocks(notes, [wide], null);
		expect(b.comments.map((c) => c.text)).toEqual(['second', 'first', 'other']);
		expect(b.comments.map((c) => c.indent ?? false)).toEqual([false, true, false]);
	});

	it('groups interleaved notes by cell in column order, newest first in each cell, indenting repeats', () => {
		const notes = [
			at('Amount', 0, { id: 'red', createdAt: 100, body: 'red' }),
			at('Name', 0, { id: 'green', createdAt: 200, body: 'green' }),
			at('Amount', 0, { id: 'yellow', createdAt: 300, body: 'yellow' })
		];
		const [b] = buildCellCommentaryBlocks(notes, [wide], null);
		expect(b.comments.map((c) => c.text)).toEqual(['green', 'yellow', 'red']);
		expect(b.comments.map((c) => c.indent ?? false)).toEqual([false, false, true]);
	});




	it('puts two comments on the same cell in one block with one yellow cell, newest first', () => {
		const notes = [at('Amount', 2, { id: 'a', createdAt: 900, body: 'later' }), at('Amount', 2, { id: 'b', createdAt: 100, body: 'earlier' })];
		const [b] = buildCellCommentaryBlocks(notes, [wide], null);
		expect(b.highlighted).toEqual([1]);
		expect(b.comments.map((c) => c.text)).toEqual(['later', 'earlier']);
	});

	it('orders blocks newest first, by their newest comment', () => {
		const notes = [at('Name', 0, { id: 'a', createdAt: 100, body: 'old row' }), at('Name', 1, { id: 'b', createdAt: 500, body: 'new row' }), at('Region', 0, { id: 'c', createdAt: 300, body: 'second on old row' })];
		const blocks = buildCellCommentaryBlocks(notes, [wide], null);
		expect(blocks.map((b) => b.heading)).toEqual(['Sheet1 - Row 2', 'Sheet1 - Row 1']);
	});

	it('shows a blank commented cell as (blank) and does not turn blank cells elsewhere into text', () => {
		const [b] = buildCellCommentaryBlocks([at('Amount', 1)], [wide], null);
		expect(b.values).toEqual(['Bob', '(blank)', 'South']);
	});

	it('says so when the row is not available, and still keeps the comment', () => {
		const [b] = buildCellCommentaryBlocks([at('Amount', 500, { body: 'far row' })], [wide], null);
		expect(b.heading).toContain('Row 501');
		expect(b.heading).toContain('row not available');
		expect(b.values).toEqual(['(row not available)']);
		expect(b.comments[0].text).toBe('far row');
	});

	it('puts column-level notes in their own blocks after the row blocks', () => {
		const notes = [at('Amount', -1, { id: 'c', createdAt: 9999, body: 'whole column' }), at('Name', 0, { id: 'r', createdAt: 1, body: 'one row' })];
		const blocks = buildCellCommentaryBlocks(notes, [wide], null);
		expect(blocks).toHaveLength(2);
		expect(blocks[0].heading).toBe('Sheet1 - Row 1');
		expect(blocks[1].heading).toBe('Sheet1 - whole column');
		expect(blocks[1].headers).toEqual(['Amount']);
		expect(blocks[1].highlighted).toEqual([0]);
	});

	it('keeps a note on a column the sheet no longer has, marking it at the end of the row', () => {
		const [b] = buildCellCommentaryBlocks([at('Gone', 0, { body: 'old column' })], [wide], null);
		expect(b.headers).toEqual(['Name', 'Amount', 'Region', 'Gone']);
		expect(b.highlighted).toEqual([3]);
	});

	it('respects the sheet filter and ignores prose notes', () => {
		const notes = [at('Name', 0), cellNote({ id: 'x', anchor: { kind: 'cell', sheet: 'Sheet2', column: 'Z', rowIndex: 0 } }), proseNote()];
		expect(buildCellCommentaryBlocks(notes, [wide], 'Sheet1')).toHaveLength(1);
	});

	it('does not mix the same row number on two sheets', () => {
		const other: Sheet = { name: 'Other', headers: ['K'], rows: [{ K: 'zz' }], rowCount: 1 };
		const notes = [at('Name', 0, { id: 'a' }), cellNote({ id: 'b', anchor: { kind: 'cell', sheet: 'Other', column: 'K', rowIndex: 0 } })];
		expect(buildCellCommentaryBlocks(notes, [wide, other], null)).toHaveLength(2);
	});

	it('prints the same time text for the same note every time (UTC)', () => {
		expect(formatNoteTime(Date.UTC(2026, 10, 3, 9, 15))).toBe('2026-11-03 09:15 UTC');
	});

	it('counts notes in either layout', () => {
		const notes = [at('Name', 0, { id: 'a' }), at('Region', 0, { id: 'b' }), at('Name', 1, { id: 'c' })];
		const block = buildCellCommentaryBlockSection(buildCellCommentaryBlocks(notes, [wide], null));
		expect(countSectionNotes(block)).toBe(3);
		expect(block.commentBlocks).toHaveLength(2);
		const compact = buildCellCommentarySection(buildCellCommentaryRows(notes, [wide], null));
		expect(countSectionNotes(compact)).toBe(3);
	});
});

describe('authorToShow', () => {
	it('hides the default author "You" however it is spelled, and a blank author', () => {
		for (const a of ['You', 'you', ' YOU ', 'You  ', '', '   ', null, undefined]) expect(authorToShow(a), String(a)).toBeNull();
	});
	it('returns any other name, tidied', () => {
		expect(authorToShow('Dana Park')).toBe('Dana Park');
		expect(authorToShow('  Dana   Park ')).toBe('Dana Park');
		expect(authorToShow('Younes')).toBe('Younes');
		expect(authorToShow('Your Team')).toBe('Your Team');
	});
});

describe('author in the row-context layout', () => {
	const s: Sheet = { name: 'Sheet1', headers: ['A', 'B'], rows: [{ A: '1', B: '2' }, { A: '3', B: '4' }], rowCount: 2 };
	const by = (author: string, rowIndex: number, createdAt: number): Note =>
		cellNote({ id: author + rowIndex + createdAt, author, anchor: { kind: 'cell', sheet: 'Sheet1', column: 'A', rowIndex }, createdAt });

	it('leaves "by" off notes by "You" and keeps the label free of the author', () => {
		const [b] = buildCellCommentaryBlocks([by('You', 0, 1)], [s], null);
		expect(b.comments[0].by).toBeUndefined();
		expect(b.comments[0].label).not.toContain('You');
	});
	it('sets "by" for another author, per note', () => {
		const blocks = buildCellCommentaryBlocks([by('Dana Park', 0, 100), by('You', 0, 200), by('Lee', 0, 300)], [s], null);
		expect(blocks[0].comments.map((c) => c.by)).toEqual(['Lee', undefined, 'Dana Park']);
	});
	it('treats a blank author like the default (no "Unknown")', () => {
		const [b] = buildCellCommentaryBlocks([by('', 0, 1)], [s], null);
		expect(b.comments[0].by).toBeUndefined();
		expect(JSON.stringify(b)).not.toContain('Unknown');
	});
});

describe('author in the compact list', () => {
	const s: Sheet = { name: 'Sheet1', headers: ['A'], rows: [{ A: '1' }, { A: '2' }], rowCount: 2 };
	const mk = (author: string, rowIndex: number): Note =>
		cellNote({ id: author + rowIndex, author, anchor: { kind: 'cell', sheet: 'Sheet1', column: 'A', rowIndex }, createdAt: rowIndex + 1 });

	it('adds no Author column when every note is by "You"', () => {
		const sec = buildCellCommentarySection(buildCellCommentaryRows([mk('You', 0), mk('you', 1)], [s], null));
		expect(sec.columns).toEqual(['Sheet', 'Column', 'Row', 'Cell Content', 'Note', 'Color']);
		expect(sec.lines.every((l) => l.kind === 'data' && l.cells.length === 6 && l.cellColors === undefined)).toBe(true);
	});
	it('adds an Author column when any note is by someone else; "You" rows stay blank there', () => {
		const sec = buildCellCommentarySection(buildCellCommentaryRows([mk('You', 0), mk('Dana Park', 1)], [s], null));
		expect(sec.columns).toEqual(['Sheet', 'Column', 'Row', 'Cell Content', 'Note', 'Author', 'Color']);
		const dana = sec.lines.find((l) => l.kind === 'data' && l.cells[5] === 'By: Dana Park');
		const you = sec.lines.find((l) => l.kind === 'data' && l.cells[5] === '');
		expect(dana).toBeDefined();
		expect(you).toBeDefined();
		expect(dana && dana.kind === 'data' ? dana.cellColors?.[5] : null).toBe(AUTHOR_INK_HEX);
		expect(you && you.kind === 'data' ? you.cellColors?.[5] : 'x').toBeNull();
	});
});

describe('order: newest comment first (default) or by row', () => {
	const two = (name: string, n: number): Sheet => ({ name, headers: ['A', 'B', 'C'], rows: Array.from({ length: n }, (_, i) => ({ A: name + 'a' + i, B: name + 'b' + i, C: name + 'c' + i })), rowCount: n });
	const s1 = two('First', 12);
	const s2 = two('Second', 12);
	const at = (sheet: string, column: string, rowIndex: number, createdAt: number, body = 'x'): Note =>
		cellNote({ id: `${sheet}${column}${rowIndex}${createdAt}`, body, createdAt, anchor: { kind: 'cell', sheet, column, rowIndex } });
	const headings = (notes: Note[], order?: 'newest' | 'row', sheets = [s1, s2]) => buildCellCommentaryBlocks(notes, sheets, null, order).map((b) => b.heading);

	// The newest comment is on the highest row, so the two orders give opposite sequences.
	const scrambled = [at('First', 'A', 9, 900), at('First', 'A', 2, 100), at('First', 'A', 5, 500)];

	it('keeps newest first as the default, with or without saying so', () => {
		expect(headings(scrambled)).toEqual(['First - Row 10', 'First - Row 6', 'First - Row 3']);
		expect(headings(scrambled, 'newest')).toEqual(headings(scrambled));
		expect(buildCellCommentaryRows(scrambled, [s1], null).map((r) => r.rowNumber)).toEqual([10, 6, 3]);
	});

	it('orders blocks by row, lowest first', () => {
		expect(headings(scrambled, 'row')).toEqual(['First - Row 3', 'First - Row 6', 'First - Row 10']);
		const other = [at('First', 'A', 2, 100), at('First', 'A', 9, 900), at('First', 'A', 5, 500)];
		expect(headings(other, 'newest')).toEqual(['First - Row 10', 'First - Row 6', 'First - Row 3']);
		expect(headings(other, 'row')).toEqual(['First - Row 3', 'First - Row 6', 'First - Row 10']);
	});

	it('compares rows as numbers, not text (row 10 after row 9, not after row 1)', () => {
		const notes = [at('First', 'A', 9, 1), at('First', 'A', 0, 2), at('First', 'A', 10, 3), at('First', 'A', 1, 4)];
		expect(buildCellCommentaryRows(notes, [s1], null, 'row').map((r) => r.rowNumber)).toEqual([1, 2, 10, 11]);
	});

	it('puts one sheet after another in tab order, and a sheet the workbook lacks last', () => {
		const notes = [at('Second', 'A', 0, 900), at('Gone', 'A', 0, 800), at('First', 'A', 8, 100), at('First', 'A', 1, 200)];
		expect(headings(notes, 'row')).toEqual(['First - Row 2', 'First - Row 9', 'Second - Row 1', 'Gone - Row 1 (row not available: it is not in the sheet kept for display)']);
		expect(headings(notes, 'row', [s2, s1])[0]).toBe('Second - Row 1');
	});

	it('does not mix the same row on different sheets', () => {
		const notes = [at('Second', 'A', 3, 1), at('First', 'A', 3, 2)];
		expect(headings(notes, 'row')).toEqual(['First - Row 4', 'Second - Row 4']);
	});

	it('lists several notes on one row by column position, then oldest first (compact list)', () => {
		const notes = [at('First', 'C', 4, 300, 'c'), at('First', 'A', 4, 700, 'a-late'), at('First', 'A', 4, 100, 'a-early'), at('First', 'B', 4, 200, 'b')];
		expect(buildCellCommentaryRows(notes, [s1], null, 'row').map((r) => r.noteBody)).toEqual(['a-early', 'a-late', 'b', 'c']);
	});

	it('groups the comments inside one block by cell in column order, whatever the order', () => {
		const notes = [at('First', 'A', 4, 700, 'late'), at('First', 'C', 4, 100, 'early')];
		for (const order of ['newest', 'row'] as const) {
			expect(buildCellCommentaryBlocks(notes, [s1], null, order)[0].comments.map((c) => c.text)).toEqual(['late', 'early']);
		}
	});

	it('keeps column-level notes at the end in both orders, by column position when ordering by row', () => {
		const notes = [at('First', 'C', -1, 999, 'col C'), at('First', 'A', -1, 5, 'col A'), at('First', 'A', 7, 1, 'row 8'), at('First', 'A', 0, 2, 'row 1')];
		const row = buildCellCommentaryBlocks(notes, [s1], null, 'row').map((b) => b.heading);
		expect(row).toEqual(['First - Row 1', 'First - Row 8', 'First - whole column', 'First - whole column']);
		expect(buildCellCommentaryBlocks(notes, [s1], null, 'row').slice(2).map((b) => b.headers[0])).toEqual(['A', 'C']);
		expect(buildCellCommentaryBlocks(notes, [s1], null, 'newest').slice(2).map((b) => b.headers[0])).toEqual(['C', 'A']);
		expect(buildCellCommentaryRows(notes, [s1], null, 'row').map((r) => r.rowNumber)).toEqual([1, 8, null, null]);
	});

	it('still sorts rows that are past the display buffer (not available) by their row number', () => {
		const notes = [at('First', 'A', 500, 1), at('First', 'A', 3, 2)];
		expect(headings(notes, 'row')[0]).toBe('First - Row 4');
		expect(headings(notes, 'row')[1]).toContain('Row 501');
	});

	it('applies the sheet filter in both orders and does not change how many notes there are', () => {
		const notes = [at('First', 'A', 5, 1), at('Second', 'A', 1, 2), at('First', 'B', 2, 3)];
		for (const order of ['newest', 'row'] as const) {
			expect(buildCellCommentaryBlocks(notes, [s1, s2], 'First', order)).toHaveLength(2);
			const all = buildCellCommentaryRows(notes, [s1, s2], null, order);
			expect(all).toHaveLength(3);
		}
	});
});

describe('sort by color or author (the Order breaks ties)', () => {
	const sheet3: Sheet = { name: 'Sheet1', headers: ['Name'], rows: [{ Name: 'a' }, { Name: 'b' }, { Name: 'c' }], rowCount: 3 };
	const note = (rowIndex: number, o: Partial<Note>): Note =>
		cellNote({ id: `n${rowIndex}-${o.createdAt}`, anchor: { kind: 'cell', sheet: 'Sheet1', column: 'Name', rowIndex }, ...o });

	it('sorts red, then yellow, then green, and keeps newest first within a color', () => {
		const notes = [
			note(0, { createdAt: 1, color: 'red' }),
			note(1, { createdAt: 3 }),
			note(2, { createdAt: 2, color: 'red' }),
			note(0, { createdAt: 4, color: 'green' })
		];
		const rows = buildCellCommentaryRows(notes, [sheet3], null, 'newest', { sort: 'color' });
		expect(rows.map((r) => r.createdAt)).toEqual([2, 1, 3, 4]);
	});

	it('sorts authors A to Z, with notes by the default author last', () => {
		const notes = [
			note(0, { createdAt: 1, author: 'Zed' }),
			note(1, { createdAt: 2, author: 'You' }),
			note(2, { createdAt: 3, author: 'alice' }),
			note(0, { createdAt: 4, author: 'Bob' })
		];
		const rows = buildCellCommentaryRows(notes, [sheet3], null, 'newest', { sort: 'author' });
		expect(rows.map((r) => r.author)).toEqual(['alice', 'Bob', 'Zed', 'You']);
	});

	it('in row order, a color sort puts a red note on a lower row ahead of a yellow one above it', () => {
		const notes = [note(0, { createdAt: 5 }), note(2, { createdAt: 1, color: 'red' })];
		expect(buildCellCommentaryRows(notes, [sheet3], null, 'row', { sort: 'color' }).map((r) => r.rowIndex)).toEqual([2, 0]);
		expect(buildCellCommentaryRows(notes, [sheet3], null, 'row').map((r) => r.rowIndex)).toEqual([0, 2]);
	});

	it('orders blocks by color, keeping row order inside each color', () => {
		const notes = [
			note(0, { createdAt: 9 }),
			note(1, { createdAt: 1, color: 'red' }),
			note(2, { createdAt: 5, color: 'red' })
		];
		const blocks = buildCellCommentaryBlocks(notes, [sheet3], null, 'row', { sort: 'color' });
		expect(blocks.map((b) => b.heading)).toEqual(['Sheet1 - Row 2', 'Sheet1 - Row 3', 'Sheet1 - Row 1']);
	});
});

