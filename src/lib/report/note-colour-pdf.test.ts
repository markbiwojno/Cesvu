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
	it('splits a yellow and red cell into two equal side-by-side stripes', async () => {
		const rects = await blockRects([{ ...note(undefined), id: 'n-plain', createdAt: 900 }, note('red')]);
		const yellow = stripeOf(rects, notePalette(undefined).bg);
		const red = stripeOf(rects, notePalette('red').bg);
		expect(yellow && red).toBeTruthy();
		expect(red!.width).toBeCloseTo(yellow!.width, 3);
		expect(red!.x).toBeCloseTo(yellow!.x + yellow!.width, 3);
		const outer = rects.find((r) => r.rgb === null && Math.abs(r.width - 2 * yellow!.width) < 0.01 && Math.abs(r.x - yellow!.x) < 0.01);
		expect(outer).toBeTruthy();
	});

	it('splits a yellow, red and green cell into three equal stripes', async () => {
		const rects = await blockRects([
			{ ...note(undefined), id: 'n-plain', createdAt: 900 },
			note('red'),
			{ ...note('green'), id: 'n-green', createdAt: 1100 }
		]);
		const yellow = stripeOf(rects, notePalette(undefined).bg);
		const red = stripeOf(rects, notePalette('red').bg);
		const green = stripeOf(rects, notePalette('green').bg);
		expect(yellow && red && green).toBeTruthy();
		const w = yellow!.width;
		expect(red!.width).toBeCloseTo(w, 3);
		expect(green!.width).toBeCloseTo(w, 3);
		expect(red!.x).toBeCloseTo(yellow!.x + w, 3);
		expect(green!.x).toBeCloseTo(red!.x + w, 3);
		const outer = rects.find((r) => r.rgb === null && Math.abs(r.width - 3 * w) < 0.01 && Math.abs(r.x - yellow!.x) < 0.01);
		expect(outer).toBeTruthy();
	});

	it('fills the commented cell with the red note colour', async () => {
		const fills = await blockFillColours([note('red')]);
		expect(fills.some((f) => near(f, hexRgb(notePalette('red').bg)))).toBe(true);
	});

	it('draws an uncoloured (yellow) note comment box in pale yellow, not blue', async () => {
		const fills = await blockFillColours([note(undefined)]);
		expect(fills.some((f) => near(f, [1, 0.97, 0.78]))).toBe(true);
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
