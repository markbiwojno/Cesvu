import { describe, it, expect } from 'vitest';
import {
	buildCellCommentaryRows,
	buildCellCommentaryBlocks,
	buildCellCommentarySection,
	commentaryRowsNeeded,
	countUnprintedRowNoteRows,
	formatCellContent,
	sheetsWithCellNotes,
	ROW_NOTE_ROW_CAP
} from './cell-commentary-report.js';
import { loadCsvCommentaryRows, toRuns } from './commentary-csv-rows.js';
import { buildCsvIndex } from '$lib/parsers/csv-index.js';
import type { Note } from '$lib/stores/notesStore.svelte.js';
import type { Sheet } from '$lib/data/workbook.js';

function note(anchor: Note['anchor'], body: string, createdAt: number): Note {
	return { id: `n${createdAt}`, anchor, author: 'You', body, createdAt };
}

const rowsData = Array.from({ length: 10 }, (_, i) => ({ Name: `N${i}`, Amount: String(i * 10), City: `C${i}` }));
const sheet: Sheet = { name: 'Sheet1', headers: ['Name', 'Amount', 'City'], rows: rowsData, rowCount: 10 };

describe('whole-row notes in the Cell Commentary Report', () => {
	const rowNote = note({ kind: 'row', sheet: 'Sheet1', runs: [[2, 4]] }, 'check these', 100);

	it('is offered as a sheet with notes', () => {
		expect(sheetsWithCellNotes([rowNote])).toEqual(['Sheet1']);
	});

	it('prints one compact line per row of the note', () => {
		const rows = buildCellCommentaryRows([rowNote], [sheet], null, 'row');
		expect(rows.map((r) => r.rowNumber)).toEqual([3, 4, 5]);
		expect(rows.every((r) => r.column === '(whole row)' && r.noteBody === 'check these')).toBe(true);
		expect(formatCellContent(rows[0])).toBe('Whole row');
		expect(buildCellCommentarySection(rows).lines).toHaveLength(3);
	});

	it('prints one block per row with the whole row tinted and a whole-row comment label', () => {
		const blocks = buildCellCommentaryBlocks([rowNote], [sheet], null, 'row');
		expect(blocks).toHaveLength(3);
		expect(blocks[0].heading).toBe('Sheet1 - Row 3');
		expect(blocks[0].values).toEqual(['N2', '20', 'C2']);
		expect(blocks[0].highlighted).toEqual([]);
		expect(blocks[0].tinted).toEqual([0, 1, 2]);
		expect(blocks[0].comments[0].label).toContain('Comment on whole row');
	});

	it('keeps a cell note yellow on top of a row note on the same row', () => {
		const cell = note({ kind: 'cell', sheet: 'Sheet1', column: 'Amount', rowIndex: 3 }, 'amount odd', 200);
		const blocks = buildCellCommentaryBlocks([rowNote, cell], [sheet], null, 'row');
		expect(blocks).toHaveLength(3);
		const shared = blocks[1];
		expect(shared.heading).toBe('Sheet1 - Row 4');
		expect(shared.highlighted).toEqual([1]);
		expect(shared.tinted).toEqual([0, 2]);
		expect(shared.comments).toHaveLength(2);
	});

	it('leaves a plain cell note exactly as before: only its cell is highlighted, nothing tinted', () => {
		const cell = note({ kind: 'cell', sheet: 'Sheet1', column: 'City', rowIndex: 1 }, 'x', 1);
		const [b] = buildCellCommentaryBlocks([cell], [sheet], null);
		expect(b.highlighted).toEqual([2]);
		expect(b.tinted).toEqual([]);
	});

	it('highlights the real columns of a multi-cell note', () => {
		const range = note(
			{ kind: 'range', sheet: 'Sheet1', cols: [{ column: 'Name', runs: [[1, 1]] }, { column: 'City', runs: [[1, 1]] }] },
			'range',
			1
		);
		const [b] = buildCellCommentaryBlocks([range], [sheet], null);
		expect(b.headers).toEqual(['Name', 'Amount', 'City']);
		expect(b.highlighted).toEqual([0, 2]);
	});

	it('caps the printed rows and says how many were left out', () => {
		const big = note({ kind: 'row', sheet: 'Sheet1', runs: [[0, ROW_NOTE_ROW_CAP + 24]] }, 'big', 5);
		expect(countUnprintedRowNoteRows([big], null)).toBe(25);
		const rows = buildCellCommentaryRows([big], [sheet], null, 'row');
		expect(rows.filter((r) => r.kind === 'row')).toHaveLength(ROW_NOTE_ROW_CAP);
		const last = rows[rows.length - 1];
		expect(last.kind).toBe('notice');
		expect(last.noteBody).toContain('25 more rows');
		const blocks = buildCellCommentaryBlocks([big], [sheet], null, 'row');
		expect(blocks[blocks.length - 1].heading).toBe('Not printed');
	});

	it('works for a CSV: notes carry sheet "" and rows come from the row source', () => {
		const csvSheet: Sheet = { name: 'Sheet1', headers: ['Name'], rows: [], rowCount: 0 };
		const csvNote = note({ kind: 'cell', sheet: '', column: 'Name', rowIndex: 7 }, 'far down', 1);
		const rowSource = (_s: string, r: number) => (r === 7 ? { Name: 'Seven' } : undefined);
		const [row] = buildCellCommentaryRows([csvNote], [csvSheet], null, 'newest', { rowSource });
		expect(row.cellContent).toBe('Seven');
		const [b] = buildCellCommentaryBlocks([csvNote], [csvSheet], null, 'newest', { rowSource });
		expect(b.heading).toBe('Sheet1 - Row 8');
		expect(b.values).toEqual(['Seven']);
	});
});

describe('commentaryRowsNeeded / CSV row loading', () => {
	it('lists the rows every kind of note needs, sorted and unique', () => {
		const notes = [
			note({ kind: 'cell', sheet: '', column: 'A', rowIndex: 9 }, '', 1),
			note({ kind: 'cell', sheet: '', column: 'A', rowIndex: -1 }, '', 2),
			note({ kind: 'row', sheet: '', runs: [[2, 3], [9, 9]] }, '', 3),
			note({ kind: 'range', sheet: '', cols: [{ column: 'A', runs: [[5, 6]] }] }, '', 4)
		];
		expect(commentaryRowsNeeded(notes, null)).toEqual([2, 3, 5, 9]);
	});

	it('groups indexes into runs', () => {
		expect(toRuns([5, 1, 2, 3, 9, 9])).toEqual([[1, 3], [5, 5], [9, 9]]);
	});

	it('reads exactly the requested rows from a CSV by original row index', async () => {
		const text = 'Name,Amount\n' + Array.from({ length: 40 }, (_, i) => `n${i},${i}`).join('\n') + '\n';
		const buf = new TextEncoder().encode(text).buffer as ArrayBuffer;
		const ix = await buildCsvIndex(buf);
		expect(ix).not.toBeNull();
		const source = await loadCsvCommentaryRows(buf, ix!, ['Name', 'Amount'], [0, 1, 25, 39]);
		expect(source('', 0)?.Name).toBe('n0');
		expect(source('', 25)?.Name).toBe('n25');
		// The reader types values like the viewer does (numbers stay numbers); the report prints them as text.
		expect(String(source('', 39)?.Amount)).toBe('39');
		expect(source('', 10)).toBeUndefined();
	});
});
