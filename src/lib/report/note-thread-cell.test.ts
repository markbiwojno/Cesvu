import { describe, it, expect } from 'vitest';
import {
	buildCellCommentaryRows,
	buildCellCommentaryBlocks,
	buildCellCommentarySection
} from './cell-commentary-report.js';
import type { Note } from '$lib/stores/notesStore.svelte.js';
import type { Sheet } from '$lib/data/workbook.js';

const sheet: Sheet = {
	name: 'Sheet1',
	headers: ['Name', 'Amount'],
	rows: [{ Name: 'Alice', Amount: '100' }],
	rowCount: 1
};

/** A thread at one cell: a red parent, a plain reply, a reply to that reply, and a green reply. */
function cellThread(): Note[] {
	const anchor = { kind: 'cell' as const, sheet: 'Sheet1', column: 'Name', rowIndex: 0 };
	return [
		{ id: 'p', anchor, author: 'You', body: 'Parent', createdAt: 1000, color: 'red' },
		{ id: 'r1', anchor, author: 'Ann', body: 'Reply one', createdAt: 2000, replyTo: 'p' },
		{ id: 'r2', anchor, author: 'You', body: 'Reply two', createdAt: 3000, replyTo: 'r1' },
		{ id: 'r3', anchor, author: 'Ben', body: 'Reply three', createdAt: 2500, replyTo: 'p', color: 'green' }
	];
}

describe('cell commentary with reply threads', () => {
	it("keeps each reply in its parent's colour, unless it has its own", () => {
		const rows = buildCellCommentaryRows(cellThread(), [sheet], null);
		const colourOf = Object.fromEntries(rows.map((r) => [r.noteBody, r.color]));
		expect(colourOf['Reply one']).toBe('red');
		expect(colourOf['Reply two']).toBe('red');
		expect(colourOf['Reply three']).toBe('green');
	});

	it('prints each thread as one run, the parent first and its replies beneath it', () => {
		const rows = buildCellCommentaryRows(cellThread(), [sheet], null);
		expect(rows.map((r) => r.noteBody)).toEqual(['Parent', 'Reply one', 'Reply two', 'Reply three']);
	});

	it('labels replies and indents them under the parent in the block layout', () => {
		const blocks = buildCellCommentaryBlocks(cellThread(), [sheet], null);
		const comments = blocks[0].comments;
		expect(comments.map((c) => c.text)).toEqual(['Parent', 'Reply one', 'Reply two', 'Reply three']);
		expect(comments.map((c) => c.label.startsWith('Reply on'))).toEqual([false, true, true, true]);
		expect(comments[1].indent).toBe(true);
	});

	it('marks a reply with an arrow in the compact list', () => {
		const section = buildCellCommentarySection(buildCellCommentaryRows(cellThread(), [sheet], null));
		const second = (section.lines[1] as { cells: string[] }).cells;
		expect(second[4]).toBe('Reply: Reply one');
	});
});
