/**
* The row-context Cell Commentary layout drawn into a real PDF: nothing is dropped (every
* column of the row, every comment), wide rows continue in bands, long comments and many
* blocks break across pages without losing text, and the compact layout still works.
*/

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReportPdf, type ReportPdfInput } from './pdf-writer.js';
import { buildCellCommentaryBlocks, buildCellCommentaryBlockSection, buildCellCommentaryRows, buildCellCommentarySection } from './cell-commentary-report.js';
import type { Note } from '$lib/stores/notesStore.svelte.js';
import type { Sheet } from '$lib/data/workbook.js';

const here = dirname(fileURLToPath(import.meta.url));
const ab = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
// Real PDFs are built here; the 5 s default is too tight when the machine is busy.
vi.setConfig({ testTimeout: 60000 });

let fonts: { regular: ArrayBuffer; bold: ArrayBuffer };
beforeAll(() => {
	fonts = { regular: ab(readFileSync(join(here, 'fonts/NotoSans-Regular.ttf'))), bold: ab(readFileSync(join(here, 'fonts/NotoSans-Bold.ttf'))) };
});

async function pagesText(bytes: Uint8Array): Promise<string[]> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	const out: string[] = [];
	for (let p = 1; p <= doc.numPages; p++) out.push((await (await doc.getPage(p)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ').replace(/\s+/g, ' '));
	return out;
}

const note = (column: string, rowIndex: number, body: string, createdAt: number, id = column + rowIndex + createdAt): Note => ({
	id, anchor: { kind: 'cell', sheet: 'Sheet1', column, rowIndex }, author: 'You', body, createdAt
});

function sheetOf(cols: number, rows: number): Sheet {
	const headers = Array.from({ length: cols }, (_, i) => 'Column ' + (i + 1));
	return { name: 'Sheet1', headers, rowCount: rows, rows: Array.from({ length: rows }, (_, r) => Object.fromEntries(headers.map((h, i) => [h, 'v' + r + '_' + (i + 1)]))) };
}

const input = (section: ReportPdfInput['sections'][number]): ReportPdfInput => ({
	title: 'data.xlsx \u2014 Cell Commentary Report', fileName: 'data.xlsx', generatedAtDisplay: '2026-12-31 09:00', sha256Full: 'a'.repeat(64),
	settingsLines: ['Notes'], kpiLines: [], warnings: [], pageSize: 'Letter', sections: [section]
});

describe('row-context layout in a PDF', () => {
	it('prints the whole row, the comment and its label', async () => {
		const sheet = sheetOf(4, 3);
		const blocks = buildCellCommentaryBlocks([note('Column 2', 1, 'Please verify this amount', Date.UTC(2026, 10, 3, 9, 15))], [sheet], null);
		const r = await buildReportPdf(input(buildCellCommentaryBlockSection(blocks)), fonts);
		const t = (await pagesText(r.bytes)).join(' ');
		expect(t).toContain('Sheet1 - Row 2');
		for (let c = 1; c <= 4; c++) {
			expect(t).toContain('Column ' + c);
			expect(t).toContain('v1_' + c);
		}
		expect(t).toContain('Comment on Column 2 - 2026-11-03 09:15 UTC');
		expect(t).not.toContain('By:');
		expect(t).not.toContain('You');
		expect(t).toContain('Please verify this amount');
		expect(t).not.toContain('v0_1');
	});

	it('draws a 40-column row in bands without dropping any column', async () => {
		const sheet = sheetOf(40, 2);
		const blocks = buildCellCommentaryBlocks([note('Column 33', 0, 'deep column', 1000)], [sheet], null);
		const r = await buildReportPdf(input(buildCellCommentaryBlockSection(blocks)), fonts);
		const t = (await pagesText(r.bytes)).join(' ');
		for (let c = 1; c <= 40; c++) expect(t, 'column ' + c).toContain('v0_' + c + ' ');
		expect(t).toContain('deep column');
	});

	it('keeps every word of a very long comment, continuing across pages', async () => {
		const words = Array.from({ length: 900 }, (_, i) => 'word' + i);
		const blocks = buildCellCommentaryBlocks([note('Column 1', 0, words.join(' '), 1000)], [sheetOf(3, 1)], null);
		const pages = await pagesText((await buildReportPdf(input(buildCellCommentaryBlockSection(blocks)), fonts)).bytes);
		expect(pages.length).toBeGreaterThan(1);
		const t = pages.join(' ');
		for (const w of ['word0 ', 'word450 ', 'word899']) expect(t).toContain(w);
		expect(t).toContain('(comment continued)');
	});

	it('breaks 150 blocks over pages, loses none, and numbers the footers', async () => {
		const sheet = sheetOf(5, 150);
		const notes = Array.from({ length: 150 }, (_, r) => note('Column 2', r, 'comment number ' + r, 1000 + r));
		const pages = await pagesText((await buildReportPdf(input(buildCellCommentaryBlockSection(buildCellCommentaryBlocks(notes, [sheet], null))), fonts)).bytes);
		expect(pages.length).toBeGreaterThan(3);
		const t = pages.join(' ');
		for (let r = 0; r < 150; r++) expect(t, 'row ' + r).toContain('comment number ' + r + ' ');
		for (const [i, p] of pages.entries()) expect(p).toContain('Page ' + (i + 1) + ' of ' + pages.length);
	});

	it('shows two comments on one row beneath it, grouped by cell in column order', async () => {
		const blocks = buildCellCommentaryBlocks([note('Column 1', 0, 'second remark', 200), note('Column 3', 0, 'first remark', 100)], [sheetOf(3, 1)], null);
		const t = (await pagesText((await buildReportPdf(input(buildCellCommentaryBlockSection(blocks)), fonts)).bytes)).join(' ');
		expect(t.indexOf('first remark')).toBeGreaterThan(-1);
		expect(t.indexOf('second remark')).toBeLessThan(t.indexOf('first remark'));
	});

	it('states when a row is not available instead of printing a blank', async () => {
		const blocks = buildCellCommentaryBlocks([note('Column 1', 900, 'far away', 100)], [sheetOf(3, 2)], null);
		const t = (await pagesText((await buildReportPdf(input(buildCellCommentaryBlockSection(blocks)), fonts)).bytes)).join(' ');
		expect(t).toContain('row not available');
		expect(t).toContain('far away');
	});

	it('is repeatable', async () => {
		const blocks = buildCellCommentaryBlocks([note('Column 2', 0, 'same', 100)], [sheetOf(6, 1)], null);
		const make = () => buildReportPdf(input(buildCellCommentaryBlockSection(blocks)), fonts);
		const [a, b] = [await make(), await make()];
		expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
	}, 20000);
});

describe('compact layout', () => {
	it('still draws the original table', async () => {
		const rows = buildCellCommentaryRows([note('Column 2', 1, 'compact comment', 100)], [sheetOf(3, 3)], null);
		const t = (await pagesText((await buildReportPdf(input(buildCellCommentarySection(rows)), fonts)).bytes)).join(' ');
		expect(t).toContain('Cell Content');
		expect(t).toContain('compact comment');
		expect(t).toContain('v1_2');
	});
});

describe('author in a PDF', () => {
	const withAuthor = (column: string, rowIndex: number, body: string, createdAt: number, author: string): Note => ({ ...note(column, rowIndex, body, createdAt), author });
	const text = async (blocks: ReturnType<typeof buildCellCommentaryBlocks>) =>
		(await pagesText((await buildReportPdf(input(buildCellCommentaryBlockSection(blocks)), fonts)).bytes)).join(' ');

	it('prints "By: name" for another author and nothing for "You"', async () => {
		const t = await text(buildCellCommentaryBlocks([withAuthor('Column 1', 0, 'from dana', 100, 'Dana Park'), withAuthor('Column 2', 0, 'from me', 200, 'You')], [sheetOf(3, 1)], null));
		expect(t).toContain('By: Dana Park');
		expect(t.match(/By:/g)).toHaveLength(1);
		expect(t).toContain('from dana');
		expect(t).toContain('from me');
		expect(t).not.toContain('You');
	});
	it('handles accents and a very long name by wrapping it, never cutting it', async () => {
		const long = 'Dr. Alexandra Bartholomew-Featherstonehaugh Montgomery-Worthington the Third of Westminster and Southwark';
		const t = await text(buildCellCommentaryBlocks([withAuthor('Column 1', 0, 'body', 100, long), withAuthor('Column 2', 0, 'body two', 200, 'Zo\u00EB Mu\u00F1oz')], [sheetOf(3, 1)], null));
		for (const part of long.split(' ')) expect(t, part).toContain(part);
		expect(t).toContain('Zo\u00EB Mu\u00F1oz');
	});
	it('keeps the author with the comment when a block breaks across pages', async () => {
		const notes = Array.from({ length: 60 }, (_, r) => withAuthor('Column 1', r, 'remark ' + r, 1000 + r, 'Dana Park'));
		const pages = await pagesText((await buildReportPdf(input(buildCellCommentaryBlockSection(buildCellCommentaryBlocks(notes, [sheetOf(3, 60)], null))), fonts)).bytes);
		expect(pages.length).toBeGreaterThan(1);
		expect(pages.join(' ').match(/By: Dana Park/g)).toHaveLength(60);
	});
	it('shows the red author column in the compact list only when needed', async () => {
		const sheet = sheetOf(3, 2);
		const only = buildCellCommentarySection(buildCellCommentaryRows([note('Column 2', 0, 'mine', 100)], [sheet], null));
		const t1 = (await pagesText((await buildReportPdf(input(only), fonts)).bytes)).join(' ');
		expect(t1).not.toContain('Author');
		const mixed = buildCellCommentarySection(buildCellCommentaryRows([note('Column 2', 0, 'mine', 100), withAuthor('Column 2', 1, 'theirs', 200, 'Dana Park')], [sheet], null));
		const t2 = (await pagesText((await buildReportPdf(input(mixed), fonts)).bytes)).join(' ');
		expect(t2).toContain('Author');
		expect(t2).toContain('By: Dana Park');
	});
});

describe('order in a PDF', () => {
	const sheet = sheetOf(3, 20);
	// Newest comment is on the highest row, so the two orders give opposite sequences.
	const notes = [note('Column 1', 14, 'note on fifteen', 900), note('Column 1', 2, 'note on three', 100), note('Column 1', 8, 'note on nine', 500)];
	const order = (t: string, parts: string[]) => parts.map((p) => t.indexOf(p));

	it('prints rows lowest first when ordered by row, and newest first by default (row layout)', async () => {
		const draw = async (o?: 'newest' | 'row') => (await pagesText((await buildReportPdf(input(buildCellCommentaryBlockSection(buildCellCommentaryBlocks(notes, [sheet], null, o))), fonts)).bytes)).join(' ');
		const byRow = order(await draw('row'), ['note on three', 'note on nine', 'note on fifteen']);
		expect(byRow.every((i) => i > -1)).toBe(true);
		expect([...byRow].sort((a, b) => a - b)).toEqual(byRow);
		const byNew = order(await draw(), ['note on three', 'note on nine', 'note on fifteen']);
		expect([...byNew].sort((a, b) => b - a)).toEqual(byNew);
	});

	it('does the same in the compact list', async () => {
		const draw = async (o: 'newest' | 'row') => (await pagesText((await buildReportPdf(input(buildCellCommentarySection(buildCellCommentaryRows(notes, [sheet], null, o))), fonts)).bytes)).join(' ');
		const byRow = order(await draw('row'), ['note on three', 'note on nine', 'note on fifteen']);
		expect([...byRow].sort((a, b) => a - b)).toEqual(byRow);
		const byNew = order(await draw('newest'), ['note on three', 'note on nine', 'note on fifteen']);
		expect([...byNew].sort((a, b) => b - a)).toEqual(byNew);
	});
});
