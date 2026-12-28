import { describe, it, expect, beforeAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFPage } from 'pdf-lib';
import { buildReportPdf, type ReportPdfInput } from './pdf-writer.js';
import { buildCellCommentaryBlocks, buildCellCommentaryBlockSection } from './cell-commentary-report.js';
import type { Note } from '$lib/stores/notesStore.svelte.js';
import type { Sheet } from '$lib/data/workbook.js';
import { notePalette } from '$lib/stores/note-colors.js';

const here = dirname(fileURLToPath(import.meta.url));
const ab = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
vi.setConfig({ testTimeout: 60000 });

let fonts: { regular: ArrayBuffer; bold: ArrayBuffer };
beforeAll(() => {
	fonts = {
		regular: ab(readFileSync(join(here, 'fonts/NotoSans-Regular.ttf'))),
		bold: ab(readFileSync(join(here, 'fonts/NotoSans-Bold.ttf')))
	};
});

const sheet: Sheet = {
	name: 'Sheet1',
	headers: ['Name', 'Amount', 'City'],
	rows: [{ Name: 'Ann', Amount: '10', City: 'Oslo' }],
	rowCount: 1
};

function note(color: Note['color']): Note {
	return {
		id: 'n-' + String(color),
		anchor: { kind: 'cell', sheet: 'Sheet1', column: 'Amount', rowIndex: 0 },
		author: 'You',
		body: 'check this',
		createdAt: 1000,
		...(color ? { color } : {})
	};
}

/** A rectangle the block layout drew: its [r, g, b] (0..1), or null when unfilled, and its x and width. */
type DrawnRect = { rgb: number[] | null; x: number; width: number };

/** Every rectangle the block layout drew, in drawing order. */
async function blockRects(notes: Note[]): Promise<DrawnRect[]> {
	const drawn: DrawnRect[] = [];
	const original = PDFPage.prototype.drawRectangle;
	const spy = vi
		.spyOn(PDFPage.prototype, 'drawRectangle')
		.mockImplementation(function (this: PDFPage, options: Parameters<typeof original>[0]) {
			const c = options?.color as { red: number; green: number; blue: number } | undefined;
			drawn.push({
				rgb: c && typeof c.red === 'number' ? [c.red, c.green, c.blue] : null,
				x: Number(options?.x),
				width: Number(options?.width)
			});
			return original.call(this, options);
		});
	try {
		const blocks = buildCellCommentaryBlocks(notes, [sheet], null);
		const input: ReportPdfInput = {
			title: 'data.xlsx',
			fileName: 'data.xlsx',
			generatedAtDisplay: '2026-12-31 09:00',
			sha256Full: 'a'.repeat(64),
			settingsLines: [],
			kpiLines: [],
			warnings: [],
			pageSize: 'Letter',
			sections: [buildCellCommentaryBlockSection(blocks)]
		};
		await buildReportPdf(input, fonts);
	} finally {
		spy.mockRestore();
	}
	return drawn;
}

/** Every rectangle fill colour the block layout asked for, as [r, g, b] in 0..1. */
async function blockFillColours(notes: Note[]): Promise<number[][]> {
	return (await blockRects(notes)).flatMap((r) => (r.rgb ? [r.rgb] : []));
}

/** The first rectangle drawn in the given hex colour, or undefined. */
function stripeOf(rects: DrawnRect[], hex: string): DrawnRect | undefined {
	return rects.find((r) => r.rgb !== null && near(r.rgb, hexRgb(hex)));
}

/** The [r, g, b] (0..1) of a '#rrggbb' hex colour. */
function hexRgb(hex: string): number[] {
	const n = parseInt(hex.slice(1), 16);
	return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 0.005);

describe('note colour is drawn into the Cell Commentary PDF', () => {
	const BAND = 11;
	const YELLOW = [1, 0.92, 0.3];
	/** A band is an 11pt fill of the given [r, g, b] (0..1). */
	const isBand = (r: DrawnRect, want: number[]) => r.rgb !== null && near(r.rgb, want) && Math.abs(r.width - BAND) < 0.01;

	it('draws 11pt bands of each note colour in turn, left to right', async () => {
		const rects = await blockRects([{ ...note(undefined), id: 'n-plain', createdAt: 900 }, note('red')]);
		const first = rects.find((r) => isBand(r, YELLOW));
		expect(first).toBeTruthy();
		const x0 = first!.x;
		const outline = rects.find((r) => r.rgb === null && Math.abs(r.x - x0) < 0.01);
		expect(outline).toBeTruthy();
		expect(outline!.width).toBeGreaterThan(4 * BAND);
		const want = [YELLOW, hexRgb(notePalette('red').bg), YELLOW, hexRgb(notePalette('red').bg)];
		want.forEach((rgbWant, i) => {
			expect(rects.some((r) => isBand(r, rgbWant) && Math.abs(r.x - (x0 + i * BAND)) < 0.01)).toBe(true);
		});
	});

	it('repeats three note colours as bands in note order', async () => {
		const rects = await blockRects([
			{ ...note(undefined), id: 'n-plain', createdAt: 900 },
			note('red'),
			{ ...note('green'), id: 'n-green', createdAt: 1100 }
		]);
		const first = rects.find((r) => isBand(r, YELLOW));
		expect(first).toBeTruthy();
		const x0 = first!.x;
		const outline = rects.find((r) => r.rgb === null && Math.abs(r.x - x0) < 0.01);
		expect(outline!.width).toBeGreaterThan(4 * BAND);
		const want = [YELLOW, hexRgb(notePalette('red').bg), hexRgb(notePalette('green').bg), YELLOW];
		want.forEach((rgbWant, i) => {
			expect(rects.some((r) => isBand(r, rgbWant) && Math.abs(r.x - (x0 + i * BAND)) < 0.01)).toBe(true);
		});
	});

	it('fills the commented cell with the red note colour', async () => {
		const fills = await blockFillColours([note('red')]);
		expect(fills.some((f) => near(f, hexRgb(notePalette('red').bg)))).toBe(true);
	});

	it('draws an uncoloured (yellow) note comment box in the same bright yellow as the cell, not blue', async () => {
		const fills = await blockFillColours([note(undefined)]);
		expect(fills.some((f) => near(f, [1, 0.92, 0.3]))).toBe(true);
		expect(fills.some((f) => near(f, [0.8, 0.87, 0.95]))).toBe(false);
	});

	it('draws each comment box in its own note colour, not only the cell', async () => {
		const fills = await blockFillColours([note('red')]);
		const redCount = fills.filter((f) => near(f, hexRgb(notePalette('red').bg))).length;
		// One for the highlighted cell and one for the comment box beneath the row.
		expect(redCount).toBeGreaterThanOrEqual(2);
	});

	it('fills the commented cell with the green note colour when the note is green', async () => {
		const fills = await blockFillColours([note('green')]);
		expect(fills.some((f) => near(f, hexRgb(notePalette('green').bg)))).toBe(true);
	});

	it('keeps the default yellow for an uncoloured note (no red or green fill)', async () => {
		const fills = await blockFillColours([note(undefined)]);
		expect(fills.some((f) => near(f, hexRgb(notePalette('red').bg)))).toBe(false);
		expect(fills.some((f) => near(f, hexRgb(notePalette('green').bg)))).toBe(false);
	});
});
