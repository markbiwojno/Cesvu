import { describe, it, expect } from 'vitest';
import { buildCellCommentaryBlocks } from './cell-commentary-report.js';
import type { Note } from '$lib/stores/notesStore.svelte.js';
import type { Sheet } from '$lib/data/workbook.js';
import type { TagStyle } from './pdf-writer.js';
import { notePalette } from '$lib/stores/note-colors.js';

function cellNote(overrides: Partial<Note>): Note {
	return {
		id: 'note-1',
		anchor: { kind: 'cell', sheet: 'Sheet1', column: 'Amount', rowIndex: 0 },
		author: 'You',
		body: 'check this',
		createdAt: 1000,
		...overrides
	};
}

/** The single style of a cell, failing the test if it was striped. */
function oneFill(fill: TagStyle | TagStyle[] | null | undefined): TagStyle | null | undefined {
	expect(Array.isArray(fill)).toBe(false);
	return fill as TagStyle | null | undefined;
}

const sheet: Sheet = {
	name: 'Sheet1',
	headers: ['Name', 'Amount', 'City'],
	rows: [{ Name: 'Ann', Amount: '10', City: 'Oslo' }],
	rowCount: 1
};

describe('note colour in the Cell Commentary block layout', () => {
	it('fills a commented cell with its red note colour and outlines it', () => {
		const blocks = buildCellCommentaryBlocks([cellNote({ color: 'red' })], [sheet], null);
		const fill = blocks[0].highlightFills?.[1];
		expect(fill).toEqual({ bg: notePalette('red').bg, fg: notePalette('red').fg, edge: notePalette('red').edge });
	});

	it('leaves an uncoloured note with no fill, so the cell keeps the default yellow', () => {
		const blocks = buildCellCommentaryBlocks([cellNote({})], [sheet], null);
		expect(blocks[0].highlightFills?.[1]).toBeNull();
	});

	it('stripes two coloured notes on one cell, newest first', () => {
		const older = cellNote({ id: 'a', color: 'green', createdAt: 1000 });
		const newer = cellNote({ id: 'b', color: 'red', createdAt: 2000 });
		const blocks = buildCellCommentaryBlocks([newer, older], [sheet], null);
		expect(blocks[0].highlightFills?.[1]).toEqual([
			{ bg: notePalette('green').bg, fg: notePalette('green').fg, edge: notePalette('green').edge },
			{ bg: notePalette('red').bg, fg: notePalette('red').fg, edge: notePalette('red').edge }
		]);
	});

	it('stripes a plain note as yellow alongside a coloured one', () => {
		const plain = cellNote({ id: 'a', createdAt: 3000 });
		const green = cellNote({ id: 'b', color: 'green', createdAt: 1000 });
		const blocks = buildCellCommentaryBlocks([plain, green], [sheet], null);
		const fill = blocks[0].highlightFills?.[1];
		expect(Array.isArray(fill) ? fill.map((s) => s.bg) : fill).toEqual([notePalette('green').bg, notePalette(undefined).bg]);
	});

	it('gives a yellow, red and green cell three stripes, newest first', () => {
		const yellow = cellNote({ id: 'y', createdAt: 1000 });
		const red = cellNote({ id: 'r', color: 'red', createdAt: 2000 });
		const green = cellNote({ id: 'g', color: 'green', createdAt: 3000 });
		const blocks = buildCellCommentaryBlocks([green, red, yellow], [sheet], null);
		const fill = blocks[0].highlightFills?.[1];
		expect(Array.isArray(fill) ? fill.map((s) => s.bg) : fill).toEqual([notePalette(undefined).bg, notePalette('red').bg, notePalette('green').bg]);
	});

	it('shows a colour once when several notes on the cell share it', () => {
		const a = cellNote({ id: 'a', color: 'red', createdAt: 1000 });
		const b = cellNote({ id: 'b', color: 'red', createdAt: 2000 });
		const blocks = buildCellCommentaryBlocks([a, b], [sheet], null);
		expect(blocks[0].highlightFills?.[1]).toEqual({ bg: notePalette('red').bg, fg: notePalette('red').fg, edge: notePalette('red').edge });
	});

	it('gives each comment its own note colour, and leaves an uncoloured comment without one', () => {
		const red = cellNote({ id: 'r', color: 'red', createdAt: 1000 });
		const plain = cellNote({ id: 'p', color: undefined, createdAt: 2000 });
		const blocks = buildCellCommentaryBlocks([red, plain], [sheet], null);
		// Both notes are on one cell: newest first, so the plain note leads.
		expect(blocks[0].comments[0].fill).toBeUndefined();
		expect(blocks[0].comments[1].fill?.bg).toBe(notePalette('red').bg);
	});

	it('tints every cell of a row covered by a red whole-row note with the red colour', () => {
		const rowNote: Note = {
			id: 'row-1',
			anchor: { kind: 'row', sheet: 'Sheet1', runs: [[0, 0]] },
			author: 'You',
			body: 'whole row',
			createdAt: 1000,
			color: 'red'
		};
		const blocks = buildCellCommentaryBlocks([rowNote], [sheet], null);
		expect(blocks[0].tinted).toEqual([0, 1, 2]);
		for (const i of [0, 1, 2]) {
			expect(oneFill(blocks[0].highlightFills?.[i])?.bg).toBe(notePalette('red').bg);
		}
	});

	it('leaves a whole-row note with no colour on the default pale tint', () => {
		const rowNote: Note = {
			id: 'row-2',
			anchor: { kind: 'row', sheet: 'Sheet1', runs: [[0, 0]] },
			author: 'You',
			body: 'whole row',
			createdAt: 1000
		};
		const blocks = buildCellCommentaryBlocks([rowNote], [sheet], null);
		expect(blocks[0].tinted).toEqual([0, 1, 2]);
		expect(blocks[0].highlightFills?.[0]).toBeNull();
	});

	it('keeps a commented cell in its own colour and tints the rest of the row with the row note colour', () => {
		const cell = cellNote({ id: 'c', color: 'green', createdAt: 1000 });
		const rowNote: Note = {
			id: 'r',
			anchor: { kind: 'row', sheet: 'Sheet1', runs: [[0, 0]] },
			author: 'You',
			body: 'whole row',
			createdAt: 2000,
			color: 'red'
		};
		const blocks = buildCellCommentaryBlocks([cell, rowNote], [sheet], null);
		expect(blocks[0].highlighted).toEqual([1]);
		expect(oneFill(blocks[0].highlightFills?.[1])?.bg).toBe(notePalette('green').bg);
		expect(oneFill(blocks[0].highlightFills?.[0])?.bg).toBe(notePalette('red').bg);
		expect(oneFill(blocks[0].highlightFills?.[2])?.bg).toBe(notePalette('red').bg);
	});

	it('gives only the commented column a fill, not the other cells', () => {
		const blocks = buildCellCommentaryBlocks([cellNote({ color: 'green' })], [sheet], null);
		expect(blocks[0].highlightFills?.[0]).toBeNull();
		expect(blocks[0].highlightFills?.[2]).toBeNull();
	});
});
